package jp.mujica.gr.ui

import android.content.ComponentName
import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.Timeline
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import jp.mujica.gr.Names
import jp.mujica.gr.PlaybackService
import jp.mujica.gr.Track

// 今の曲（画面に出す情報）
data class NowPlaying(
    val id: String,
    val title: String,
    val artist: String,
    val album: String,
    val albumArtist: String,
    val artworkUri: String?,
)

// キューの 1 曲（index はキューの中の位置。外す・飛ぶときに使う）
data class QueueEntry(val index: Int, val id: String, val title: String, val artist: String, val artworkUri: String?)

// 曲を再生の 1 件にする。source は音声の場所（端末に保存済みならそのファイル、無ければ Mujica の URL）。
// 曲の情報とジャケットは、ロック画面と通知にもそのまま出る
fun mediaItemOf(track: Track, source: String, artworkUri: String?): MediaItem =
    MediaItem.Builder()
        .setMediaId(track.id)
        .setUri(source)
        .setMediaMetadata(
            MediaMetadata.Builder()
                .setTitle(Names.title(track))
                .setArtist(Names.artist(track))
                .setAlbumTitle(Names.album(track))
                .setAlbumArtist(Names.albumArtist(track))
                .setArtworkUri(artworkUri?.let { Uri.parse(it) })
                .build(),
        )
        .build()

private fun MediaItem.toNowPlaying(): NowPlaying = NowPlaying(
    id = mediaId,
    title = mediaMetadata.title?.toString() ?: mediaId,
    artist = mediaMetadata.artist?.toString().orEmpty(),
    album = mediaMetadata.albumTitle?.toString().orEmpty(),
    albumArtist = mediaMetadata.albumArtist?.toString().orEmpty(),
    artworkUri = mediaMetadata.artworkUri?.toString(),
)

// 再生の状態と操作。再生の本体は PlaybackService（バックグラウンドでも続く）にあり、ここは MediaController で操作する。
// シャッフルは Media3 の仕組みを使わず、キューの並びそのものを並べ替える（デスクトップと同じ考え）。
// Media3 のシャッフルでは「次に再生」で足した曲がばらばらの位置に入り、始める曲より前に並んだ曲が流れないことがあるため。
class PlayerStore {
    var controller by mutableStateOf<MediaController?>(null)
        private set
    var now by mutableStateOf<NowPlaying?>(null)
        private set
    var isPlaying by mutableStateOf(false)
        private set
    var shuffle by mutableStateOf(false) // シャッフル中か（キューの並びをばらばらにしているか）
        private set
    var repeatMode by mutableIntStateOf(Player.REPEAT_MODE_OFF)
        private set
    var queueVersion by mutableIntStateOf(0) // キューが変わるたびに増える（キューの一覧を作り直す合図）
        private set
    var error by mutableStateOf<String?>(null)

    // 選んだときの並び（曲の ID）。シャッフルをやめたとき、残りの曲をこの順に戻す
    private var baseOrder: List<String> = emptyList()

    private val listener = object : Player.Listener {
        override fun onIsPlayingChanged(playing: Boolean) {
            isPlaying = playing
        }

        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
            now = mediaItem?.toNowPlaying()
            error = null
            queueVersion += 1
        }

        override fun onRepeatModeChanged(mode: Int) {
            repeatMode = mode
        }

        override fun onTimelineChanged(timeline: Timeline, reason: Int) {
            queueVersion += 1
            if (timeline.isEmpty) now = null
        }

        override fun onPlayerError(e: PlaybackException) {
            error = "再生できませんでした（${e.errorCodeName}）"
        }
    }

    fun attach(c: MediaController) {
        controller = c
        c.addListener(listener)
        isPlaying = c.isPlaying
        repeatMode = c.repeatMode
        now = c.currentMediaItem?.toNowPlaying()
        queueVersion += 1
    }

    fun detach() {
        controller?.removeListener(listener)
        controller = null
    }

    // 並びを差し替えて、start 番目から流す。シャッフル中なら、選んだ曲のあとをばらばらにする
    fun playList(items: List<MediaItem>, start: Int) {
        val c = controller ?: return
        if (items.isEmpty()) return
        val first = start.coerceIn(0, items.size - 1)
        baseOrder = items.map { it.mediaId }
        val queue = if (shuffle) listOf(items[first]) + (items.take(first) + items.drop(first + 1)).shuffled() else items
        c.setMediaItems(queue, if (shuffle) 0 else first, 0L)
        c.prepare()
        c.play()
    }

    // 見出しの「シャッフル」：シャッフルをオンにして、どの曲から始まるかもばらばらにする（デスクトップと同じ）
    fun playShuffled(items: List<MediaItem>) {
        val c = controller ?: return
        if (items.isEmpty()) return
        shuffle = true
        baseOrder = items.map { it.mediaId }
        c.setMediaItems(items.shuffled(), 0, 0L)
        c.prepare()
        c.play()
    }

    fun toggle() {
        val c = controller ?: return
        if (c.isPlaying) {
            c.pause()
            return
        }
        // 最後まで流れて止まっていたら、今の曲の頭から
        if (c.playbackState == Player.STATE_ENDED) c.seekTo(0L)
        if (c.playbackState == Player.STATE_IDLE) c.prepare()
        c.play()
    }

    // 前の曲。少し聴き進めていれば、今の曲の頭に戻す（Media3 の決まり。デスクトップと同じ動き）
    fun prev() {
        controller?.seekToPrevious()
    }

    fun next() {
        controller?.seekToNext()
    }

    fun seekTo(ms: Long) {
        controller?.seekTo(ms.coerceAtLeast(0L))
    }

    // シャッフルの切り替え。今の曲はそのまま流し、そのあとの曲だけを並べ替える（オフなら選んだときの順に戻す）
    fun toggleShuffle() {
        val c = controller
        shuffle = !shuffle
        if (c == null || c.mediaItemCount == 0) return
        val current = c.currentMediaItemIndex
        val count = c.mediaItemCount
        if (current + 1 >= count) return
        val rest = (current + 1 until count).map { c.getMediaItemAt(it) }
        val reordered = if (shuffle) {
            rest.shuffled()
        } else {
            // 選んだときの順に戻す（あとから足した曲は、足した順のまま最後に）
            val position = baseOrder.withIndex().associate { (i, id) -> id to i }
            rest.sortedBy { position[it.mediaId] ?: Int.MAX_VALUE }
        }
        c.removeMediaItems(current + 1, count)
        c.addMediaItems(reordered)
    }

    // リピートの切り替え：オフ → すべて → 1 曲 → オフ（デスクトップと同じ順）
    fun cycleRepeat() {
        val c = controller ?: return
        c.repeatMode = when (c.repeatMode) {
            Player.REPEAT_MODE_OFF -> Player.REPEAT_MODE_ALL
            Player.REPEAT_MODE_ALL -> Player.REPEAT_MODE_ONE
            else -> Player.REPEAT_MODE_OFF
        }
    }

    // 今の曲のすぐ後に、並べた順に差し込む（何も流れていなければ、すぐ流す）
    fun playNext(items: List<MediaItem>) {
        val c = controller ?: return
        if (items.isEmpty()) return
        if (c.mediaItemCount == 0) {
            playList(items, 0)
            return
        }
        c.addMediaItems(c.currentMediaItemIndex + 1, items)
        baseOrder = baseOrder + items.map { it.mediaId }
    }

    // キューの最後に足す（何も流れていなければ、すぐ流す）
    fun addToQueue(items: List<MediaItem>) {
        val c = controller ?: return
        if (items.isEmpty()) return
        if (c.mediaItemCount == 0) {
            playList(items, 0)
            return
        }
        c.addMediaItems(items)
        baseOrder = baseOrder + items.map { it.mediaId }
    }

    // これから流れる曲（今の曲の次から、並び順）
    fun upcoming(): List<QueueEntry> {
        val c = controller ?: return emptyList()
        val start = c.currentMediaItemIndex + 1
        if (start >= c.mediaItemCount) return emptyList()
        return (start until c.mediaItemCount).map { i ->
            val item = c.getMediaItemAt(i)
            QueueEntry(
                index = i,
                id = item.mediaId,
                title = item.mediaMetadata.title?.toString() ?: item.mediaId,
                artist = item.mediaMetadata.artist?.toString().orEmpty(),
                artworkUri = item.mediaMetadata.artworkUri?.toString(),
            )
        }
    }

    // キューの index 番目（これから流れる曲）を外す
    fun removeAt(index: Int) {
        val c = controller ?: return
        if (index > c.currentMediaItemIndex && index < c.mediaItemCount) c.removeMediaItem(index)
    }

    // これから流れる曲を全部外す（今の曲は流したまま。前の曲で戻れる曲も残す）
    fun clearUpcoming() {
        val c = controller ?: return
        val start = c.currentMediaItemIndex + 1
        if (start < c.mediaItemCount) c.removeMediaItems(start, c.mediaItemCount)
    }

    // キューの index 番目へ飛ぶ
    fun jumpTo(index: Int) {
        val c = controller ?: return
        if (index !in 0 until c.mediaItemCount) return
        c.seekTo(index, 0L)
        c.play()
    }
}

// 再生サービスへつなぐ。つながるまでは controller が null（ボタンは押せない）
@Composable
fun rememberPlayerStore(): PlayerStore {
    val context = LocalContext.current
    val store = remember { PlayerStore() }
    DisposableEffect(context) {
        val token = SessionToken(context, ComponentName(context, PlaybackService::class.java))
        val future = MediaController.Builder(context, token).buildAsync()
        future.addListener(
            { runCatching { future.get() }.getOrNull()?.let { store.attach(it) } },
            ContextCompat.getMainExecutor(context),
        )
        onDispose {
            store.detach()
            MediaController.releaseFuture(future)
        }
    }
    return store
}
