package jp.mujica.gr.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import jp.mujica.gr.Browse
import jp.mujica.gr.Names
import jp.mujica.gr.Playlist
import jp.mujica.gr.PlaylistOrder
import jp.mujica.gr.Screen
import jp.mujica.gr.Track

// ===== プレイリストの一覧 =====
// 一番上に「新しいプレイリスト」（作る操作と、作られたものが並ぶ場所を近くに：P5。Spotify も一覧の上）。
// 並びは作った順（位置で覚えられる）
@Composable
fun PlaylistsScreen() {
    val library = LocalLibrary.current
    val actions = LocalActions.current
    var creating by remember { mutableStateOf(false) }

    LazyColumn(modifier = Modifier.fillMaxSize(), state = rememberLazyListState()) {
        item { ScreenTopBar(title = "プレイリスト") { SettingsAction() } }
        if (library.baseUrl.isBlank() || (library.error != null && library.playlists.isEmpty())) {
            item { LibraryGate() }
            return@LazyColumn
        }
        item {
            Row(
                modifier = Modifier.fillMaxWidth().height(72.dp).clickable { creating = true }.padding(horizontal = 16.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(
                    AppIcons.Plus,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.primary,
                    modifier = Modifier
                        .size(56.dp)
                        .background(MaterialTheme.colorScheme.primaryContainer, RoundedCornerShape(12.dp))
                        .padding(16.dp),
                )
                Spacer(Modifier.width(16.dp))
                Text("新しいプレイリスト", style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium)
            }
        }
        if (library.playlists.isEmpty()) {
            item {
                EmptyState(
                    icon = AppIcons.Playlist,
                    title = "まだプレイリストはありません",
                    body = "「新しいプレイリスト」で作るか、曲の「⋮」の「プレイリストに追加」から作れます。",
                )
            }
        }
        items(library.playlists, key = { it.id }) { playlist ->
            PlaylistRow(playlist) { actions.open(Screen.PlaylistDetail(playlist.id)) }
        }
    }

    if (creating) {
        NameDialog(
            title = "新しいプレイリスト",
            initial = "",
            confirmLabel = "作成",
            onConfirm = { name ->
                creating = false
                // 作った直後に、そのプレイリストを開く
                library.createPlaylist(name) { created -> actions.open(Screen.PlaylistDetail(created.id)) }
            },
            onDismiss = { creating = false },
        )
    }
}

@Composable
private fun PlaylistRow(playlist: Playlist, onClick: () -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth().height(72.dp).clickable(onClick = onClick).padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PlaylistArt(Modifier.size(56.dp))
        Column(modifier = Modifier.weight(1f).padding(horizontal = 16.dp)) {
            Text(playlist.name, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text("${playlist.trackIds.size} 曲", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Icon(AppIcons.ChevronRight, contentDescription = null, tint = MaterialTheme.colorScheme.outline)
    }
}

// ===== 1 つのプレイリスト =====
// 見出し（ブランドの色の印・名前・曲数）→ 再生・シャッフル・…（並べ替え・名前を変更・削除）→ 曲（並び順）。
// 並べ替えは「…」→「並べ替え」で、行の右端のつまみ（≡）をつかんで動かす（Spotify の「編集」と同じ）。
// つまみだけを動かす所にすると、一覧のスクロールと取り違えない
@Composable
fun PlaylistDetailScreen(id: String) {
    val library = LocalLibrary.current
    val actions = LocalActions.current
    val playlist = library.playlists.firstOrNull { it.id == id }
    var editing by rememberSaveable { mutableStateOf(false) }
    var renaming by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }

    if (playlist == null) {
        Column(modifier = Modifier.fillMaxSize()) {
            ScreenTopBar(title = "", onBack = actions.back)
            EmptyState(
                icon = AppIcons.Playlist,
                title = if (library.loading) "読み込んでいます…" else "このプレイリストは見つかりません",
                body = if (library.loading) "" else "削除した可能性があります。",
            )
        }
        return
    }

    // 画面に出す曲（Mujica に無い曲は省く。省いた曲の位置は、並べ替えても変えない）
    val shown = remember(playlist, library.byId) { playlist.trackIds.mapNotNull { library.byId[it] } }
    val missing = playlist.trackIds.size - shown.size
    // 並べ替え中の並び。つまみを動かしているあいだは画面の中だけで並べ替え、指を離したら保存する
    var order by remember(shown) { mutableStateOf(shown) }
    var draggingId by remember { mutableStateOf<String?>(null) }
    var dragOffset by remember { mutableFloatStateOf(0f) }
    val rowHeight = with(LocalDensity.current) { 64.dp.toPx() }

    // 指を離したら、新しい並びを保存する（並びが変わったときだけ）
    fun saveOrder() {
        val ids = PlaylistOrder.applyShownOrder(playlist.trackIds, order.map { it.id })
        if (ids != playlist.trackIds) library.setPlaylistTracks(playlist, ids, null)
    }

    val menu = listOf(
        MenuAction("並べ替え") { editing = true },
        MenuAction("名前を変更") { renaming = true },
        MenuAction("プレイリストを削除", danger = true) { deleting = true },
    )

    LazyColumn(modifier = Modifier.fillMaxSize(), state = rememberLazyListState()) {
        item {
            ScreenTopBar(title = if (editing) "並べ替え" else "", onBack = actions.back) {
                if (editing) TextButton(onClick = { editing = false }) { Text("完了") }
            }
        }
        if (!editing) {
            item {
                PageHeader(
                    kind = "プレイリスト",
                    title = playlist.name,
                    meta = Browse.formatSummary(shown.size, shown.sumOf { it.durationMs }),
                    art = { PlaylistArt(Modifier.fillMaxSize()) },
                    playEnabled = shown.isNotEmpty(),
                    onPlay = { actions.play(shown, 0) },
                    onShuffle = { actions.shuffle(shown) },
                    menu = menu,
                )
            }
        } else {
            item { CountLine("右端の ≡ をつかんで動かすと、並び順を変えられます。") }
        }
        if (missing > 0) item { CountLine("Mujica に無い曲 $missing 件は表示していません（並べ替えても位置は変わりません）") }
        if (shown.isEmpty()) {
            item {
                EmptyState(
                    icon = AppIcons.Playlist,
                    title = "まだ曲がありません",
                    body = "曲の「⋮」の「プレイリストに追加」で足せます。",
                )
            }
        }
        if (editing) {
            items(order, key = { it.id }) { track ->
                val dragging = draggingId == track.id
                ReorderRow(
                    track = track,
                    dragging = dragging,
                    offset = if (dragging) dragOffset else 0f,
                    onRemove = { library.removeFromPlaylist(playlist, listOf(track.id)) },
                    // 保存して並びが新しくなったら（shown が変わったら）、つかむ仕組みも作り直す（古い並びを動かさないように）
                    handleModifier = Modifier.pointerInput(track.id, shown) {
                        detectDragGestures(
                            onDragStart = {
                                draggingId = track.id
                                dragOffset = 0f
                            },
                            onDragEnd = {
                                draggingId = null
                                dragOffset = 0f
                                saveOrder()
                            },
                            onDragCancel = {
                                draggingId = null
                                dragOffset = 0f
                                order = shown
                            },
                            onDrag = { change, amount ->
                                change.consume()
                                dragOffset += amount.y
                                // 半分の高さを越えたら隣と入れ替える（指の下に行が付いてくるよう、ずれた分を戻す）
                                val from = order.indexOfFirst { it.id == track.id }
                                if (dragOffset > rowHeight / 2 && from in 0 until order.size - 1) {
                                    order = order.toMutableList().also { it.add(from + 1, it.removeAt(from)) }
                                    dragOffset -= rowHeight
                                } else if (dragOffset < -rowHeight / 2 && from > 0) {
                                    order = order.toMutableList().also { it.add(from - 1, it.removeAt(from)) }
                                    dragOffset += rowHeight
                                }
                            },
                        )
                    },
                )
            }
        } else {
            itemsIndexed(shown, key = { _, t -> t.id }) { index, track ->
                TrackRow(
                    track = track,
                    number = "${index + 1}",
                    onClick = { actions.play(shown, index) },
                    onMore = { actions.showTrackActions(track, playlist) },
                )
            }
        }
    }

    if (renaming) {
        NameDialog(
            title = "プレイリストの名前を変更",
            initial = playlist.name,
            confirmLabel = "変更",
            onConfirm = { name ->
                renaming = false
                if (name != playlist.name) library.renamePlaylist(playlist, name)
            },
            onDismiss = { renaming = false },
        )
    }
    if (deleting) {
        ConfirmDialog(
            title = "プレイリストを削除しますか？",
            text = "「${playlist.name}」を削除します。入っている曲は、ライブラリにそのまま残ります。",
            confirmLabel = "削除",
            danger = true,
            onConfirm = {
                deleting = false
                library.deletePlaylist(playlist) { actions.back() }
            },
            onDismiss = { deleting = false },
        )
    }
}

// 並べ替えの行：左に外すボタン、右端につまみ（≡）。動かしている行は少し浮かせて、指に付いてくるように見せる
@Composable
private fun ReorderRow(track: Track, dragging: Boolean, offset: Float, onRemove: () -> Unit, handleModifier: Modifier) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(64.dp)
            .zIndex(if (dragging) 1f else 0f)
            .graphicsLayer {
                translationY = offset
                shadowElevation = if (dragging) 8f else 0f
            }
            .background(if (dragging) MaterialTheme.colorScheme.surfaceContainerHigh else MaterialTheme.colorScheme.surface),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconButton(onClick = onRemove) {
            Icon(AppIcons.Remove, contentDescription = "「${Names.title(track)}」をこのプレイリストから外す", tint = MaterialTheme.colorScheme.error)
        }
        Column(modifier = Modifier.weight(1f)) {
            Text(Names.title(track), style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(Names.artist(track), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
        }
        Icon(
            AppIcons.DragHandle,
            contentDescription = "つかんで動かす",
            tint = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = handleModifier.size(56.dp).padding(16.dp),
        )
    }
}
