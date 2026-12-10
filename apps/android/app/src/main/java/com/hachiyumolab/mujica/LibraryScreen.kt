package com.hachiyumolab.mujica

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

@Composable
internal fun LibraryScreen(model: AppModel, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxSize()) {
        ScreenHeader("ライブラリ") {
            if (model.baseUrl.isNotBlank()) {
                IconButton(onClick = { model.refresh() }, enabled = !model.loading) { Icon(MujicaIcons.Refresh, "再読み込み") }
            }
            IconButton(onClick = { model.open(Screen.Settings) }) { Icon(MujicaIcons.Settings, "設定") }
        }
        Chips(LibraryTab.entries, model.libraryTab, { it.label }, Modifier.padding(bottom = 8.dp)) { model.libraryTab = it }
        ConnectionNotice(model)
        val body = Modifier.weight(1f)
        val tab = model.libraryTab
        // 一覧の位置はタブごとに覚える
        val key = "${Screen.Library}:$tab"
        when {
            tab == LibraryTab.PLAYLISTS -> Playlists(model, key, body)
            tab == LibraryTab.DEVICE -> DeviceTracks(model, key, body)
            model.library.isEmpty() -> LibraryPlaceholder(model, body)
            tab == LibraryTab.ALBUMS -> LazyVerticalGrid(
                GridCells.Adaptive(150.dp),
                body,
                state = model.gridState(key),
                contentPadding = PaddingValues(12.dp),
                horizontalArrangement = Arrangement.spacedBy(4.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                items(model.albums, key = { it.key.toString() }) { album ->
                    Tile(album.title, album.artist, Covers.of(model.baseUrl, album.cover, 480), { model.open(Screen.AlbumPage(album.key)) })
                }
            }
            tab == LibraryTab.ARTISTS -> LazyColumn(body, state = model.listState(key)) {
                items(model.artists, key = { it.name }) { group ->
                    GroupRow(group.name, "${group.tracks.size} 曲", Covers.of(model.baseUrl, group.cover, 160), round = true) {
                        model.open(Screen.ArtistPage(group.name))
                    }
                }
            }
            tab == LibraryTab.GENRES -> LazyColumn(body, state = model.listState(key)) {
                items(model.genres, key = { it.name }) { group ->
                    GroupRow(group.name, "${group.tracks.size} 曲", Covers.of(model.baseUrl, group.cover, 160)) {
                        model.open(Screen.GenrePage(group.name))
                    }
                }
            }
            else -> Songs(model, model.library, key, body)
        }
    }
}

@Composable
private fun Songs(model: AppModel, tracks: List<Track>, key: String, modifier: Modifier) {
    val actions = LocalActions.current
    LazyColumn(modifier, state = model.listState(key)) {
        item {
            SectionTitle("${tracks.size} 曲") {
                TextButton(onClick = { actions.play(tracks, 0, shuffle = true) }) { IconLabel(MujicaIcons.Shuffle, "シャッフルして再生") }
            }
        }
        itemsIndexed(tracks, key = { _, track -> track.id }) { index, track ->
            TrackRow(track, onClick = { actions.play(tracks, index) })
        }
    }
}

@Composable
private fun Playlists(model: AppModel, key: String, modifier: Modifier) {
    var creating by remember { mutableStateOf(false) }
    var renaming by remember { mutableStateOf<Playlist?>(null) }
    var deleting by remember { mutableStateOf<Playlist?>(null) }
    if (creating) NameDialog("新しいプレイリスト", "", "作成", { creating = false }) { model.createPlaylist(it); creating = false }
    renaming?.let { target ->
        NameDialog("名前を変更", target.name, "保存", { renaming = null }) { model.renamePlaylist(target.id, it); renaming = null }
    }
    deleting?.let { target ->
        ConfirmDialog("プレイリストを削除しますか？", "「${target.name}」を削除します。曲はライブラリに残ります。", "削除", danger = true, { deleting = null }) {
            model.deletePlaylist(target)
        }
    }
    model.marks.revision // 印を変えたら、件数を数え直す
    LazyVerticalGrid(
        GridCells.Adaptive(150.dp),
        modifier,
        state = model.gridState(key),
        contentPadding = PaddingValues(12.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        items(TrackMark.entries, key = { it.name }) { kind ->
            val title = if (kind == TrackMark.FAVORITE) "お気に入り" else "スター付き"
            Tile(title, "${model.marked(kind).size} 曲", null, { model.open(Screen.MarkPage(kind)) }, art = { MarkArt(kind, it) })
        }
        if (model.baseUrl.isBlank()) {
            item(span = { GridItemSpan(maxLineSpan) }) {
                EmptyState("プレイリストはサーバーに接続すると使えます") {
                    OutlinedButton(onClick = { model.open(Screen.Settings) }) { Text("接続先を設定") }
                }
            }
            return@LazyVerticalGrid
        }
        item(span = { GridItemSpan(maxLineSpan) }) {
            Row(Modifier.fillMaxWidth().padding(start = 4.dp, top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("マイプレイリスト", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                TextButton(onClick = { creating = true }) { IconLabel(MujicaIcons.Add, "新規作成") }
            }
        }
        if (model.playlists.isEmpty()) {
            item(span = { GridItemSpan(maxLineSpan) }) { EmptyState("プレイリストがありません", icon = MujicaIcons.Queue) }
        }
        itemsIndexed(model.playlists, key = { _, item -> item.id }) { index, item ->
            val cover = coverTrack(item.trackIds.mapNotNull { model.byId[it] })
            Tile(
                item.name,
                "${item.trackIds.size} 曲",
                Covers.of(model.baseUrl, cover, 480),
                { model.open(Screen.PlaylistPage(item.id)) },
                placeholder = MujicaIcons.Queue,
                menu = {
                    val previous = model.playlists.getOrNull(index - 1)
                    val next = model.playlists.getOrNull(index + 1)
                    listOf(
                        MenuEntry("前に移動", enabled = previous != null && !model.movingPlaylist) {
                            previous?.let { model.movePlaylist(item.id, it.id) }
                        },
                        MenuEntry("後ろに移動", enabled = next != null && !model.movingPlaylist) {
                            next?.let { model.movePlaylist(item.id, it.id) }
                        },
                        MenuEntry("名前を変更") { renaming = item },
                        MenuEntry("削除", danger = true) { deleting = item },
                    )
                },
            )
        }
    }
}

@Composable
internal fun AddDeviceMusicButton(model: AppModel) {
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { model.addDeviceMusic(it) }
    Button(onClick = { picker.launch(arrayOf("audio/*")) }) { IconLabel(MujicaIcons.Add, "端末の曲を追加") }
}

// 端末にある曲：端末から追加した曲と、サーバーから保存した曲
@Composable
private fun DeviceTracks(model: AppModel, key: String, modifier: Modifier) {
    val actions = LocalActions.current
    val tracks = model.saved
    var confirmUpload by remember { mutableStateOf(false) }
    val local = tracks.filter { it.deviceUri != null }
    if (confirmUpload) {
        ConfirmDialog(
            "${local.size} 曲をサーバーにアップロードしますか？",
            "アップロードした曲は、ほかの端末でも再生できます。",
            "アップロード",
            onDismiss = { confirmUpload = false },
        ) { model.upload(local.map { android.net.Uri.parse(it.deviceUri) }) }
    }
    LazyColumn(modifier, state = model.listState(key)) {
        item {
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                AddDeviceMusicButton(model)
                if (model.baseUrl.isNotBlank() && local.isNotEmpty()) {
                    OutlinedButton(onClick = { confirmUpload = true }, enabled = model.uploadProgress == null) { Text("アップロード") }
                }
            }
        }
        if (tracks.isEmpty()) {
            item { EmptyState("端末の曲はありません", "端末の音声ファイルを追加するか、サーバーの曲を端末に保存すると、ここに並びます。") }
        } else {
            item { SectionTitle("${tracks.size} 曲") }
            itemsIndexed(tracks, key = { _, track -> track.id }) { index, track ->
                TrackRow(track, onClick = { actions.play(tracks, index) })
            }
        }
    }
}
