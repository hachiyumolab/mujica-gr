package com.hachiyumolab.mujica

import org.junit.Assert.assertEquals
import org.junit.Test

// 再生画面のダブルタップのテスト
class DoubleTapSeekTest {

    @Test
    fun leftSideGoesBackRightSideGoesForwardAndTheMiddleDoesNothing() {
        assertEquals(-1, tapSide(10f, 400f))
        assertEquals(-1, tapSide(160f, 400f))
        assertEquals(0, tapSide(200f, 400f))
        assertEquals(1, tapSide(240f, 400f))
        assertEquals(1, tapSide(390f, 400f))
    }

    @Test
    fun theEffectFadesInAndOut() {
        assertEquals(0f, skipAlpha(0f), 0.001f)
        assertEquals(1f, skipAlpha(0.5f), 0.001f)
        assertEquals(0f, skipAlpha(1f), 0.001f)
    }

    @Test
    fun skippingStaysInsideTheTrack() {
        assertEquals(30_000L, skipTarget(20_000L, 200_000L, 1))
        assertEquals(0L, skipTarget(4_000L, 200_000L, -1))
        assertEquals(200_000L, skipTarget(195_000L, 200_000L, 1))
        assertEquals(15_000L, skipTarget(5_000L, -1L, 1))
    }
}
