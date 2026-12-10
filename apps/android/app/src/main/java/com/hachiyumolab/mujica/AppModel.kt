package com.hachiyumolab.mujica

import android.app.Application
import android.net.Uri
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.coroutines.coroutineContext
import java.net.ConnectException
import java.net.NoRouteToHostException
import java.net.SocketTimeoutException
import java.net.UnknownHostException

// 画面の行き先
internal sealed interface Screen {
    data object Home : Screen
    data object Library : Screen
    data object Search : Screen
    data object Settings : Screen
    data class AlbumPage(val key: AlbumKey) : Screen
    data class ArtistPage(val name: String) : Screen
    data class GenrePage(val name: String) : Screen
    data class PlaylistPage(val id: String) : Screen
    data class MarkPage(val kind: TrackMark) : Screen
}

internal enum class HomeTab(val label: String) { PICKS("おすすめ"), REFLECTION("振り返り") }

internal enum class LibraryTab(val label: String) {
    PLAYLISTS("プレイリスト"), ARTISTS("アーティスト"), ALBUMS("アルバム"), GENRES("ジャンル"), SONGS("曲"), DEVICE("端末の曲")
}

// 失敗の理由を、画面に出せる言葉にする。日本語でない例外の文は、そのまま見せない
internal fun friendlyError(error: Throwable): String = when (error) {
    is ConnectException, is SocketTimeoutException, is UnknownHostException, is NoRouteToHostException ->
        "サーバーに接続できません"
    else -> error.message?.takeIf { text -> text.any { it in '\u3040'..'\u30ff' || it in '\u4e00'..'\u9fff' } }
        ?: "エラーが発生しました"
}

// アプリの状態と操作。画面を回転させても、別の画面に移っても、ここに残る。
internal class AppModel(application: Application) : AndroidViewModel(application) {
    private val context get() = getApplication<Application>()

    var baseUrl by mutableStateOf(ConnectionSettings.baseUrl(application))
        private set
    var deviceMode by mutableStateOf(ConnectionSettings.deviceMode(application))
        private set
    val needsConnection: Boolean get() = baseUrl.isBlank() && !deviceMode

    private var catalog by mutableStateOf<List<Track>>(emptyList())
    var saved by mutableStateOf<List<Track>>(emptyList())
        private set
    var loading by mutableStateOf(false)
        private set
    var loadError by mutableStateOf<String?>(null)
        private set
    var playlists by mutableStateOf(PlaylistCache.read(application, ConnectionSettings.baseUrl(application)))
        private set

    // サーバーに接続していなければ、端末にある曲がライブラリになる
    val library: List<Track> by derivedStateOf { if (baseUrl.isBlank()) saved else catalog }
    val savedIds: Set<String> by derivedStateOf { saved.mapTo(HashSet()) { it.id } }
    val byId: Map<String, Track> by derivedStateOf { saved.associateBy { it.id } + catalog.associateBy { it.id } }
    private val byHash by derivedStateOf { byId.values.filter { !it.contentHash.isNullOrBlank() }.associateBy { it.contentHash } }
    val albums: List<Album> by derivedStateOf { albumsOf(library) }
    val artists: List<TrackGroup> by derivedStateOf { artistsOf(albums) }
    val genres: List<TrackGroup> by derivedStateOf { genresOf(albums) }

    private val syncWake = Channel<Unit>(Channel.CONFLATED)
    var marks by mutableStateOf(newMarks(ConnectionSettings.baseUrl(application)))
        private set
    var syncFailed by mutableStateOf(false)
        private set

    private fun newMarks(endpoint: String) = TrackMarks(context, endpoint) { syncWake.trySend(Unit) }

    // ---- 画面の行き来 ----
    val stack = mutableStateListOf<Screen>(Screen.Home)
    val screen: Screen get() = stack.last()
    var homeTab by mutableStateOf(HomeTab.PICKS)
    var libraryTab by mutableStateOf(LibraryTab.PLAYLISTS)
    var query by mutableStateOf("")
    var playerOpen by mutableStateOf(false)

    // 一覧の位置は画面ごとに覚えて、戻ったときに同じ場所を見せる
    private val listStates = HashMap<Any, LazyListState>()
    private val gridStates = HashMap<Any, LazyGridState>()
    private var positionReset by mutableStateOf(0) // 位置を捨てたら、画面を描き直す
    fun listState(key: Any): LazyListState = positionReset.let { listStates.getOrPut(key) { LazyListState() } }
    fun gridState(key: Any): LazyGridState = positionReset.let { gridStates.getOrPut(key) { LazyGridState() } }

    fun open(next: Screen) {
        playerOpen = false
        if (screen == next) return
        listStates.remove(next)
        stack.add(next)
    }

    fun openRoot(root: Screen) {
        // 同じタブをもう一度押したら、先頭に戻る
        if (stack.size == 1 && stack[0] == root) {
            val shown = listOf(root, "$root:$libraryTab", "$root:reflection")
            shown.forEach { listStates.remove(it); gridStates.remove(it) }
            positionReset++
        }
        playerOpen = false
        stack.clear()
        stack.add(root)
    }

    fun back(): Boolean {
        if (playerOpen) {
            playerOpen = false
        } else if (stack.size > 1) {
            stack.removeAt(stack.lastIndex)
        } else if (screen != Screen.Home) {
            stack[0] = Screen.Home
        } else {
            return false
        }
        return true
    }

    // ---- お知らせ ----
    private val noticeChannel = Channel<String>(Channel.BUFFERED)
    val notices = noticeChannel.receiveAsFlow()
    fun notify(message: String) {
        noticeChannel.trySend(message)
    }

    // ---- 読み込み ----
    private var loadJob: Job? = null
    private var loadedAt = 0L

    init {
        reloadSaved()
        refresh()
    }

    fun reloadSaved() {
        viewModelScope.launch {
            saved = OfflineStore.savedTracks(context) + DeviceMusic.list(context)
        }
    }

    fun refresh() {
        val endpoint = baseUrl
        loadJob?.cancel()
        if (endpoint.isBlank()) {
            loading = false
            loadError = null
            return
        }
        loadJob = viewModelScope.launch {
            loading = true
            if (catalog.isEmpty()) catalog = withContext(Dispatchers.IO) { CatalogCache.read(context, endpoint) }
            try {
                val fresh = MujicaApi.listAllTracks(endpoint)
                catalog = fresh
                loadError = null
                loadedAt = System.currentTimeMillis()
                withContext(Dispatchers.IO) { CatalogCache.save(context, endpoint, fresh) }
                refreshPlaylists(endpoint)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                loadError = friendlyError(e)
            } finally {
                // 後から始めた読み込みがあれば、その表示はそのままにする
                if (loadJob === coroutineContext[Job]) loading = false
            }
        }
    }

    // ---- 画面を表示している間の同期 ----
    private var foregroundJob: Job? = null

    fun onForeground() {
        if (foregroundJob?.isActive == true) return
        if (System.currentTimeMillis() - loadedAt > 60_000 && loadJob?.isActive != true) refresh()
        foregroundJob = viewModelScope.launch {
            launch { syncListeningLoop() }
            launch {
                while (true) {
                    delay(30_000)
                    val endpoint = baseUrl
                    if (endpoint.isNotBlank()) runCatching { refreshPlaylists(endpoint) }
                }
            }
        }
    }

    fun onBackground() {
        foregroundJob?.cancel()
        foregroundJob = null
    }

    private suspend fun syncListeningLoop() {
        while (true) {
            val endpoint = baseUrl
            if (endpoint.isNotBlank()) {
                try {
                    syncListening(context, endpoint, marks, byId.values)
                    syncFailed = false
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    syncFailed = true
                }
            }
            withTimeoutOrNull(20_000L) { syncWake.receive() }
        }
    }

    fun toggleMark(kind: TrackMark, track: Track) = marks.toggle(kind, track)
    fun isMarked(kind: TrackMark, track: Track) = marks.contains(kind, track)
    fun marked(kind: TrackMark): List<Track> = marks.select(kind, byId.values)

    // 曲 ID が変わっても、同じ音源なら見つけられるようにする
    fun resolve(entry: PlaybackHistoryEntry): Track? = byId[entry.trackId] ?: entry.contentHash?.let { byHash[it] }

    // ---- 接続先 ----
    var connecting by mutableStateOf(false)
        private set
    var connectError by mutableStateOf<String?>(null)

    // 接続を確かめてから保存する。接続先が変わったら onChanged を呼ぶ（再生中の曲を止めるため）
    fun connect(input: String, onChanged: () -> Unit, onDone: () -> Unit) {
        if (connecting) return
        val endpoint = normalizeServerUrl(input)
        if (endpoint.isEmpty()) {
            connectError = "サーバーの URL を入力してください"
            return
        }
        connecting = true
        connectError = null
        viewModelScope.launch {
            try {
                MujicaApi.health(endpoint)
                ConnectionSettings.saveBaseUrl(context, endpoint)
                if (endpoint != baseUrl) {
                    onChanged()
                    switchServer(endpoint)
                } else {
                    refresh()
                }
                notify("接続しました")
                onDone()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                connectError = "接続できませんでした。URL とネットワークを確認してください。"
            } finally {
                connecting = false
            }
        }
    }

    private fun switchServer(endpoint: String) {
        loadJob?.cancel()
        baseUrl = endpoint
        catalog = emptyList()
        playlists = PlaylistCache.read(context, endpoint)
        marks = newMarks(endpoint)
        jobs = emptyList()
        loading = false
        loadedAt = 0
        loadError = null
        stack.removeAll { it !is Screen.Home && it !is Screen.Library && it !is Screen.Search && it !is Screen.Settings }
        if (stack.isEmpty()) stack.add(Screen.Home)
        refresh()
        syncWake.trySend(Unit)
    }

    fun forgetServer(onChanged: () -> Unit) {
        ConnectionSettings.saveBaseUrl(context, "")
        useDeviceOnly()
        onChanged()
        switchServer("")
        notify("接続先を削除しました")
    }

    fun useDeviceOnly() {
        ConnectionSettings.useDeviceMode(context)
        deviceMode = true
        libraryTab = LibraryTab.DEVICE
    }

    // ---- 端末の曲と、端末への保存 ----
    var savingIds by mutableStateOf<Set<String>>(emptySet())
        private set

    fun save(tracks: List<Track>) {
        val endpoint = baseUrl
        val targets = tracks.distinctBy { it.id }.filter { it.deviceUri == null && it.id !in savedIds && it.id !in savingIds && !it.sourceMissing }
        if (targets.isEmpty()) return
        savingIds = savingIds + targets.map { it.id }
        viewModelScope.launch {
            var done = 0
            var failure: String? = null
            for (track in targets) {
                try {
                    OfflineStore.save(context, endpoint, track)
                    done++
                    saved = OfflineStore.savedTracks(context) + DeviceMusic.list(context)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    failure = friendlyError(e)
                }
                savingIds = savingIds - track.id
            }
            notify(
                if (failure == null) "$done 曲をこの端末に保存しました"
                else "${targets.size - done} 曲を保存できませんでした：$failure",
            )
        }
    }

    fun removeSaved(tracks: List<Track>) {
        viewModelScope.launch {
            try {
                tracks.filter { it.deviceUri == null && it.id in savedIds }.forEach { OfflineStore.remove(context, it.id) }
                tracks.filter { it.deviceUri != null }.forEach { DeviceMusic.remove(context, it) }
                saved = OfflineStore.savedTracks(context) + DeviceMusic.list(context)
                notify(if (tracks.all { it.deviceUri != null }) "一覧から削除しました" else "ダウンロードを削除しました")
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                notify("削除できませんでした")
            }
        }
    }

    fun addDeviceMusic(uris: List<Uri>) {
        if (uris.isEmpty()) return
        viewModelScope.launch {
            val (added, failed) = DeviceMusic.add(context, uris)
            saved = OfflineStore.savedTracks(context) + DeviceMusic.list(context)
            notify("$added 曲を追加しました" + if (failed > 0) "（$failed 曲は読み込めませんでした）" else "")
        }
    }

    // ---- アップロード ----
    var uploadProgress by mutableStateOf<String?>(null)
        private set

    fun upload(uris: List<Uri>, folder: String = "") {
        val endpoint = baseUrl
        if (uris.isEmpty() || endpoint.isBlank()) return
        if (uploadProgress != null) {
            notify("アップロードが終わってから、もう一度お試しください")
            return
        }
        uploadProgress = "アップロード中（1 / ${uris.size}）"
        viewModelScope.launch {
            var sent = 0
            var failure: String? = null
            try {
                for ((index, uri) in uris.withIndex()) {
                    uploadProgress = "アップロード中（${index + 1} / ${uris.size}）"
                    try {
                        val (name, size) = withContext(Dispatchers.IO) {
                            (UploadSource.displayName(context, uri) ?: "upload-$index") to UploadSource.size(context, uri)
                        }
                        MujicaApi.uploadTrack(endpoint, folder.trim().trim('/'), name, UriRequestBody(context, uri, size))
                        sent++
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: SecurityException) {
                        failure = "ファイルを読めません"
                    } catch (e: Exception) {
                        failure = friendlyError(e)
                    }
                }
            } finally {
                uploadProgress = null
            }
            notify(
                if (failure == null) "$sent 曲をアップロードしました"
                else "${uris.size - sent} 曲をアップロードできませんでした：$failure",
            )
            if (sent > 0) refresh()
        }
    }

    // ---- プレイリスト ----
    private val playlistLock = Mutex()
    var movingPlaylist by mutableStateOf(false)
        private set

    private fun applyPlaylists(endpoint: String, updated: List<Playlist>) {
        if (baseUrl != endpoint) return
        playlists = updated
        PlaylistCache.save(context, endpoint, updated)
    }

    private suspend fun refreshPlaylists(endpoint: String) = playlistLock.withLock {
        applyPlaylists(endpoint, MujicaApi.listPlaylists(endpoint))
    }

    private fun editPlaylists(failure: String, work: suspend (String) -> Unit) {
        val endpoint = baseUrl
        if (endpoint.isBlank()) return
        viewModelScope.launch {
            try {
                playlistLock.withLock { work(endpoint) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                notify("$failure：${friendlyError(e)}")
            }
        }
    }

    fun createPlaylist(name: String, trackIds: List<String> = emptyList()) = editPlaylists("作成できませんでした") { endpoint ->
        var created = MujicaApi.createPlaylist(endpoint, name)
        if (trackIds.isNotEmpty()) created = MujicaApi.setPlaylistTracks(endpoint, created.id, trackIds.distinct())
        applyPlaylists(endpoint, playlists + created)
        notify("「${created.name}」を作成しました")
    }

    fun renamePlaylist(id: String, name: String) = editPlaylists("名前を変更できませんでした") { endpoint ->
        val renamed = MujicaApi.renamePlaylist(endpoint, id, name)
        applyPlaylists(endpoint, playlists.map { if (it.id == id) renamed else it })
    }

    fun deletePlaylist(target: Playlist) = editPlaylists("削除できませんでした") { endpoint ->
        MujicaApi.deletePlaylist(endpoint, target.id)
        applyPlaylists(endpoint, playlists.filterNot { it.id == target.id })
        stack.remove(Screen.PlaylistPage(target.id))
        notify("「${target.name}」を削除しました")
    }

    private fun setTracks(id: String, done: String?, edit: (List<String>) -> List<String>) =
        editPlaylists("プレイリストを変更できませんでした") { endpoint ->
            val latest = MujicaApi.readPlaylist(endpoint, id)
            val ids = edit(latest.trackIds)
            val result = if (ids == latest.trackIds) latest else MujicaApi.setPlaylistTracks(endpoint, id, ids)
            applyPlaylists(endpoint, playlists.map { if (it.id == id) result else it })
            done?.let(::notify)
        }

    fun addToPlaylist(target: Playlist, trackIds: List<String>) =
        setTracks(target.id, "「${target.name}」に追加しました") { ids -> ids + trackIds.distinct().filterNot { it in ids } }

    fun removeFromPlaylist(id: String, trackId: String) = setTracks(id, null) { ids -> ids.filterNot { it == trackId } }

    fun moveInPlaylist(id: String, first: String, second: String) = setTracks(id, null) { ids -> PlaylistOrder.swap(ids, first, second) }

    fun movePlaylist(first: String, second: String) {
        if (movingPlaylist) return
        movingPlaylist = true
        val endpoint = baseUrl
        viewModelScope.launch {
            try {
                playlistLock.withLock {
                    val ids = MujicaApi.listPlaylists(endpoint).map(Playlist::id)
                    val moved = PlaylistOrder.swap(ids, first, second)
                    if (moved != ids) MujicaApi.reorderPlaylists(endpoint, moved)
                    applyPlaylists(endpoint, MujicaApi.listPlaylists(endpoint))
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                notify("並び順を保存できませんでした：${friendlyError(e)}")
            } finally {
                movingPlaylist = false
            }
        }
    }

    // ---- フォルダの取り込み ----
    var jobs by mutableStateOf<List<ImportJob>>(emptyList())
        private set
    var jobsTick by mutableStateOf(0)
        private set

    // 取り込みが動いている間は、数秒ごとに読み直す
    suspend fun watchJobs() {
        val endpoint = baseUrl
        if (endpoint.isBlank()) return
        var wasActive = false
        while (true) {
            try {
                jobs = MujicaApi.listImportJobs(endpoint)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                return
            }
            if (jobs.none { ImportJobs.isActive(it.status) }) break
            wasActive = true
            delay(3000)
        }
        if (wasActive) refresh()
    }

    fun startImport(path: String) {
        viewModelScope.launch {
            try {
                val job = MujicaApi.startImportJob(baseUrl, path.trim().trim('/'))
                jobs = listOf(job) + jobs.filterNot { it.id == job.id }
                notify("取り込みを開始しました")
                jobsTick++
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                notify("取り込みを開始できませんでした：${friendlyError(e)}")
            }
        }
    }

    fun jobAction(job: ImportJob, action: String) {
        viewModelScope.launch {
            try {
                val updated = MujicaApi.importJobAction(baseUrl, job.id, action)
                jobs = jobs.map { if (it.id == updated.id) updated else it }
                jobsTick++
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                notify("操作できませんでした：${friendlyError(e)}")
            }
        }
    }
}
