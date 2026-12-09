package com.hachiyumolab.mujica

import android.content.Context
import android.os.Handler
import android.os.SystemClock
import androidx.annotation.OptIn
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import kotlin.math.abs

// 固定長のクロスフェード。標準の再生キューと通知は主プレーヤーが管理する。
@OptIn(UnstableApi::class)
internal class PlaybackCrossfade(private val context: Context, private val main: ExoPlayer) : Player.Listener {
    private val handler = Handler(main.applicationLooper)
    private var enabled = false
    private var preview: Preview? = null
    private var phase: Phase = Phase.Preparing
    private var trackAttempt: Pair<Int, MediaItem>? = null
    private var expectedVolume: Float? = null
    private var originalVolume = 1f
    private var discontinuity: Discontinuity? = null

    private data class Preview(val fromIndex: Int, val nextIndex: Int, val next: MediaItem, val player: ExoPlayer)
    private data class Discontinuity(val next: Player.PositionInfo, val reason: Int)

    private sealed interface Phase {
        data object Preparing : Phase
        data class Mixing(val startedAt: Long, val endPosition: Long) : Phase
        data class Handoff(val startedAt: Long, val expectedPosition: Long, var readyAt: Long? = null, var ownSeek: Boolean = true) : Phase
    }

    private val tick = object : Runnable {
        override fun run() {
            update()
            if (enabled && (main.isPlaying || preview != null)) handler.postDelayed(this, 60)
        }
    }

    init {
        main.addListener(this)
    }

    fun setEnabled(value: Boolean) {
        if (enabled == value) return
        enabled = value
        trackAttempt = null
        if (!value) abort()
        schedule()
    }

    override fun onPositionDiscontinuity(oldPosition: Player.PositionInfo, newPosition: Player.PositionInfo, reason: Int) {
        discontinuity = Discontinuity(newPosition, reason)
    }

    override fun onEvents(player: Player, events: Player.Events) {
        if (events.contains(Player.EVENT_VOLUME_CHANGED)) {
            val written = expectedVolume
            if (written != null && abs(main.volume - written) > 0.001f) {
                // 別の操作で変わった音量を、処理前の値で上書きしない。
                expectedVolume = null
                abort()
            }
        }
        val jump = if (events.contains(Player.EVENT_POSITION_DISCONTINUITY)) discontinuity else null
        if (jump != null) discontinuity = null
        if (!enabled) return

        if (events.contains(Player.EVENT_REPEAT_MODE_CHANGED) ||
            events.contains(Player.EVENT_SHUFFLE_MODE_ENABLED_CHANGED) ||
            events.contains(Player.EVENT_PLAYBACK_PARAMETERS_CHANGED) ||
            events.contains(Player.EVENT_TIMELINE_CHANGED)
        ) {
            abort()
            trackAttempt = null
        }
        if (jump != null) {
            val deck = preview
            val state = phase
            when {
                state is Phase.Handoff && state.ownSeek && deck != null &&
                    jump.reason == Player.DISCONTINUITY_REASON_SEEK &&
                    jump.next.mediaItemIndex == deck.nextIndex &&
                    abs(jump.next.positionMs - state.expectedPosition) <= 100 -> state.ownSeek = false
                state is Phase.Mixing && deck != null &&
                    jump.reason == Player.DISCONTINUITY_REASON_AUTO_TRANSITION &&
                    jump.next.mediaItemIndex == deck.nextIndex && main.currentMediaItem == deck.next -> beginHandoff(deck)
                else -> {
                    abort()
                    if (events.contains(Player.EVENT_MEDIA_ITEM_TRANSITION)) trackAttempt = null
                }
            }
        }
        if (!canContinue()) abort()
        if (jump != null || events.contains(Player.EVENT_IS_PLAYING_CHANGED) ||
            events.contains(Player.EVENT_MEDIA_ITEM_TRANSITION)
        ) schedule()
    }

    private fun schedule() {
        handler.removeCallbacks(tick)
        if (enabled && (main.isPlaying || preview != null)) handler.post(tick)
    }

    private fun canContinue(): Boolean =
        main.playWhenReady && main.playbackParameters.speed == 1f && main.playbackSuppressionReason == Player.PLAYBACK_SUPPRESSION_REASON_NONE &&
            main.playbackState != Player.STATE_IDLE && main.playbackState != Player.STATE_ENDED &&
            main.playerError == null && (main.isPlaying || phase is Phase.Handoff)

    private fun update() {
        if (!enabled || !canContinue()) {
            abort()
            return
        }
        val deck = preview
        if (deck == null) {
            prefetch()
            return
        }
        if (deck.player.playerError != null || deck.player.playbackState == Player.STATE_ENDED) {
            abort()
            return
        }
        when (val state = phase) {
            Phase.Preparing -> {
                if (main.currentMediaItemIndex != deck.fromIndex) {
                    abort()
                    return
                }
                val remaining = main.duration - main.currentPosition
                val nothingToOverlap = deck.player.duration in 1..6_000
                if (remaining < 4_500 || nothingToOverlap) {
                    abort()
                } else if (remaining <= OVERLAP_MS && deck.player.playbackState == Player.STATE_READY) {
                    originalVolume = main.volume
                    phase = Phase.Mixing(SystemClock.elapsedRealtime(), main.duration)
                    deck.player.play()
                }
            }
            is Phase.Mixing -> {
                if (!deck.player.isPlaying) {
                    if (SystemClock.elapsedRealtime() - state.startedAt > 300) abort()
                    return
                }
                val fraction = mixFraction(state.endPosition - main.currentPosition)
                // 線形の補間なので両方が大きくても元の音量を超えない。
                writeMainVolume(originalVolume * (1f - fraction))
                deck.player.volume = originalVolume * fraction
            }
            is Phase.Handoff -> updateHandoff(deck, state)
        }
    }

    private fun prefetch() {
        val current = main.currentMediaItem ?: return
        val index = main.currentMediaItemIndex
        val nextIndex = main.nextMediaItemIndex
        if (trackAttempt == (index to current) || main.duration < 10_000 || main.duration - main.currentPosition !in 4_500..12_000 ||
            !main.isCurrentMediaItemSeekable || nextIndex !in 0 until main.mediaItemCount || index == nextIndex
        ) return
        val next = main.getMediaItemAt(nextIndex)
        val scope = current.mediaMetadata.extras?.getString(HISTORY_SCOPE)
        if (scope.isNullOrBlank() || scope != next.mediaMetadata.extras?.getString(HISTORY_SCOPE)) return
        trackAttempt = index to current
        try {
            val player = ExoPlayer.Builder(context, PlaybackRenderers(context, publishMeter = false))
                .setAudioAttributes(main.audioAttributes, false)
                .setHandleAudioBecomingNoisy(true)
                .build()
            preview = Preview(index, nextIndex, next, player)
            player.volume = 0f
            player.setMediaItem(next)
            player.prepare()
        } catch (_: Exception) {
            // 副音源を準備できない端末・音源では通常の曲送りに戻す。
            abort()
        }
    }

    private fun beginHandoff(deck: Preview) {
        if (!deck.player.isPlaying || !main.playWhenReady || main.currentMediaItemIndex != deck.nextIndex) {
            abort()
            return
        }
        val position = deck.player.currentPosition
        if (position !in 1..OVERLAP_MS + 1_000) {
            abort()
            return
        }
        phase = Phase.Handoff(SystemClock.elapsedRealtime(), position)
        writeMainVolume(0f)
        deck.player.volume = originalVolume
        main.seekTo(deck.nextIndex, position)
    }

    private fun updateHandoff(deck: Preview, state: Phase.Handoff) {
        val now = SystemClock.elapsedRealtime()
        if (!deck.player.isPlaying || now - state.startedAt > 1_000 || main.currentMediaItemIndex != deck.nextIndex) {
            abort()
            return
        }
        if (main.isPlaying && !state.ownSeek) {
            val readyAt = state.readyAt ?: now.also { state.readyAt = it }
            val fraction = ((now - readyAt) / 120f).coerceIn(0f, 1f)
            if (fraction >= 1f) abort() else {
                writeMainVolume(originalVolume * fraction)
                deck.player.volume = originalVolume * (1f - fraction)
            }
        }
    }

    private fun writeMainVolume(value: Float) {
        expectedVolume = value
        main.volume = value
    }

    private fun abort() {
        val deck = preview
        preview = null
        phase = Phase.Preparing
        deck?.player?.volume = 0f
        deck?.player?.release()
        if (expectedVolume != null) {
            expectedVolume = null
            main.volume = originalVolume
        }
    }

    fun release() {
        enabled = false
        handler.removeCallbacks(tick)
        main.removeListener(this)
        abort()
    }

    companion object {
        internal const val OVERLAP_MS = 5_000L

        internal fun mixFraction(remainingMs: Long): Float =
            (1f - remainingMs.toFloat() / OVERLAP_MS).coerceIn(0f, 1f)
    }
}
