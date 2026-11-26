package jp.mujica.gr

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

    @Test
    fun moveTakesOneTrackAndShiftsTheOnesInBetween() {
        assertEquals(listOf("b", "c", "a", "d"), PlaylistOrder.move(listOf("a", "b", "c", "d"), 0, 2))
        assertEquals(listOf("d", "a", "b", "c"), PlaylistOrder.move(listOf("a", "b", "c", "d"), 3, 0))
    }

    @Test
    fun moveOutOfRangeOrToTheSamePlaceChangesNothing() {
        val ids = listOf("a", "b")
        assertEquals(ids, PlaylistOrder.move(ids, 0, 0))
        assertEquals(ids, PlaylistOrder.move(ids, 0, 5))
        assertEquals(ids, PlaylistOrder.move(ids, -1, 1))
    }

    @Test
    fun moveShownKeepsTracksThatAreNotShownWhereTheyWere() {
        // x は画面に出ていない曲（Mujica に無い曲など）。x の位置はそのまま、出ている曲だけが並び替わる
        val all = listOf("a", "x", "b", "c")
        val shown = listOf("a", "b", "c")
        assertEquals(listOf("c", "x", "a", "b"), PlaylistOrder.moveShown(all, shown, 2, 0))
        assertEquals(all, PlaylistOrder.moveShown(all, shown, 1, 1))
    }

    @Test
    fun applyShownOrderPutsTheShownTracksInTheNewOrderAroundTheHiddenOnes() {
        val all = listOf("a", "x", "b", "c")
        assertEquals(listOf("b", "x", "c", "a"), PlaylistOrder.applyShownOrder(all, listOf("b", "c", "a")))
        // 曲の組が合わないとき（途中でプレイリストが変わったなど）は、何も変えない
        assertEquals(all, PlaylistOrder.applyShownOrder(all, listOf("b", "z")))
    }
}
