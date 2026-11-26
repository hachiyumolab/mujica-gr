package jp.mujica.gr

import android.content.ComponentName
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.item
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import kotlinx.coroutines.launch

// 一度に読む曲の数（続きは「続きを読む」で読む）
private const val PAGE_SIZE = 200

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme {
                Surface(modifier = Modifier.fillMaxSize()) {
                    MujicaScreen()
                }
            }
        }
    }
}

@Composable
fun MujicaScreen() {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    var baseUrl by remember { mutableStateOf(ConnectionSettings.baseUrl(context)) }
    var editingUrl by remember { mutableStateOf(baseUrl.isBlank()) }
    var urlText by remember { mutableStateOf(baseUrl) }
    var query by remember { mutableStateOf("") }
    var tracks by remember { mutableStateOf<List<Track>>(emptyList()) }
    var total by remember { mutableIntStateOf(0) }
    var loading by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }
    // 検索は「検索」を押したときの語で読む（入力の途中で何度も読まないように）
    var submittedQuery by remember { mutableStateOf("") }

    val controller = rememberPlaybackController()
    var isPlaying by remember { mutableStateOf(false) }
    var nowTitle by remember { mutableStateOf<String?>(null) }
    // 再生の状態（再生中か、今の曲）を、プレーヤーから受け取る
    DisposableEffect(controller) {
        val player = controller ?: return@DisposableEffect onDispose {}
        isPlaying = player.isPlaying
        nowTitle = player.currentMediaItem?.mediaMetadata?.title?.toString()
        val listener = object : Player.Listener {
            override fun onIsPlayingChanged(playing: Boolean) {
                isPlaying = playing
            }

            override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
                nowTitle = mediaItem?.mediaMetadata?.title?.toString()
            }
        }
        player.addListener(listener)
        onDispose { player.removeListener(listener) }
    }

    // 接続先か検索語が変わったら、曲の一覧の最初のページを読み直す
    LaunchedEffect(baseUrl, submittedQuery) {
        if (baseUrl.isBlank()) return@LaunchedEffect
        loading = true
        message = null
        try {
            val page = MujicaApi.listTracks(baseUrl, submittedQuery, PAGE_SIZE, 0)
            tracks = page.items
            total = page.total
        } catch (e: Exception) {
            tracks = emptyList()
            total = 0
            message = "曲の一覧を読めませんでした：${e.message}"
        } finally {
            loading = false
        }
    }

    Column(modifier = Modifier.fillMaxSize().padding(16.dp)) {
        Text(text = "Mujic@ GR", style = MaterialTheme.typography.headlineSmall)

        // 接続先の設定。保存すると、そのまま一覧を読む
        if (editingUrl) {
            OutlinedTextField(
                value = urlText,
                onValueChange = { urlText = it },
                label = { Text("Mujica の URL（例: http://100.x.y.z:3920）") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = {
                    scope.launch {
                        message = null
                        try {
                            MujicaApi.health(urlText)
                            ConnectionSettings.saveBaseUrl(context, urlText)
                            baseUrl = urlText.trim()
                            editingUrl = false
                        } catch (e: Exception) {
                            message = "接続できませんでした：${e.message}"
                        }
                    }
                }) {
                    Text("保存して接続")
                }
                if (baseUrl.isNotBlank()) {
                    TextButton(onClick = { editingUrl = false; urlText = baseUrl }) { Text("やめる") }
                }
            }
        } else {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(text = baseUrl, modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodySmall)
                TextButton(onClick = { editingUrl = true }) { Text("接続先を変える") }
            }
        }

        // 検索
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                label = { Text("検索") },
                singleLine = true,
                modifier = Modifier.weight(1f),
            )
            Button(onClick = { submittedQuery = query.trim() }, enabled = baseUrl.isNotBlank()) { Text("検索") }
        }

        message?.let { Text(text = it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(vertical = 8.dp)) }

        // 曲の一覧
        Text(
            text = if (loading) "読み込み中…" else "${tracks.size} / ${total} 曲",
            style = MaterialTheme.typography.labelMedium,
            modifier = Modifier.padding(vertical = 8.dp),
        )
        LazyColumn(modifier = Modifier.weight(1f)) {
            itemsIndexed(tracks) { index, track ->
                TrackRow(
                    track = track,
                    onClick = {
                        if (track.sourceMissing) {
                            message = "Qi Drive にファイルが見つかりません：${track.title ?: track.id}"
                        } else {
                            controller?.let { playFrom(it, baseUrl, tracks, index) }
                        }
                    },
                )
            }
            if (tracks.size < total) {
                item {
                    TextButton(onClick = {
                        scope.launch {
                            loading = true
                            try {
                                val page = MujicaApi.listTracks(baseUrl, submittedQuery, PAGE_SIZE, tracks.size)
                                tracks = tracks + page.items
                                total = page.total
                            } catch (e: Exception) {
                                message = "続きを読めませんでした：${e.message}"
                            } finally {
                                loading = false
                            }
                        }
                    }) {
                        Text("続きを読む")
                    }
                }
            }
        }

        // 再生の操作（前の曲・再生と一時停止・次の曲）
        Column(modifier = Modifier.fillMaxWidth().padding(top = 8.dp)) {
            Text(
                text = nowTitle ?: "再生していません",
                style = MaterialTheme.typography.bodyLarge,
                maxLines = 1,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = { controller?.seekToPrevious() }, enabled = controller != null) { Text("前") }
                Button(onClick = {
                    controller?.let { if (it.isPlaying) it.pause() else it.play() }
                }, enabled = controller != null) {
                    Text(if (isPlaying) "一時停止" else "再生")
                }
                Button(onClick = { controller?.seekToNext() }, enabled = controller != null) { Text("次") }
            }
        }
    }
}

// 一曲分の行（押すと、その曲から再生する）
@Composable
private fun TrackRow(track: Track, onClick: () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(vertical = 8.dp),
    ) {
        Text(
            text = (track.title ?: track.id) + if (track.sourceMissing) "（参照切れ）" else "",
            style = MaterialTheme.typography.bodyLarge,
            maxLines = 1,
        )
        val subtitle = listOfNotNull(track.artist, track.album).joinToString(" ・ ")
        if (subtitle.isNotEmpty()) {
            Text(text = subtitle, style = MaterialTheme.typography.bodySmall, maxLines = 1)
        }
    }
}

// 指定の曲から流す。キューは、表示している一覧の並び順。
private fun playFrom(controller: MediaController, baseUrl: String, list: List<Track>, index: Int) {
    val items = list.map { track ->
        MediaItem.Builder()
            .setMediaId(track.id)
            .setUri(MujicaApi.audioUrl(baseUrl, track.id))
            .setMediaMetadata(
                MediaMetadata.Builder()
                    .setTitle(track.title ?: track.id)
                    .setArtist(track.artist)
                    .build(),
            )
            .build()
    }
    controller.setMediaItems(items, index, 0L)
    controller.prepare()
    controller.play()
}

// 再生サービスへの接続を作る。準備ができるまでは null。
@Composable
private fun rememberPlaybackController(): MediaController? {
    val context = LocalContext.current
    var controller by remember { mutableStateOf<MediaController?>(null) }
    DisposableEffect(context) {
        val token = SessionToken(context, ComponentName(context, PlaybackService::class.java))
        val future = MediaController.Builder(context, token).buildAsync()
        future.addListener({ controller = future.get() }, ContextCompat.getMainExecutor(context))
        onDispose {
            controller?.release()
            MediaController.releaseFuture(future)
        }
    }
    return controller
}
