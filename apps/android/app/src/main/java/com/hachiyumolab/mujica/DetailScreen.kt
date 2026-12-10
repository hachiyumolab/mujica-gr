package com.hachiyumolab.mujica

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

// アルバム・アーティスト・ジャンル・プレイリスト・印の中身。見出しと曲の一覧は、同じ形で見せる
@Composable
internal fun DetailScreen(model: AppModel, screen: Screen, modifier: Modifier = Modifier) {
    when (screen) {
        is Screen.AlbumPage -> {
            val album = model.albums.firstOrNull { it.key == screen.key }
            if (album == null) Gone(model, modifier) else Collection(
                model, screen, "アルバム", album.title, album.artist, album.tracks, modifier,
                art = { Cover(Covers.of(model.baseUrl, album.cover, 480), it, corner = 10.dp) },
                numbered = true,
            )
        }
        is Screen.ArtistPage -> {
            val group = model.artists.firstOrNull { it.name == screen.name }
            if (group == null) Gone(model, modifier) else Collection(
                model, screen, "アーティスト", group.name, null, group.tracks, modifier,
                art = { Cover(Covers.of(model.baseUrl, group.cover, 480), it, corner = 56.dp) },
                subtitleOf = { it.album?.takeIf(String::isNotBlank) ?: it.displayArtist },
            )
        }
        is Screen.GenrePage -> {
            val group = model.genres.firstOrNull { it.name == screen.name }
            if (group == null) Gone(model, modifier) else Collection(
                model, screen, "ジャンル", group.name, null, group.tracks, modifier,
                art = { Cover(Covers.of(model.baseUrl, group.cover, 480), it, corner = 10.dp) },
            )
        }
        is Screen.MarkPage -> {
            model.marks.revision
            val tracks = model.marked(screen.kind)
            val favorite = screen.kind == TrackMark.FAVORITE
            Collection(
                model, screen, "プレイリスト", if (favorite) "お気に入り" else "スター付き", null, tracks, modifier,
                art = { MarkArt(screen.kind, it) },
                empty = if (favorite) "曲の「⋯」から、お気に入りに追加できます。" else "曲の「⋯」から、スターを付けられます。",
            )
        }
        is Screen.PlaylistPage -> PlaylistDetail(model, screen, modifier)
        else -> Unit
    }
}

@Composable
private fun Gone(model: AppModel, modifier: Modifier) {
    Column(modifier.fillMaxSize()) {
        ScreenHeader("", onBack = { model.back() })
        if (model.loading) LibraryPlaceholder(model) else EmptyState("見つかりません", "移動または削除された可能性があります。")
    }
}

@Composable
private fun PlaylistDetail(model: AppModel, screen: Screen.PlaylistPage, modifier: Modifier) {
    val playlist = model.playlists.firstOrNull { it.id == screen.id }
    if (playlist == null) {
        Gone(model, modifier)
        return
    }
    var renaming by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    if (renaming) {
        NameDialog("名前を変更", playlist.name, "保存", { renaming = false }) { model.renamePlaylist(playlist.id, it); renaming = false }
    }
    if (deleting) {
        ConfirmDialog("プレイリストを削除しますか？", "「${playlist.name}」を削除します。曲はライブラリに残ります。", "削除", danger = true, { deleting = false }) {
            model.deletePlaylist(playlist)
        }
    }
    val tracks = playlist.trackIds.mapNotNull { model.byId[it] }
    val missing = playlist.trackIds.size - tracks.size
    val cover = coverTrack(tracks)
    Collection(
        model, screen, "プレイリスト", playlist.name, null, tracks, modifier,
        art = { Cover(Covers.of(model.baseUrl, cover, 480), it, corner = 10.dp, placeholder = MujicaIcons.Queue) },
        empty = "曲の「⋯」から、プレイリストに追加できます。",
        note = if (missing > 0 && !model.loading) "ライブラリにない $missing 曲は表示していません" else null,
        menu = listOf(
            MenuEntry("名前を変更") { renaming = true },
            MenuEntry("削除", danger = true) { deleting = true },
        ),
        rowMenu = { index, track ->
            val previous = tracks.getOrNull(index - 1)
            val next = tracks.getOrNull(index + 1)
            listOf(
                MenuEntry("上に移動", enabled = previous != null) { previous?.let { model.moveInPlaylist(playlist.id, track.id, it.id) } },
                MenuEntry("下に移動", enabled = next != null) { next?.let { model.moveInPlaylist(playlist.id, track.id, it.id) } },
                MenuEntry("プレイリストから削除") { model.removeFromPlaylist(playlist.id, track.id) },
            )
        },
    )
}

@Composable
private fun Collection(
    model: AppModel,
    screen: Screen,
    kind: String,
    title: String,
    owner: String?,
    tracks: List<Track>,
    modifier: Modifier,
    art: @Composable (Modifier) -> Unit,
    numbered: Boolean = false,
    empty: String = "曲がありません",
    note: String? = null,
    menu: List<MenuEntry> = emptyList(),
    rowMenu: (Int, Track) -> List<MenuEntry> = { _, _ -> emptyList() },
    subtitleOf: ((Track) -> String)? = null,
) {
    val actions = LocalActions.current
    val summary = listOfNotNull(owner, "${tracks.size} 曲", if (tracks.isEmpty()) null else totalTime(tracks)).joinToString(" ・ ")
    val discs = if (numbered) tracks.map { it.discNumber ?: 1 }.distinct() else emptyList()
    Column(modifier.fillMaxSize()) {
        Row(Modifier.padding(start = 4.dp, top = 4.dp)) {
            IconButton(onClick = { model.back() }) { Icon(MujicaIcons.Back, "戻る") }
        }
        LazyColumn(Modifier.weight(1f), state = model.listState(screen), contentPadding = PaddingValues(bottom = 24.dp)) {
            item {
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                    art(Modifier.size(112.dp))
                    Spacer(Modifier.width(16.dp))
                    Column(Modifier.weight(1f)) {
                        Text(kind, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        Text(title, style = MaterialTheme.typography.titleLarge, maxLines = 3, overflow = TextOverflow.Ellipsis)
                        Text(summary, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
                Row(
                    Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp, top = 12.dp, bottom = 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Button(onClick = { actions.play(tracks, 0) }, enabled = tracks.isNotEmpty()) { IconLabel(MujicaIcons.Play, "再生") }
                    OutlinedButton(onClick = { actions.play(tracks, 0, shuffle = true) }, enabled = tracks.isNotEmpty()) {
                        IconLabel(MujicaIcons.Shuffle, "シャッフル")
                    }
                    Spacer(Modifier.weight(1f))
                    if (tracks.isNotEmpty() || menu.isNotEmpty()) {
                        OverflowButton("${kind}の操作") { collectionMenu(actions, tracks) + menu }
                    }
                }
                note?.let {
                    Text(it, Modifier.padding(horizontal = 16.dp, vertical = 4.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                if (tracks.isEmpty() && note == null) EmptyState("まだ曲がありません", empty)
            }
            itemsIndexed(tracks, key = { _, track -> track.id }) { index, track ->
                val disc = track.discNumber ?: 1
                if (discs.size > 1 && (index == 0 || (tracks[index - 1].discNumber ?: 1) != disc)) {
                    SectionTitle("ディスク $disc")
                }
                TrackRow(
                    track,
                    onClick = { actions.play(tracks, index) },
                    showNumber = numbered,
                    number = track.trackNumber,
                    subtitle = subtitleOf?.invoke(track),
                    extra = rowMenu(index, track),
                )
            }
            if (tracks.isNotEmpty()) {
                item {
                    Text(
                        "${tracks.size} 曲 ・ ${totalTime(tracks)}",
                        Modifier.fillMaxWidth().padding(top = 20.dp),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        textAlign = TextAlign.Center,
                    )
                }
            }
        }
    }
}

// 一覧の全部の曲に対する操作
private fun collectionMenu(actions: Actions, tracks: List<Track>): List<MenuEntry> {
    if (tracks.isEmpty()) return emptyList()
    val model = actions.model
    val server = model.baseUrl.isNotBlank()
    val remote = tracks.filter { it.deviceUri == null }
    val unsaved = remote.count { it.id !in model.savedIds && !it.sourceMissing }
    val kept = remote.filter { it.id in model.savedIds }
    return buildList {
        add(MenuEntry("次に再生") { actions.addToQueue(tracks, next = true) })
        add(MenuEntry("キューの最後に追加") { actions.addToQueue(tracks, next = false) })
        if (server && remote.isNotEmpty()) add(MenuEntry("プレイリストに追加") { actions.pickPlaylist(remote) })
        if (server && unsaved > 0) add(MenuEntry("端末に保存（$unsaved 曲）") { model.save(remote) })
        if (kept.isNotEmpty()) add(MenuEntry("ダウンロードを削除（${kept.size} 曲）") { model.removeSaved(kept) })
    }
}
