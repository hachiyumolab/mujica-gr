package jp.mujica.gr

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

// Mujica API との通信の、通信なしで確かめられる部分のテスト（実行: ./gradlew testDebugUnitTest）
class MujicaApiTest {

    @Test
    fun buildUrlJoinsRouteAndTrimsTheTrailingSlash() {
        assertEquals(
            "http://100.1.2.3:3920/api/v1/health",
            MujicaApi.buildUrl("http://100.1.2.3:3920/", "/api/v1/health"),
        )
    }

    @Test
    fun buildUrlEncodesTheQueryValues() {
        // 空白や日本語の検索語も、そのまま URL に入れられる形にする
        val url = MujicaApi.buildUrl(
            "https://mujica.example",
            "/api/v1/library/tracks",
            mapOf("q" to "夜 明け", "limit" to "200", "offset" to "0"),
        )
        assertTrue(url.startsWith("https://mujica.example/api/v1/library/tracks?"))
        assertTrue(url.contains("q=%E5%A4%9C+%E6%98%8E%E3%81%91"))
        assertTrue(url.contains("limit=200"))
        assertTrue(url.contains("offset=0"))
    }

    @Test
    fun buildUrlRejectsAnythingThatIsNotHttp() {
        assertThrows(IllegalArgumentException::class.java) {
            MujicaApi.buildUrl("mujica.local:3920", "/api/v1/health")
        }
        assertThrows(IllegalArgumentException::class.java) {
            MujicaApi.buildUrl("", "/api/v1/health")
        }
    }

    @Test
    fun audioUrlPointsAtTheTrackAudioRoute() {
        assertEquals(
            "http://100.1.2.3:3920/api/v1/library/tracks/abc123/audio",
            MujicaApi.audioUrl("http://100.1.2.3:3920", "abc123"),
        )
    }

    @Test
    fun parseTrackPageReadsTheItemsAndTheTotal() {
        val json = """
            {
              "items": [
                {"id":"a1","title":"夜","artist":"A","album":"B","duration_ms":180000,"has_cover":true,"source_missing":false},
                {"id":"b2","title":null,"artist":null,"album":null,"duration_ms":0,"has_cover":false,"source_missing":true}
              ],
              "total": 5,
              "limit": 2,
              "offset": 0
            }
        """.trimIndent()

        val page = MujicaApi.parseTrackPage(json)

        assertEquals(5, page.total)
        assertEquals(2, page.items.size)
        val first = page.items[0]
        assertEquals("a1", first.id)
        assertEquals("夜", first.title)
        assertEquals(180000L, first.durationMs)
        assertTrue(first.hasCover)
        assertFalse(first.sourceMissing)
    }

    @Test
    fun missingTagsBecomeNullNotTheWordNull() {
        // タグが無い項目は null のまま（文字列の "null" にはしない）
        val page = MujicaApi.parseTrackPage(
            """{"items":[{"id":"c3","title":null}],"total":1}""",
        )
        val track = page.items.single()
        assertNull(track.title)
        assertNull(track.artist)
        assertNull(track.album)
        assertFalse(track.hasCover)
        assertFalse(track.sourceMissing)
    }

    @Test
    fun parsePlaylistsKeepsTheTrackOrder() {
        val playlists = MujicaApi.parsePlaylists(
            """[{"id":"p1","name":"夜","track_ids":["b2","a1"],"created_at":"x","updated_at":"y"}]""",
        )
        assertEquals(1, playlists.size)
        assertEquals("夜", playlists[0].name)
        // 曲の並び順はそのまま（並べ替えられていない）
        assertEquals(listOf("b2", "a1"), playlists[0].trackIds)
    }

    @Test
    fun playlistNameIsTrimmedAndMustBeOneToTwoHundredCharacters() {
        assertEquals("""{"name":"夜"}""", MujicaApi.playlistNameJson("  夜  "))
        assertThrows(IllegalArgumentException::class.java) { MujicaApi.playlistNameJson("   ") }
        assertThrows(IllegalArgumentException::class.java) { MujicaApi.playlistNameJson("a".repeat(201)) }
        // 200 文字ちょうどは通る
        assertEquals(200, JSONObject(MujicaApi.playlistNameJson("a".repeat(200))).getString("name").length)
    }

    @Test
    fun trackOrderIsSentAsAnArrayInTheSameOrder() {
        assertEquals("""{"track_ids":["b2","a1"]}""", MujicaApi.trackIdsJson(listOf("b2", "a1")))
        assertEquals("""{"track_ids":[]}""", MujicaApi.trackIdsJson(emptyList()))
    }

    @Test
    fun errorMessageUsesTheServerMessageOrFallsBackToTheStatus() {
        assertEquals(
            "名前は1〜200文字で指定してください",
            MujicaApi.errorMessage("""{"error":{"code":"invalid_playlist_name","message":"名前は1〜200文字で指定してください"}}""", 400),
        )
        assertEquals("Mujica が応答しません（HTTP 500）", MujicaApi.errorMessage("not json", 500))
    }

    @Test
    fun uploadUrlOmitsTheFolderAtTheRootAndEncodesTheName() {
        assertEquals(
            "http://100.1.2.3:3920/api/v1/library/upload?name=a+b.flac",
            MujicaApi.uploadUrl("http://100.1.2.3:3920", "", "a b.flac"),
        )
        assertEquals(
            "http://100.1.2.3:3920/api/v1/library/upload?folder=Music%2FAlbum&name=01.flac",
            MujicaApi.uploadUrl("http://100.1.2.3:3920", "Music/Album", "01.flac"),
        )
    }

    @Test
    fun savedTrackReadsBackTheSameAsTheOriginal() {
        // 端末に保存した情報は、読み戻すと元の曲と同じになる（保存済みの一覧の表示に使う）
        val original = Track(
            id = "a1",
            title = "夜",
            artist = null,
            album = "B",
            durationMs = 180000L,
            hasCover = true,
            sourceMissing = false,
        )
        val text = MujicaApi.tracksToJsonText(listOf(original))
        assertEquals(listOf(original), MujicaApi.parseTrackPage(text).items)
    }

    @Test
    fun albumArtistYearNumbersAndAddedAtAreRead() {
        // アルバムやアーティストにまとめるのに使う項目（サーバーの曲だけが持つ）
        val track = MujicaApi.parseTrackPage(
            """{"items":[{"id":"a1","title":"夜","album_artist":"まとめ","genre":"ジャズ","year":2024,"track_number":3,"disc_number":2,"added_at":"2026-11-24 09:30:00"}],"total":1}""",
        ).items.single()
        assertEquals("まとめ", track.albumArtist)
        assertEquals("ジャズ", track.genre)
        assertEquals(2024, track.year)
        assertEquals(3, track.trackNumber)
        assertEquals(2, track.discNumber)
        assertEquals("2026-11-24 09:30:00", track.addedAt)
    }

    @Test
    fun missingOrZeroNumbersBecomeNull() {
        val track = MujicaApi.parseTrackPage(
            """{"items":[{"id":"a1","year":0,"track_number":null}],"total":1}""",
        ).items.single()
        assertNull(track.year)
        assertNull(track.trackNumber)
        assertNull(track.discNumber)
        assertNull(track.albumArtist)
        assertEquals("", track.addedAt)
    }

    @Test
    fun savedTrackWithEveryFieldReadsBackTheSame() {
        val original = Track(
            id = "a1",
            title = "夜",
            artist = "A",
            album = "B",
            durationMs = 180000L,
            hasCover = false,
            sourceMissing = false,
            albumArtist = "まとめ",
            genre = "ジャズ",
            year = 2024,
            trackNumber = 3,
            discNumber = 2,
            addedAt = "2026-11-24 09:30:00",
        )
        val text = MujicaApi.tracksToJsonText(listOf(original))
        assertEquals(listOf(original), MujicaApi.parseTrackPage(text).items)
    }

    @Test
    fun coverUrlPointsAtTheTrackCoverRoute() {
        assertEquals(
            "http://100.1.2.3:3920/api/v1/library/tracks/abc123/cover",
            MujicaApi.coverUrl("http://100.1.2.3:3920/", "abc123"),
        )
    }
}
