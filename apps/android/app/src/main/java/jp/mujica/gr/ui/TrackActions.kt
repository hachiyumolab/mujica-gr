package jp.mujica.gr.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import jp.mujica.gr.Browse
import jp.mujica.gr.Names
import jp.mujica.gr.Playlist
import jp.mujica.gr.Screen
import jp.mujica.gr.Track
import kotlinx.coroutines.launch

// 曲の操作のシート（行の「⋮」か長押しで、下から出る）。下から出るので親指が届く（M1）。
// 並び：次に再生 → キューの最後に追加 → プレイリストに追加 → アルバムへ → アーティストへ → 端末に保存 →（プレイリストの中だけ）外す。
// デスクトップのメニューと同じ流れ（よく使う順。外す操作は最後に離して置く：P6・P7）
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TrackActionSheet(track: Track, playlist: Playlist?, onAddToPlaylist: () -> Unit, onDismiss: () -> Unit) {
    val library = LocalLibrary.current
    val player = LocalPlayer.current
    val actions = LocalActions.current
    val sheetState = rememberModalBottomSheetState()
    val scope = rememberCoroutineScope()
    val saved = track.id in library.savedIds

    // シートを下げてから閉じる（すぐ消すより、どこに戻ったかが分かる）
    fun close(then: () -> Unit = {}) {
        scope.launch { sheetState.hide() }.invokeOnCompletion {
            onDismiss()
            then()
        }
    }

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheetState) {
        SheetHeader(track)
        HorizontalDivider()
        SheetItem(AppIcons.PlayNext, "次に再生") {
            player.playNext(library.toMediaItems(listOf(track)))
            actions.notify("「${Names.title(track)}」を次に再生します")
            close()
        }
        SheetItem(AppIcons.AddToQueue, "キューの最後に追加") {
            player.addToQueue(library.toMediaItems(listOf(track)))
            actions.notify("「${Names.title(track)}」をキューの最後に追加しました")
            close()
        }
        SheetItem(AppIcons.Playlist, "プレイリストに追加…") { close(onAddToPlaylist) }
        SheetItem(AppIcons.Album, "アルバムへ移動") { close { actions.open(Screen.AlbumDetail(Browse.albumKey(track), track.id)) } }
        SheetItem(AppIcons.Mic, "アーティストへ移動") { close { actions.open(Screen.ArtistDetail(Names.artist(track))) } }
        if (library.baseUrl.isNotBlank() || saved) {
            SheetItem(AppIcons.Downloaded, if (saved) "端末の保存を消す" else "端末に保存（オフライン用）") {
                if (saved) library.unsave(track) else library.save(track)
                close()
            }
        }
        if (playlist != null) {
            HorizontalDivider()
            SheetItem(AppIcons.Remove, "このプレイリストから外す", danger = true) {
                library.removeFromPlaylist(playlist, listOf(track.id))
                close()
            }
        }
        Spacer(Modifier.height(16.dp))
    }
}

// 「プレイリストに追加」の 2 枚目のシート。先頭に「新しいプレイリスト」（入れたい先が無いときも、その場で作れる）。
// 1 枚目を長くしないために分ける（P9）
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PlaylistPickerSheet(track: Track, onNewPlaylist: () -> Unit, onDismiss: () -> Unit) {
    val library = LocalLibrary.current
    val sheetState = rememberModalBottomSheetState()
    val scope = rememberCoroutineScope()

    fun close(then: () -> Unit = {}) {
        scope.launch { sheetState.hide() }.invokeOnCompletion {
            onDismiss()
            then()
        }
    }

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheetState) {
        Text(
            text = "「${Names.title(track)}」を追加するプレイリスト",
            style = MaterialTheme.typography.titleSmall,
            fontWeight = FontWeight.Bold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(horizontal = 24.dp, vertical = 8.dp),
        )
        SheetItem(AppIcons.Plus, "新しいプレイリスト…") { close(onNewPlaylist) }
        HorizontalDivider()
        LazyColumn {
            items(library.playlists, key = { it.id }) { playlist ->
                val already = track.id in playlist.trackIds
                SheetItem(
                    icon = AppIcons.Playlist,
                    label = if (already) "${playlist.name}（追加済み）" else playlist.name,
                    enabled = !already,
                ) {
                    library.addToPlaylist(playlist, listOf(track.id))
                    close()
                }
            }
        }
        Spacer(Modifier.height(16.dp))
    }
}

// シートの上の、どの曲の操作かの見出し（ジャケット・曲名・アーティスト）
@Composable
private fun SheetHeader(track: Track) {
    val library = LocalLibrary.current
    Row(modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        CoverArt(library.coverUrl(track), RoundedCornerShape(6.dp), AppIcons.Note, Modifier.size(48.dp))
        Column(modifier = Modifier.weight(1f).padding(start = 16.dp)) {
            Text(Names.title(track), style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(
                "${Names.artist(track)} ・ ${Names.album(track)}",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

// シートの 1 項目（高さ 56dp：指で押しやすく）
@Composable
private fun SheetItem(icon: ImageVector, label: String, danger: Boolean = false, enabled: Boolean = true, onClick: () -> Unit) {
    val color = when {
        !enabled -> MaterialTheme.colorScheme.outline
        danger -> MaterialTheme.colorScheme.error
        else -> MaterialTheme.colorScheme.onSurface
    }
    Row(
        modifier = Modifier.fillMaxWidth().height(56.dp).clickable(enabled = enabled, onClick = onClick).padding(horizontal = 24.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, contentDescription = null, tint = color)
        Spacer(Modifier.width(20.dp))
        Text(label, style = MaterialTheme.typography.bodyLarge, color = color, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}
