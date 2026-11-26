package jp.mujica.gr

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDateTime
import java.time.ZoneOffset

// ライブラリの組み直し（アルバム・アーティスト・最近追加・検索・表示）のテスト（実行: gradle testDebugUnitTest）。
// デスクトップの browse.test.ts と同じ決まりを確かめる。
class BrowseTest {

    private fun track(
        id: String,
        title: String? = "曲$id",
        artist: String? = "A",
        album: String? = "X",
        albumArtist: String? = null,
        year: Int? = null,
        trackNumber: Int? = null,
        discNumber: Int? = null,
        addedAt: String = "",
        durationMs: Long = 60_000L,
        hasCover: Boolean = false,
        genre: String? = null,
    ) = Track(
        id = id,
        title = title,
        artist = artist,
        album = album,
        durationMs = durationMs,
        hasCover = hasCover,
        sourceMissing = false,
        albumArtist = albumArtist,
        genre = genre,
        year = year,
        trackNumber = trackNumber,
        discNumber = discNumber,
        addedAt = addedAt,
    )

    // ===== 名前 =====

    @Test
    fun missingTagsAreShownAsUnknownAndAlbumArtistFallsBackToArtist() {
        val bare = track("1", title = null, artist = "  ", album = null)
        assertEquals(Names.UNKNOWN_TITLE, Names.title(bare))
        assertEquals(Names.UNKNOWN_ARTIST, Names.artist(bare))
        assertEquals(Names.UNKNOWN_ALBUM, Names.album(bare))
        assertEquals("青い波", Names.albumArtist(track("2", artist = "青い波")))
        assertEquals("まとめ", Names.albumArtist(track("3", artist = "青い波", albumArtist = "まとめ")))
    }

    // ===== アルバム =====

    @Test
    fun albumsAreGroupedByAlbumArtistAndTitleInFirstSeenOrder() {
        val albums = Browse.groupAlbums(
            listOf(
                track("1", artist = "客演A", albumArtist = "青い波", album = "夏"),
                track("2", artist = "B", album = "Y", hasCover = true),
                track("3", artist = "客演B", albumArtist = "青い波", album = "夏", hasCover = true),
            ),
        )
        assertEquals(listOf("夏", "Y"), albums.map { it.title })
        assertEquals(listOf("1", "3"), albums[0].trackIds)
        assertEquals("3", albums[0].coverTrackId)
        assertEquals("2", albums[1].coverTrackId)
    }

    @Test
    fun albumYearIsTheNewestAndAddedAtIsTheLatestAndDurationIsTheSum() {
        val album = Browse.groupAlbums(
            listOf(
                track("1", year = 2019, addedAt = "2026-01-02 00:00:00", durationMs = 100_000),
                track("2", year = 2021, addedAt = "2026-03-01 00:00:00", durationMs = 50_000),
                track("3", year = null, addedAt = "", durationMs = 10_000),
            ),
        ).single()
        assertEquals(2021, album.year)
        assertEquals("2026-03-01 00:00:00", album.addedAt)
        assertEquals(160_000L, album.durationMs)
    }

    @Test
    fun albumsSortByArtistTitleRecentAndYearWithUnknownsLast() {
        val albums = Browse.groupAlbums(
            listOf(
                track("1", artist = "B", album = "y", year = 2001, addedAt = "2025-01-01 00:00:00"),
                track("2", artist = null, album = "a", year = null, addedAt = ""),
                track("3", artist = "A", album = "z", year = 2020, addedAt = "2026-05-01 12:00:00"),
                track("4", artist = "B", album = "x", year = null, addedAt = "2024-01-01 00:00:00"),
            ),
        )
        assertEquals(listOf("z", "x", "y", "a"), Browse.sortAlbums(albums, AlbumSort.ARTIST).map { it.title })
        assertEquals(listOf("a", "x", "y", "z"), Browse.sortAlbums(albums, AlbumSort.TITLE).map { it.title })
        assertEquals(listOf("z", "y", "x", "a"), Browse.sortAlbums(albums, AlbumSort.RECENT).map { it.title })
        assertEquals(listOf("z", "y", "x", "a"), Browse.sortAlbums(albums, AlbumSort.YEAR).map { it.title })
    }

    @Test
    fun albumTracksAreInDiscThenTrackOrderAndUnnumberedTracksGoLast() {
        val ordered = Browse.albumTrackOrder(
            listOf(
                track("d2t1", discNumber = 2, trackNumber = 1),
                track("none"),
                track("d1t2", discNumber = 1, trackNumber = 2),
                track("t1", trackNumber = 1), // ディスク番号が無ければ 1 枚目
            ),
        )
        assertEquals(listOf("t1", "d1t2", "none", "d2t1"), ordered.map { it.id })
    }

    @Test
    fun discSectionsOnlyAppearWhenThereAreTwoOrMoreDiscs() {
        val two = Browse.albumTrackOrder(
            listOf(track("1", discNumber = 1, trackNumber = 1), track("2", discNumber = 2, trackNumber = 1), track("3", discNumber = 2, trackNumber = 2)),
        )
        assertEquals(listOf(1 to listOf("1"), 2 to listOf("2", "3")), Browse.discSections(two).map { it.disc to it.tracks.map { t -> t.id } })
        assertTrue(Browse.discSections(listOf(track("1", discNumber = 1), track("2"))).isEmpty())
    }

    // ===== アーティスト =====

    @Test
    fun artistsAreSortedByNameWithUnknownLastAndCountTracksLikeTheArtistScreen() {
        val tracks = listOf(
            track("1", artist = "B", album = "X"),
            track("2", artist = null, album = "Y"),
            track("3", artist = "A", album = "Z"),
            track("4", artist = "A", albumArtist = "V.A.", album = "Mix"),
        )
        val albums = Browse.groupAlbums(tracks)
        val artists = Browse.groupArtists(albums, tracks)
        assertEquals(listOf("A", "B", "V.A.", Names.UNKNOWN_ARTIST), artists.map { it.name })
        // A は自分のアルバムの 1 曲と、ほかのアルバムに客演した 1 曲
        val a = artists.first { it.name == "A" }
        assertEquals(2, a.trackCount)
        assertEquals(Browse.artistTracks(tracks, albums, "A").size, a.trackCount)
    }

    @Test
    fun artistAlbumsAreNewestFirstAndArtistTracksFollowAlbumThenTrackOrder() {
        val tracks = listOf(
            track("old-2", album = "Old", year = 2001, trackNumber = 2),
            track("new-1", album = "New", year = 2020, trackNumber = 1),
            track("old-1", album = "Old", year = 2001, trackNumber = 1),
            track("guest", album = "Mix", albumArtist = "V.A.", artist = "A", year = 2010),
            track("other", album = "Else", artist = "B"),
        )
        val albums = Browse.groupAlbums(tracks)
        assertEquals(listOf("New", "Old"), Browse.artistAlbums(albums, "A").map { it.title })
        assertEquals(listOf("new-1", "guest", "old-1", "old-2"), Browse.artistTracks(tracks, albums, "A").map { it.id })
    }

    // ===== 最近追加 =====

    @Test
    fun serverTimestampsAreReadAsUtcAndIsoIsAlsoAccepted() {
        val expected = LocalDateTime.of(2026, 11, 24, 9, 30, 0).toInstant(ZoneOffset.UTC).toEpochMilli()
        assertEquals(expected, Browse.parseTimestamp("2026-11-24 09:30:00"))
        assertEquals(expected, Browse.parseTimestamp("2026-11-24T09:30:00Z"))
        assertNull(Browse.parseTimestamp(""))
        assertNull(Browse.parseTimestamp("いつか"))
    }

    @Test
    fun recentAlbumsAreNewestFirstInSevenAndThirtyDayGroupsWithoutEmptyGroups() {
        val now = LocalDateTime.of(2026, 11, 26, 0, 0).toInstant(ZoneOffset.UTC).toEpochMilli()
        val albums = Browse.groupAlbums(
            listOf(
                track("3d", album = "3d", addedAt = "2026-11-23 00:00:00"),
                track("20d", album = "20d", addedAt = "2026-11-06 00:00:00"),
                track("1d", album = "1d", addedAt = "2026-11-25 00:00:00"),
                track("none", album = "none", addedAt = ""),
            ),
        )
        val groups = Browse.recentAlbumGroups(albums, now)
        assertEquals(
            listOf("この 7 日間" to listOf("1d", "3d"), "この 30 日間" to listOf("20d")),
            groups.map { it.label to it.albums.map { a -> a.title } },
        )
    }

    // ===== 検索 =====

    @Test
    fun foldIgnoresWidthCaseAndKatakanaVersusHiragana() {
        assertEquals("abc", Browse.fold("ＡＢＣ"))
        assertEquals("ひだまり", Browse.fold("ﾋﾀﾞﾏﾘ"))
        assertEquals("ひだまり", Browse.fold("ヒダマリ"))
        assertEquals(listOf("夏", "波"), Browse.searchTerms("  夏　 波 "))
    }

    @Test
    fun trackSearchNeedsAllTermsAndPutsTitleMatchesFirst() {
        val tracks = listOf(
            track("1", title = "朝", album = "夏の日"),
            track("2", title = "夏の朝"),
            track("3", title = "夜", artist = "夏子"),
            track("4", title = "夕暮れの駅", artist = "青い波"),
        )
        val search = Browse.TrackSearch(tracks)
        assertEquals(listOf("2", "1", "3"), search.search("夏").map { it.id })
        assertEquals(listOf("4"), search.search("青い波 夕暮れ").map { it.id })
        assertTrue(search.search("   ").isEmpty())
    }

    @Test
    fun albumAndArtistSearchPutNamesStartingWithTheTermFirst() {
        val albums = Browse.groupAlbums(listOf(track("1", album = "深い青"), track("2", album = "青い波")))
        assertEquals(listOf("青い波", "深い青"), Browse.searchAlbums(albums, "青").map { it.title })
        val artists = Browse.groupArtists(
            Browse.groupAlbums(listOf(track("1", artist = "深い青"), track("2", artist = "青い波"))),
            emptyList(),
        )
        assertEquals(listOf("青い波", "深い青"), Browse.searchArtists(artists, "青").map { it.name })
    }

    // ===== 表示 =====

    @Test
    fun timesAndTotalsAreFormattedLikeTheDesktop() {
        assertEquals("3:34", Browse.formatTime(214_000))
        assertEquals("0:00", Browse.formatTime(-5))
        assertEquals("1分未満", Browse.formatTotal(30_000))
        assertEquals("31分", Browse.formatTotal(31 * 60_000L))
        assertEquals("1時間 5分", Browse.formatTotal(65 * 60_000L))
        assertEquals("2時間", Browse.formatTotal(120 * 60_000L))
        assertEquals("12 曲 ・ 48分", Browse.formatSummary(12, 48 * 60_000L))
        assertEquals("0 曲", Browse.formatSummary(0, 0))
        assertEquals("1,234", Browse.formatCount(1234))
    }

    @Test
    fun initialSkipsOpeningBracketsAndUppercasesLatinLetters() {
        assertEquals("青", Browse.initialOf("青い波"))
        assertEquals("B", Browse.initialOf("blue"))
        assertEquals("不", Browse.initialOf("（不明）"))
    }
}
