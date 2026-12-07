package com.hachiyumolab.mujica

import org.junit.Assert.assertEquals
import org.junit.Test

// プレイリストの並べ替え（入れ替え）のテスト（実行: ./gradlew testDebugUnitTest）
class PlaylistOrderTest {

    @Test
    fun swapExchangesTheTwoTracksAndKeepsTheRest() {
        assertEquals(listOf("c", "b", "a", "d"), PlaylistOrder.swap(listOf("a", "b", "c", "d"), "a", "c"))
    }

    @Test
    fun swapOfNeighboursMovesOneStep() {
        assertEquals(listOf("b", "a", "c"), PlaylistOrder.swap(listOf("a", "b", "c"), "a", "b"))
    }

    @Test
    fun swapWithAMissingIdOrTheSameIdChangesNothing() {
        val ids = listOf("a", "b")
        assertEquals(ids, PlaylistOrder.swap(ids, "a", "zzz"))
        assertEquals(ids, PlaylistOrder.swap(ids, "a", "a"))
    }
}
