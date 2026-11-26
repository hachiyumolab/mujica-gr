package jp.mujica.gr.ui

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import jp.mujica.gr.Album
import jp.mujica.gr.Artist
import jp.mujica.gr.Browse
import jp.mujica.gr.Names
import jp.mujica.gr.Playlist
import jp.mujica.gr.Screen
import jp.mujica.gr.Track

// ===== 画面のどこからでも使うもの =====

// 画面から呼ぶ操作（移動・曲の操作のシート・知らせ・再生）
class AppActions(
    val open: (Screen) -> Unit, // 今のタブで、その画面へ進む
    val openInLibrary: (Screen) -> Unit, // ライブラリのタブで開く（再生画面からアルバム・アーティストへ）
    val back: () -> Unit,
    val showTrackActions: (Track, Playlist?) -> Unit, // 曲の操作のシート（プレイリストの中なら、そのプレイリスト）
    val notify: (String) -> Unit,
    val play: (List<Track>, Int) -> Unit, // 一覧の i 番目から、一覧の順に流す
    val shuffle: (List<Track>) -> Unit, // シャッフルして流す
)

val LocalLibrary = staticCompositionLocalOf<LibraryStore> { error("LibraryStore がありません") }
val LocalPlayer = staticCompositionLocalOf<PlayerStore> { error("PlayerStore がありません") }
val LocalActions = staticCompositionLocalOf<AppActions> { error("AppActions がありません") }

// 「…」の中の 1 項目
data class MenuAction(val label: String, val danger: Boolean = false, val onClick: () -> Unit)

// ===== 上部のバー =====

// 画面の一番上。戻る（深い画面だけ）→ 題名 → 右に操作（設定の歯車など）。高さ 64dp（Material の上部のバー）
@Composable
fun ScreenTopBar(title: String, onBack: (() -> Unit)? = null, actions: @Composable RowScope.() -> Unit = {}) {
    Row(
        modifier = Modifier.fillMaxWidth().height(64.dp).padding(horizontal = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (onBack != null) {
            IconButton(onClick = onBack) { Icon(AppIcons.Back, contentDescription = "戻る") }
        } else {
            Spacer(Modifier.width(12.dp))
        }
        Text(
            text = title,
            style = MaterialTheme.typography.titleLarge,
            fontWeight = FontWeight.Bold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        actions()
    }
}

// ===== 曲の行 =====

// 曲の行。押すとその曲から一覧の順に再生する（デスクトップと同じ）。右の「⋮」か長押しで、曲の操作のシート。
// 高さ 64dp（指で押しやすく：M2）、ジャケット 48dp。番号（曲番号・並び順）を出すときは、ジャケットの代わりに番号
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun TrackRow(
    track: Track,
    onClick: () -> Unit,
    onMore: () -> Unit,
    modifier: Modifier = Modifier,
    number: String? = null,
    showAlbum: Boolean = true,
    subtitle: String? = null, // 2 行目を決めて出すとき（アルバムの画面では、長さや客演のアーティスト）
    trailing: (@Composable () -> Unit)? = null,
) {
    val library = LocalLibrary.current
    val player = LocalPlayer.current
    val playing = player.now?.id == track.id
    val saved = track.id in library.savedIds
    Row(
        modifier = modifier
            .fillMaxWidth()
            .height(64.dp)
            .background(if (playing) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surface)
            .combinedClickable(onClick = onClick, onLongClick = onMore, onLongClickLabel = "曲の操作")
            .padding(start = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (number != null) {
            Text(
                text = number,
                style = MaterialTheme.typography.bodyMedium,
                color = if (playing) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
                modifier = Modifier.width(32.dp),
            )
        } else {
            CoverArt(
                url = library.coverUrl(track),
                shape = RoundedCornerShape(6.dp),
                placeholder = AppIcons.Note,
                modifier = Modifier.size(48.dp),
            )
        }
        Column(modifier = Modifier.weight(1f).padding(horizontal = 12.dp)) {
            Text(
                text = Names.title(track) + if (track.sourceMissing) "（ファイルが見つかりません）" else "",
                style = MaterialTheme.typography.bodyLarge,
                color = if (playing) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface,
                fontWeight = FontWeight.Medium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                text = subtitle ?: if (showAlbum) "${Names.artist(track)} ・ ${Names.album(track)}" else Names.artist(track),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        if (saved) {
            Icon(
                AppIcons.Downloaded,
                contentDescription = "端末に保存済み",
                tint = MaterialTheme.colorScheme.primary,
                modifier = Modifier.size(18.dp),
            )
        }
        trailing?.invoke()
        IconButton(onClick = onMore) { Icon(AppIcons.More, contentDescription = "「${Names.title(track)}」の操作") }
    }
}

// ===== 見出し（アルバム・アーティスト・プレイリスト） =====

// 見出し：ジャケット → 種類 → 題名 → 補足 → 再生・シャッフル・…（デスクトップと同じ並び：P7）。
// 再生（塗り）→ シャッフル → … の順は、よく使う順。塗るのは主な操作 1 つだけ
@Composable
fun PageHeader(
    kind: String,
    title: String,
    meta: String,
    art: @Composable () -> Unit,
    playEnabled: Boolean,
    onPlay: () -> Unit,
    onShuffle: () -> Unit,
    metaLink: String? = null, // 補足の先頭に出す、押せる名前（アルバムのアーティストなど）
    onMetaLink: () -> Unit = {},
    menu: List<MenuAction> = emptyList(),
) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(modifier = Modifier.size(200.dp)) { art() }
        Spacer(Modifier.height(16.dp))
        Text(text = kind, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(
            text = title,
            style = MaterialTheme.typography.headlineSmall,
            fontWeight = FontWeight.Bold,
            textAlign = TextAlign.Center,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (metaLink != null) {
                Text(
                    text = metaLink,
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.primary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.clickable(onClick = onMetaLink).padding(vertical = 4.dp),
                )
                Text(text = " ・ ", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Text(text = meta, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
        }
        Spacer(Modifier.height(12.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Button(onClick = onPlay, enabled = playEnabled, modifier = Modifier.height(48.dp)) {
                Icon(AppIcons.Play, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(6.dp))
                Text("再生")
            }
            FilledTonalButton(onClick = onShuffle, enabled = playEnabled, modifier = Modifier.height(48.dp)) {
                Icon(AppIcons.Shuffle, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(6.dp))
                Text("シャッフル")
            }
            if (menu.isNotEmpty()) MoreMenu(menu, contentDescription = "そのほかの操作")
        }
    }
}

// 「…」のボタンと、押すと開く小さなメニュー（めったに使わない操作をまとめる）
@Composable
fun MoreMenu(items: List<MenuAction>, contentDescription: String) {
    var open by remember { mutableStateOf(false) }
    Box {
        IconButton(onClick = { open = true }) { Icon(AppIcons.More, contentDescription = contentDescription) }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            items.forEach { item ->
                DropdownMenuItem(
                    text = {
                        Text(item.label, color = if (item.danger) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface)
                    },
                    onClick = {
                        open = false
                        item.onClick()
                    },
                )
            }
        }
    }
}

// プレイリストの印（ジャケットが無いので、ブランドの色で「自分のリスト」らしく見せる。デスクトップと同じ）
@Composable
fun PlaylistArt(modifier: Modifier = Modifier) {
    val colors = MaterialTheme.colorScheme
    Box(
        modifier = modifier
            .background(Brush.linearGradient(listOf(colors.primary, colors.secondary, colors.tertiary)), RoundedCornerShape(12.dp)),
        contentAlignment = Alignment.Center,
    ) {
        Icon(AppIcons.Playlist, contentDescription = null, tint = colors.onPrimary, modifier = Modifier.fillMaxWidth(0.4f).aspectRatio(1f))
    }
}

// アーティストの印（丸。ジャケットがあれば丸く切り抜き、無ければ名前の頭の 1 文字）
@Composable
fun ArtistArt(name: String, coverUrl: String?, modifier: Modifier = Modifier) {
    if (coverUrl != null) {
        CoverArt(url = coverUrl, shape = CircleShape, placeholder = AppIcons.Mic, modifier = modifier)
    } else {
        Box(
            modifier = modifier.background(MaterialTheme.colorScheme.surfaceVariant, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = Browse.initialOf(name),
                style = MaterialTheme.typography.headlineMedium,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

// ===== 一覧の部品 =====

// ライブラリの区分の行（アーティスト・アルバム・曲・端末に保存した曲）。件数を右に出す
@Composable
fun CategoryRow(icon: ImageVector, label: String, count: Int, onClick: () -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth().height(56.dp).clickable(onClick = onClick).padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
        Spacer(Modifier.width(16.dp))
        Text(label, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
        Text(Browse.formatCount(count), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Spacer(Modifier.width(4.dp))
        Icon(AppIcons.ChevronRight, contentDescription = null, tint = MaterialTheme.colorScheme.outline, modifier = Modifier.size(20.dp))
    }
}

// アルバムのカード（四角いジャケット＋題名＋補足）。押すとアルバムを開く
@Composable
fun AlbumCard(album: Album, subtitle: String, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val library = LocalLibrary.current
    Column(modifier = modifier.clickable(onClick = onClick).padding(bottom = 8.dp)) {
        CoverArt(
            url = library.albumCover(album),
            shape = RoundedCornerShape(10.dp),
            placeholder = AppIcons.Note,
            modifier = Modifier.fillMaxWidth().aspectRatio(1f),
        )
        Spacer(Modifier.height(6.dp))
        Text(album.title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(subtitle, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

// アーティストの行（丸い印＋名前＋アルバムと曲の数）
@Composable
fun ArtistRow(artist: Artist, onClick: () -> Unit) {
    val library = LocalLibrary.current
    Row(
        modifier = Modifier.fillMaxWidth().height(72.dp).clickable(onClick = onClick).padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        ArtistArt(artist.name, library.coverOfTrackId(artist.coverTrackId), Modifier.size(52.dp))
        Column(modifier = Modifier.weight(1f).padding(horizontal = 16.dp)) {
            Text(artist.name, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(
                "アルバム ${artist.albumKeys.size} 枚 ・ ${Browse.formatCount(artist.trackCount)} 曲",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

// まとまりの見出し（「最近追加した項目」「アルバム」など）
@Composable
fun SectionTitle(text: String, trailing: String? = null) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 20.dp, bottom = 8.dp),
        verticalAlignment = Alignment.Bottom,
    ) {
        Text(text, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        if (trailing != null) {
            Spacer(Modifier.width(8.dp))
            Text(trailing, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

// ===== 状態の見せ方 =====

// 空の状態。何をすれば進めるかを、その場所へのボタンと一緒に見せる（行き止まりを作らない）
@Composable
fun EmptyState(icon: ImageVector, title: String, body: String, actionLabel: String? = null, onAction: () -> Unit = {}) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 32.dp, vertical = 48.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            modifier = Modifier.size(56.dp).background(MaterialTheme.colorScheme.primaryContainer, RoundedCornerShape(16.dp)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(icon, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
        }
        Spacer(Modifier.height(16.dp))
        Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
        Spacer(Modifier.height(8.dp))
        Text(body, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        if (actionLabel != null) {
            Spacer(Modifier.height(20.dp))
            Button(onClick = onAction, modifier = Modifier.height(48.dp)) { Text(actionLabel) }
        }
    }
}

// ライブラリを読めないとき・接続先が無いときの案内。読み込み中も、ここで知らせる
// 戻り値：案内を出したら true（呼ぶ側は中身を出さない）
@Composable
fun LibraryGate(): Boolean {
    val library = LocalLibrary.current
    val actions = LocalActions.current
    when {
        library.baseUrl.isBlank() -> EmptyState(
            icon = AppIcons.Link,
            title = "接続先が未設定です",
            body = "Mujica サーバーの接続先を設定すると、Qi Drive の曲をここで聴けます。",
            actionLabel = "接続を設定する",
            onAction = { actions.open(Screen.Connection) },
        )
        library.error != null && library.tracks.isEmpty() -> ErrorState(
            message = library.error ?: "",
            onRetry = { library.reload() },
            onSettings = { actions.open(Screen.Connection) },
        )
        library.loading && library.tracks.isEmpty() -> Text(
            text = "曲を読み込んでいます…",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth().padding(vertical = 48.dp),
        )
        library.tracks.isEmpty() -> EmptyState(
            icon = AppIcons.Note,
            title = "ライブラリに曲がありません",
            body = "デスクトップの「Qi Drive から追加」か、設定の「端末から送る」で曲を足せます。",
            actionLabel = "端末から送る",
            onAction = { actions.open(Screen.Upload) },
        )
        else -> return false
    }
    return true
}

// サーバーにつながらないとき：確かめることと、やり直し・接続の確認のボタン
@Composable
fun ErrorState(message: String, onRetry: () -> Unit, onSettings: () -> Unit) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 32.dp, vertical = 48.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Icon(AppIcons.Warning, contentDescription = null, tint = MaterialTheme.colorScheme.error, modifier = Modifier.size(40.dp))
        Spacer(Modifier.height(12.dp))
        Text("サーバーにつながりません", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(8.dp))
        Text(
            "Mujica が動いているか、この端末の Tailscale がつながっているかを確かめてください。",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(8.dp))
        Text(message, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.outline, textAlign = TextAlign.Center)
        Spacer(Modifier.height(20.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = onRetry, modifier = Modifier.height(48.dp)) { Text("もう一度読み込む") }
            OutlinedButton(onClick = onSettings, modifier = Modifier.height(48.dp)) { Text("接続を確認する") }
        }
    }
}

// ===== 小さな窓 =====

// 確認の窓。取り返しのつかない操作（danger）では、決定のボタンを赤にする。
// 何が起きて、何が起きないかを text に書く（P6）
@Composable
fun ConfirmDialog(title: String, text: String, confirmLabel: String, danger: Boolean, onConfirm: () -> Unit, onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = { Text(text) },
        confirmButton = {
            TextButton(
                onClick = onConfirm,
                colors = if (danger) ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error) else ButtonDefaults.textButtonColors(),
            ) { Text(confirmLabel) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("キャンセル") } },
    )
}

// 名前を入れる窓（プレイリストの作成・名前の変更）。前後の空白を除いて 1〜200 文字（サーバーと同じ決まり）
@Composable
fun NameDialog(title: String, initial: String, confirmLabel: String, onConfirm: (String) -> Unit, onDismiss: () -> Unit) {
    var text by remember { mutableStateOf(initial) }
    val trimmed = text.trim()
    val problem = when {
        trimmed.isEmpty() -> "名前を入力してください"
        trimmed.length > 200 -> "名前は 200 文字以内にしてください"
        else -> null
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            OutlinedTextField(
                value = text,
                onValueChange = { text = it },
                label = { Text("プレイリストの名前") },
                singleLine = true,
                isError = problem != null && text.isNotEmpty(),
                supportingText = { if (problem != null && text.isNotEmpty()) Text(problem) },
            )
        },
        confirmButton = { TextButton(onClick = { onConfirm(trimmed) }, enabled = problem == null) { Text(confirmLabel) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("キャンセル") } },
    )
}
