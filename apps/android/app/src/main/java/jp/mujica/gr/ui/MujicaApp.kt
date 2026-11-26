package jp.mujica.gr.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import jp.mujica.gr.Browse
import jp.mujica.gr.Nav
import jp.mujica.gr.NavState
import jp.mujica.gr.Names
import jp.mujica.gr.Playlist
import jp.mujica.gr.Screen
import jp.mujica.gr.Tab
import jp.mujica.gr.Track
import kotlinx.coroutines.launch

// 下のナビの名前とアイコン（並びは Tab の並び：ライブラリ → プレイリスト → 検索）
private fun tabLabel(tab: Tab): String = when (tab) {
    Tab.LIBRARY -> "ライブラリ"
    Tab.PLAYLISTS -> "プレイリスト"
    Tab.SEARCH -> "検索"
}

private fun tabIcon(tab: Tab) = when (tab) {
    Tab.LIBRARY -> AppIcons.Library
    Tab.PLAYLISTS -> AppIcons.Playlist
    Tab.SEARCH -> AppIcons.Search
}

// アプリの骨組み：本文 → ミニプレーヤー → 下のナビ（下から順に、親指の届く所に聴く操作を集める：M1）。
// 配置の根拠は docs/android-ux.md。画面の移動はタブごとの履歴（Navigation.kt）で行い、システムの「戻る」で一つ前へ
@Composable
fun MujicaApp() {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val snackbar = remember { SnackbarHostState() }
    // 操作の結果を、下に短く知らせる（新しい知らせが来たら前のものを消す：重ねると、どれが最新か分からないため）
    val notify: (String) -> Unit = remember {
        { message: String ->
            scope.launch {
                snackbar.currentSnackbarData?.dismiss()
                snackbar.showSnackbar(message)
            }
            Unit
        }
    }
    val library = remember { LibraryStore(context.applicationContext, scope, notify) }
    val player = rememberPlayerStore()
    var nav by remember { mutableStateOf(NavState.initial()) }
    var nowOpen by remember { mutableStateOf(false) }
    var sheet by remember { mutableStateOf<Pair<Track, Playlist?>?>(null) } // 曲の操作のシート
    var picker by remember { mutableStateOf<Track?>(null) } // プレイリストに追加のシート
    var newPlaylistFor by remember { mutableStateOf<Track?>(null) } // 新しいプレイリストを作って入れる曲
    val holder = rememberSaveableStateHolder() // 画面ごとのスクロール位置などを、戻ったときのために覚えておく

    // 開いたら、曲と端末に保存した曲を読む
    LaunchedEffect(Unit) {
        library.reload()
        library.refreshSaved()
    }

    // 再生の失敗は、ミニプレーヤーと再生画面に出す。ここでは知らせない（同じことを二重に出さない）

    val actions = remember {
        AppActions(
            open = { screen -> nav = Nav.push(nav, screen) },
            openInLibrary = { screen ->
                nowOpen = false
                nav = Nav.open(nav, Tab.LIBRARY, screen)
            },
            back = { Nav.back(nav)?.let { nav = it } },
            showTrackActions = { track, playlist -> sheet = track to playlist },
            notify = notify,
            play = { tracks, index ->
                val track = tracks.getOrNull(index)
                when {
                    track == null -> Unit
                    // Qi Drive にファイルが無い曲は流さず、そのことを知らせる
                    track.sourceMissing -> notify("Qi Drive にファイルが見つかりません：${Names.title(track)}")
                    else -> player.playList(library.toMediaItems(tracks), index)
                }
            },
            shuffle = { tracks -> player.playShuffled(library.toMediaItems(tracks)) },
        )
    }

    // システムの「戻る」：再生画面を閉じる → タブの中で一つ戻る → ライブラリの一番上へ → アプリを閉じる（M3）
    BackHandler(enabled = nowOpen || Nav.back(nav) != null) {
        if (nowOpen) nowOpen = false else Nav.back(nav)?.let { nav = it }
    }

    CompositionLocalProvider(
        LocalLibrary provides library,
        LocalPlayer provides player,
        LocalActions provides actions,
    ) {
        Box(modifier = Modifier.fillMaxSize()) {
            Scaffold(
                snackbarHost = { SnackbarHost(snackbar) },
                bottomBar = {
                    Column {
                        MiniPlayer(onOpen = { nowOpen = true })
                        NavigationBar {
                            Tab.entries.forEach { tab ->
                                NavigationBarItem(
                                    selected = nav.tab == tab,
                                    // 今のタブをもう一度押すと、そのタブの一番上へ（Spotify・YouTube Music と同じ）
                                    onClick = { nav = Nav.select(nav, tab) },
                                    icon = { Icon(tabIcon(tab), contentDescription = null) },
                                    label = { Text(tabLabel(tab)) },
                                )
                            }
                        }
                    }
                },
            ) { padding ->
                Box(modifier = Modifier.padding(padding).fillMaxSize()) {
                    val screen = nav.current
                    // 画面ごとに状態を分けて覚える（戻ったときに、前のスクロール位置から見せる）
                    holder.SaveableStateProvider(key = "${nav.tab}/${nav.stacks.getValue(nav.tab).size}/$screen") {
                        ScreenContent(screen)
                    }
                }
            }

            // 再生画面（ミニプレーヤーを押すと、下から全面に開く。閉じるのは下向きの矢印か「戻る」）
            AnimatedVisibility(
                visible = nowOpen,
                enter = slideInVertically(initialOffsetY = { it }),
                exit = slideOutVertically(targetOffsetY = { it }),
            ) {
                NowPlayingScreen(
                    onClose = { nowOpen = false },
                    onOpenAlbum = {
                        val now = player.now
                        if (now != null) {
                            // アルバムの見分けは、ライブラリの曲から作る（無ければ、再生中の曲の情報から）
                            val key = library.byId[now.id]?.let { Browse.albumKey(it) } ?: (now.albumArtist + "\u0000" + now.album)
                            actions.openInLibrary(Screen.AlbumDetail(key, now.id))
                        }
                    },
                    onOpenArtist = { name -> actions.openInLibrary(Screen.ArtistDetail(name)) },
                )
            }
        }

        // 曲の操作のシート（下から出る）
        sheet?.let { (track, playlist) ->
            TrackActionSheet(
                track = track,
                playlist = playlist,
                onAddToPlaylist = { picker = track },
                onDismiss = { sheet = null },
            )
        }
        // プレイリストに追加のシート
        picker?.let { track ->
            PlaylistPickerSheet(
                track = track,
                onNewPlaylist = { newPlaylistFor = track },
                onDismiss = { picker = null },
            )
        }
        // 新しいプレイリストを作って、その曲を入れる
        newPlaylistFor?.let { track ->
            NameDialog(
                title = "新しいプレイリスト",
                initial = "",
                confirmLabel = "作って追加",
                onConfirm = { name ->
                    newPlaylistFor = null
                    library.createPlaylist(name, listOf(track.id))
                },
                onDismiss = { newPlaylistFor = null },
            )
        }
    }
}

// 今の画面を出す
@Composable
private fun ScreenContent(screen: Screen) {
    when (screen) {
        Screen.LibraryHome -> LibraryHomeScreen()
        Screen.Artists -> ArtistsScreen()
        is Screen.ArtistDetail -> ArtistDetailScreen(screen.name)
        Screen.Albums -> AlbumsScreen()
        is Screen.AlbumDetail -> AlbumDetailScreen(screen.key, screen.revealId)
        Screen.Songs -> SongsScreen()
        Screen.Saved -> SavedScreen()
        Screen.Playlists -> PlaylistsScreen()
        is Screen.PlaylistDetail -> PlaylistDetailScreen(screen.id)
        Screen.Search -> SearchScreen()
        Screen.Settings -> SettingsScreen()
        Screen.Connection -> ConnectionScreen()
        Screen.Upload -> UploadScreen()
        Screen.Imports -> ImportsScreen()
        Screen.About -> AboutScreen()
    }
}
