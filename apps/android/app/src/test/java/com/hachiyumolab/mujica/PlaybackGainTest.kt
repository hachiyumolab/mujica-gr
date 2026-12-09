package com.hachiyumolab.mujica

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PlaybackGainTest {
    @Test
    fun loudAudioApproachesTheTargetAndOffRestoresUnityGain() {
        val gain = PlaybackGain()
        // RMS 0.4 の音を目標 RMS 0.1 にそろえる。
        repeat(40) { gain.advance(0.16, 0.1, true) }
        assertEquals(0.25, gain.advance(0.16, 0.1, true), 0.001)
        assertEquals(1.0, gain.advance(0.16, 0.1, false), 0.0)
    }

    @Test
    fun silenceAfterLoudPlaybackDoesNotRaiseTheGain() {
        val gain = PlaybackGain()
        repeat(40) { gain.advance(0.16, 0.1, true) }
        repeat(100) { gain.advance(0.0, 0.1, true) }
        assertEquals(0.25, gain.advance(0.0, 0.1, true), 0.001)
    }

    @Test
    fun quietAudioHasABoostLimitAndPeaksKeepHeadroom() {
        val gain = PlaybackGain()
        repeat(100) { gain.advance(0.0001, 0.1, true) }
        val quietGain = gain.advance(0.0001, 0.1, true)
        assertTrue(quietGain in 1.99..2.0)
        val peak = 30_000
        val actualGain = PlaybackGain.peakLimitedGain(quietGain, peak)
        assertEquals(PlaybackGain.HEADROOM_AMPLITUDE, actualGain * peak / PlaybackGain.PCM_SCALE, 0.00001)
    }
}
