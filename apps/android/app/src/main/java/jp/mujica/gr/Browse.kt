package jp.mujica.gr

import java.text.Collator
import java.text.Normalizer
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneOffset
import java.util.Locale

// ライブラリの曲を「アルバム」「アーティスト」「最近追加」「検索」の形に組み直す。
// 通信も Android の部品も使わないので、そのままテストできる（BrowseTest）。
// 並べ方の根拠は docs/desktop-ux.md と docs/android-ux.md。デスクトップ（browse.ts）と同じ決まりにする。

// タグが無い項目の表示（ファイル名から推測しない）
object Names {
    const val UNKNOWN_TITLE = "（タイトル未設定）"
    const val UNKNOWN_ARTIST = "（不明）"
    const val UNKNOWN_ALBUM = "（不明）"

    private fun clean(text: String?): String? = text?.trim()?.takeIf { it.isNotEmpty() }

    fun title(track: Track): String = clean(track.title) ?: UNKNOWN_TITLE
    fun artist(track: Track): String = clean(track.artist) ?: UNKNOWN_ARTIST
    fun album(track: Track): String = clean(track.album) ?: UNKNOWN_ALBUM

    // アルバムアーティスト（無ければアーティスト）
    fun albumArtist(track: Track): String = clean(track.albumArtist) ?: clean(track.artist) ?: UNKNOWN_ARTIST
}

// アルバム（アルバムアーティスト＋アルバム名で同じものとみなす。Apple Music と同じ考え方）
data class Album(
    val key: String,
    val title: String,
    val artist: String,
    val trackIds: List<String>,
    val coverTrackId: String?, // ジャケットを持つ曲のうち先頭の曲
    val year: Int?, // 曲の年のうち一番新しいもの
    val addedAt: String, // 曲の追加日時のうち一番新しいもの（無ければ空）
    val durationMs: Long, // 曲の長さの合計
)

// アーティスト（アルバムアーティストでまとめる）。曲の数は、アーティストの画面に出す曲と同じ数え方
data class Artist(
    val name: String,
    val albumKeys: List<String>, // 新しい年から
    val trackCount: Int,
    val coverTrackId: String?,
)

// 最近追加した項目のまとまり（「この 7 日間」など）
data class RecentGroup(val label: String, val albums: List<Album>)

// ディスクごとのまとまり（2 枚以上のアルバムで見出しを出す）
data class DiscSection(val disc: Int, val tracks: List<Track>)

// アルバムの一覧の並べ方（並びは選択肢に出す順。既定のアーティスト順を先頭に。デスクトップと同じ）
enum class AlbumSort(val label: String) {
    ARTIST("アーティスト"),
    TITLE("タイトル"),
    RECENT("追加した日（新しい順）"),
    YEAR("年（新しい順）"),
}

object Browse {
    private const val DAY_MS = 86_400_000L

    // 日本語の並び（かなは五十音順。漢字は読みが分からないので文字の並び）
    private val collator: Collator = Collator.getInstance(Locale.JAPANESE)

    // 名前を比べる。タグが無い「（不明）」は、いつも最後に回す（先頭に来ると一覧の入口がふさがるため）
    private fun compareNames(a: String, b: String, unknown: String): Int = when {
        a == b -> 0
        a == unknown -> 1
        b == unknown -> -1
        else -> collator.compare(a, b)
    }

    // 新しい年から。年が分からないものは最後
    private fun compareYearDesc(a: Int?, b: Int?): Int = when {
        a == b -> 0
        a == null -> 1
        b == null -> -1
        else -> b.compareTo(a)
    }

    // 番号を小さい順に。番号が無いものは最後
    private fun compareNumberAsc(a: Int?, b: Int?): Int = when {
        a == b -> 0
        a == null -> 1
        b == null -> -1
        else -> a.compareTo(b)
    }

    // 曲が入るアルバムの見分け
    fun albumKey(track: Track): String = Names.albumArtist(track) + "\u0000" + Names.album(track)

    // 曲をアルバムごとにまとめる。並びは曲の並びの順（初めて出た順）
    fun groupAlbums(tracks: List<Track>): List<Album> {
        val order = mutableListOf<String>()
        val byKey = HashMap<String, MutableAlbum>()
        for (track in tracks) {
            val key = albumKey(track)
            val album = byKey.getOrPut(key) {
                order += key
                MutableAlbum(key, Names.album(track), Names.albumArtist(track))
            }
            album.trackIds += track.id
            album.durationMs += track.durationMs
            if (album.coverTrackId == null && track.hasCover) album.coverTrackId = track.id
            val year = track.year
            if (year != null && (album.year == null || year > (album.year ?: 0))) album.year = year
            // 追加日時は同じ形式どうしなので、文字のまま比べれば新しいほうが分かる
            if (track.addedAt.isNotEmpty() && track.addedAt > album.addedAt) album.addedAt = track.addedAt
        }
        return order.map { byKey.getValue(it).toAlbum() }
    }

    // 組み立て中のアルバム（最後に Album にする）
    private class MutableAlbum(val key: String, val title: String, val artist: String) {
        val trackIds = mutableListOf<String>()
        var coverTrackId: String? = null
        var year: Int? = null
        var addedAt: String = ""
        var durationMs: Long = 0L
        fun toAlbum() = Album(key, title, artist, trackIds.toList(), coverTrackId, year, addedAt, durationMs)
    }

    // アルバムをアーティスト → タイトルの順に比べる（同じ値のときの決まった並び）
    private fun compareArtistTitle(a: Album, b: Album): Int =
        compareNames(a.artist, b.artist, Names.UNKNOWN_ARTIST).takeIf { it != 0 } ?: compareNames(a.title, b.title, Names.UNKNOWN_ALBUM)

    // アルバムを並べる（元の一覧は変えない）。同じ値どうしはアーティスト → タイトルの順。日時・年が無いものは最後
    fun sortAlbums(albums: List<Album>, sort: AlbumSort): List<Album> = when (sort) {
        AlbumSort.ARTIST -> albums.sortedWith { a, b -> compareArtistTitle(a, b) }
        AlbumSort.TITLE -> albums.sortedWith { a, b ->
            compareNames(a.title, b.title, Names.UNKNOWN_ALBUM).takeIf { it != 0 } ?: compareNames(a.artist, b.artist, Names.UNKNOWN_ARTIST)
        }
        AlbumSort.RECENT -> albums.sortedWith { a, b ->
            when {
                a.addedAt == b.addedAt -> compareArtistTitle(a, b)
                a.addedAt.isEmpty() -> 1
                b.addedAt.isEmpty() -> -1
                else -> b.addedAt.compareTo(a.addedAt)
            }
        }
        AlbumSort.YEAR -> albums.sortedWith { a, b -> compareYearDesc(a.year, b.year).takeIf { it != 0 } ?: compareArtistTitle(a, b) }
    }

    // アーティストのアルバムの並び：新しい年から、同じ年はタイトルの順
    private fun orderArtistAlbums(albums: List<Album>): List<Album> =
        albums.sortedWith { a, b -> compareYearDesc(a.year, b.year).takeIf { it != 0 } ?: compareNames(a.title, b.title, Names.UNKNOWN_ALBUM) }

    // アルバムをアルバムアーティストごとにまとめる。並びは名前の順（「（不明）」は最後）。
    // 曲の数は、アルバムアーティストか曲のアーティストが同じ曲（同じ曲を二度数えない）
    fun groupArtists(albums: List<Album>, tracks: List<Track>): List<Artist> {
        val byName = LinkedHashMap<String, MutableList<Album>>()
        for (album in albums) byName.getOrPut(album.artist) { mutableListOf() } += album
        val counts = HashMap<String, Int>()
        for (track in tracks) {
            for (name in setOf(Names.albumArtist(track), Names.artist(track))) counts[name] = (counts[name] ?: 0) + 1
        }
        return byName.map { (name, list) ->
            val ordered = orderArtistAlbums(list)
            Artist(
                name = name,
                albumKeys = ordered.map { it.key },
                trackCount = counts[name] ?: 0,
                coverTrackId = ordered.firstNotNullOfOrNull { it.coverTrackId },
            )
        }.sortedWith { a, b -> compareNames(a.name, b.name, Names.UNKNOWN_ARTIST) }
    }

    // アーティストの画面に出すアルバム（アルバムアーティストが同じもの。新しい年から）
    fun artistAlbums(albums: List<Album>, name: String): List<Album> = orderArtistAlbums(albums.filter { it.artist == name })

    // アーティストの画面に出す曲：アルバムアーティストか曲のアーティストが同じ曲。
    // 並び：アルバム（新しい年から → タイトル）→ ディスク → 曲番号 → 元の並び
    fun artistTracks(tracks: List<Track>, albums: List<Album>, name: String): List<Track> {
        val albumByKey = albums.associateBy { it.key }
        return tracks.withIndex()
            .filter { (_, t) -> Names.albumArtist(t) == name || Names.artist(t) == name }
            .sortedWith { x, y ->
                val ax = albumByKey[albumKey(x.value)]
                val ay = albumByKey[albumKey(y.value)]
                compareYearDesc(ax?.year, ay?.year).takeIf { it != 0 }
                    ?: compareNames(Names.album(x.value), Names.album(y.value), Names.UNKNOWN_ALBUM).takeIf { it != 0 }
                    ?: compareNames(Names.albumArtist(x.value), Names.albumArtist(y.value), Names.UNKNOWN_ARTIST).takeIf { it != 0 }
                    ?: (x.value.discNumber ?: 1).compareTo(y.value.discNumber ?: 1).takeIf { it != 0 }
                    ?: compareNumberAsc(x.value.trackNumber, y.value.trackNumber).takeIf { it != 0 }
                    ?: x.index.compareTo(y.index)
            }
            .map { it.value }
    }

    // アルバムの曲を収録順にする：ディスク番号 → 曲番号 → 元の並び。
    // ディスク番号が無い曲は 1 枚目、曲番号が無い曲は番号のある曲の後ろ（元の並びのまま）
    fun albumTrackOrder(tracks: List<Track>): List<Track> =
        tracks.withIndex()
            .sortedWith { x, y ->
                (x.value.discNumber ?: 1).compareTo(y.value.discNumber ?: 1).takeIf { it != 0 }
                    ?: compareNumberAsc(x.value.trackNumber, y.value.trackNumber).takeIf { it != 0 }
                    ?: x.index.compareTo(y.index)
            }
            .map { it.value }

    // 収録順に並べた曲をディスクごとに分ける。1 枚だけなら見出しは要らないので空
    fun discSections(ordered: List<Track>): List<DiscSection> {
        val sections = mutableListOf<DiscSection>()
        for (track in ordered) {
            val disc = track.discNumber ?: 1
            val last = sections.lastOrNull()
            if (last != null && last.disc == disc) {
                sections[sections.size - 1] = last.copy(tracks = last.tracks + track)
            } else {
                sections += DiscSection(disc, listOf(track))
            }
        }
        return if (sections.size < 2) emptyList() else sections
    }

    // サーバーの日時をミリ秒にする。サーバーは UTC の「YYYY-MM-DD HH:MM:SS」で返す（時差の印が無いので UTC として読む）。
    // ISO 形式（末尾に Z など）も読める。読めなければ null
    fun parseTimestamp(text: String): Long? {
        val s = text.trim()
        if (s.isEmpty()) return null
        return try {
            if (Regex("""^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2}(\.\d+)?)?$""").matches(s)) {
                LocalDateTime.parse(s.replace(' ', 'T')).toInstant(ZoneOffset.UTC).toEpochMilli()
            } else {
                Instant.parse(s).toEpochMilli()
            }
        } catch (e: Exception) {
            null
        }
    }

    // アルバムを追加した日の新しい順に並べ、期間ごとに分ける。中身の無い期間と、追加日の分からないアルバムは出さない
    fun recentAlbumGroups(albums: List<Album>, nowMs: Long): List<RecentGroup> {
        val dated = albums.mapNotNull { album -> parseTimestamp(album.addedAt)?.let { album to it } }
            .sortedWith { x, y ->
                y.second.compareTo(x.second).takeIf { it != 0 }
                    ?: compareNames(x.first.artist, y.first.artist, Names.UNKNOWN_ARTIST).takeIf { it != 0 }
                    ?: compareNames(x.first.title, y.first.title, Names.UNKNOWN_ALBUM)
            }
        val week = mutableListOf<Album>()
        val month = mutableListOf<Album>()
        val older = mutableListOf<Album>()
        for ((album, at) in dated) {
            val age = nowMs - at
            when {
                age <= 7 * DAY_MS -> week += album
                age <= 30 * DAY_MS -> month += album
                else -> older += album
            }
        }
        return listOf(
            RecentGroup("この 7 日間", week),
            RecentGroup("この 30 日間", month),
            RecentGroup("それより前", older),
        ).filter { it.albums.isNotEmpty() }
    }

    // ===== 検索 =====

    // 比べやすい形にそろえる：全角と半角（NFKC）、大文字と小文字、カタカナとひらがなの違いをなくす
    fun fold(text: String): String {
        val normalized = Normalizer.normalize(text, Normalizer.Form.NFKC).lowercase(Locale.ROOT)
        val out = StringBuilder(normalized.length)
        for (c in normalized) out.append(if (c in 'ァ'..'ヶ') c - 0x60 else c)
        return out.toString()
    }

    // 検索語を空白で区切る（全角の空白も、NFKC で半角にそろうので区切りになる）
    fun searchTerms(query: String): List<String> = fold(query).split(Regex("\\s+")).filter { it.isNotEmpty() }

    private fun includesAll(haystack: String, terms: List<String>): Boolean = terms.all { haystack.contains(it) }

    // 曲を検索する。曲の文字は最初に一度だけそろえておく（1 文字打つたびに全曲をそろえ直さない）。
    // 曲名にすべての語が入る曲を先に、アーティストやアルバム名で当たった曲を後に
    class TrackSearch(private val tracks: List<Track>) {
        private val titles = tracks.map { fold(Names.title(it)) }
        private val others = tracks.map {
            fold(listOf(Names.artist(it), Names.albumArtist(it), Names.album(it), it.genre.orEmpty()).joinToString("\n"))
        }

        fun search(query: String): List<Track> {
            val terms = searchTerms(query)
            if (terms.isEmpty()) return emptyList()
            val byTitle = mutableListOf<Track>()
            val byOther = mutableListOf<Track>()
            tracks.forEachIndexed { i, track ->
                if (includesAll(titles[i], terms)) byTitle += track
                else if (includesAll(titles[i] + "\n" + others[i], terms)) byOther += track
            }
            return byTitle + byOther
        }
    }

    // 名前が最初の語で始まるものを先に（「青」で探したとき「青い波」を「深い青」より先に）。それ以外は元の並び
    private fun <T> rankByPrefix(items: List<T>, terms: List<String>, nameOf: (T) -> String): List<T> {
        val first = terms.first()
        val (head, rest) = items.partition { fold(nameOf(it)).startsWith(first) }
        return head + rest
    }

    fun searchAlbums(albums: List<Album>, query: String): List<Album> {
        val terms = searchTerms(query)
        if (terms.isEmpty()) return emptyList()
        val hits = albums.filter { includesAll(fold(it.title + "\n" + it.artist), terms) }
        return rankByPrefix(hits, terms) { it.title }
    }

    fun searchArtists(artists: List<Artist>, query: String): List<Artist> {
        val terms = searchTerms(query)
        if (terms.isEmpty()) return emptyList()
        val hits = artists.filter { includesAll(fold(it.name), terms) }
        return rankByPrefix(hits, terms) { it.name }
    }

    // ===== 表示 =====

    // 曲の長さ（例：214000 → "3:34"）
    fun formatTime(ms: Long): String {
        val total = (ms.coerceAtLeast(0L) / 1000L)
        return "${total / 60}:${(total % 60).toString().padStart(2, '0')}"
    }

    // 長さの合計（例：「1時間 5分」「31分」。1 分未満は「1分未満」）
    fun formatTotal(ms: Long): String {
        if (ms in 1L..59_999L) return "1分未満"
        val minutes = Math.round(ms / 60_000.0)
        if (minutes < 60) return "${minutes}分"
        val hours = minutes / 60
        val rest = minutes % 60
        return if (rest == 0L) "${hours}時間" else "${hours}時間 ${rest}分"
    }

    // 見出しの補足（「12 曲 ・ 48分」）。曲が無ければ「0 曲」
    fun formatSummary(count: Int, totalMs: Long): String =
        if (count == 0) "0 曲" else "${formatCount(count)} 曲 ・ ${formatTotal(totalMs)}"

    // 件数を 3 けたごとに区切る（例：1234 → "1,234"）
    fun formatCount(n: Int): String = String.format(Locale.ROOT, "%,d", n.coerceAtLeast(0))

    // 名前の頭の 1 文字（ジャケットの無いアーティストの印）
    fun initialOf(name: String): String {
        val trimmed = name.trimStart(' ', '　', '（', '(', '「', '『', '【', '[')
        val first = trimmed.codePoints().findFirst()
        return if (first.isPresent) String(Character.toChars(first.asInt)).uppercase(Locale.ROOT) else "♪"
    }
}
