package com.hachiyumolab.mujica

import android.content.Intent
import android.app.PendingIntent
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

// 再生の本体。画面を消しても、別のアプリを使っていても、ここで再生を続ける（バックグラウンド再生）。
// ロック画面や通知の再生操作も、MediaSession を通じてこのサービスに届く。
class PlaybackService : MediaSessionService() {

    private var session: MediaSession? = null
    private var resume: PlaybackResume? = null
    private var history: PlaybackHistoryRecorder? = null
    private var crossfade: PlaybackCrossfade? = null
    private val historyUploads = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var historyUploadJob: Job? = null

    private val historyUploadListener = object : Player.Listener {
        override fun onEvents(player: Player, events: Player.Events) {
            if (events.contains(Player.EVENT_IS_PLAYING_CHANGED)) {
                PlaybackAudioSettings.updatePlaying(player.isPlaying)
            }
            if (events.contains(Player.EVENT_IS_PLAYING_CHANGED) || events.contains(Player.EVENT_MEDIA_ITEM_TRANSITION)) {
                scheduleHistoryUpload(player)
            }
        }
    }

    private fun scheduleHistoryUpload(player: Player) {
        historyUploadJob?.cancel()
        val baseUrl = player.currentMediaItem?.mediaMetadata?.extras?.getString(HISTORY_SCOPE)
            ?.takeIf { it.isNotBlank() && it == ConnectionSettings.baseUrl(this) } ?: return
        historyUploadJob = historyUploads.launch {
            // 履歴の記録を先に書き込ませ、停止時にも最後の変更を一度送る。
            delay(1_000)
            do {
                if (baseUrl != ConnectionSettings.baseUrl(this@PlaybackService)) break
                try {
                    uploadPendingPlaybackHistory(this@PlaybackService, baseUrl)
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    // 通信できない間は未送信の記録を残し、再生中か次に画面を開いたときに再試行する。
                }
                if (!player.isPlaying) break
                delay(20_000)
            } while (player.isPlaying)
        }
    }

    // 音量補正などの音声処理を差し込むため、Media3 の試験的な API（独自の Renderer）を使う
    @OptIn(UnstableApi::class)
    override fun onCreate() {
        super.onCreate()
        // 音声の種類を「音楽」にして、通話などほかの音との取り合いを正しく扱う
        PlaybackAudioSettings.load(this)
        val player = ExoPlayer.Builder(this, PlaybackRenderers(this))
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(C.USAGE_MEDIA)
                    .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
                    .build(),
                /* handleAudioFocus = */ true,
            )
            // イヤホンを抜いたときは自動で止める
            .setHandleAudioBecomingNoisy(true)
            .build()
        history = PlaybackHistoryRecorder(this, player)
        player.addListener(historyUploadListener)
        resume = PlaybackResume(this, player)
        val mixer = PlaybackCrossfade(this, player)
        crossfade = mixer
        historyUploads.launch {
            PlaybackAudioSettings.crossfadeEnabled.collect(mixer::setEnabled)
        }
        // 通知やロック画面の再生情報を押すと、現在のアプリ画面に戻れるようにする。
        val openApp = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        session = MediaSession.Builder(this, player)
            .setSessionActivity(openApp)
            .build()
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? = session

    // 再生していないときにタスクを消されたら、サービスも止める（残り続けないように）
    override fun onTaskRemoved(rootIntent: Intent?) {
        val player = session?.player
        if (player == null || !player.playWhenReady || player.mediaItemCount == 0) {
            stopSelf()
        }
    }

    override fun onDestroy() {
        historyUploads.cancel()
        PlaybackAudioSettings.updatePlaying(false)
        crossfade?.release()
        crossfade = null
        session?.player?.removeListener(historyUploadListener)
        resume?.release()
        resume = null
        history?.release()
        history = null
        session?.run {
            player.release()
            release()
        }
        session = null
        super.onDestroy()
    }
}
