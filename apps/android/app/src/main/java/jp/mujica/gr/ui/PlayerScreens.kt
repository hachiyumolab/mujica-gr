package jp.mujica.gr.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.media3.common.C
import androidx.media3.common.Player
import jp.mujica.gr.Browse
import kotlinx.coroutines.delay

// 再生位置と長さを、決まった間隔で読む（画面に出ているあいだだけ）。曲が変わったら読み直す
@Composable
private fun rememberPosition(): Pair<Long, Long> {
    val player = LocalPlayer.current
    var position by remember { mutableLongStateOf(0L) }
    var duration by remember { mutableLongStateOf(0L) }
    val controller = player.controller
    LaunchedEffect(controller, player.now?.id, player.isPlaying) {
        while (controller != null) {
            position = controller.currentPosition.coerceAtLeast(0L)
            duration = controller.duration.takeIf { it != C.TIME_UNSET && it > 0 } ?: 0L
            if (!player.isPlaying) break // 止まっているあいだは読み直さない（電池を使わない）
            delay(500)
        }
    }
    return position to duration
}

// ===== ミニプレーヤー（下のナビのすぐ上に常に出す） =====
// 再生していないときは出さない（場所を取らない。Spotify と同じ）。
// 左：ジャケット・曲名・アーティスト（押すと再生画面）／右：再生・一時停止と次の曲（親指で届く右端：M1）。
// 上の細い線で再生位置を見せる
@Composable
fun MiniPlayer(onOpen: () -> Unit) {
    val player = LocalPlayer.current
    val now = player.now ?: return
    val (position, duration) = rememberPosition()
    Surface(color = MaterialTheme.colorScheme.surfaceContainerHigh) {
        Column {
            LinearProgressIndicator(
                progress = { if (duration > 0) (position.toFloat() / duration).coerceIn(0f, 1f) else 0f },
                modifier = Modifier.fillMaxWidth().height(2.dp),
            )
            Row(
                modifier = Modifier.fillMaxWidth().height(64.dp).clickable(onClick = onOpen).padding(start = 12.dp, end = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                CoverArt(now.artworkUri, RoundedCornerShape(6.dp), AppIcons.Note, Modifier.size(44.dp))
                Column(modifier = Modifier.weight(1f).padding(horizontal = 12.dp)) {
                    Text(now.title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(
                        player.error ?: now.artist,
                        style = MaterialTheme.typography.bodySmall,
                        color = if (player.error != null) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                IconButton(onClick = { player.toggle() }) {
                    Icon(if (player.isPlaying) AppIcons.Pause else AppIcons.Play, contentDescription = if (player.isPlaying) "一時停止" else "再生")
                }
                IconButton(onClick = { player.next() }) { Icon(AppIcons.Next, contentDescription = "次の曲") }
            }
        }
    }
}

// ===== 再生画面（ミニプレーヤーを押すと下から開く） =====
// 上から ジャケット → 曲名・アーティスト → 再生位置 → シャッフル・前・再生・次・リピート → 次に再生。
// 見る情報を上に、指で押す操作を下に（M1）。操作の並びはデスクトップと同じ（よく押す前・再生・次を隣どうしに：P7）
@Composable
fun NowPlayingScreen(onClose: () -> Unit, onOpenAlbum: () -> Unit, onOpenArtist: (String) -> Unit) {
    val player = LocalPlayer.current
    val now = player.now
    // 曲が無くなったら（キューを消したなど）閉じる
    LaunchedEffect(now == null) { if (now == null) onClose() }
    if (now == null) return

    val (position, duration) = rememberPosition()
    // 再生位置のつまみを動かしているあいだの位置。離したときに初めて飛ぶ（動かしているあいだに何度も読み直さない）
    var dragging by remember { mutableStateOf<Float?>(null) }
    val shownPosition = dragging ?: position.toFloat()
    // キューの一覧は、キューが変わったときだけ作り直す
    val upcoming = remember(player.queueVersion, player.controller) { player.upcoming() }

    Surface(modifier = Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.surface) {
        LazyColumn(modifier = Modifier.fillMaxSize().systemBarsPadding()) {
            item {
                Row(modifier = Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = onClose) { Icon(AppIcons.ChevronDown, contentDescription = "再生画面を閉じる") }
                    Text(
                        if (player.isPlaying) "再生中" else "一時停止中",
                        style = MaterialTheme.typography.labelLarge,
                        color = MaterialTheme.colorScheme.primary,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.weight(1f),
                    )
                    Spacer(Modifier.width(48.dp))
                }
            }
            item {
                CoverArt(
                    now.artworkUri,
                    RoundedCornerShape(16.dp),
                    AppIcons.Note,
                    Modifier.fillMaxWidth().padding(horizontal = 32.dp, vertical = 16.dp).aspectRatio(1f),
                )
            }
            item {
                Column(modifier = Modifier.fillMaxWidth().padding(horizontal = 32.dp)) {
                    // 曲名を押すとアルバム、アーティスト名を押すとアーティストへ（再生画面は閉じる。デスクトップと同じ）
                    Text(
                        now.title,
                        style = MaterialTheme.typography.headlineSmall,
                        fontWeight = FontWeight.Bold,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.clickable(onClick = onOpenAlbum),
                    )
                    Text(
                        now.artist,
                        style = MaterialTheme.typography.titleMedium,
                        color = MaterialTheme.colorScheme.primary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.clickable { onOpenArtist(now.artist) }.padding(vertical = 2.dp),
                    )
                    Text(now.album, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    player.error?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error) }
                }
            }
            item {
                Column(modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 8.dp)) {
                    Slider(
                        value = shownPosition.coerceIn(0f, duration.toFloat().coerceAtLeast(1f)),
                        onValueChange = { dragging = it },
                        onValueChangeFinished = {
                            dragging?.let { player.seekTo(it.toLong()) }
                            dragging = null
                        },
                        valueRange = 0f..duration.toFloat().coerceAtLeast(1f),
                        enabled = duration > 0,
                    )
                    Row(modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp)) {
                        Text(Browse.formatTime(shownPosition.toLong()), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        Spacer(Modifier.weight(1f))
                        Text(Browse.formatTime(duration), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
            item {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    ModeButton(AppIcons.Shuffle, if (player.shuffle) "シャッフル：オン" else "シャッフル：オフ", player.shuffle) { player.toggleShuffle() }
                    IconButton(onClick = { player.prev() }, modifier = Modifier.size(56.dp)) { Icon(AppIcons.Prev, contentDescription = "前の曲", modifier = Modifier.size(28.dp)) }
                    // 再生ボタンだけ塗って大きく（いちばんよく押す的を大きく：P8）
                    FilledIconButton(onClick = { player.toggle() }, modifier = Modifier.size(72.dp)) {
                        Icon(if (player.isPlaying) AppIcons.Pause else AppIcons.Play, contentDescription = if (player.isPlaying) "一時停止" else "再生", modifier = Modifier.size(32.dp))
                    }
                    IconButton(onClick = { player.next() }, modifier = Modifier.size(56.dp)) { Icon(AppIcons.Next, contentDescription = "次の曲", modifier = Modifier.size(28.dp)) }
                    ModeButton(
                        if (player.repeatMode == Player.REPEAT_MODE_ONE) AppIcons.RepeatOne else AppIcons.Repeat,
                        when (player.repeatMode) {
                            Player.REPEAT_MODE_ALL -> "リピート：すべて"
                            Player.REPEAT_MODE_ONE -> "リピート：1 曲"
                            else -> "リピート：オフ"
                        },
                        player.repeatMode != Player.REPEAT_MODE_OFF,
                    ) { player.cycleRepeat() }
                }
            }
            // 次に再生（流れる順。行の「×」で外し、「消去」で全部外す）
            item {
                Row(modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp, top = 24.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("次に再生", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    Spacer(Modifier.width(8.dp))
                    Text("${upcoming.size} 曲", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f))
                    if (upcoming.isNotEmpty()) TextButton(onClick = { player.clearUpcoming() }) { Text("消去") }
                }
            }
            if (upcoming.isEmpty()) {
                item {
                    Text(
                        if (player.repeatMode == Player.REPEAT_MODE_ALL) "最後まで流れたら、最初に戻ります。" else "このあとに流れる曲はありません。曲の「⋮」の「次に再生」で足せます。",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                    )
                }
            }
            items(upcoming, key = { "${it.index}-${it.id}" }) { entry ->
                Row(
                    modifier = Modifier.fillMaxWidth().height(64.dp).clickable { player.jumpTo(entry.index) }.padding(start = 16.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    CoverArt(entry.artworkUri, RoundedCornerShape(6.dp), AppIcons.Note, Modifier.size(44.dp))
                    Column(modifier = Modifier.weight(1f).padding(horizontal = 12.dp)) {
                        Text(entry.title, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(entry.artist, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    IconButton(onClick = { player.removeAt(entry.index) }) { Icon(AppIcons.Close, contentDescription = "「${entry.title}」をキューから外す") }
                }
            }
            item { Spacer(Modifier.height(24.dp)) }
        }
    }
}

// シャッフル・リピートのボタン。オンのときは主役の色と、下の小さな点で示す（色だけに頼らない。デスクトップと同じ）
@Composable
private fun ModeButton(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, on: Boolean, onClick: () -> Unit) {
    IconButton(onClick = onClick, modifier = Modifier.size(56.dp)) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Icon(
                icon,
                contentDescription = label,
                tint = if (on) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Box(
                modifier = Modifier
                    .padding(top = 3.dp)
                    .size(4.dp)
                    .background(if (on) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surface, RoundedCornerShape(2.dp)),
            )
        }
    }
}
