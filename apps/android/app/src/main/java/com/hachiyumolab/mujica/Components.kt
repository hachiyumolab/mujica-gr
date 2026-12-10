package com.hachiyumolab.mujica

import android.content.Context
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.media3.common.Player

// 画面のあちこちで使う操作。再生サービスへの指示と、曲を選んで開く小窓をまとめる。
internal class Actions(
    val context: Context,
    val model: AppModel,
    val player: () -> Player?,
    val currentId: () -> String?,
    val askPlay: (PlaybackRequest) -> Unit,
    val pickPlaylist: (List<Track>) -> Unit,
) {
    // 一覧の曲を押したとき。利用者がキューに曲を足していれば、置き換える前に聞く
    fun play(tracks: List<Track>, index: Int, shuffle: Boolean = false) {
        val player = player() ?: return
        val usable = model.savedIds
        val start = if (shuffle) tracks.indexOfFirst { !it.sourceMissing || it.id in usable } else index
        val request = PlaybackRequest.from(tracks, start, usable)
        if (request == null) {
            model.notify("ファイルが見つからないため、再生できません")
        } else if (!shuffle && player.hasQueuedByUser()) {
            askPlay(request)
        } else {
            player.playList(context, model.baseUrl, request.tracks, request.index, shuffle)
        }
    }

    fun addToQueue(tracks: List<Track>, next: Boolean) {
        val player = player() ?: return
        val playable = tracks.filter { !it.sourceMissing || it.id in model.savedIds }
        if (playable.isEmpty()) {
            model.notify("ファイルが見つからないため、再生できません")
            return
        }
        player.addToQueue(context, model.baseUrl, playable, next)
        val subject = if (playable.size == 1) "「${playable[0].displayTitle}」を" else "${playable.size} 曲を"
        model.notify(if (next) "${subject}次に再生します" else "${subject}キューの最後に追加しました")
    }
}

internal val LocalActions = staticCompositionLocalOf<Actions> { error("Actions がありません") }

// ジャケット。無いとき・読めないときは、記号を出す
@Composable
internal fun Cover(
    source: String?,
    modifier: Modifier = Modifier,
    corner: Dp = 6.dp,
    placeholder: ImageVector = MujicaIcons.Note,
    description: String? = null,
) {
    val context = LocalContext.current
    var bitmap by remember(source) { mutableStateOf(Covers.preview(source)) }
    LaunchedEffect(source) {
        if (source != null && Covers.cached(source) == null) Covers.load(context, source)?.let { bitmap = it }
    }
    Box(
        modifier = modifier.clip(RoundedCornerShape(corner)).background(MaterialTheme.colorScheme.surfaceContainerHigh),
        contentAlignment = Alignment.Center,
    ) {
        val image = bitmap
        if (image == null) {
            Icon(placeholder, description, Modifier.fillMaxSize(0.46f), MaterialTheme.colorScheme.onSurfaceVariant)
        } else {
            Image(image.asImageBitmap(), description, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        }
    }
}

// 画面の見出し。戻れる画面では、左に戻るボタンを出す
@Composable
internal fun ScreenHeader(
    title: String,
    onBack: (() -> Unit)? = null,
    leading: (@Composable () -> Unit)? = null,
    actions: @Composable () -> Unit = {},
) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 64.dp).padding(start = if (onBack != null) 4.dp else 16.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (onBack != null) IconButton(onClick = onBack) { Icon(MujicaIcons.Back, "戻る") }
        leading?.invoke()
        Text(
            title,
            Modifier.weight(1f),
            style = MaterialTheme.typography.headlineSmall,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        actions()
    }
}

// 横に並ぶ切り替え。選んだものが画面の外にあれば、見える位置まで動かす
@Composable
internal fun <T> Chips(
    options: List<T>,
    selected: T,
    label: (T) -> String,
    modifier: Modifier = Modifier,
    inset: Dp = 16.dp,
    onSelect: (T) -> Unit,
) {
    val state = rememberLazyListState()
    LaunchedEffect(selected) {
        val index = options.indexOf(selected)
        val visible = state.layoutInfo.visibleItemsInfo
        val item = visible.firstOrNull { it.index == index }
        if (index >= 0 && (item == null || item.offset < 0 || item.offset + item.size > state.layoutInfo.viewportEndOffset - state.layoutInfo.afterContentPadding)) {
            state.animateScrollToItem((index - 1).coerceAtLeast(0))
        }
    }
    LazyRow(
        modifier = modifier.fillMaxWidth(),
        state = state,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        contentPadding = PaddingValues(horizontal = inset),
    ) {
        items(options) { option ->
            val on = option == selected
            Surface(
                shape = CircleShape,
                color = if (on) MaterialTheme.colorScheme.inverseSurface else MaterialTheme.colorScheme.surfaceContainerHigh,
                contentColor = if (on) MaterialTheme.colorScheme.inverseOnSurface else MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.semantics { this.selected = on },
                onClick = { onSelect(option) },
            ) {
                Text(label(option), Modifier.padding(horizontal = 16.dp, vertical = 9.dp), style = MaterialTheme.typography.labelLarge)
            }
        }
    }
}

@Composable
internal fun SectionTitle(text: String, modifier: Modifier = Modifier, action: (@Composable () -> Unit)? = null) {
    Row(
        modifier.fillMaxWidth().heightIn(min = 48.dp).padding(start = 16.dp, end = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(text, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
        action?.invoke()
    }
}

// 何も無いときの案内
@Composable
internal fun EmptyState(
    title: String,
    description: String? = null,
    icon: ImageVector = MujicaIcons.Note,
    modifier: Modifier = Modifier,
    action: (@Composable () -> Unit)? = null,
) {
    Column(
        modifier.fillMaxWidth().padding(horizontal = 32.dp, vertical = 48.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Icon(icon, null, Modifier.size(40.dp), MaterialTheme.colorScheme.onSurfaceVariant)
        Text(title, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
        description?.let {
            Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        }
        action?.invoke()
    }
}

internal data class MenuEntry(val label: String, val enabled: Boolean = true, val danger: Boolean = false, val onClick: () -> Unit)

// 「⋯」のボタンと、開くメニュー
@Composable
internal fun OverflowButton(description: String, modifier: Modifier = Modifier, entries: () -> List<MenuEntry>) {
    var open by remember { mutableStateOf(false) }
    Box(modifier) {
        IconButton(onClick = { open = true }) { Icon(MujicaIcons.More, description) }
        if (open) EntryMenu(entries()) { open = false }
    }
}

@Composable
private fun EntryMenu(entries: List<MenuEntry>, onDismiss: () -> Unit) {
    DropdownMenu(expanded = true, onDismissRequest = onDismiss) {
        entries.forEach { entry ->
            DropdownMenuItem(
                text = {
                    Text(entry.label, color = if (entry.danger) MaterialTheme.colorScheme.error else Color.Unspecified)
                },
                enabled = entry.enabled,
                onClick = {
                    onDismiss()
                    entry.onClick()
                },
            )
        }
    }
}

// 曲の「⋯」に出す操作。extra は、プレイリストの中などでだけ足すもの
internal fun trackMenu(actions: Actions, track: Track, extra: List<MenuEntry> = emptyList()): List<MenuEntry> {
    val model = actions.model
    val server = model.baseUrl.isNotBlank()
    val device = track.deviceUri != null
    val saved = track.id in model.savedIds
    return buildList {
        add(MenuEntry("次に再生") { actions.addToQueue(listOf(track), next = true) })
        add(MenuEntry("キューの最後に追加") { actions.addToQueue(listOf(track), next = false) })
        if (!device) {
            val favorite = model.isMarked(TrackMark.FAVORITE, track)
            val starred = model.isMarked(TrackMark.STAR, track)
            add(MenuEntry(if (favorite) "お気に入りから外す" else "お気に入りに追加") { model.toggleMark(TrackMark.FAVORITE, track) })
            add(MenuEntry(if (starred) "スターを外す" else "スターを付ける") { model.toggleMark(TrackMark.STAR, track) })
            if (server) add(MenuEntry("プレイリストに追加") { actions.pickPlaylist(listOf(track)) })
        }
        addAll(extra)
        val screen = model.screen
        if (screen !is Screen.AlbumPage && !track.album.isNullOrBlank()) {
            add(MenuEntry("アルバムを開く") { model.open(Screen.AlbumPage(track.albumKey)) })
        }
        if (screen !is Screen.ArtistPage && !track.artist.isNullOrBlank()) {
            add(MenuEntry("アーティストを開く") { model.open(Screen.ArtistPage(artistNamesOf(track).first())) })
        }
        when {
            device -> {
                if (server) add(MenuEntry("サーバーにアップロード") { model.upload(listOf(android.net.Uri.parse(track.deviceUri))) })
                add(MenuEntry("一覧から削除") { model.removeSaved(listOf(track)) })
            }
            saved -> add(MenuEntry("ダウンロードを削除") { model.removeSaved(listOf(track)) })
            server -> add(MenuEntry("端末に保存", enabled = !track.sourceMissing && track.id !in model.savingIds) { model.save(listOf(track)) })
        }
    }
}

// 一曲分の行。左はジャケット（アルバムの中では曲番号）。長押しでもメニューを開く
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun TrackRow(
    track: Track,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    number: Int? = null,
    showNumber: Boolean = false,
    subtitle: String? = null,
    extra: List<MenuEntry> = emptyList(),
    trailing: String? = null,
) {
    val actions = LocalActions.current
    val model = actions.model
    val current = actions.currentId() == track.id
    val missing = track.sourceMissing && track.id !in model.savedIds
    var menu by remember { mutableStateOf(false) }
    val accent = MaterialTheme.colorScheme.primary
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = 60.dp)
            .background(if (current) MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.5f) else Color.Transparent)
            .combinedClickable(role = Role.Button, onClickLabel = "再生", onLongClick = { menu = true }, onClick = onClick)
            .padding(start = 16.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (showNumber) {
            Box(Modifier.width(32.dp), contentAlignment = Alignment.CenterStart) {
                if (current) Icon(MujicaIcons.Note, "再生中", Modifier.size(18.dp), accent)
                else Text(number?.toString() ?: "・", style = MaterialTheme.typography.bodyMedium, color = muted)
            }
        } else {
            Cover(Covers.of(model.baseUrl, track, 160), Modifier.size(46.dp))
            Spacer(Modifier.width(12.dp))
        }
        Column(Modifier.weight(1f).padding(vertical = 8.dp)) {
            Text(
                track.displayTitle,
                style = MaterialTheme.typography.bodyLarge,
                color = when {
                    current -> accent
                    missing -> muted
                    else -> MaterialTheme.colorScheme.onSurface
                },
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (track.id in model.savedIds && track.deviceUri == null) {
                    Icon(MujicaIcons.Saved, "端末に保存済み", Modifier.size(14.dp), accent)
                    Spacer(Modifier.width(4.dp))
                }
                Text(
                    if (missing) "ファイルが見つかりません" else subtitle ?: track.displayArtist,
                    style = MaterialTheme.typography.bodySmall,
                    color = muted,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        if (track.deviceUri == null) {
            if (model.isMarked(TrackMark.FAVORITE, track)) {
                Icon(MujicaIcons.Heart, "お気に入り", Modifier.padding(start = 6.dp).size(16.dp), LocalMarkColors.current.like)
            }
            if (model.isMarked(TrackMark.STAR, track)) {
                Icon(MujicaIcons.Star, "スター付き", Modifier.padding(start = 6.dp).size(16.dp), LocalMarkColors.current.star)
            }
        }
        trailing?.let { Text(it, Modifier.padding(start = 8.dp), style = MaterialTheme.typography.bodySmall, color = muted) }
        Box {
            IconButton(onClick = { menu = true }) { Icon(MujicaIcons.More, "「${track.displayTitle}」の操作", tint = muted) }
            if (menu) EntryMenu(trackMenu(actions, track, extra)) { menu = false }
        }
    }
}

// アーティストやジャンルなど、名前と件数の行
@Composable
internal fun GroupRow(title: String, subtitle: String, cover: String?, round: Boolean = false, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 64.dp).clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Cover(cover, Modifier.size(48.dp), corner = if (round) 24.dp else 6.dp)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(subtitle, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
        }
    }
}

// ジャケットと名前を縦に並べた札（アルバム・プレイリスト）
@Composable
internal fun Tile(
    title: String,
    subtitle: String,
    cover: String?,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    placeholder: ImageVector = MujicaIcons.Note,
    art: (@Composable (Modifier) -> Unit)? = null,
    menu: (() -> List<MenuEntry>)? = null,
) {
    Column(modifier.clip(MaterialTheme.shapes.medium).clickable(onClick = onClick).padding(4.dp)) {
        val square = Modifier.fillMaxWidth().aspectRatio(1f)
        if (art != null) art(square) else Cover(cover, square, corner = 10.dp, placeholder = placeholder)
        Row(Modifier.padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(subtitle, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            menu?.let { OverflowButton("「$title」の操作", entries = it) }
        }
    }
}

// 名前を入力する小窓
@Composable
internal fun NameDialog(title: String, initial: String, confirm: String, onDismiss: () -> Unit, onConfirm: (String) -> Unit) {
    var name by remember { mutableStateOf(initial) }
    val valid = name.trim().length in 1..200
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = { OutlinedTextField(name, { name = it }, label = { Text("プレイリスト名") }, singleLine = true) },
        confirmButton = { TextButton(onClick = { onConfirm(name.trim()) }, enabled = valid) { Text(confirm) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("キャンセル") } },
    )
}

@Composable
internal fun ConfirmDialog(
    title: String,
    message: String,
    confirm: String,
    danger: Boolean = false,
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = { Text(message) },
        confirmButton = {
            // 先に実行してから閉じる（閉じると、呼び出し側が選んでいた内容を捨てることがある）
            TextButton(onClick = { onConfirm(); onDismiss() }) {
                Text(confirm, color = if (danger) MaterialTheme.colorScheme.error else Color.Unspecified)
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("キャンセル") } },
    )
}

// 曲を足すプレイリストを選ぶ小窓。ここから新しく作ることもできる
@Composable
internal fun PlaylistPicker(model: AppModel, tracks: List<Track>, onDismiss: () -> Unit) {
    var creating by remember { mutableStateOf(false) }
    if (creating) {
        NameDialog("新しいプレイリスト", "", "作成", onDismiss) { name ->
            model.createPlaylist(name, tracks.map { it.id })
            onDismiss()
        }
        return
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("プレイリストに追加") },
        text = {
            LazyColumn(Modifier.heightIn(max = 360.dp)) {
                item {
                    Row(
                        Modifier.fillMaxWidth().clickable { creating = true }.padding(vertical = 14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(MujicaIcons.Add, null, Modifier.size(20.dp), MaterialTheme.colorScheme.primary)
                        Spacer(Modifier.width(12.dp))
                        Text("新しいプレイリスト", color = MaterialTheme.colorScheme.primary)
                    }
                    HorizontalDivider()
                }
                items(model.playlists, key = { it.id }) { playlist ->
                    Text(
                        playlist.name,
                        Modifier.fillMaxWidth().clickable {
                            model.addToPlaylist(playlist, tracks.map { it.id })
                            onDismiss()
                        }.padding(vertical = 14.dp),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        },
        confirmButton = {},
        dismissButton = { TextButton(onClick = onDismiss) { Text("キャンセル") } },
    )
}

@Composable
internal fun Gap(height: Dp) = Spacer(Modifier.height(height))

@Composable
internal fun IconLabel(icon: ImageVector, text: String, modifier: Modifier = Modifier) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, null, Modifier.size(18.dp))
        Spacer(Modifier.width(6.dp))
        Text(text, maxLines = 1)
    }
}
