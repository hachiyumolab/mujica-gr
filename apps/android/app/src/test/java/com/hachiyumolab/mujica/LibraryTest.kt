package com.hachiyumolab.mujica

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// 曲の一覧の並べ方・分け方・探し方のテスト
class LibraryTest {

    private fun song(
        id: String,
        title: String? = id,
        artist: String? = "A",
        album: String? = "B",
        albumArtist: String? = null,
        genre: String? = null,
        durationMs: Long = 60_000,
        track: Int? = null,
        disc: Int? = null,
        addedAt: String? = null,
    ) = Track(
        id = id, title = title, artist = artist, album = album, durationMs = durationMs, hasCover = false,
        sourceMissing = false, albumArtist = albumArtist, genre = genre, addedAt = addedAt,
        trackNumber = track, discNumber = disc,
    )

    @Test
    fun missingTagsAreShownAsWordsNotAsTheId() {
        val track = song("0f3c", title = null, artist = " ")
        assertEquals("（タイトル未設定）", track.displayTitle)
        assertEquals("（不明）", track.displayArtist)
        assertEquals("A、C", song("1", artist = "A; C").displayArtist)
    }

    @Test
    fun albumTracksFollowDiscAndTrackNumbers() {
        // 曲名の順ではなく、ディスク・曲番号の順。番号の無い曲は後ろ
        val tracks = listOf(
            song("a", title = "あ", track = 2),
            song("b", title = "い", track = 1, disc = 2),
            song("c", title = "う"),
            song("d", title = "え", track = 1),
        )
        assertEquals(listOf("d", "a", "c", "b"), albumOrder(tracks).map { it.id })
    }

    @Test
    fun albumsWithTheSameNameAreKeptApartByArtist() {
        val albums = albumsOf(listOf(song("1", artist = "A"), song("2", artist = "C"), song("3", artist = "D", albumArtist = "A")))
        assertEquals(2, albums.size)
        assertEquals(listOf("1", "3"), albums.first { it.artist == "A" }.tracks.map { it.id })
    }

    @Test
    fun artistListIncludesVoiceActorsButNotTheCompilationName() {
        val track = song("1", artist = "ミナ（CV: 空野ひびき）", albumArtist = "Various Artists")
        assertEquals(listOf("ミナ（CV: 空野ひびき）", "空野ひびき"), artistNamesOf(track))
        assertEquals(listOf("（不明）"), artistNamesOf(song("2", artist = null)))
    }

    @Test
    fun genresAreOrderedBySizeWithUnknownLast() {
        val genres = genresOf(
            albumsOf(
                listOf(song("1"), song("2"), song("3"), song("4", genre = "Jazz"), song("5", genre = "Pop"), song("6", genre = "Pop")),
            ),
        )
        assertEquals(listOf("Pop", "Jazz", "（不明）"), genres.map { it.name })
    }

    @Test
    fun searchIgnoresWidthCaseAndKanaTypeAndPutsTitleHitsFirst() {
        val tracks = listOf(
            song("artist", title = "朝", artist = "よる"),
            song("title", title = "ヨル の ABC"),
            song("none", title = "昼"),
        )
        assertEquals(listOf("title", "artist"), searchTracks(tracks, "よる").map { it.id })
        assertEquals(listOf("title"), searchTracks(tracks, "ａｂｃ　ﾖﾙ").map { it.id })
        assertTrue(searchTracks(tracks, "  ").isEmpty())
    }

    @Test
    fun newestAlbumsComeFirst() {
        val albums = albumsOf(
            listOf(
                song("1", album = "古い", addedAt = "2026-01-01 00:00:00"),
                song("2", album = "新しい", addedAt = "2026-12-01 00:00:00"),
            ),
        )
        assertEquals(listOf("新しい", "古い"), newestAlbums(albums).map { it.title })
    }

    @Test
    fun todaysAlbumStaysTheSameForADay() {
        val albums = albumsOf((1..8).map { song("$it", album = "album${it / 2}") })
        assertEquals(todaysAlbum(albums, 20_000), todaysAlbum(albums, 20_000))
        // 1 曲だけのアルバムしか無ければ、出さない
        assertNull(todaysAlbum(albumsOf(listOf(song("1"))), 20_000))
    }

    @Test
    fun namesAreOrderedByScriptAndNumbersAsNumbers() {
        val names = listOf("青", "曲", "アオ", "Track 10", "Track 2", "dj")
        assertEquals(listOf("dj", "Track 2", "Track 10", "アオ"), names.sortedWith(NameOrder).take(4))
    }

    @Test
    fun timesAreFormatted() {
        assertEquals("0分", totalTime(emptyList()))
        assertEquals("1分", totalTime(listOf(song("1", durationMs = 5_000))))
        assertEquals("1時間 3分", totalTime(listOf(song("1", durationMs = 63 * 60_000L))))
        assertEquals("0:05", clockTime(5_400))
        assertEquals("1:02:03", clockTime(3_723_000))
    }

    @Test
    fun serverUrlCanBeTypedWithoutTheScheme() {
        assertEquals("http://100.1.2.3:3920", normalizeServerUrl(" 100.1.2.3:3920/ "))
        assertEquals("https://mujica.example", normalizeServerUrl("https://mujica.example"))
        assertEquals("", normalizeServerUrl("   "))
    }
}
