package com.hachiyumolab.mujica

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.concurrent.TimeUnit
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody

// 曲の一覧に使う項目だけ（Mujica API の Track のうち、アプリで使うもの）
data class Track(
    val id: String,
    val title: String?,
    val artist: String?,
    val album: String?,
    val durationMs: Long,
    val hasCover: Boolean,
    val sourceMissing: Boolean,
    val albumArtist: String? = null,
    val genre: String? = null,
    val addedAt: String? = null,
    val contentHash: String? = null,
    val deviceUri: String? = null,
    val trackNumber: Int? = null,
    val discNumber: Int? = null,
    val coverHash: String? = null,
)

// 曲の一覧の一ページ分（total は全部の件数）
data class TrackPage(val items: List<Track>, val total: Int)

// プレイリスト（曲は ID の並び順で持つ）
data class Playlist(val id: String, val name: String, val trackIds: List<String>)

// フォルダの一括取り込みのジョブ（進み具合と失敗の数）
data class ImportJob(
    val id: String,
    val sourcePath: String,
    val status: String,
    val total: Int,
    val processed: Int,
    val imported: Int,
    val failed: Int,
    val error: String?,
)

// Mujica API との通信。通信は Dispatchers.IO で行い、画面のスレッドを止めない。
object MujicaApi {

    // 接続先（例: http://100.x.y.z:3920）と、ルートからの道と、検索の条件から URL を作る。
    // 接続先は http か https で始まる必要がある。末尾の / は取り除く。
    fun buildUrl(baseUrl: String, route: String, query: Map<String, String> = emptyMap()): String {
        val trimmed = baseUrl.trim()
        require(trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
            "接続先は http:// または https:// で始まる URL を入力してください"
        }
        val base = trimmed.trimEnd('/')
        val queryText = if (query.isEmpty()) {
            ""
        } else {
            "?" + query.entries.joinToString("&") { (key, value) -> "${encode(key)}=${encode(value)}" }
        }
        return base + route + queryText
    }

    // 曲の音声の URL（ExoPlayer がこの URL から直接読む）
    fun audioUrl(baseUrl: String, trackId: String): String =
        buildUrl(baseUrl, "/api/v1/library/tracks/${encode(trackId)}/audio")

    // ジャケットの URL。size は 160・480・960。指紋（v）が同じ間は、端末の控えを使い回せる
    fun coverUrl(baseUrl: String, trackId: String, size: Int = 480, coverHash: String? = null): String =
        buildUrl(
            baseUrl,
            "/api/v1/library/tracks/${encode(trackId)}/cover",
            buildMap {
                put("size", size.toString())
                coverHash?.let { put("v", it) }
            },
        )

    // 疎通確認。Mujica が応答すれば true。
    suspend fun health(baseUrl: String): Boolean = withContext(Dispatchers.IO) {
        getText(buildUrl(baseUrl, "/api/v1/health"))
        true
    }

    // 曲の一覧（q は検索語。空なら全部）
    suspend fun listTracks(baseUrl: String, q: String, limit: Int, offset: Int): TrackPage =
        withContext(Dispatchers.IO) {
            val url = buildUrl(
                baseUrl,
                "/api/v1/library/tracks",
                mapOf("q" to q, "limit" to limit.toString(), "offset" to offset.toString()),
            )
            parseTrackPage(getText(url))
        }

    // 応答の JSON から曲の一覧を読む（通信と分けて、テストできるようにしている）
    internal fun parseTrackPage(text: String): TrackPage {
        val json = JSONObject(text)
        val array = json.getJSONArray("items")
        val items = (0 until array.length()).map { index -> parseTrack(array.getJSONObject(index)) }
        return TrackPage(items = items, total = json.optInt("total", items.size))
    }

    // フォルダの取り込みを始める（path は音楽フォルダの相対パス。空なら直下）
    suspend fun startImportJob(baseUrl: String, path: String): ImportJob = withContext(Dispatchers.IO) {
        val body = JSONObject().put("path", path).toString()
        parseImportJob(JSONObject(send("POST", buildUrl(baseUrl, "/api/v1/import-jobs"), body)))
    }

    // 取り込みジョブの一覧（新しいものから）
    suspend fun listImportJobs(baseUrl: String): List<ImportJob> = withContext(Dispatchers.IO) {
        parseImportJobs(getText(buildUrl(baseUrl, "/api/v1/import-jobs")))
    }

    // ジョブを止める・再開する・失敗分を再試行する。action は ImportJobs.actions の中のもの
    suspend fun importJobAction(baseUrl: String, id: String, action: String): ImportJob {
        require(action in ImportJobs.actions) { "不明な操作です：$action" }
        return withContext(Dispatchers.IO) {
            parseImportJob(JSONObject(send("POST", buildUrl(baseUrl, "/api/v1/import-jobs/${encode(id)}/$action"), "{}")))
        }
    }

    internal fun parseImportJobs(text: String): List<ImportJob> {
        val array = JSONArray(text)
        return (0 until array.length()).map { index -> parseImportJob(array.getJSONObject(index)) }
    }

    internal fun parseImportJob(item: JSONObject): ImportJob = ImportJob(
        id = item.getString("id"),
        sourcePath = item.optString("source_path", ""),
        status = item.getString("status"),
        total = item.optInt("total", 0),
        processed = item.optInt("processed", 0),
        imported = item.optInt("imported", 0),
        failed = item.optInt("failed", 0),
        error = item.optStringOrNull("error"),
    )

    // アップロードの URL。フォルダが空ならルート（folder を付けない）
    internal fun uploadUrl(baseUrl: String, folder: String, name: String): String {
        val query = if (folder.isBlank()) mapOf("name" to name) else mapOf("folder" to folder, "name" to name)
        return buildUrl(baseUrl, "/api/v1/library/upload", query)
    }

    // 曲 1 件の JSON から Track を作る
    internal fun parseTrack(item: JSONObject): Track = Track(
        id = item.getString("id"),
        title = item.optStringOrNull("title"),
        artist = item.optStringOrNull("artist"),
        album = item.optStringOrNull("album"),
        durationMs = item.optLong("duration_ms", 0L),
        hasCover = item.optBoolean("has_cover", false),
        sourceMissing = item.optBoolean("source_missing", false),
        albumArtist = item.optStringOrNull("album_artist"),
        genre = item.optStringOrNull("genre"),
        addedAt = item.optStringOrNull("added_at"),
        contentHash = item.optStringOrNull("content_hash"),
        trackNumber = item.optIntOrNull("track_number"),
        discNumber = item.optIntOrNull("disc_number"),
        coverHash = item.optStringOrNull("cover_hash"),
    )

    // 端末の音声を Mujica に送る（音楽フォルダの folder に、name という名前で保存して登録する）。
    // 同じ内容の曲がすでにあれば、保存せずその曲を返す（サーバー側の決まり）。
    suspend fun uploadTrack(baseUrl: String, folder: String, name: String, body: RequestBody): Track =
        withContext(Dispatchers.IO) {
            val request = Request.Builder()
                .url(uploadUrl(baseUrl, folder, name))
                .put(body)
                .build()
            uploadClient.newCall(request).execute().use { response ->
                val text = response.body?.string().orEmpty()
                if (!response.isSuccessful) throw IOException(errorMessage(text, response.code))
                parseTrack(JSONObject(text))
            }
        }

    // 全部の曲を読む（500 件ずつ、件数に達するまで続けて読む）
    suspend fun listAllTracks(baseUrl: String): List<Track> = withContext(Dispatchers.IO) {
        val all = mutableListOf<Track>()
        while (true) {
            val url = buildUrl(
                baseUrl,
                "/api/v1/library/tracks",
                mapOf("q" to "", "limit" to "500", "offset" to all.size.toString()),
            )
            val page = parseTrackPage(getText(url))
            all += page.items
            if (page.items.isEmpty() || all.size >= page.total) break
        }
        all
    }

    // プレイリストの一覧（曲は ID の並び）
    suspend fun listPlaylists(baseUrl: String): List<Playlist> = withContext(Dispatchers.IO) {
        parsePlaylists(getText(buildUrl(baseUrl, "/api/v1/playlists")))
    }

    suspend fun readPlaylist(baseUrl: String, id: String): Playlist = withContext(Dispatchers.IO) {
        parsePlaylist(JSONObject(getText(buildUrl(baseUrl, "/api/v1/playlists/${encode(id)}"))))
    }

    // 一覧の並び順をサーバーへ保存し、他端末にも反映する。
    suspend fun reorderPlaylists(baseUrl: String, ids: List<String>): Unit = withContext(Dispatchers.IO) {
        val body = JSONObject().put("ids", JSONArray(ids)).toString()
        send("PUT", buildUrl(baseUrl, "/api/v1/playlists/order"), body)
    }

    internal fun parsePlaylists(text: String): List<Playlist> {
        val array = JSONArray(text)
        return (0 until array.length()).map { index -> parsePlaylist(array.getJSONObject(index)) }
    }

    private fun parsePlaylist(item: JSONObject): Playlist {
        val ids = item.getJSONArray("track_ids")
        return Playlist(
            id = item.getString("id"),
            name = item.getString("name"),
            trackIds = (0 until ids.length()).map { ids.getString(it) },
        )
    }

    // プレイリストを作る（名前は前後の空白を除いて 1〜200 文字）
    suspend fun createPlaylist(baseUrl: String, name: String): Playlist = withContext(Dispatchers.IO) {
        parsePlaylist(JSONObject(send("POST", buildUrl(baseUrl, "/api/v1/playlists"), playlistNameJson(name))))
    }

    // プレイリストの名前を変える
    suspend fun renamePlaylist(baseUrl: String, id: String, name: String): Playlist = withContext(Dispatchers.IO) {
        parsePlaylist(JSONObject(send("PATCH", buildUrl(baseUrl, "/api/v1/playlists/${encode(id)}"), playlistNameJson(name))))
    }

    // プレイリストを削除する（曲そのものは消えない）
    suspend fun deletePlaylist(baseUrl: String, id: String) {
        withContext(Dispatchers.IO) {
            send("DELETE", buildUrl(baseUrl, "/api/v1/playlists/${encode(id)}"), null)
        }
    }

    // プレイリストの曲を、指定の並びに置き換える
    suspend fun setPlaylistTracks(baseUrl: String, id: String, trackIds: List<String>): Playlist = withContext(Dispatchers.IO) {
        parsePlaylist(
            JSONObject(send("PUT", buildUrl(baseUrl, "/api/v1/playlists/${encode(id)}/tracks"), trackIdsJson(trackIds))),
        )
    }

    // 名前の送信用 JSON。前後の空白を除き、1〜200 文字かを確かめる（サーバーと同じ決まり）
    internal fun playlistNameJson(name: String): String {
        val trimmed = name.trim()
        require(trimmed.length in 1..200) { "名前は 1〜200 文字で入力してください" }
        return JSONObject().put("name", trimmed).toString()
    }

    // 曲の並びの送信用 JSON
    internal fun trackIdsJson(trackIds: List<String>): String =
        JSONObject().put("track_ids", JSONArray(trackIds)).toString()

    // 曲の音声を端末のファイルへ保存する。途中で切れても壊れたファイルを残さないよう、一時ファイルから置き換える
    suspend fun saveAudio(baseUrl: String, trackId: String, target: File) = withContext(Dispatchers.IO) {
        val temp = File(target.parentFile, target.name + ".part")
        val connection = URL(audioUrl(baseUrl, trackId)).openConnection() as HttpURLConnection
        try {
            connection.connectTimeout = 10_000
            connection.readTimeout = 60_000
            val code = connection.responseCode
            if (code !in 200..299) throw IOException("音声を取得できません（HTTP $code）")
            connection.inputStream.use { input ->
                temp.outputStream().use { output -> input.copyTo(output) }
            }
            Files.move(temp.toPath(), target.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        } finally {
            temp.delete() // 置き換えに成功していれば、もう無い
            connection.disconnect()
        }
    }

    // 保存用の JSON。API の曲の形と同じにし、parseTrackPage で読み戻せるようにする
    internal fun trackToJson(track: Track): JSONObject = JSONObject().apply {
        put("id", track.id)
        put("title", track.title ?: JSONObject.NULL)
        put("artist", track.artist ?: JSONObject.NULL)
        put("album", track.album ?: JSONObject.NULL)
        put("duration_ms", track.durationMs)
        put("has_cover", track.hasCover)
        put("album_artist", track.albumArtist)
        put("genre", track.genre)
        put("added_at", track.addedAt)
        put("content_hash", track.contentHash)
        put("source_missing", track.sourceMissing)
        put("track_number", track.trackNumber)
        put("disc_number", track.discNumber)
        put("cover_hash", track.coverHash)
    }

    internal fun tracksToJsonText(tracks: List<Track>): String =
        JSONObject()
            .put("items", JSONArray(tracks.map { trackToJson(it) }))
            .put("total", tracks.size)
            .toString()

    // JSON の文字列項目。無い・null のときは null（"null" という文字にはしない）
    private fun JSONObject.optStringOrNull(name: String): String? =
        if (isNull(name) || !has(name)) null else getString(name)

    private fun JSONObject.optIntOrNull(name: String): Int? =
        if (isNull(name) || !has(name)) null else getInt(name)

    private fun encode(text: String): String = URLEncoder.encode(text, "UTF-8")

    private val JSON_TYPE = "application/json; charset=utf-8".toMediaType()

    // 変更を送る通信用（PATCH と DELETE は標準の HttpURLConnection では送れないので OkHttp を使う）
    private val client: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .build()
    }

    private val uploadClient: OkHttpClient by lazy {
        client.newBuilder().writeTimeout(120, TimeUnit.SECONDS).readTimeout(300, TimeUnit.SECONDS).build()
    }

    // POST・PATCH・PUT・DELETE を送り、応答の本文を返す。2xx 以外は Mujica のエラーの文で例外にする
    internal suspend fun exchangeListening(baseUrl: String, request: JSONObject): ListeningPage =
        withContext(Dispatchers.IO) {
            ListeningPage.decode(send("POST", buildUrl(baseUrl, "/api/v1/sync/listening"), request.toString()))
        }

    private fun send(method: String, url: String, json: String?): String {
        val body = json?.toRequestBody(JSON_TYPE)
        val request = Request.Builder().url(url).method(method, body).build()
        client.newCall(request).execute().use { response ->
            val text = response.body?.string().orEmpty()
            if (!response.isSuccessful) throw IOException(errorMessage(text, response.code))
            return text
        }
    }

    // Mujica のエラーの本文（{"error":{"message":...}}）から、画面に出す文を作る
    internal fun errorMessage(body: String, code: Int): String {
        val message = try {
            JSONObject(body).optJSONObject("error")?.optString("message")?.takeIf { it.isNotBlank() }
        } catch (e: org.json.JSONException) {
            null
        }
        return message ?: "サーバーでエラーが発生しました（HTTP $code）"
    }

    // GET して本文を返す。2xx 以外は、どの状態だったかを例外で知らせる
    private fun getText(url: String): String {
        val connection = URL(url).openConnection() as HttpURLConnection
        try {
            connection.connectTimeout = 10_000
            connection.readTimeout = 30_000
            val code = connection.responseCode
            if (code !in 200..299) {
                val body = connection.errorStream?.bufferedReader()?.use { it.readText() }.orEmpty()
                throw IOException(errorMessage(body, code))
            }
            return connection.inputStream.bufferedReader().use { it.readText() }
        } finally {
            connection.disconnect()
        }
    }
}
