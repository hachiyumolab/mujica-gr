package com.hachiyumolab.mujica

import android.media.MediaRouter2
import android.os.Build
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.min
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import kotlinx.coroutines.delay

// 通知やロック画面からの操作も、同じセッションの変更として画面に反映する。
internal data class PlaybackState(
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
    val loading: Boolean = false,
)

internal data class QueuedTrack(val index: Int, val item: MediaItem)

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
    loading = playWhenReady && playbackState == Player.STATE_BUFFERING && playerError == null,
)

@Composable
internal fun rememberPlaybackState(controller: MediaController?): PlaybackState {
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

// 画面の下の小さなプレーヤー。曲が無いときは出さない
@Composable
internal fun MiniPlayer(model: AppModel, controller: MediaController?, state: PlaybackState, modifier: Modifier = Modifier) {
    val item = state.item ?: return
    TrackSwipeArea(controller, modifier.fillMaxWidth()) {
        Surface(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp),
            shape = MaterialTheme.shapes.large,
            color = MaterialTheme.colorScheme.surfaceContainer,
            border = androidx.compose.foundation.BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
        ) {
            Row(
                Modifier.clickable(onClickLabel = "再生画面を開く") { model.playerOpen = true }.padding(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Cover(artworkOf(model, item, 160), Modifier.size(46.dp))
                Column(Modifier.weight(1f).padding(horizontal = 10.dp)) {
                    Text(item.title(), style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(
                        if (state.error != null) "再生できませんでした" else item.mediaMetadata.artist?.toString().orEmpty(),
                        style = MaterialTheme.typography.bodySmall,
                        color = if (state.error != null) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                IconButton(onClick = { controller?.seekToPrevious() }, enabled = state.canPrevious) { Icon(MujicaIcons.Previous, "前の曲") }
                PlayPauseButton(controller, state, 44.dp)
                IconButton(onClick = { controller?.seekToNext() }, enabled = state.canNext) { Icon(MujicaIcons.Next, "次の曲") }
            }
        }
    }
}

// 再生中の曲のジャケット。曲の一覧にあれば、画面の大きさに合う画像を頼む
private fun artworkOf(model: AppModel, item: MediaItem, size: Int): String? =
    Covers.of(model.baseUrl, model.byId[item.mediaId], size) ?: item.mediaMetadata.artworkUri?.toString()

@Composable
internal fun PlaybackScreen(
    model: AppModel,
    controller: MediaController?,
    state: PlaybackState,
    modifier: Modifier = Modifier,
    drag: Modifier = Modifier, // 指で下げて閉じる操作（再生キューの一覧では使わない）
) {
    var showQueue by rememberSaveable { mutableStateOf(false) }
    val item = state.item
    val context = LocalContext.current
    androidx.activity.compose.BackHandler(enabled = showQueue) { showQueue = false }

    Column(modifier.fillMaxSize()) {
        Row(drag.fillMaxWidth().padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = { if (showQueue) showQueue = false else model.playerOpen = false }) {
                Icon(MujicaIcons.Down, if (showQueue) "再生キューを閉じる" else "再生画面を閉じる")
            }
            Text(
                if (showQueue) "再生キュー" else "",
                Modifier.weight(1f),
                style = MaterialTheme.typography.titleMedium,
            )
            // 対応端末では、システムの小窓でイヤホンやスピーカーを切り替える
            if (Build.VERSION.SDK_INT >= 34 && item != null) {
                IconButton(onClick = { MediaRouter2.getInstance(context).showSystemOutputSwitcher() }) {
                    Icon(MujicaIcons.Speaker, "出力先")
                }
            }
        }
        if (item == null || controller == null) {
            EmptyState("再生していません", "曲を選ぶと再生します")
            return@Column
        }
        if (showQueue) {
            Queue(model, controller, state, Modifier.weight(1f))
            Controls(controller, state, Modifier.padding(bottom = 12.dp))
        } else {
            TrackSwipeArea(controller, Modifier.weight(1f).fillMaxWidth().then(drag)) {
                SeekTapArea(controller, Modifier.fillMaxSize()) {
                    NowPlaying(model, controller, state, item, Modifier.fillMaxSize()) { showQueue = true }
                }
            }
        }
    }
}

@Composable
private fun NowPlaying(
    model: AppModel,
    controller: MediaController,
    state: PlaybackState,
    item: MediaItem,
    modifier: Modifier,
    openQueue: () -> Unit,
) {
    BoxWithConstraints(modifier.fillMaxWidth()) {
        // 横向きや背の低い画面では、ジャケットを左に、操作を右に置く
        val wide = maxWidth > maxHeight
        val art: Dp = if (wide) min(maxHeight - 24.dp, maxWidth * 0.42f) else min(maxWidth - 48.dp, maxHeight * 0.48f)
        val cover = @Composable {
            Cover(artworkOf(model, item, 960), Modifier.size(art), corner = 12.dp, description = "ジャケット")
        }
        val details = @Composable { detailModifier: Modifier ->
            Column(detailModifier, horizontalAlignment = Alignment.CenterHorizontally) {
                TrackDetails(model, controller, state, item, openQueue)
            }
        }
        if (wide) {
            Row(Modifier.fillMaxSize().padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                cover()
                Spacer(Modifier.width(16.dp))
                details(Modifier.weight(1f).verticalScroll(rememberScrollState()))
            }
        } else {
            Column(
                Modifier.fillMaxSize().verticalScroll(rememberScrollState()),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                cover()
                details(Modifier.fillMaxWidth().padding(top = 20.dp))
            }
        }
    }
}

@Composable
private fun TrackDetails(
    model: AppModel,
    controller: MediaController,
    state: PlaybackState,
    item: MediaItem,
    openQueue: () -> Unit,
) {
    val actions = LocalActions.current
    val track = model.byId[item.mediaId]
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    Text(
        item.title(),
        Modifier.padding(horizontal = 24.dp),
        style = MaterialTheme.typography.titleLarge,
        textAlign = TextAlign.Center,
        maxLines = 2,
        overflow = TextOverflow.Ellipsis,
    )
    item.mediaMetadata.artist?.toString()?.takeIf(String::isNotBlank)?.let { artist ->
        Text(
            artist,
            Modifier
                .clickable(enabled = track != null, onClickLabel = "アーティストを開く") {
                    track?.let { model.open(Screen.ArtistPage(artistNamesOf(it).first())) }
                }
                .padding(horizontal = 24.dp, vertical = 4.dp),
            style = MaterialTheme.typography.bodyLarge,
            textAlign = TextAlign.Center,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
    item.mediaMetadata.albumTitle?.toString()?.takeIf(String::isNotBlank)?.let { album ->
        Text(
            album,
            Modifier
                .clickable(enabled = track != null, onClickLabel = "アルバムを開く") {
                    track?.let { model.open(Screen.AlbumPage(it.albumKey)) }
                }
                .padding(horizontal = 24.dp),
            style = MaterialTheme.typography.bodyMedium,
            color = muted,
            textAlign = TextAlign.Center,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
    state.error?.let { error ->
        Text(
            if (error.errorCode in 2000..2999) "音声を読み込めませんでした。接続を確認して、もう一度お試しください。" else "再生できませんでした。",
            Modifier.padding(horizontal = 24.dp, vertical = 8.dp),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.error,
            textAlign = TextAlign.Center,
        )
    }
    if (track != null && track.deviceUri == null) {
        model.marks.revision
        val favorite = model.isMarked(TrackMark.FAVORITE, track)
        val starred = model.isMarked(TrackMark.STAR, track)
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            IconButton(onClick = { model.toggleMark(TrackMark.FAVORITE, track) }) {
                Icon(
                    if (favorite) MujicaIcons.Heart else MujicaIcons.HeartOutline,
                    if (favorite) "お気に入りから外す" else "お気に入りに追加",
                    tint = if (favorite) LocalMarkColors.current.like else muted,
                )
            }
            IconButton(onClick = { model.toggleMark(TrackMark.STAR, track) }) {
                Icon(
                    if (starred) MujicaIcons.Star else MujicaIcons.StarOutline,
                    if (starred) "スターを外す" else "スターを付ける",
                    tint = if (starred) LocalMarkColors.current.star else muted,
                )
            }
        }
    }
    Column(
        Modifier.fillMaxWidth().pointerInput(Unit) { detectTapGestures { } },
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        PlaybackSeekBar(controller, state)
        Controls(controller, state)
        Row(Modifier.padding(top = 8.dp, bottom = 8.dp), horizontalArrangement = Arrangement.spacedBy(48.dp)) {
            IconButton(onClick = openQueue) { Icon(MujicaIcons.Queue, "再生キュー", tint = muted) }
            if (track != null && track.deviceUri == null && model.baseUrl.isNotBlank()) {
                IconButton(onClick = { actions.pickPlaylist(listOf(track)) }) { Icon(MujicaIcons.Add, "プレイリストに追加", tint = muted) }
            }
        }
    }
}

// シャッフル・曲送り・再生・リピート
@Composable
private fun Controls(controller: MediaController, state: PlaybackState, modifier: Modifier = Modifier) {
    val accent = MaterialTheme.colorScheme.primary
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    Row(
        modifier.fillMaxWidth().padding(horizontal = 12.dp),
        horizontalArrangement = Arrangement.SpaceEvenly,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconButton(onClick = { controller.shuffleModeEnabled = !state.shuffled }, enabled = state.canShuffle) {
            Icon(MujicaIcons.Shuffle, if (state.shuffled) "シャッフル：オン" else "シャッフル：オフ", tint = if (state.shuffled) accent else muted)
        }
        IconButton(onClick = { controller.seekToPrevious() }, enabled = state.canPrevious, modifier = Modifier.size(56.dp)) {
            Icon(MujicaIcons.Previous, "前の曲", Modifier.size(34.dp))
        }
        PlayPauseButton(controller, state, 68.dp)
        IconButton(onClick = { controller.seekToNext() }, enabled = state.canNext, modifier = Modifier.size(56.dp)) {
            Icon(MujicaIcons.Next, "次の曲", Modifier.size(34.dp))
        }
        IconButton(
            onClick = {
                controller.repeatMode = when (state.repeatMode) {
                    Player.REPEAT_MODE_OFF -> Player.REPEAT_MODE_ALL
                    Player.REPEAT_MODE_ALL -> Player.REPEAT_MODE_ONE
                    else -> Player.REPEAT_MODE_OFF
                }
            },
            enabled = state.canRepeat,
        ) {
            Icon(
                if (state.repeatMode == Player.REPEAT_MODE_ONE) MujicaIcons.RepeatOne else MujicaIcons.Repeat,
                when (state.repeatMode) {
                    Player.REPEAT_MODE_ONE -> "リピート：1 曲"
                    Player.REPEAT_MODE_ALL -> "リピート：すべて"
                    else -> "リピート：オフ"
                },
                tint = if (state.repeatMode == Player.REPEAT_MODE_OFF) muted else accent,
            )
        }
    }
}

// 再生する順の一覧。再生中の曲は残し、手で並べ替えるのはシャッフルがオフのとき
@Composable
private fun Queue(model: AppModel, controller: MediaController, state: PlaybackState, modifier: Modifier) {
    val current = state.queue.indexOfFirst { it.index == state.index }.coerceAtLeast(0)
    val list = rememberLazyListState(current)
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    LazyColumn(modifier.fillMaxWidth(), state = list, contentPadding = PaddingValues(bottom = 8.dp)) {
        items(state.queue.size) { position ->
            val (index, queued) = state.queue[position]
            val playing = index == state.index
            Row(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 60.dp)
                    .background(if (playing) MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.5f) else Color.Transparent)
                    .clickable(enabled = controller.isCommandAvailable(Player.COMMAND_SEEK_TO_MEDIA_ITEM), onClickLabel = "この曲を再生") {
                        if (controller.mediaItemCount > index && controller.getMediaItemAt(index) == queued) {
                            controller.seekToDefaultPosition(index)
                            if (controller.playerError != null) controller.prepare()
                            controller.play()
                        }
                    }
                    .padding(start = 16.dp, end = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Cover(artworkOf(model, queued, 160), Modifier.size(44.dp))
                Column(Modifier.weight(1f).padding(horizontal = 10.dp, vertical = 8.dp)) {
                    Text(
                        queued.title(),
                        color = if (playing) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        queued.mediaMetadata.artist?.toString().orEmpty(),
                        style = MaterialTheme.typography.bodySmall,
                        color = muted,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                if (state.canEditQueue && !playing) {
                    if (!state.shuffled) {
                        IconButton(
                            onClick = { controller.moveQueuedTrack(index, queued, -1) },
                            enabled = index > 0 && index - 1 != state.index,
                            modifier = Modifier.size(40.dp),
                        ) { Icon(MujicaIcons.Up, "上に移動") }
                        IconButton(
                            onClick = { controller.moveQueuedTrack(index, queued, 1) },
                            enabled = index + 1 < state.queue.size && index + 1 != state.index,
                            modifier = Modifier.size(40.dp),
                        ) { Icon(MujicaIcons.Down, "下に移動") }
                    }
                    IconButton(
                        onClick = {
                            if (controller.currentMediaItemIndex != index &&
                                controller.mediaItemCount > index && controller.getMediaItemAt(index) == queued
                            ) controller.removeMediaItem(index)
                        },
                        modifier = Modifier.size(40.dp),
                    ) { Icon(MujicaIcons.Close, "キューから削除") }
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
private fun PlayPauseButton(controller: MediaController?, state: PlaybackState, size: Dp) {
    val playing = state.playWhenReady && state.error == null
    Box(Modifier.size(size), contentAlignment = Alignment.Center) {
        // 読み込んでいる間は、ボタンの周りに輪を回す
        if (state.loading) {
            CircularProgressIndicator(Modifier.requiredSize(size + 8.dp).semantics { contentDescription = "読み込み中" }, strokeWidth = 2.dp)
        }
        FilledIconButton(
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
            modifier = Modifier.size(size),
            shape = CircleShape,
        ) {
            Icon(if (playing) MujicaIcons.Pause else MujicaIcons.Play, if (playing) "一時停止" else "再生", Modifier.size(size * 0.5f))
        }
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
        modifier = Modifier.padding(horizontal = 20.dp).semantics { contentDescription = "再生位置" },
    )
    Row(Modifier.fillMaxWidth().padding(horizontal = 24.dp), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(clockTime((shown.toDouble() * duration).toLong()), style = MaterialTheme.typography.bodySmall)
        Text(clockTime(duration), style = MaterialTheme.typography.bodySmall)
    }
}

private fun MediaItem.title(): String = mediaMetadata.title?.toString()?.takeIf(String::isNotBlank) ?: mediaId

