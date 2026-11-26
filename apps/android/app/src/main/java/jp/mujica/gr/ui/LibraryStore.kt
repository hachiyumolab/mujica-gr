package jp.mujica.gr.ui

import android.content.Context
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.media3.common.MediaItem
import jp.mujica.gr.Album
import jp.mujica.gr.Browse
import jp.mujica.gr.ConnectionSettings
import jp.mujica.gr.MujicaApi
import jp.mujica.gr.OfflineStore
import jp.mujica.gr.Playlist
import jp.mujica.gr.Track
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

// ライブラリのデータと操作の入れ物（アプリ全体で 1 つ）。どの画面も、ここから曲とプレイリストを読む。
// 曲は全部読んで手元に持つ（アルバム・アーティストへのまとめと検索は、手元で行う。デスクトップと同じ）。
// notify は操作の結果を知らせる（画面の下に出る短い知らせ）。
class LibraryStore(
    private val appContext: Context,
    private val scope: CoroutineScope,
    private val notify: (String) -> Unit,
) {
    var baseUrl by mutableStateOf(ConnectionSettings.baseUrl(appContext))
        private set
    var tracks by mutableStateOf<List<Track>>(emptyList())
        private set
    var loading by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
        private set
    var playlists by mutableStateOf<List<Playlist>>(emptyList())
        private set
    var savedTracks by mutableStateOf<List<Track>>(emptyList())
        private set
    var busy by mutableStateOf(false) // サーバーとのやりとり中（同時に操作させない）
        private set

    // 検索の画面の検索語（タブを切り替えても残す）
    var searchQuery by mutableStateOf("")

    // まとめ直したデータ（曲が変わったときだけ作り直す）
    val byId: Map<String, Track> by derivedStateOf { tracks.associateBy { it.id } }
    val albums: List<Album> by derivedStateOf { Browse.groupAlbums(tracks) }
    val albumByKey: Map<String, Album> by derivedStateOf { albums.associateBy { it.key } }
    val artists by derivedStateOf { Browse.groupArtists(albums, tracks) }
    val savedIds: Set<String> by derivedStateOf { savedTracks.map { it.id }.toSet() }
    val search by derivedStateOf { Browse.TrackSearch(tracks) }

    private var loadJob: Job? = null
    private var generation = 0 // 読み込みの回数（古い読み込みの終わりで、新しい読み込みの「読み込み中」を消さないため）

    // 接続先を変える（保存は設定の画面で、接続を確かめてから行う）。変えたら読み直す
    fun changeBaseUrl(url: String) {
        baseUrl = url.trim()
        CoverCache.forgetFailures()
        reload()
    }

    // 曲とプレイリストを読み直す。前の読み込みが途中なら取り消す
    fun reload() {
        loadJob?.cancel()
        if (baseUrl.isBlank()) {
            tracks = emptyList()
            playlists = emptyList()
            error = null
            return
        }
        val url = baseUrl
        val current = ++generation
        loading = true
        error = null
        loadJob = scope.launch {
            try {
                tracks = MujicaApi.listAllTracks(url)
                playlists = MujicaApi.listPlaylists(url)
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e // 取り消された古い読み込みは、何も知らせない
            } catch (e: Exception) {
                if (current == generation) {
                    error = e.message ?: e.toString()
                    // 前に読んだ曲が残っているときは、そのまま出しておき、読み直せなかったことだけを知らせる
                    if (tracks.isNotEmpty()) notify("ライブラリを読み直せませんでした：${e.message ?: e}")
                }
            } finally {
                if (current == generation) loading = false
            }
        }
    }

    // 端末に保存した曲を読み直す
    fun refreshSaved() {
        scope.launch { savedTracks = OfflineStore.savedTracks(appContext) }
    }

    // ===== ジャケット =====

    fun coverUrl(track: Track): String? =
        if (track.hasCover && baseUrl.isNotBlank()) MujicaApi.coverUrl(baseUrl, track.id) else null

    fun albumCover(album: Album): String? =
        album.coverTrackId?.takeIf { baseUrl.isNotBlank() }?.let { MujicaApi.coverUrl(baseUrl, it) }

    fun coverOfTrackId(id: String?): String? =
        id?.takeIf { baseUrl.isNotBlank() }?.let { MujicaApi.coverUrl(baseUrl, it) }

    fun tracksOf(album: Album): List<Track> = album.trackIds.mapNotNull { byId[it] }

    // 曲を再生の形にする。端末に保存済みの曲は、通信せずに端末のファイルを流す
    fun toMediaItems(list: List<Track>): List<MediaItem> {
        val saved = savedIds
        return list.map { track ->
            mediaItemOf(track, OfflineStore.sourceFor(appContext, baseUrl, track, track.id in saved), coverUrl(track))
        }
    }

    // ===== 通信の操作（同時に一つだけ。失敗したら理由を知らせる） =====

    private fun run(failure: String, work: suspend () -> Unit) {
        if (busy) return
        scope.launch {
            busy = true
            try {
                work()
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e // 画面を閉じたなどで取り消されたときは、失敗として知らせない
            } catch (e: Exception) {
                notify("$failure：${e.message ?: e}")
            } finally {
                busy = false
            }
        }
    }

    // プレイリストを作る。trackIds を渡すと、作ってすぐ入れる（「プレイリストに追加」の「新しいプレイリスト」）
    fun createPlaylist(name: String, trackIds: List<String> = emptyList(), onDone: (Playlist) -> Unit = {}) =
        run("作れませんでした") {
            val created = MujicaApi.createPlaylist(baseUrl, name)
            val saved = if (trackIds.isEmpty()) created else MujicaApi.setPlaylistTracks(baseUrl, created.id, trackIds)
            playlists = playlists + saved
            notify(if (trackIds.isEmpty()) "「${saved.name}」を作りました" else "「${saved.name}」を作り、${trackIds.size} 曲を入れました")
            onDone(saved)
        }

    fun renamePlaylist(playlist: Playlist, name: String) = run("名前を変えられませんでした") {
        val renamed = MujicaApi.renamePlaylist(baseUrl, playlist.id, name)
        playlists = playlists.map { if (it.id == renamed.id) renamed else it }
        notify("名前を「${renamed.name}」に変えました")
    }

    fun deletePlaylist(playlist: Playlist, onDone: () -> Unit = {}) = run("削除できませんでした") {
        MujicaApi.deletePlaylist(baseUrl, playlist.id)
        playlists = playlists.filterNot { it.id == playlist.id }
        notify("「${playlist.name}」を削除しました（曲はライブラリに残ります）")
        onDone()
    }

    // プレイリストの曲を、指定の並びに置き換える（done は知らせる文。null なら知らせない）
    fun setPlaylistTracks(playlist: Playlist, ids: List<String>, done: String?) = run("プレイリストを変えられませんでした") {
        val saved = MujicaApi.setPlaylistTracks(baseUrl, playlist.id, ids)
        playlists = playlists.map { if (it.id == saved.id) saved else it }
        done?.let(notify)
    }

    // 曲をプレイリストの末尾に足す（入っている曲は飛ばす）
    fun addToPlaylist(playlist: Playlist, ids: List<String>) {
        val have = playlist.trackIds.toSet()
        val added = ids.distinct().filterNot { it in have }
        if (added.isEmpty()) {
            notify(if (ids.size == 1) "その曲は「${playlist.name}」にすでにあります" else "選んだ曲は、すべて「${playlist.name}」にあります")
            return
        }
        setPlaylistTracks(
            playlist,
            playlist.trackIds + added,
            if (added.size == 1) "「${playlist.name}」に追加しました" else "「${playlist.name}」に ${added.size} 曲を追加しました",
        )
    }

    fun removeFromPlaylist(playlist: Playlist, ids: List<String>) {
        val drop = ids.toSet()
        val next = playlist.trackIds.filterNot { it in drop }
        if (next.size == playlist.trackIds.size) return
        setPlaylistTracks(playlist, next, "「${playlist.name}」から外しました")
    }

    // 曲を端末に保存する（通信がなくても聴けるように）
    fun save(track: Track) = run("保存できませんでした") {
        OfflineStore.save(appContext, baseUrl, track)
        savedTracks = OfflineStore.savedTracks(appContext)
        notify("「${track.title ?: track.id}」を端末に保存しました")
    }

    // 端末の保存を消す（Mujica の曲や Qi Drive のファイルには影響しない）
    fun unsave(track: Track) = run("消せませんでした") {
        OfflineStore.remove(appContext, track.id)
        savedTracks = OfflineStore.savedTracks(appContext)
        notify("「${track.title ?: track.id}」を端末から消しました")
    }
}
