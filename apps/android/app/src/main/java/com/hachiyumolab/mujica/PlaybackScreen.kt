package com.hachiyumolab.mujica

import android.graphics.BitmapFactory
import android.media.MediaRouter2
import android.os.Build
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import java.io.IOException
import java.net.URL

// 通知やロック画面からの操作も、同じセッションの変更として画面に反映する。
private data class PlaybackState(
    val item: MediaItem? = null,
    val index: Int = -1,
    val queue: List<QueuedTrack> = emptyList(),
    val playWhenReady: Boolean = false,
    val canEditQueue: Boolean = false,
    val canSeek: Boolean = false,
    val canPrevious: Boolean = false,
    val canNext: Boolean = false,
    val canShuffle: Boolean = false,
    val shuffled: Boolean = false,
    val canRepeat: Boolean = false,
    val repeatMode: Int = Player.REPEAT_MODE_OFF,
    val error: PlaybackException? = null,
)

private data class QueuedTrack(val index: Int, val item: MediaItem)

// プレーヤーが使う順序を表示する。リピート中も同じ曲は一度だけ表示する。
@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
private fun Player.playbackQueue(): List<QueuedTrack> {
    val timeline = currentTimeline
    val shuffle = shuffleModeEnabled
    return buildList {
        var index = timeline.getFirstWindowIndex(shuffle)
        while (index in 0 until timeline.windowCount && size < timeline.windowCount) {
            add(QueuedTrack(index, getMediaItemAt(index)))
            index = timeline.getNextWindowIndex(index, Player.REPEAT_MODE_OFF, shuffle)
        }
    }
}

private fun Player.playbackSnapshot(queue: List<QueuedTrack>) = PlaybackState(
    item = currentMediaItem,
    index = currentMediaItemIndex,
    queue = queue,
    playWhenReady = playWhenReady && playbackState != Player.STATE_ENDED,
    canEditQueue = isCommandAvailable(Player.COMMAND_CHANGE_MEDIA_ITEMS),
    canSeek = isCommandAvailable(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM),
    canPrevious = isCommandAvailable(Player.COMMAND_SEEK_TO_PREVIOUS),
    canNext = isCommandAvailable(Player.COMMAND_SEEK_TO_NEXT),
    canShuffle = isCommandAvailable(Player.COMMAND_SET_SHUFFLE_MODE),
    shuffled = shuffleModeEnabled,
    canRepeat = isCommandAvailable(Player.COMMAND_SET_REPEAT_MODE),
    repeatMode = repeatMode,
    error = playerError,
)

@Composable
private fun rememberPlaybackState(controller: MediaController?): PlaybackState {
    var state by remember(controller) {
        mutableStateOf(controller?.let { it.playbackSnapshot(it.playbackQueue()) } ?: PlaybackState())
    }
    DisposableEffect(controller) {
        val listener = object : Player.Listener {
            override fun onEvents(player: Player, events: Player.Events) {
                val queue = if (events.contains(Player.EVENT_TIMELINE_CHANGED) ||
                    events.contains(Player.EVENT_SHUFFLE_MODE_ENABLED_CHANGED)
                ) player.playbackQueue() else state.queue
                state = player.playbackSnapshot(queue)
            }
        }
        controller?.addListener(listener)
        onDispose { controller?.removeListener(listener) }
    }
    return state
}

@Composable
internal fun PlaybackBar(controller: MediaController?, onOpen: () -> Unit) {
    val state = rememberPlaybackState(controller)
    Surface(color = MaterialTheme.colorScheme.surfaceVariant) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(
                modifier = Modifier.weight(1f)
                    .clickable(enabled = state.item != null, onClickLabel = "再生画面を開く", onClick = onOpen)
                    .padding(8.dp),
            ) {
                Text(state.item?.title() ?: "再生していません", maxLines = 1, overflow = TextOverflow.Ellipsis)
                state.item?.mediaMetadata?.artist?.let {
                    Text(it.toString(), style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            state.item?.let {
                PlayPauseButton(controller, state)
                TextButton(onClick = { controller?.seekToNext() }, enabled = state.canNext) { Text("次へ") }
            }
        }
    }
}

@Composable
internal fun PlaybackScreen(controller: MediaController?, onClose: () -> Unit, modifier: Modifier = Modifier) {
    val state = rememberPlaybackState(controller)
    BackHandler(onBack = onClose)
    val item = state.item
    val context = LocalContext.current

    LazyColumn(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        item {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                TextButton(onClick = onClose) { Text("閉じる") }
                // 対応端末ではシステムのダイアログでイヤホンやスピーカーを切り替える。
                if (Build.VERSION.SDK_INT >= 34 && item != null) {
                    TextButton(onClick = { MediaRouter2.getInstance(context).showSystemOutputSwitcher() }) {
                        Text("出力先")
                    }
                }
            }
            if (item != null) PlaybackArtwork(item.mediaMetadata.artworkUri, Modifier.fillMaxWidth())
            Text("再生中", style = MaterialTheme.typography.titleLarge)
            Text(
                item?.title() ?: "再生していません",
                style = MaterialTheme.typography.headlineSmall,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            item?.mediaMetadata?.let { metadata ->
                val subtitle = listOfNotNull(metadata.artist, metadata.albumTitle).joinToString(" ・ ")
                if (subtitle.isNotBlank()) Text(subtitle, style = MaterialTheme.typography.bodyMedium)
            }
            state.error?.let { Text("再生できませんでした", color = MaterialTheme.colorScheme.error) }
        }
        if (item != null && controller != null) {
            item { PlaybackSeekBar(controller, state) }
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    TextButton(onClick = { controller.seekToPrevious() }, enabled = state.canPrevious) { Text("前へ") }
                    PlayPauseButton(controller, state)
                    TextButton(onClick = { controller.seekToNext() }, enabled = state.canNext) { Text("次へ") }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    TextButton(
                        onClick = { controller.shuffleModeEnabled = !state.shuffled },
                        enabled = state.canShuffle,
                    ) { Text(if (state.shuffled) "シャッフル入" else "シャッフル切") }
                    TextButton(
                        onClick = {
                            controller.repeatMode = when (state.repeatMode) {
                                Player.REPEAT_MODE_OFF -> Player.REPEAT_MODE_ALL
                                Player.REPEAT_MODE_ALL -> Player.REPEAT_MODE_ONE
                                else -> Player.REPEAT_MODE_OFF
                            }
                        },
                        enabled = state.canRepeat,
                    ) {
                        Text(when (state.repeatMode) {
                            Player.REPEAT_MODE_ONE -> "1 曲リピート"
                            Player.REPEAT_MODE_ALL -> "全曲リピート"
                            else -> "リピート切"
                        })
                    }
                }
                HorizontalDivider()
                Text("再生キュー", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 8.dp))
            }
            // キューを開いている間も、現在の曲と選択先の位置はセッションから取得する。
            items(state.queue.size) { position ->
                val (index, queued) = state.queue[position]
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(
                        modifier = Modifier.weight(1f)
                            .heightIn(min = 48.dp)
                            .clickable(enabled = controller.isCommandAvailable(Player.COMMAND_SEEK_TO_MEDIA_ITEM)) {
                                if (controller.mediaItemCount > index && controller.getMediaItemAt(index) == queued) {
                                    controller.seekToDefaultPosition(index)
                                    if (controller.playerError != null) controller.prepare()
                                    controller.play()
                                }
                            }
                            .padding(vertical = 8.dp),
                    ) {
                        Text(
                            queued.title(),
                            color = if (index == state.index) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        queued.mediaMetadata.artist?.let { Text(it.toString(), style = MaterialTheme.typography.bodySmall) }
                    }
                    // 再生中の曲は残し、手動で並べた順はシャッフルを切っているときに編集する。
                    if (state.canEditQueue && index != state.index) {
                        if (!state.shuffled) {
                            TextButton(
                                onClick = { controller.moveQueuedTrack(index, queued, -1) },
                                enabled = index > 0 && index - 1 != state.index,
                                modifier = Modifier.semantics { contentDescription = "一つ前へ移動" },
                            ) { Text("↑") }
                            TextButton(
                                onClick = { controller.moveQueuedTrack(index, queued, 1) },
                                enabled = index + 1 < state.queue.size && index + 1 != state.index,
                                modifier = Modifier.semantics { contentDescription = "一つ後ろへ移動" },
                            ) { Text("↓") }
                        }
                        TextButton(onClick = {
                            if (controller.currentMediaItemIndex != index &&
                                controller.mediaItemCount > index && controller.getMediaItemAt(index) == queued
                            ) controller.removeMediaItem(index)
                        }) { Text("外す") }
                    }
                }
            }
        }
    }
}

private fun Player.moveQueuedTrack(index: Int, item: MediaItem, delta: Int) {
    val destination = index + delta
    if (shuffleModeEnabled || index !in 0 until mediaItemCount || destination !in 0 until mediaItemCount ||
        currentMediaItemIndex == index || currentMediaItemIndex == destination || getMediaItemAt(index) != item
    ) return
    moveMediaItem(index, destination)
}

@Composable
internal fun PlaybackArtwork(uri: Uri?, modifier: Modifier = Modifier, size: Dp = 180.dp) {
    // 曲が変わったら前の画像をすぐに外す。通信できない場合は代替表示のまま再生できる。
    androidx.compose.runtime.key(uri) {
        val artwork by produceState<ImageBitmap?>(null) {
            if (uri == null) return@produceState
            value = withContext(Dispatchers.IO) {
                try {
                    val connection = URL(uri.toString()).openConnection().apply {
                        connectTimeout = 4_000
                        readTimeout = 4_000
                    }
                    connection.getInputStream().use { BitmapFactory.decodeStream(it)?.asImageBitmap() }
                } catch (_: IOException) {
                    null
                }
            }
        }
        Box(modifier = modifier, contentAlignment = Alignment.Center) {
            val image = artwork
            if (image == null) {
                Surface(modifier = Modifier.size(size), color = MaterialTheme.colorScheme.surfaceVariant) {
                    Box(contentAlignment = Alignment.Center) {
                        Text("♪", style = if (size < 80.dp) MaterialTheme.typography.titleMedium else MaterialTheme.typography.displayMedium)
                    }
                }
            } else {
                Image(image, contentDescription = "ジャケット", modifier = Modifier.size(size))
            }
        }
    }
}

@Composable
private fun PlayPauseButton(controller: MediaController?, state: PlaybackState) {
    TextButton(
        onClick = {
            controller?.let {
                if (it.playWhenReady && it.playerError == null && it.playbackState != Player.STATE_ENDED) {
                    it.pause()
                } else {
                    if (it.playerError != null) it.prepare()
                    if (it.playbackState == Player.STATE_ENDED) it.seekToDefaultPosition()
                    it.play()
                }
            }
        },
        enabled = controller?.isCommandAvailable(Player.COMMAND_PLAY_PAUSE) == true,
    ) {
        Text(if (state.playWhenReady && state.error == null) "一時停止" else "再生")
    }
}

@Composable
private fun PlaybackSeekBar(controller: MediaController, state: PlaybackState) {
    var position by remember(controller) { mutableLongStateOf(0L) }
    var duration by remember(controller) { mutableLongStateOf(0L) }
    var pendingSeek by remember(controller, state.index, state.item) { mutableStateOf<Float?>(null) }
    LaunchedEffect(controller, state.index, state.item) {
        // バックグラウンドでは既存の再生サービスが進み、詳細画面を開いている間だけ表示を更新する。
        while (true) {
            position = controller.currentPosition.coerceAtLeast(0L)
            duration = controller.duration.coerceAtLeast(0L)
            delay(250)
        }
    }
    val progress = if (duration > 0) (position.toDouble() / duration).toFloat().coerceIn(0f, 1f) else 0f
    val shown = pendingSeek ?: progress
    Slider(
        value = shown,
        onValueChange = { pendingSeek = it },
        onValueChangeFinished = {
            pendingSeek?.let { fraction ->
                val latestDuration = controller.duration
                if (latestDuration > 0 && controller.currentMediaItemIndex == state.index &&
                    controller.currentMediaItem == state.item &&
                    controller.isCommandAvailable(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM)
                ) {
                    val target = (fraction.toDouble() * latestDuration).toLong()
                    controller.seekTo(target)
                    position = target
                }
            }
            pendingSeek = null
        },
        enabled = state.canSeek && duration > 0,
    )
    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(playbackTime((shown.toDouble() * duration).toLong()), style = MaterialTheme.typography.bodySmall)
        Text(playbackTime(duration), style = MaterialTheme.typography.bodySmall)
    }
}

private fun MediaItem.title(): String = mediaMetadata.title?.toString()?.takeIf(String::isNotBlank) ?: mediaId

private fun playbackTime(milliseconds: Long): String {
    val seconds = milliseconds / 1000
    val minutes = seconds / 60
    val secondsText = (seconds % 60).toString().padStart(2, '0')
    if (minutes < 60) return "$minutes:$secondsText"
    val minutesText = (minutes % 60).toString().padStart(2, '0')
    return "${minutes / 60}:$minutesText:$secondsText"
}
