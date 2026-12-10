package com.hachiyumolab.mujica

import android.content.Context
import android.os.Handler
import android.os.Looper
import androidx.media3.common.Player

// 接続先ごとにキューと位置を保存し、次回は一時停止で復元する。
internal class PlaybackResume(context: Context, private val player: Player) : Player.Listener {
    private val appContext = context.applicationContext
    private val preferences = context.getSharedPreferences("playback_resume", Context.MODE_PRIVATE)
    private val handler = Handler(Looper.getMainLooper())
    private val tick = object : Runnable {
        override fun run() {
            save()
            if (player.isPlaying) handler.postDelayed(this, 5_000)
        }
    }

    init {
        player.addListener(this)
    }

    override fun onEvents(player: Player, events: Player.Events) {
        if (events.contains(Player.EVENT_TIMELINE_CHANGED) ||
            events.contains(Player.EVENT_POSITION_DISCONTINUITY) ||
            events.contains(Player.EVENT_IS_PLAYING_CHANGED)
        ) {
            save()
            handler.removeCallbacks(tick)
            if (player.isPlaying) handler.postDelayed(tick, 5_000)
        }
    }

    private fun save() {
        val scope = player.currentMediaItem?.mediaMetadata?.extras?.getString(HISTORY_SCOPE)
            ?.takeIf(String::isNotBlank) ?: return
        // 端末の曲を聴いていても、今の接続先のキューとして残す（次の起動で読むのは接続先の分だけ）
        val connection = ConnectionSettings.baseUrl(appContext).ifBlank { DEVICE_MUSIC_SCOPE }
        if (scope != DEVICE_MUSIC_SCOPE && scope != connection) return
        val index = player.currentMediaItemIndex
        if (index !in 0 until player.mediaItemCount) return
        val ids = List(player.mediaItemCount) { player.getMediaItemAt(it).mediaId }
        val snapshot = ResumeQueue(ids, index, player.currentPosition.coerceAtLeast(0L))
        preferences.edit().putString(connection, snapshot.encode()).apply()
    }

    fun release() {
        save()
        handler.removeCallbacks(tick)
        player.removeListener(this)
    }

    companion object {
        fun read(context: Context, baseUrl: String): ResumeQueue? {
            val preferences = context.getSharedPreferences("playback_resume", Context.MODE_PRIVATE)
            val saved = preferences.getString(baseUrl, null) ?: return null
            return ResumeQueue.decode(saved)
        }
    }
}
