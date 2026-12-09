package com.hachiyumolab.mujica

import android.content.ComponentName
import android.content.Context
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import android.net.Uri
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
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
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

// 一度に読む曲の数（続きは「続きを読む」で読む）
private const val PAGE_SIZE = 200

// 画面の上で切り替える一覧の種類
private enum class Section { SONGS, PLAYLISTS, SAVED, IMPORTS }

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
    var section by remember { mutableStateOf(Section.SONGS) }
    var query by remember { mutableStateOf("") }
    var tracks by remember { mutableStateOf<List<Track>>(emptyList()) }
    var total by remember { mutableIntStateOf(0) }
    var loading by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }
    // 検索は「検索」を押したときの語で読む（入力の途中で何度も読まないように）
    var submittedQuery by remember { mutableStateOf("") }

    // プレイリスト：一覧と、全部の曲（ID で引けるように）、開いているプレイリスト
    var playlists by remember { mutableStateOf<List<Playlist>>(emptyList()) }
    var libraryById by remember { mutableStateOf<Map<String, Track>>(emptyMap()) }
    var openPlaylist by remember { mutableStateOf<Playlist?>(null) }
    var newPlaylistName by remember { mutableStateOf("") } // 新しいプレイリストの名前
    var renaming by remember { mutableStateOf(false) } // 開いているプレイリストの名前を変えている最中か
    var renameText by remember { mutableStateOf("") }
    var confirmDelete by remember { mutableStateOf(false) } // 削除の確認（二度押しで実行）
    var pickerTrack by remember { mutableStateOf<Track?>(null) } // プレイリストに足す曲（選んでいる最中）
    var uploadFolder by remember { mutableStateOf("") } // 端末から送るときの送り先のフォルダ（空ならルート）
    // 増えると、曲の一覧を読み直す（送った曲を一覧に出すため）
    var reloadTick by remember { mutableIntStateOf(0) }
    // フォルダの一括取り込み：ジョブの一覧と、取り込むフォルダ。操作のたびに増やして読み直す
    var jobs by remember { mutableStateOf<List<ImportJob>>(emptyList()) }
    var importPath by remember { mutableStateOf("") }
    var jobsTick by remember { mutableIntStateOf(0) }

    // 端末に保存した曲：保存・削除のたびに増やして、印と一覧を読み直す
    var savedVersion by remember { mutableIntStateOf(0) }
    var savedIds by remember { mutableStateOf<Set<String>>(emptySet()) }
    var savedTracks by remember { mutableStateOf<List<Track>>(emptyList()) }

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

    // 保存済みの印と、保存済みの一覧を読み直す（保存・削除のたび）
    LaunchedEffect(savedVersion) {
        savedIds = OfflineStore.savedIds(context)
        savedTracks = OfflineStore.savedTracks(context)
    }

    // 接続先か検索語が変わったら、曲の一覧の最初のページを読み直す
    LaunchedEffect(baseUrl, submittedQuery, reloadTick) {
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
            message = "曲の一覧を読み込めませんでした：${e.message}"
        } finally {
            loading = false
        }
    }

    // プレイリストの一覧は、曲の画面（「追加」で選ぶため）でも使う。曲の全部は、プレイリストの画面で初めて読む
    LaunchedEffect(section, baseUrl) {
        if (baseUrl.isBlank()) return@LaunchedEffect
        loading = true
        try {
            playlists = MujicaApi.listPlaylists(baseUrl)
            if (section == Section.PLAYLISTS && libraryById.isEmpty()) {
                libraryById = MujicaApi.listAllTracks(baseUrl).associateBy { it.id }
            }
        } catch (e: Exception) {
            message = "プレイリストを読み込めませんでした：${e.message}"
        } finally {
            loading = false
        }
    }

    // 取り込みの状況を読む（画面を開いたとき、操作のあと。動いている間は数秒ごとに読み直す）
    LaunchedEffect(section, baseUrl, jobsTick) {
        if (section != Section.IMPORTS || baseUrl.isBlank()) return@LaunchedEffect
        while (true) {
            try {
                jobs = MujicaApi.listImportJobs(baseUrl)
            } catch (e: Exception) {
                message = "取り込み状況を取得できませんでした：${e.message}"
                return@LaunchedEffect
            }
            if (jobs.none { ImportJobs.isActive(it.status) }) return@LaunchedEffect
            delay(3000)
        }
    }

    // 曲を端末に保存する（音声を取って、保存済みの印を更新する）
    fun saveTrack(track: Track) {
        scope.launch {
            message = null
            try {
                OfflineStore.save(context, baseUrl, track)
                savedVersion += 1
                message = "「${track.title ?: track.id}」を端末に保存しました"
            } catch (e: Exception) {
                message = "保存できませんでした：${e.message}"
            }
        }
    }

    fun removeTrack(track: Track) {
        scope.launch {
            OfflineStore.remove(context, track.id)
            savedVersion += 1
            message = "「${track.title ?: track.id}」を端末から削除しました"
        }
    }

    // プレイリストの曲の並びを、サーバーに送って置き換える。結果の版で手元の一覧を直す
    fun setTracksOf(target: Playlist, ids: List<String>) {
        scope.launch {
            try {
                val saved = MujicaApi.setPlaylistTracks(baseUrl, target.id, ids)
                playlists = playlists.map { if (it.id == saved.id) saved else it }
                if (openPlaylist?.id == saved.id) openPlaylist = saved
                message = null
            } catch (e: Exception) {
                message = "プレイリストを変更できませんでした：${e.message}"
            }
        }
    }

    fun createPlaylistNow() {
        val name = newPlaylistName
        scope.launch {
            try {
                val created = MujicaApi.createPlaylist(baseUrl, name)
                playlists = playlists + created
                newPlaylistName = ""
                message = "「${created.name}」を作成しました"
            } catch (e: Exception) {
                message = "作成できませんでした：${e.message}"
            }
        }
    }

    fun renameOpenedNow() {
        val target = openPlaylist ?: return
        val name = renameText
        scope.launch {
            try {
                val renamed = MujicaApi.renamePlaylist(baseUrl, target.id, name)
                playlists = playlists.map { if (it.id == renamed.id) renamed else it }
                openPlaylist = renamed
                renaming = false
                message = null
            } catch (e: Exception) {
                message = "名前を変更できませんでした：${e.message}"
            }
        }
    }

    fun deleteOpenedNow() {
        val target = openPlaylist ?: return
        scope.launch {
            try {
                MujicaApi.deletePlaylist(baseUrl, target.id)
                playlists = playlists.filterNot { it.id == target.id }
                openPlaylist = null
                confirmDelete = false
                message = "「${target.name}」を削除しました（曲はライブラリに残ります）"
            } catch (e: Exception) {
                message = "削除できませんでした：${e.message}"
            }
        }
    }

    // フォルダの取り込みを始める（空のパスはルート）
    fun startImportNow() {
        val path = importPath.trim().trim('/')
        scope.launch {
            try {
                val job = MujicaApi.startImportJob(baseUrl, path)
                jobs = listOf(job) + jobs.filterNot { it.id == job.id }
                message = "取り込みを開始しました"
                jobsTick += 1
            } catch (e: Exception) {
                message = "取り込みを開始できませんでした：${e.message}"
            }
        }
    }

    // 取り込みを止める・再開する
    fun jobActionNow(job: ImportJob, action: String) {
        scope.launch {
            try {
                val updated = MujicaApi.importJobAction(baseUrl, job.id, action)
                jobs = jobs.map { if (it.id == updated.id) updated else it }
                jobsTick += 1
            } catch (e: Exception) {
                message = "操作できませんでした：${e.message}"
            }
        }
    }

    // 端末で選んだ音声を、一つずつ Mujica に送る（送れた数と失敗の数を知らせる）
    fun uploadPicked(uris: List<Uri>) {
        if (uris.isEmpty()) return
        val folder = uploadFolder.trim().trim('/')
        scope.launch {
            var sent = 0
            var failed = 0
            for ((index, uri) in uris.withIndex()) {
                message = "送信中（${index + 1} / ${uris.size}）…"
                try {
                    val name = UploadSource.displayName(context, uri) ?: "upload-$index"
                    val size = UploadSource.size(context, uri)
                    MujicaApi.uploadTrack(baseUrl, folder, name, UriRequestBody(context, uri, size))
                    sent += 1
                } catch (e: Exception) {
                    failed += 1
                }
            }
            message = "$sent 件を送信しました" + if (failed > 0) "（$failed 件は失敗）" else ""
            reloadTick += 1
        }
    }

    // ファイル選択（音声を複数まで）。選んだものは uploadPicked に渡す
    val pickAudio = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        uploadPicked(uris)
    }

    Column(modifier = Modifier.fillMaxSize().padding(16.dp)) {
        Text(text = stringResource(R.string.app_name), style = MaterialTheme.typography.headlineSmall)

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
                    TextButton(onClick = { editingUrl = false; urlText = baseUrl }) { Text("キャンセル") }
                }
            }
        } else {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(text = baseUrl, modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodySmall)
                TextButton(onClick = { editingUrl = true }) { Text("接続先を変更") }
            }
        }

        // 一覧の切り替え：曲・プレイリスト・端末に保存した曲
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(vertical = 8.dp)) {
            SectionButton("曲", section == Section.SONGS) { section = Section.SONGS; openPlaylist = null }
            SectionButton("プレイリスト", section == Section.PLAYLISTS) { section = Section.PLAYLISTS }
            SectionButton("保存済み", section == Section.SAVED) { section = Section.SAVED }
            SectionButton("取り込み", section == Section.IMPORTS) { section = Section.IMPORTS; openPlaylist = null }
        }

        message?.let { Text(text = it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(vertical = 8.dp)) }

        when (section) {
            Section.SONGS -> {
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
                // 端末の音声を送る。送り先のフォルダは空ならルート
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = uploadFolder,
                        onValueChange = { uploadFolder = it },
                        label = { Text("送信先のフォルダ（空欄ならルート）") },
                        singleLine = true,
                        modifier = Modifier.weight(1f),
                    )
                    Button(onClick = { pickAudio.launch(arrayOf("audio/*")) }, enabled = baseUrl.isNotBlank()) {
                        Text("端末から送信")
                    }
                }
                // 「追加」を押した曲を、どのプレイリストに足すかを選ぶ
                pickerTrack?.let { picked ->
                    Column(modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                        Text(
                            text = "「${picked.title ?: picked.id}」を追加するプレイリスト",
                            style = MaterialTheme.typography.labelMedium,
                        )
                        if (playlists.isEmpty()) {
                            Text(text = "プレイリストがありません（「プレイリスト」画面で作成できます）", style = MaterialTheme.typography.bodySmall)
                        }
                        playlists.forEach { target ->
                            TextButton(onClick = {
                                pickerTrack = null
                                setTracksOf(target, target.trackIds + picked.id)
                            }) {
                                Text("${target.name}（${target.trackIds.size} 曲）")
                            }
                        }
                        TextButton(onClick = { pickerTrack = null }) { Text("閉じる") }
                    }
                }
                Text(
                    text = if (loading) "読み込み中…" else "${tracks.size} / $total 曲",
                    style = MaterialTheme.typography.labelMedium,
                    modifier = Modifier.padding(vertical = 8.dp),
                )
                TrackList(
                    tracks = tracks,
                    savedIds = savedIds,
                    modifier = Modifier.weight(1f),
                    onPlay = { index -> playOrWarn(controller, context, baseUrl, tracks, index) { message = it } },
                    onSave = { saveTrack(it) },
                    onRemove = { removeTrack(it) },
                    extraLabel = "追加",
                    onExtra = { pickerTrack = it },
                    movable = false,
                    onMove = { _, _ -> },
                    moreAvailable = tracks.size < total,
                    onMore = {
                        scope.launch {
                            loading = true
                            try {
                                val page = MujicaApi.listTracks(baseUrl, submittedQuery, PAGE_SIZE, tracks.size)
                                tracks = tracks + page.items
                                total = page.total
                            } catch (e: Exception) {
                                message = "続きを読み込めませんでした：${e.message}"
                            } finally {
                                loading = false
                            }
                        }
                    },
                )
            }

            Section.PLAYLISTS -> {
                val playlist = openPlaylist
                if (playlist == null) {
                    // 新しいプレイリストを作る
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedTextField(
                            value = newPlaylistName,
                            onValueChange = { newPlaylistName = it },
                            label = { Text("新しいプレイリストの名前") },
                            singleLine = true,
                            modifier = Modifier.weight(1f),
                        )
                        Button(
                            onClick = { createPlaylistNow() },
                            enabled = baseUrl.isNotBlank() && newPlaylistName.isNotBlank(),
                        ) { Text("作成") }
                    }
                    if (loading) Text("読み込み中…", modifier = Modifier.padding(vertical = 8.dp))
                    LazyColumn(modifier = Modifier.weight(1f)) {
                        itemsIndexed(playlists) { _, item ->
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable { openPlaylist = item }
                                    .padding(vertical = 10.dp),
                            ) {
                                Text(text = item.name, style = MaterialTheme.typography.bodyLarge, maxLines = 1)
                                Text(text = "${item.trackIds.size} 曲", style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                } else {
                    // 開いたプレイリストの曲（端末の一覧に無い曲は省く）
                    val shown = playlist.trackIds.mapNotNull { libraryById[it] }
                    val missing = playlist.trackIds.size - shown.size
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        TextButton(onClick = { openPlaylist = null; renaming = false; confirmDelete = false }) { Text("← 一覧") }
                        Text(text = playlist.name, style = MaterialTheme.typography.titleMedium, maxLines = 1, modifier = Modifier.weight(1f))
                        TextButton(onClick = {
                            renameText = playlist.name
                            renaming = !renaming
                        }) { Text(if (renaming) "キャンセル" else "名前を変更") }
                        TextButton(onClick = {
                            if (!confirmDelete) {
                                confirmDelete = true
                            } else {
                                deleteOpenedNow()
                            }
                        }) { Text(if (confirmDelete) "削除" else "削除") }
                    }
                    if (renaming) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedTextField(
                                value = renameText,
                                onValueChange = { renameText = it },
                                label = { Text("新しい名前") },
                                singleLine = true,
                                modifier = Modifier.weight(1f),
                            )
                            Button(onClick = { renameOpenedNow() }, enabled = renameText.isNotBlank()) { Text("保存") }
                        }
                    }
                    if (missing > 0) {
                        Text(
                            text = "ライブラリにない曲 $missing 件は表示していません",
                            style = MaterialTheme.typography.labelMedium,
                            modifier = Modifier.padding(vertical = 4.dp),
                        )
                    }
                    TrackList(
                        tracks = shown,
                        savedIds = savedIds,
                        modifier = Modifier.weight(1f),
                        onPlay = { index -> playOrWarn(controller, context, baseUrl, shown, index) { message = it } },
                        onSave = { saveTrack(it) },
                        onRemove = { removeTrack(it) },
                        extraLabel = "外す",
                        onExtra = { removed -> openPlaylist?.let { pl -> setTracksOf(pl, pl.trackIds.filterNot { it == removed.id }) } },
                        movable = true,
                        onMove = { index, delta ->
                            // 上下の入れ替えは、今の一覧の中の二曲を、プレイリストの並びの中で入れ替える
                            val from = shown.getOrNull(index)
                            val to = shown.getOrNull(index + delta)
                            openPlaylist?.let { pl ->
                                if (from != null && to != null) {
                                    setTracksOf(pl, PlaylistOrder.swap(pl.trackIds, from.id, to.id))
                                }
                            }
                        },
                        moreAvailable = false,
                        onMore = {},
                    )
                }
            }

            Section.IMPORTS -> {
                Text(
                    text = "フォルダ内の音声をまとめてライブラリに取り込みます。",
                    style = MaterialTheme.typography.bodySmall,
                    modifier = Modifier.padding(vertical = 4.dp),
                )
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = importPath,
                        onValueChange = { importPath = it },
                        label = { Text("フォルダのパス（空欄ならルート）") },
                        singleLine = true,
                        modifier = Modifier.weight(1f),
                    )
                    Button(onClick = { startImportNow() }, enabled = baseUrl.isNotBlank()) { Text("取り込む") }
                }
                LazyColumn(modifier = Modifier.weight(1f)) {
                    itemsIndexed(jobs) { _, job ->
                        Column(modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
                            Text(
                                text = if (job.sourcePath.isEmpty()) "（ルート）" else job.sourcePath,
                                style = MaterialTheme.typography.bodyLarge,
                                maxLines = 1,
                            )
                            Text(text = ImportJobs.statusLabel(job.status), style = MaterialTheme.typography.labelMedium)
                            Text(
                                text = ImportJobs.progressText(job.total, job.processed, job.imported, job.failed),
                                style = MaterialTheme.typography.bodySmall,
                            )
                            job.error?.let {
                                Text(text = it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                            }
                            Row {
                                if (ImportJobs.canCancel(job.status)) {
                                    TextButton(onClick = { jobActionNow(job, "cancel") }) { Text("停止") }
                                }
                                if (ImportJobs.canResume(job.status)) {
                                    TextButton(onClick = { jobActionNow(job, "resume") }) { Text("再開") }
                                }
                            }
                        }
                    }
                }
            }

            Section.SAVED -> {
                Text(
                    text = "${savedTracks.size} 曲（オフラインでも聴けます）",
                    style = MaterialTheme.typography.labelMedium,
                    modifier = Modifier.padding(vertical = 8.dp),
                )
                TrackList(
                    tracks = savedTracks,
                    savedIds = savedIds,
                    modifier = Modifier.weight(1f),
                    onPlay = { index -> playOrWarn(controller, context, baseUrl, savedTracks, index) { message = it } },
                    onSave = { saveTrack(it) },
                    onRemove = { removeTrack(it) },
                    extraLabel = null,
                    onExtra = {},
                    movable = false,
                    onMove = { _, _ -> },
                    moreAvailable = false,
                    onMore = {},
                )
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

// 切り替えのボタン（選んでいるものは塗りつぶして見せる）
@Composable
private fun SectionButton(label: String, selected: Boolean, onClick: () -> Unit) {
    if (selected) {
        Button(onClick = onClick) { Text(label) }
    } else {
        OutlinedButton(onClick = onClick) { Text(label) }
    }
}

// 曲の一覧。行の右の一つのボタンで、保存済みなら「削除」、未保存なら「保存」を出す
@Composable
private fun TrackList(
    tracks: List<Track>,
    savedIds: Set<String>,
    onPlay: (Int) -> Unit,
    onSave: (Track) -> Unit,
    onRemove: (Track) -> Unit,
    extraLabel: String?,
    onExtra: (Track) -> Unit,
    movable: Boolean,
    onMove: (Int, Int) -> Unit,
    moreAvailable: Boolean,
    onMore: () -> Unit,
    modifier: Modifier = Modifier,
) {
    LazyColumn(modifier = modifier) {
        itemsIndexed(tracks) { index, track ->
            val saved = track.id in savedIds
            TrackRow(
                track = track,
                saved = saved,
                onPlay = { onPlay(index) },
                onAction = { if (saved) onRemove(track) else onSave(track) },
                extraLabel = extraLabel,
                onExtra = { onExtra(track) },
                movable = movable,
                canUp = index > 0,
                canDown = index < tracks.size - 1,
                onMove = { delta -> onMove(index, delta) },
            )
        }
        if (moreAvailable) {
            item {
                TextButton(onClick = onMore) { Text("さらに読み込む") }
            }
        }
    }
}

// 一曲分の行。押すと再生し、右のボタンで端末に保存・削除する
@Composable
private fun TrackRow(
    track: Track,
    saved: Boolean,
    onPlay: () -> Unit,
    onAction: () -> Unit,
    extraLabel: String?,
    onExtra: () -> Unit,
    movable: Boolean,
    canUp: Boolean,
    canDown: Boolean,
    onMove: (Int) -> Unit,
) {
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
        Column(
            modifier = Modifier
                .weight(1f)
                .clickable(onClick = onPlay)
                .padding(vertical = 8.dp),
        ) {
            Text(
                text = (track.title ?: track.id) + if (track.sourceMissing) "（ファイルなし）" else "",
                style = MaterialTheme.typography.bodyLarge,
                maxLines = 1,
            )
            val subtitle = listOfNotNull(track.artist, track.album).joinToString(" ・ ")
            if (subtitle.isNotEmpty()) {
                Text(text = subtitle, style = MaterialTheme.typography.bodySmall, maxLines = 1)
            }
        }
        // プレイリストの中だけ、上下に動かせる（今の一覧の中での位置を入れ替える）
        if (movable) {
            TextButton(onClick = { onMove(-1) }, enabled = canUp) { Text("↑") }
            TextButton(onClick = { onMove(1) }, enabled = canDown) { Text("↓") }
        }
        if (extraLabel != null) {
            TextButton(onClick = onExtra) { Text(extraLabel) }
        }
        TextButton(onClick = onAction) {
            Text(if (saved) "削除" else "保存")
        }
    }
}

// 指定の曲から再生する。参照切れの曲は再生せず、その旨を知らせる。
private fun playOrWarn(
    controller: MediaController?,
    context: Context,
    baseUrl: String,
    list: List<Track>,
    index: Int,
    onMessage: (String) -> Unit,
) {
    val track = list[index]
    if (track.sourceMissing) {
        onMessage("Qi Drive にファイルが見つかりません：${track.title ?: track.id}")
        return
    }
    controller?.let { playFrom(it, context, baseUrl, list, index) }
}

// 指定の曲から流す。キューは、表示している一覧の並び順。端末に保存済みの曲は端末のファイルを使う。
private fun playFrom(controller: MediaController, context: Context, baseUrl: String, list: List<Track>, index: Int) {
    val items = list.map { track ->
        MediaItem.Builder()
            .setMediaId(track.id)
            .setUri(OfflineStore.sourceFor(context, baseUrl, track))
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
