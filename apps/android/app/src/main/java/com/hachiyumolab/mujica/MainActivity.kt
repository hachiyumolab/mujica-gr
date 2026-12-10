package com.hachiyumolab.mujica

import android.content.ComponentName
import android.content.Context
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import android.net.Uri
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import kotlinx.coroutines.launch
import java.text.Normalizer

// 画面の上で切り替える一覧の種類
private enum class Section { HOME, REFLECTION, SONGS, ARTISTS, ALBUMS, GENRES, FAVORITES, STARS, SEARCH, PLAYLISTS, SAVED, IMPORTS }

private data class CatalogGroup(val name: String, val subtitle: String? = null)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            val preferences = getSharedPreferences("mujica", Context.MODE_PRIVATE)
            var appearance by remember { mutableStateOf(preferences.getString("appearance", "system") ?: "system") }
            val dark = when (appearance) {
                "dark" -> true
                "light" -> false
                else -> isSystemInDarkTheme()
            }
            var skin by remember { mutableStateOf(MujicaSkin.fromPreference(preferences.getString("skin", null))) }
            var pulse by remember { mutableStateOf(preferences.getBoolean("dpgk.enabled", false)) }
            var strength by remember { mutableStateOf(preferences.getFloat("dpgk.strength", 0.5f).coerceIn(0f, 1f)) }
            var normalize by remember { mutableStateOf(PlaybackAudioSettings.normalize(this)) }
            var crossfade by remember { mutableStateOf(PlaybackAudioSettings.crossfade(this)) }
            MujicaTheme(skin, dark) {
                val barColor = MaterialTheme.colorScheme.background.toArgb()
                SideEffect {
                    window.statusBarColor = barColor
                    window.navigationBarColor = barColor
                    WindowCompat.getInsetsController(window, window.decorView).apply {
                        isAppearanceLightStatusBars = !dark
                        isAppearanceLightNavigationBars = !dark
                    }
                }
                Surface(modifier = Modifier.fillMaxSize()) {
                    Box {
                        SkinBackdrop(Modifier.matchParentSize())
                        PlaybackPulse(pulse, strength, Modifier.matchParentSize())
                        MujicaScreen(
                            appearance = appearance,
                            onAppearanceChange = {
                                appearance = it
                                preferences.edit().putString("appearance", it).apply()
                            },
                            skin = skin,
                            onSkinChange = {
                                skin = it
                                preferences.edit().putString("skin", it.preferenceKey).apply()
                            },
                            pulse = pulse,
                            onPulseChange = {
                                pulse = it
                                preferences.edit().putBoolean("dpgk.enabled", it).apply()
                            },
                            strength = strength,
                            onStrengthChange = {
                                strength = it
                                preferences.edit().putFloat("dpgk.strength", it).apply()
                            },
                            normalize = normalize,
                            onNormalizeChange = {
                                normalize = it
                                PlaybackAudioSettings.setNormalize(this@MainActivity, it)
                            },
                            crossfade = crossfade,
                            onCrossfadeChange = {
                                crossfade = it
                                PlaybackAudioSettings.setCrossfade(this@MainActivity, it)
                            },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun MujicaScreen(
    appearance: String,
    onAppearanceChange: (String) -> Unit,
    skin: MujicaSkin,
    onSkinChange: (MujicaSkin) -> Unit,
    pulse: Boolean,
    onPulseChange: (Boolean) -> Unit,
    strength: Float,
    onStrengthChange: (Float) -> Unit,
    normalize: Boolean,
    onNormalizeChange: (Boolean) -> Unit,
    crossfade: Boolean,
    onCrossfadeChange: (Boolean) -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    var baseUrl by remember { mutableStateOf(ConnectionSettings.baseUrl(context)) }
    var editingUrl by rememberSaveable { mutableStateOf(baseUrl.isBlank() && !ConnectionSettings.deviceMode(context)) }
    var urlText by remember { mutableStateOf(baseUrl) }
    var section by rememberSaveable { mutableStateOf(if (baseUrl.isBlank() && ConnectionSettings.deviceMode(context)) Section.SAVED else Section.HOME) }
    var query by rememberSaveable { mutableStateOf("") }
    var loading by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }

    // プレイリスト：一覧と、全部の曲（ID で引けるように）、開いているプレイリスト
    var playlists by remember { mutableStateOf<List<Playlist>>(emptyList()) }
    var libraryById by remember { mutableStateOf<Map<String, Track>>(emptyMap()) }
    var openPlaylist by remember { mutableStateOf<Playlist?>(null) }
    var openGroup by remember { mutableStateOf<CatalogGroup?>(null) }
    var newPlaylistName by remember { mutableStateOf("") } // 新しいプレイリストの名前
    var renaming by remember { mutableStateOf(false) } // 開いているプレイリストの名前を変えている最中か
    var renameText by remember { mutableStateOf("") }
    var confirmDelete by remember { mutableStateOf(false) } // 削除の確認（二度押しで実行）
    var pickerTrack by remember { mutableStateOf<Track?>(null) } // プレイリストに足す曲（選んでいる最中）
    var uploadFolder by remember { mutableStateOf("") } // 端末から送るときの送り先のフォルダ（空なら、サーバーがアーティスト／アルバムに分ける）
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

    // オフラインの変更も保存し、接続が戻ったらサーバーへ送る。
    val syncWake = remember(baseUrl) { Channel<Unit>(Channel.CONFLATED) }
    val marks = remember(context, baseUrl) { TrackMarks(context, baseUrl) { syncWake.trySend(Unit) } }
    val playlistLock = remember { Mutex() }
    var movingPlaylist by remember(baseUrl) { mutableStateOf(false) }

    fun applyPlaylistSnapshot(endpoint: String, updated: List<Playlist>) {
        if (baseUrl != endpoint) return
        playlists = updated
        PlaylistCache.save(context, endpoint, updated)
    }

    fun movePlaylist(first: String, second: String) {
        if (movingPlaylist) return
        val endpoint = baseUrl
        movingPlaylist = true
        scope.launch {
            try {
                playlistLock.withLock {
                    val latest = MujicaApi.listPlaylists(endpoint)
                    val ids = latest.map(Playlist::id)
                    val moved = PlaylistOrder.swap(ids, first, second)
                    if (moved != ids) MujicaApi.reorderPlaylists(endpoint, moved)
                    applyPlaylistSnapshot(endpoint, MujicaApi.listPlaylists(endpoint))
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (endpoint == baseUrl) message = "並び順を保存できませんでした：${e.message}"
            } finally {
                if (endpoint == baseUrl) movingPlaylist = false
            }
        }
    }
    val catalogForSync by rememberUpdatedState(savedTracks.associateBy { it.id } + libraryById)
    var foreground by remember { mutableStateOf(false) }
    val lifecycle = (context as? ComponentActivity)?.lifecycle
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, _ ->
            foreground = lifecycle?.currentState?.isAtLeast(Lifecycle.State.STARTED) ?: true
        }
        foreground = lifecycle?.currentState?.isAtLeast(Lifecycle.State.STARTED) ?: true
        lifecycle?.addObserver(observer)
        onDispose { lifecycle?.removeObserver(observer) }
    }
    LaunchedEffect(reloadTick, libraryById) { syncWake.trySend(Unit) }

    // 曲 ID が変わっても、同じ音源ならサーバーから取り込んだ履歴から再生できる。
    val tracksByHash = remember(catalogForSync) {
        catalogForSync.values.filter { !it.contentHash.isNullOrBlank() }.associateBy { it.contentHash }
    }
    fun resolveListenedTrack(entry: PlaybackHistoryEntry): Track? =
        catalogForSync[entry.trackId] ?: entry.contentHash?.let(tracksByHash::get)

    var listeningSyncFailed by remember(baseUrl) { mutableStateOf(false) }
    LaunchedEffect(baseUrl, foreground) {
        val endpoint = baseUrl
        if (endpoint.isBlank() || !foreground) return@LaunchedEffect
        while (true) {
            try {
                syncListening(context, endpoint, marks, catalogForSync.values)
                listeningSyncFailed = false
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                listeningSyncFailed = true
            }
            withTimeoutOrNull(20_000L) { syncWake.receive() }
        }
    }

    val controller = rememberPlaybackController()
    var showPlayer by rememberSaveable { mutableStateOf(false) }
    var pendingPlayback by remember { mutableStateOf<PlaybackRequest?>(null) }
    var confirmClearHistory by remember { mutableStateOf(false) }

    // キューがあるときは、PWA と同じく再生方法を選んでもらう。
    fun requestPlayback(songs: List<Track>, index: Int) {
        val song = songs.getOrNull(index) ?: return
        val player = controller ?: return
        val request = PlaybackRequest.from(songs, index, savedIds)
        if (request == null) {
            message = "ファイルが見つかりません：${song.title ?: song.id}"
            return
        }
        if (player.mediaItemCount == 0) {
            playFrom(player, context, baseUrl, request.tracks, request.index)
        } else {
            pendingPlayback = request
        }
    }

    if (confirmClearHistory) {
        AlertDialog(
            onDismissRequest = { confirmClearHistory = false },
            title = { Text("この端末の再生履歴を非表示にしますか？") },
            text = { Text("サーバーに保存された履歴は残ります。") },
            confirmButton = {
                TextButton(onClick = {
                    PlaybackHistory.clear(context, baseUrl.ifBlank { DEVICE_MUSIC_SCOPE })
                    confirmClearHistory = false
                }) { Text("消去") }
            },
            dismissButton = { TextButton(onClick = { confirmClearHistory = false }) { Text("キャンセル") } },
        )
    }
    pendingPlayback?.let { request ->
        val song = request.tracks[request.index]
        fun insert(next: Boolean) {
            controller?.let { player ->
                val item = mediaItem(context, baseUrl, song)
                if (next) player.addMediaItem((player.currentMediaItemIndex + 1).coerceIn(0, player.mediaItemCount), item)
                else player.addMediaItem(item)
            }
            pendingPlayback = null
        }
        AlertDialog(
            onDismissRequest = { pendingPlayback = null },
            title = { Text(song.title ?: song.id) },
            text = {
                Column {
                    TextButton(onClick = { insert(true) }) { Text("次に再生") }
                    TextButton(onClick = { insert(false) }) { Text("最後に追加") }
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    controller?.let { playFrom(it, context, baseUrl, request.tracks, request.index) }
                    pendingPlayback = null
                }) { Text("今すぐ再生") }
            },
            dismissButton = { TextButton(onClick = { pendingPlayback = null }) { Text("キャンセル") } },
        )
    }

    BackHandler(showPlayer || editingUrl && baseUrl.isNotBlank() || openGroup != null || openPlaylist != null || section != Section.HOME) {
        when {
            showPlayer -> showPlayer = false
            editingUrl && baseUrl.isNotBlank() -> editingUrl = false
            openGroup != null -> openGroup = null
            openPlaylist != null -> openPlaylist = null
            else -> section = Section.HOME
        }
    }

    // 接続先が変わったら前のカタログを表示しない。
    LaunchedEffect(baseUrl) {
        libraryById = emptyMap()
        playlists = PlaylistCache.read(context, baseUrl)
        openGroup = null
        openPlaylist = null
        pendingPlayback = null
    }

    // 保存済みの印と、保存済みの一覧を読み直す（保存・削除のたび）
    LaunchedEffect(savedVersion) {
        savedTracks = OfflineStore.savedTracks(context) + DeviceMusic.list(context)
        savedIds = savedTracks.map { it.id }.toSet()
    }

    // 分類とホームは検索結果のページではなく、全カタログを参照する。
    LaunchedEffect(baseUrl, reloadTick) {
        if (baseUrl.isBlank()) return@LaunchedEffect
        loading = true
        message = null
        try {
            libraryById = MujicaApi.listAllTracks(baseUrl).associateBy { it.id }
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            message = "ライブラリを読み込めませんでした：${e.message}"
        } finally {
            loading = false
        }
    }

    // プレイリストの正本はサーバーにある。画面を開いたときと、使用中に定期的に読み直す。
    LaunchedEffect(baseUrl, reloadTick, foreground) {
        val endpoint = baseUrl
        if (endpoint.isBlank() || !foreground) return@LaunchedEffect
        while (true) {
            try {
                playlistLock.withLock {
                    val refreshed = MujicaApi.listPlaylists(endpoint)
                    applyPlaylistSnapshot(endpoint, refreshed)
                    openPlaylist = openPlaylist?.let { current -> refreshed.find { it.id == current.id } }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (playlists.isEmpty()) message = "プレイリストを読み込めませんでした：${e.message}"
            }
            delay(30_000)
        }
    }

    // サーバーか端末のカタログに曲が見つかるまで、保存済みのキューは保留する。
    LaunchedEffect(baseUrl, controller, libraryById, savedTracks) {
        val player = controller ?: return@LaunchedEffect
        if (player.mediaItemCount != 0) return@LaunchedEffect
        val playbackScope = baseUrl.ifBlank { DEVICE_MUSIC_SCOPE }
        val snapshot = PlaybackResume.read(context, playbackScope) ?: return@LaunchedEffect
        val available = savedTracks.associateBy { it.id } + libraryById.filterValues { !it.sourceMissing || it.id in savedIds }
        val queue = snapshot.resolve(available) ?: return@LaunchedEffect
        player.pause()
        player.setMediaItems(queue.tracks.map { mediaItem(context, baseUrl, it) }, snapshot.index, queue.position)
        player.prepare()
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
            try {
                if (track.deviceUri == null) {
                    OfflineStore.remove(context, track.id)
                    message = "「${track.title ?: track.id}」の保存を削除しました"
                } else {
                    DeviceMusic.remove(context, track)
                    message = "「${track.title ?: track.id}」を一覧から外しました"
                }
                savedVersion += 1
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                message = "一覧を更新できませんでした：${e.message}"
            }
        }
    }

    // プレイリストの曲の並びを、サーバーに送って置き換える。結果の版で手元の一覧を直す
    fun setTracksOf(target: Playlist, edit: (List<String>) -> List<String>) {
        val endpoint = baseUrl
        scope.launch {
            try {
                playlistLock.withLock {
                    val latest = MujicaApi.readPlaylist(endpoint, target.id)
                    val ids = edit(latest.trackIds)
                    val saved = if (ids == latest.trackIds) latest else MujicaApi.setPlaylistTracks(endpoint, target.id, ids)
                    if (baseUrl != endpoint) return@withLock
                    applyPlaylistSnapshot(endpoint, playlists.map { if (it.id == saved.id) saved else it })
                    if (openPlaylist?.id == saved.id) openPlaylist = saved
                    message = null
                }
            } catch (e: Exception) {
                message = "プレイリストを変更できませんでした：${e.message}"
            }
        }
    }

    pickerTrack?.let { picked ->
        AlertDialog(
            onDismissRequest = { pickerTrack = null },
            title = { Text("プレイリストに追加") },
            text = {
                LazyColumn {
                    if (playlists.isEmpty()) item { Text("プレイリストがありません") }
                    itemsIndexed(playlists) { _, target ->
                        TextButton(onClick = {
                            pickerTrack = null
                            setTracksOf(target) { ids -> if (picked.id in ids) ids else ids + picked.id }
                        }) { Text(target.name) }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { pickerTrack = null }) { Text("閉じる") } },
        )
    }

    fun createPlaylistNow() {
        val name = newPlaylistName
        val endpoint = baseUrl
        scope.launch {
            try {
                playlistLock.withLock {
                    val created = MujicaApi.createPlaylist(endpoint, name)
                    if (baseUrl != endpoint) return@withLock
                    applyPlaylistSnapshot(endpoint, playlists + created)
                    newPlaylistName = ""
                    message = "「${created.name}」を作成しました"
                }
            } catch (e: Exception) {
                message = "作成できませんでした：${e.message}"
            }
        }
    }

    fun renameOpenedNow() {
        val target = openPlaylist ?: return
        val name = renameText
        val endpoint = baseUrl
        scope.launch {
            try {
                playlistLock.withLock {
                    val renamed = MujicaApi.renamePlaylist(endpoint, target.id, name)
                    if (baseUrl != endpoint) return@withLock
                    applyPlaylistSnapshot(endpoint, playlists.map { if (it.id == renamed.id) renamed else it })
                    openPlaylist = renamed
                    renaming = false
                    message = null
                }
            } catch (e: Exception) {
                message = "名前を変更できませんでした：${e.message}"
            }
        }
    }

    fun deleteOpenedNow() {
        val target = openPlaylist ?: return
        val endpoint = baseUrl
        scope.launch {
            try {
                playlistLock.withLock {
                    MujicaApi.deletePlaylist(endpoint, target.id)
                    if (baseUrl != endpoint) return@withLock
                    applyPlaylistSnapshot(endpoint, playlists.filterNot { it.id == target.id })
                    openPlaylist = null
                    confirmDelete = false
                    message = "「${target.name}」を削除しました（曲はライブラリに残ります）"
                }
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

    val addDeviceAudio = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        if (uris.isNotEmpty()) scope.launch {
            val (added, failed) = DeviceMusic.add(context, uris)
            savedVersion++
            message = "$added 件を追加しました" + if (failed > 0) "（$failed 件は読み込めませんでした）" else ""
        }
    }

    Column(modifier = Modifier.fillMaxSize().padding(16.dp)) {
        if (showPlayer) {
            PlaybackScreen(controller, { showPlayer = false }, Modifier.fillMaxSize())
            return@Column
        }

        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.app_name), Modifier.weight(1f), style = MaterialTheme.typography.headlineSmall)
            if (!editingUrl) {
                TextButton(onClick = { reloadTick += 1 }, enabled = !loading) { Text("更新") }
                TextButton(onClick = { urlText = baseUrl; editingUrl = true }) { Text("設定") }
            }
        }

        // 接続先の設定。保存すると、そのまま一覧を読む
        if (editingUrl) {
            Column(Modifier.weight(1f).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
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
                                ConnectionSettings.saveBaseUrl(context, urlText.trim().trimEnd('/'))
                                val nextUrl = urlText.trim().trimEnd('/')
                                if (nextUrl != baseUrl) {
                                    controller?.stop()
                                    controller?.clearMediaItems()
                                }
                                baseUrl = nextUrl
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
                if (baseUrl.isBlank()) {
                    TextButton(onClick = {
                        ConnectionSettings.useDeviceMode(context)
                        editingUrl = false
                        section = Section.SAVED
                    }) { Text("端末の曲を使う") }
                }
                TextButton(onClick = { confirmClearHistory = true }) { Text("この端末の再生履歴を非表示") }
                if (listeningSyncFailed) Text("サーバーと同期できませんでした。変更を端末に保存し、次の接続時に再試行します。")
                Text("外観", style = MaterialTheme.typography.titleMedium)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                    listOf("system" to "端末に合わせる", "light" to "明るい", "dark" to "暗い").forEach { (value, label) ->
                        SectionButton(label, appearance == value) { onAppearanceChange(value) }
                    }
                }
                message?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                SkinOptions(skin, onSkinChange)
                SettingSwitch("D.P.G.K.モード", pulse, onPulseChange)
                if (pulse) {
                    Text("強さ")
                    Slider(
                        value = strength,
                        onValueChange = onStrengthChange,
                        modifier = Modifier.semantics { contentDescription = "D.P.G.K. の強さ" },
                    )
                }
                SettingSwitch("音量をそろえる", normalize, onNormalizeChange)
                SettingSwitch("クロスフェード", crossfade, onCrossfadeChange)
            }
            PlaybackBar(controller) { showPlayer = true }
            return@Column
        }

        if (section in listOf(Section.HOME, Section.REFLECTION)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                SectionButton("ホーム", section == Section.HOME) { section = Section.HOME }
                SectionButton("振り返り", section == Section.REFLECTION) { section = Section.REFLECTION }
            }
        } else if (section != Section.SEARCH) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                val tabs = listOf(Section.SONGS to "曲", Section.ARTISTS to "アーティスト",
                    Section.ALBUMS to "アルバム", Section.GENRES to "ジャンル", Section.PLAYLISTS to "プレイリスト", Section.FAVORITES to "お気に入り", Section.STARS to "スター付き",
                    Section.SAVED to "保存済み", Section.IMPORTS to "取り込み")
                tabs.forEach { (tab, label) ->
                    SectionButton(label, section == tab) {
                        section = tab
                        openGroup = null
                        openPlaylist = null
                    }
                }
            }
        }

        message?.let { Text(text = it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(vertical = 8.dp)) }

        when (section) {
            Section.HOME -> {
                val recent = rememberRecentTracks(baseUrl.ifBlank { DEVICE_MUSIC_SCOPE }).mapNotNull(::resolveListenedTrack)
                val added = remember(libraryById) { libraryById.values.sortedByDescending { it.addedAt.orEmpty() }.take(30) }
                LazyColumn(modifier = Modifier.weight(1f)) {
                    listOf("最近聴いた曲" to recent, "最近追加した曲" to added).forEach { (label, songs) ->
                        item { Text(label, style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(vertical = 8.dp)) }
                        if (songs.isEmpty()) item { Text("曲はありません") }
                        itemsIndexed(songs) { index, track ->
                            TextButton(onClick = { requestPlayback(songs, index) }) {
                                Text(track.title ?: track.id)
                            }
                        }
                    }
                }
            }

            Section.REFLECTION -> ListeningReflection(baseUrl.ifBlank { DEVICE_MUSIC_SCOPE }, Modifier.weight(1f)) { entry ->
                val song = resolveListenedTrack(entry)
                if (song != null) requestPlayback(listOf(song), 0)
            }

            Section.ARTISTS, Section.ALBUMS, Section.GENRES -> {
                val groups = remember(section, libraryById) {
                    buildMap<CatalogGroup, MutableList<Track>> {
                        libraryById.values.forEach { track ->
                            val keys = when (section) {
                                Section.ARTISTS -> catalogArtists(track).map { CatalogGroup(it) }
                                Section.GENRES -> listOf(CatalogGroup(track.genre?.takeIf(String::isNotBlank) ?: "不明"))
                                else -> listOf(CatalogGroup(track.album?.takeIf(String::isNotBlank) ?: "不明",
                                    track.albumArtist?.takeIf(String::isNotBlank) ?: track.artist))
                            }
                            keys.forEach { key -> getOrPut(key) { mutableListOf() }.add(track) }
                        }
                    }
                }
                val selected = openGroup
                if (selected == null) {
                    if (loading) Text("読み込み中…")
                    val nameOrder = compareBy<Map.Entry<CatalogGroup, MutableList<Track>>, String>(String.CASE_INSENSITIVE_ORDER) { it.key.name }
                    val groupOrder = if (section == Section.GENRES) {
                        compareBy<Map.Entry<CatalogGroup, MutableList<Track>>> { it.key.name == "不明" }
                            .thenByDescending { it.value.size }
                            .then(nameOrder)
                    } else nameOrder
                    LazyColumn(modifier = Modifier.weight(1f)) {
                        itemsIndexed(groups.entries.sortedWith(groupOrder)) { _, entry ->
                            Column(modifier = Modifier.fillMaxWidth().clickable { openGroup = entry.key }.padding(vertical = 10.dp)) {
                                Text(entry.key.name, style = MaterialTheme.typography.bodyLarge)
                                Text(listOfNotNull(entry.key.subtitle, "${entry.value.size} 曲").joinToString(" ・ "), style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                } else {
                    TextButton(onClick = { openGroup = null }) { Text("← 一覧") }
                    Text(selected.name, style = MaterialTheme.typography.titleMedium)
                    val shown = groups[selected].orEmpty().sortedBy { it.title.orEmpty() }
                    TrackList(
                        baseUrl = baseUrl,
                        marks = marks,
                        tracks = shown, savedIds = savedIds, modifier = Modifier.weight(1f),
                        onPlay = { index -> requestPlayback(shown, index) },
                        onSave = { saveTrack(it) }, onRemove = { removeTrack(it) },
                        extraLabel = "追加", onExtra = { pickerTrack = it }, movable = false,
                        onMove = { _, _ -> },
                    )
                }
            }
            Section.SONGS, Section.SEARCH, Section.FAVORITES, Section.STARS -> {
                val searching = section == Section.SEARCH
                val visibleTracks = remember(section, query, libraryById, savedTracks, marks.revision) {
                    val terms = Normalizer.normalize(query, Normalizer.Form.NFKC).trim().split(Regex("\\s+")).filter(String::isNotBlank)
                    when {
                        section == Section.FAVORITES || section == Section.STARS -> {
                            val available = savedTracks.associateBy { it.id } + libraryById
                            val kind = if (section == Section.FAVORITES) TrackMark.FAVORITE else TrackMark.STAR
                            marks.select(kind, available.values)
                        }
                        !searching -> libraryById.values.toList()
                        terms.isEmpty() -> emptyList()
                        else -> libraryById.values.filter { track ->
                            val metadata = listOfNotNull(track.title, track.artist, track.album, track.albumArtist, track.genre)
                            terms.all { term -> metadata.any { Normalizer.normalize(it, Normalizer.Form.NFKC).contains(term, ignoreCase = true) } }
                        }
                    }
                }
                if (searching) {
                    OutlinedTextField(
                        value = query,
                        onValueChange = { query = it },
                        label = { Text("曲・アーティスト・アルバムを検索") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                Text(
                    text = if (loading) "読み込み中…" else "${visibleTracks.size} 曲",
                    style = MaterialTheme.typography.labelMedium,
                    modifier = Modifier.padding(vertical = 8.dp),
                )
                TrackList(
                    baseUrl = baseUrl,
                    marks = marks,
                    tracks = visibleTracks,
                    savedIds = savedIds,
                    modifier = Modifier.weight(1f),
                    onPlay = { index -> requestPlayback(visibleTracks, index) },
                    onSave = { saveTrack(it) },
                    onRemove = { removeTrack(it) },
                    extraLabel = "追加",
                    onExtra = { pickerTrack = it },
                    movable = false,
                    onMove = { _, _ -> },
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
                        itemsIndexed(playlists, key = { _, item -> item.id }) { index, item ->
                            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                                Column(
                                    modifier = Modifier.weight(1f)
                                        .clickable {
                                            openPlaylist = item
                                            renaming = false
                                            confirmDelete = false
                                        }
                                        .padding(vertical = 10.dp),
                                ) {
                                    Text(text = item.name, style = MaterialTheme.typography.bodyLarge, maxLines = 1)
                                    Text(text = "${item.trackIds.size} 曲", style = MaterialTheme.typography.bodySmall)
                                }
                                val previous = playlists.getOrNull(index - 1)
                                val next = playlists.getOrNull(index + 1)
                                TextButton(
                                    onClick = { previous?.let { movePlaylist(item.id, it.id) } },
                                    enabled = previous != null && !movingPlaylist,
                                    modifier = Modifier.semantics { contentDescription = "前に移動" },
                                ) { Text("↑") }
                                TextButton(
                                    onClick = { next?.let { movePlaylist(item.id, it.id) } },
                                    enabled = next != null && !movingPlaylist,
                                    modifier = Modifier.semantics { contentDescription = "後ろに移動" },
                                ) { Text("↓") }
                            }
                        }
                    }
                } else {
                    // 開いたプレイリストの曲（端末の一覧に無い曲は省く）
                    val shown = playlist.trackIds.mapNotNull(catalogForSync::get)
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
                        }) { Text(if (confirmDelete) "削除を確定" else "削除") }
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
                        baseUrl = baseUrl,
                        marks = marks,
                        tracks = shown,
                        savedIds = savedIds,
                        modifier = Modifier.weight(1f),
                        onPlay = { index -> requestPlayback(shown, index) },
                        onSave = { saveTrack(it) },
                        onRemove = { removeTrack(it) },
                        extraLabel = "外す",
                        onExtra = { removed -> openPlaylist?.let { pl -> setTracksOf(pl) { ids -> ids.filterNot { it == removed.id } } } },
                        movable = true,
                        onMove = { index, delta ->
                            // 上下の入れ替えは、今の一覧の中の二曲を、プレイリストの並びの中で入れ替える
                            val from = shown.getOrNull(index)
                            val to = shown.getOrNull(index + delta)
                            openPlaylist?.let { pl ->
                                if (from != null && to != null) {
                                    setTracksOf(pl) { ids -> PlaylistOrder.swap(ids, from.id, to.id) }
                                }
                            }
                        },
                    )
                }
            }

            Section.IMPORTS -> {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = uploadFolder,
                        onValueChange = { uploadFolder = it },
                        label = { Text("送信先のフォルダ（空欄なら自動）") },
                        singleLine = true,
                        modifier = Modifier.weight(1f),
                    )
                    Button(onClick = { pickAudio.launch(arrayOf("audio/*")) }, enabled = baseUrl.isNotBlank()) {
                        Text("端末から送信")
                    }
                }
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
                TextButton(onClick = { addDeviceAudio.launch(arrayOf("audio/*")) }) { Text("端末の曲を追加") }
                Text(
                    text = "${savedTracks.size} 曲",
                    style = MaterialTheme.typography.labelMedium,
                    modifier = Modifier.padding(vertical = 8.dp),
                )
                TrackList(
                    baseUrl = baseUrl,
                    marks = marks,
                    tracks = savedTracks,
                    savedIds = savedIds,
                    modifier = Modifier.weight(1f),
                    onPlay = { index -> requestPlayback(savedTracks, index) },
                    onSave = { saveTrack(it) },
                    onRemove = { removeTrack(it) },
                    extraLabel = null,
                    onExtra = {},
                    movable = false,
                    onMove = { _, _ -> },
                )
            }
        }

        PlaybackBar(controller) { showPlayer = true }
        val onHome = section == Section.HOME || section == Section.REFLECTION
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
            SectionButton("ホーム", onHome) { section = Section.HOME; openGroup = null; openPlaylist = null }
            SectionButton("ライブラリ", !onHome && section != Section.SEARCH) { section = Section.SONGS; openGroup = null; openPlaylist = null }
            SectionButton("検索", section == Section.SEARCH) { section = Section.SEARCH; openGroup = null; openPlaylist = null }
        }
    }
}

@Composable
private fun SettingSwitch(label: String, enabled: Boolean, onChanged: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f))
        Switch(
            checked = enabled,
            onCheckedChange = onChanged,
            modifier = Modifier.semantics { contentDescription = label },
        )
    }
}

// PWA と同じく、客演や声優の名前からも曲を探せるようにする。
private val voiceCredit = Regex("""^(.+?)\s*（CV:\s*([^（）]+)）\s*;?$""", RegexOption.IGNORE_CASE)
private val compilationArtists = setOf("variousartists", "various", "va", "ヴァリアスアーティスト", "ヴァリアスアーティスツ", "オムニバス")

private fun catalogArtists(track: Track): List<String> {
    fun names(value: String?): List<String> =
        value.orEmpty().split("; ").map(String::trim).filter(String::isNotEmpty).flatMap { credit ->
            val match = voiceCredit.matchEntire(credit)
            if (match == null) listOf(credit)
            else {
                val (character, actor) = match.destructured
                listOf("${character.trim()}（CV: ${actor.trim()}）", actor.trim())
            }
        }

    val albumNames = names(track.albumArtist).filterNot {
        Normalizer.normalize(it, Normalizer.Form.NFKC).lowercase().replace(Regex("""[\s.・]"""), "") in compilationArtists
    }
    return (names(track.artist) + albumNames).distinct().ifEmpty { listOf("不明") }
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
    baseUrl: String,
    marks: TrackMarks,
    modifier: Modifier = Modifier,
) {
    LazyColumn(modifier = modifier) {
        itemsIndexed(tracks) { index, track ->
            val saved = track.id in savedIds
            TrackRow(
                track = track,
                cover = if (track.hasCover && baseUrl.isNotBlank()) Uri.parse(MujicaApi.coverUrl(baseUrl, track.id)) else null,
                saved = saved,
                marks = marks,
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

    }
}

// 一曲分の行。押すと再生し、右のボタンで端末に保存・削除する
@Composable
private fun TrackRow(
    track: Track,
    cover: Uri?,
    saved: Boolean,
    marks: TrackMarks,
    onPlay: () -> Unit,
    onAction: () -> Unit,
    extraLabel: String?,
    onExtra: () -> Unit,
    movable: Boolean,
    canUp: Boolean,
    canDown: Boolean,
    onMove: (Int) -> Unit,
) {
    var menuOpen by remember(track.id) { mutableStateOf(false) }
    val favorite = marks.contains(TrackMark.FAVORITE, track)
    val starred = marks.contains(TrackMark.STAR, track)
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
        PlaybackArtwork(cover, Modifier.size(40.dp).clickable(onClickLabel = "再生", onClick = onPlay), size = 40.dp)
        Column(
            modifier = Modifier
                .weight(1f)
                .clickable(onClick = onPlay)
                .padding(vertical = 8.dp),
        ) {
            Text(
                text = buildString {
                    append(track.title ?: track.id)
                    if (favorite) append(" ♥")
                    if (starred) append(" ★")
                    if (track.sourceMissing && !saved) append("（ファイルなし）")
                },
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
        Box {
            TextButton(onClick = { menuOpen = true }) { Text("操作") }
            DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                if (track.deviceUri == null) {
                    DropdownMenuItem(
                        text = { Text(if (favorite) "お気に入りから外す" else "お気に入りに追加") },
                        onClick = { menuOpen = false; marks.toggle(TrackMark.FAVORITE, track) },
                    )
                    DropdownMenuItem(
                        text = { Text(if (starred) "スターを外す" else "スターを付ける") },
                        onClick = { menuOpen = false; marks.toggle(TrackMark.STAR, track) },
                    )
                }
                if (extraLabel != null) {
                    DropdownMenuItem(text = { Text(extraLabel) }, onClick = { menuOpen = false; onExtra() })
                }
                DropdownMenuItem(
                    text = { Text(if (track.deviceUri != null) "一覧から外す" else if (saved) "端末から削除" else "端末に保存") },
                    onClick = { menuOpen = false; onAction() },
                )
            }
        }
    }
}

// 保存済みの音声を優先し、通知と再生画面に同じ曲情報を渡す。
private fun mediaItem(context: Context, baseUrl: String, track: Track): MediaItem =
    MediaItem.Builder()
        .setMediaId(track.id)
        .setUri(track.deviceUri ?: OfflineStore.sourceFor(context, baseUrl, track))
        .setMediaMetadata(
            MediaMetadata.Builder()
                .setTitle(track.title ?: track.id)
                .setArtist(track.artist)
                .setAlbumTitle(track.album)
                .setArtworkUri(if (track.hasCover && baseUrl.isNotBlank()) Uri.parse(MujicaApi.coverUrl(baseUrl, track.id)) else null)
                .setExtras(Bundle().apply {
                    putString(HISTORY_SCOPE, if (track.deviceUri == null) baseUrl else DEVICE_MUSIC_SCOPE)
                    putString(HISTORY_ALBUM_ARTIST, track.albumArtist ?: track.artist)
                    putString(HISTORY_CONTENT_HASH, track.contentHash)
                })
                .build(),
        )
        .build()

// 今すぐ再生するときは表示中の一覧を、その曲を開始位置にして渡す。
private fun playFrom(controller: MediaController, context: Context, baseUrl: String, list: List<Track>, index: Int) {
    val items = list.map { mediaItem(context, baseUrl, it) }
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
        future.addListener({ controller = runCatching { future.get() }.getOrNull() }, ContextCompat.getMainExecutor(context))
        onDispose {
            MediaController.releaseFuture(future)
        }
    }
    return controller
}
