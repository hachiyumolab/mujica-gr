package jp.mujica.gr

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

// 画面の行き先と、戻るの履歴のテスト（実行: gradle testDebugUnitTest）
class NavigationTest {

    @Test
    fun startsAtTheLibraryWithEveryTabAtItsRoot() {
        val state = NavState.initial()
        assertEquals(Tab.LIBRARY, state.tab)
        assertEquals(Screen.LibraryHome, state.current)
        assertTrue(state.atRoot)
        assertEquals(listOf(Screen.Playlists), state.stacks[Tab.PLAYLISTS])
        assertEquals(listOf(Screen.Search), state.stacks[Tab.SEARCH])
    }

    @Test
    fun pushGoesDeeperAndTheSameScreenIsNotPushedTwice() {
        var state = Nav.push(NavState.initial(), Screen.Albums)
        state = Nav.push(state, Screen.AlbumDetail("A\u0000X"))
        assertEquals(Screen.AlbumDetail("A\u0000X"), state.current)
        assertFalse(state.atRoot)
        assertSame(state, Nav.push(state, Screen.AlbumDetail("A\u0000X")))
    }

    @Test
    fun eachTabKeepsItsOwnHistory() {
        var state = Nav.push(NavState.initial(), Screen.Albums)
        state = Nav.select(state, Tab.PLAYLISTS)
        state = Nav.push(state, Screen.PlaylistDetail("p1"))
        state = Nav.select(state, Tab.LIBRARY)
        // ライブラリに戻ると、前に見ていたアルバムの一覧のまま
        assertEquals(Screen.Albums, state.current)
        state = Nav.select(state, Tab.PLAYLISTS)
        assertEquals(Screen.PlaylistDetail("p1"), state.current)
    }

    @Test
    fun selectingTheCurrentTabAgainReturnsToItsRoot() {
        var state = Nav.push(Nav.push(NavState.initial(), Screen.Artists), Screen.ArtistDetail("A"))
        state = Nav.select(state, Tab.LIBRARY)
        assertEquals(Screen.LibraryHome, state.current)
        assertTrue(state.atRoot)
    }

    @Test
    fun backPopsWithinTheTabThenGoesToTheLibraryThenExits() {
        var state: NavState? = Nav.push(Nav.select(NavState.initial(), Tab.SEARCH), Screen.ArtistDetail("A"))
        state = Nav.back(state!!)
        assertEquals(Screen.Search, state!!.current)
        // 検索の一番上で戻ると、ライブラリへ
        state = Nav.back(state)
        assertEquals(Tab.LIBRARY, state!!.tab)
        assertEquals(Screen.LibraryHome, state.current)
        // ライブラリの一番上で戻ると、アプリを閉じてよい（null）
        assertNull(Nav.back(state))
    }

    @Test
    fun openSwitchesTheTabAndPushes() {
        val state = Nav.open(Nav.select(NavState.initial(), Tab.SEARCH), Tab.LIBRARY, Screen.AlbumDetail("A\u0000X", "t1"))
        assertEquals(Tab.LIBRARY, state.tab)
        assertEquals(Screen.AlbumDetail("A\u0000X", "t1"), state.current)
        assertEquals(listOf(Screen.LibraryHome, Screen.AlbumDetail("A\u0000X", "t1")), state.stacks[Tab.LIBRARY])
    }

    @Test
    fun removingAScreenDropsItFromEveryHistoryButKeepsTheRoots() {
        var state = Nav.push(Nav.select(NavState.initial(), Tab.PLAYLISTS), Screen.PlaylistDetail("p1"))
        state = Nav.remove(state, Screen.PlaylistDetail("p1"))
        assertEquals(Screen.Playlists, state.current)
        assertEquals(listOf(Screen.Playlists), state.stacks[Tab.PLAYLISTS])
    }
}
