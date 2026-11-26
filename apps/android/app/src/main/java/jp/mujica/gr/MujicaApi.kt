package jp.mujica.gr

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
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
