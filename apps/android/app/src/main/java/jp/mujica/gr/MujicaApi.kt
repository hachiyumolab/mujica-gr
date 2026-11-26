package jp.mujica.gr

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

// 曲の一覧に使う項目だけ（Mujica API の Track のうち、アプリで使うもの）
data class Track(
    val id: String,
    val title: String?,
    val artist: String?,
    val album: String?,
    val durationMs: Long,
    val hasCover: Boolean,
    val sourceMissing: Boolean,
)

// 曲の一覧の一ページ分（total は全部の件数）
data class TrackPage(val items: List<Track>, val total: Int)

// プレイリスト（曲は ID の並び順で持つ）
data class Playlist(val id: String, val name: String, val trackIds: List<String>)

// Mujica API との通信。通信は Dispatchers.IO で行い、画面のスレッドを止めない。
object MujicaApi {

    // 接続先（例: http://100.x.y.z:3920）と、ルートからの道と、検索の条件から URL を作る。
    // 接続先は http か https で始まる必要がある。末尾の / は取り除く。
    fun buildUrl(baseUrl: String, route: String, query: Map<String, String> = emptyMap()): String {
        val trimmed = baseUrl.trim()
        require(trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
            "接続先は http:// か https:// で始まる URL にしてください"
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
        val items = (0 until array.length()).map { index ->
            val item = array.getJSONObject(index)
            Track(
                id = item.getString("id"),
                title = item.optStringOrNull("title"),
                artist = item.optStringOrNull("artist"),
                album = item.optStringOrNull("album"),
                durationMs = item.optLong("duration_ms", 0L),
                hasCover = item.optBoolean("has_cover", false),
                sourceMissing = item.optBoolean("source_missing", false),
            )
        }
        return TrackPage(items = items, total = json.optInt("total", items.size))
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

    internal fun parsePlaylists(text: String): List<Playlist> {
        val array = JSONArray(text)
        return (0 until array.length()).map { index ->
            val item = array.getJSONObject(index)
            val ids = item.getJSONArray("track_ids")
            Playlist(
                id = item.getString("id"),
                name = item.getString("name"),
                trackIds = (0 until ids.length()).map { ids.getString(it) },
            )
        }
    }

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
            target.delete()
            if (!temp.renameTo(target)) throw IOException("音声を端末に保存できませんでした")
        } catch (e: IOException) {
            temp.delete()
            throw e
        } finally {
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
        put("source_missing", track.sourceMissing)
    }

    internal fun tracksToJsonText(tracks: List<Track>): String =
        JSONObject()
            .put("items", JSONArray(tracks.map { trackToJson(it) }))
            .put("total", tracks.size)
            .toString()

    // JSON の文字列項目。無い・null のときは null（"null" という文字にはしない）
    private fun JSONObject.optStringOrNull(name: String): String? =
        if (isNull(name) || !has(name)) null else getString(name)

    private fun encode(text: String): String = URLEncoder.encode(text, "UTF-8")

    // GET して本文を返す。2xx 以外は、どの状態だったかを例外で知らせる
    private fun getText(url: String): String {
        val connection = URL(url).openConnection() as HttpURLConnection
        try {
            connection.connectTimeout = 10_000
            connection.readTimeout = 30_000
            val code = connection.responseCode
            if (code !in 200..299) throw IOException("Mujica が応答しません（HTTP $code）")
            return connection.inputStream.bufferedReader().use { it.readText() }
        } finally {
            connection.disconnect()
        }
    }
}
