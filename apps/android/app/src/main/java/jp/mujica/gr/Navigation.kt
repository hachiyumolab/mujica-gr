package jp.mujica.gr

// 画面の行き先と、戻るの履歴。通信も Android の部品も使わないので、そのままテストできる（NavigationTest）。
// 下のナビ（タブ）ごとに履歴を持つ（Material の決まり：タブを切り替えて戻ってきたとき、前に見ていた画面のまま）。
// 根拠は docs/android-ux.md の M3（戻るの一貫性）。

// 下のナビ。並びは ライブラリ → プレイリスト → 検索（最初の画面を左端に。検索は右手の親指に近い右端）
enum class Tab { LIBRARY, PLAYLISTS, SEARCH }

// 本文に出す画面
sealed interface Screen {
    data object LibraryHome : Screen // ライブラリ（区分の一覧と最近追加した項目）
    data object Artists : Screen
    data class ArtistDetail(val name: String) : Screen
    data object Albums : Screen
    data class AlbumDetail(val key: String, val revealId: String? = null) : Screen // revealId の曲の行を見せる
    data object Songs : Screen
    data object Saved : Screen // 端末に保存した曲
    data object Playlists : Screen
    data class PlaylistDetail(val id: String) : Screen
    data object Search : Screen
    data object Settings : Screen
    data object Connection : Screen // 設定 → 接続
    data object Upload : Screen // 設定 → 端末から送る
    data object Imports : Screen // 設定 → 取り込み状況
    data object About : Screen // 設定 → このアプリについて
}

// 今の状態：選んでいるタブと、タブごとの履歴（最後が今の画面）
data class NavState(val tab: Tab, val stacks: Map<Tab, List<Screen>>) {
    val current: Screen get() = stacks.getValue(tab).last()

    // 今のタブの一番上の画面か（設定の歯車は、ここにだけ出す）
    val atRoot: Boolean get() = stacks.getValue(tab).size == 1

    companion object {
        fun initial(): NavState = NavState(Tab.LIBRARY, Tab.entries.associateWith { listOf(Nav.rootOf(it)) })
    }
}

object Nav {
    // タブの一番上の画面
    fun rootOf(tab: Tab): Screen = when (tab) {
        Tab.LIBRARY -> Screen.LibraryHome
        Tab.PLAYLISTS -> Screen.Playlists
        Tab.SEARCH -> Screen.Search
    }

    // 今のタブで、新しい画面へ進む。今と同じ画面なら何もしない
    fun push(state: NavState, screen: Screen): NavState {
        if (state.current == screen) return state
        val stack = state.stacks.getValue(state.tab)
        return state.copy(stacks = state.stacks + (state.tab to stack + screen))
    }

    // 別のタブに切り替えて、その上に画面を積む（再生画面からアルバムへ移るときなど）
    fun open(state: NavState, tab: Tab, screen: Screen): NavState = push(state.copy(tab = tab), screen)

    // 戻る。今のタブの中で一つ戻る。タブの一番上なら、最初のタブ（ライブラリ）へ。
    // ライブラリの一番上で戻ったら null（アプリを閉じてよい）
    fun back(state: NavState): NavState? {
        val stack = state.stacks.getValue(state.tab)
        if (stack.size > 1) return state.copy(stacks = state.stacks + (state.tab to stack.dropLast(1)))
        if (state.tab != Tab.LIBRARY) return state.copy(tab = Tab.LIBRARY)
        return null
    }

    // タブを選ぶ。今のタブをもう一度押したら、そのタブの一番上へ戻る（Spotify・YouTube Music と同じ）
    fun select(state: NavState, tab: Tab): NavState {
        if (tab != state.tab) return state.copy(tab = tab)
        return state.copy(stacks = state.stacks + (tab to listOf(rootOf(tab))))
    }

    // 消えた画面（削除したプレイリストなど）を、すべての履歴から取り除く。タブの一番上は残す
    fun remove(state: NavState, screen: Screen): NavState =
        state.copy(stacks = state.stacks.mapValues { (tab, stack) -> stack.filter { it != screen }.ifEmpty { listOf(rootOf(tab)) } })
}
