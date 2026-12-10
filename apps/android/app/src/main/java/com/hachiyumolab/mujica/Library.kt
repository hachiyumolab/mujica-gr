package com.hachiyumolab.mujica

import java.text.Collator
import java.text.Normalizer
import java.util.Locale

// 曲の一覧の並べ方・分け方・探し方。画面や通信を使わないので、そのままテストできる。

internal const val UNTITLED = "（タイトル未設定）"
internal const val UNKNOWN = "（不明）"

internal val Track.displayTitle: String get() = title?.trim()?.takeIf(String::isNotEmpty) ?: UNTITLED

// 「;」で区切って入れた複数のアーティストは、「、」でつないで見せる
internal fun formatArtists(value: String?): String =
    value.orEmpty().split(";").map(String::trim).filter(String::isNotEmpty).joinToString("、")

internal val Track.displayArtist: String get() = formatArtists(artist).ifEmpty { UNKNOWN }

// アルバムのアーティスト。アルバムアーティストが無ければ、曲のアーティスト
internal val Track.albumOwner: String
    get() = albumArtist?.trim()?.takeIf(String::isNotEmpty) ?: artist?.trim()?.takeIf(String::isNotEmpty) ?: UNKNOWN

internal data class AlbumKey(val name: String, val artist: String)

internal data class Album(val key: AlbumKey, val tracks: List<Track>) {
    val title: String get() = key.name
    val artist: String get() = formatArtists(key.artist)
    val cover: Track? get() = coverTrack(tracks)
    val addedAt: String get() = tracks.maxOf { it.addedAt.orEmpty() }
}

internal data class TrackGroup(val name: String, val tracks: List<Track>) {
    val cover: Track? get() = coverTrack(tracks)
}

// ジャケットを取り出す曲。端末の曲は、ファイルに埋め込まれた画像を読む
internal fun coverTrack(tracks: List<Track>): Track? =
    tracks.firstOrNull { it.hasCover } ?: tracks.firstOrNull { it.deviceUri != null }

internal val Track.albumKey: AlbumKey get() = AlbumKey(album?.trim()?.takeIf(String::isNotEmpty) ?: UNKNOWN, albumOwner)

// 名前の順。英数字 → かな → 漢字の順にし、数字は数として比べる（「曲 2」は「曲 10」より前。PWA と同じ）
internal object NameOrder : Comparator<String> {
    private val collator = Collator.getInstance(Locale.JAPANESE).apply { strength = Collator.SECONDARY }

    // 数字の続きと、それ以外の続きに分けたときの、次の区切り
    private fun chunkEnd(text: String, start: Int): Int {
        val digit = text[start].isDigit()
        var end = start + 1
        while (end < text.length && text[end].isDigit() == digit) end++
        return end
    }

    private fun script(text: String): Int {
        if (text.isEmpty()) return 0
        return when (Character.UnicodeScript.of(text.codePointAt(0))) {
            Character.UnicodeScript.HIRAGANA, Character.UnicodeScript.KATAKANA -> 1
            Character.UnicodeScript.HAN -> 2
            else -> 0
        }
    }

    override fun compare(a: String, b: String): Int {
        val first = script(a).compareTo(script(b))
        if (first != 0) return first
        var i = 0
        var j = 0
        while (i < a.length && j < b.length) {
            val nextI = chunkEnd(a, i)
            val nextJ = chunkEnd(b, j)
            val x = a.substring(i, nextI)
            val y = b.substring(j, nextJ)
            val result = if (x[0].isDigit() && y[0].isDigit()) x.toBigInteger().compareTo(y.toBigInteger()) else collator.compare(x, y)
            if (result != 0) return result
            i = nextI
            j = nextJ
        }
        return (a.length - i).compareTo(b.length - j)
    }
}

// アルバムの中は、ディスク番号・曲番号の順。番号の無い曲は後ろに、曲名の順で並べる
internal fun albumOrder(tracks: List<Track>): List<Track> {
    return tracks.sortedWith(
        compareBy<Track> { it.discNumber ?: 1 }
            .thenBy { it.trackNumber ?: Int.MAX_VALUE }
            .thenComparator { a, b -> NameOrder.compare(a.displayTitle, b.displayTitle) },
    )
}

internal fun albumsOf(tracks: Collection<Track>): List<Album> {
    return tracks.groupBy { it.albumKey }
        .map { (key, songs) -> Album(key, albumOrder(songs)) }
        .sortedWith { a, b -> NameOrder.compare(a.title, b.title).takeIf { it != 0 } ?: NameOrder.compare(a.artist, b.artist) }
}

private val voiceCredit = Regex("""^(.+?)\s*[（(]CV[:：]\s*([^（）()]+)[）)]\s*$""", RegexOption.IGNORE_CASE)
private val compilationArtists = setOf("variousartists", "various", "va", "ヴァリアスアーティスト", "ヴァリアスアーティスツ", "オムニバス")

// 曲を載せるアーティストの名前。客演や声優の名前からも探せるようにする（PWA と同じ決まり）
internal fun artistNamesOf(track: Track): List<String> {
    fun names(value: String?): List<String> =
        value.orEmpty().split(";").map(String::trim).filter(String::isNotEmpty).flatMap { credit ->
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
    return (names(track.artist) + albumNames).distinct().ifEmpty { listOf(UNKNOWN) }
}

internal fun artistsOf(albums: List<Album>): List<TrackGroup> {
    // アルバムの順に並んだ曲を振り分けるので、グループの中もその順になる
    val groups = LinkedHashMap<String, MutableList<Track>>()
    albums.forEach { album ->
        album.tracks.forEach { track -> artistNamesOf(track).forEach { groups.getOrPut(it) { mutableListOf() }.add(track) } }
    }
    return groups.map { (name, songs) -> TrackGroup(name, songs) }
        .sortedWith { a, b ->
            compareValues(a.name == UNKNOWN, b.name == UNKNOWN).takeIf { it != 0 } ?: NameOrder.compare(a.name, b.name)
        }
}

// ジャンルは曲の多い順。ジャンルの無い曲は最後
internal fun genresOf(albums: List<Album>): List<TrackGroup> {
    return albums.flatMap { it.tracks }.groupBy { it.genre?.trim()?.takeIf(String::isNotEmpty) ?: UNKNOWN }
        .map { (name, songs) -> TrackGroup(name, songs) }
        .sortedWith { a, b ->
            compareValues(a.name == UNKNOWN, b.name == UNKNOWN).takeIf { it != 0 }
                ?: compareValues(b.tracks.size, a.tracks.size).takeIf { it != 0 }
                ?: NameOrder.compare(a.name, b.name)
        }
}

// 全角・半角と大文字・小文字、ひらがな・カタカナの違いを気にせず探せるようにする
internal fun searchKey(text: String): String =
    Normalizer.normalize(text, Normalizer.Form.NFKC).lowercase().map { c -> if (c in 'ァ'..'ヶ') c - 0x60 else c }.joinToString("")

// 空白で区切った言葉が、すべてどれかの項目に含まれる曲。曲名に含まれるものを先に出す
internal fun searchTracks(tracks: Collection<Track>, query: String): List<Track> {
    val terms = searchKey(query).split(Regex("\\s+")).filter(String::isNotEmpty)
    if (terms.isEmpty()) return emptyList()
    return tracks.mapNotNull { track ->
        val title = searchKey(track.title.orEmpty())
        val fields = listOf(title) + listOfNotNull(track.artist, track.album, track.albumArtist, track.genre).map(::searchKey)
        if (terms.all { term -> fields.any { term in it } }) track to terms.all { it in title } else null
    }.sortedByDescending { it.second }.map { it.first }
}

// 追加が新しい順のアルバム
internal fun newestAlbums(albums: List<Album>, limit: Int = 12): List<Album> =
    albums.sortedByDescending { it.addedAt }.take(limit)

// 日ごとに替わる「今日の 1 枚」。2 曲以上あるアルバムから選ぶ（同じ日は同じ 1 枚）
internal fun todaysAlbum(albums: List<Album>, epochDay: Long): Album? {
    val candidates = albums.filter { it.tracks.size >= 2 && it.title != UNKNOWN }
    if (candidates.isEmpty()) return null
    return candidates[Math.floorMod(epochDay * 2_654_435_761L, candidates.size.toLong()).toInt()]
}

// 合計の時間：「5分」「1時間 3分」
internal fun totalTime(tracks: List<Track>): String {
    val minutes = ((tracks.sumOf { it.durationMs } + 30_000) / 60_000).coerceAtLeast(if (tracks.isEmpty()) 0 else 1)
    return if (minutes < 60) "${minutes}分" else "${minutes / 60}時間 ${minutes % 60}分"
}

internal fun clockTime(milliseconds: Long): String {
    val seconds = (milliseconds / 1000).coerceAtLeast(0)
    val minutes = seconds / 60
    val rest = (seconds % 60).toString().padStart(2, '0')
    if (minutes < 60) return "$minutes:$rest"
    return "${minutes / 60}:${(minutes % 60).toString().padStart(2, '0')}:$rest"
}

// 接続先の入力。http:// を省いて入れても使えるようにし、末尾の「/」と空白を取る
internal fun normalizeServerUrl(input: String): String {
    val text = input.trim().replace("　", "").trimEnd('/')
    if (text.isEmpty()) return ""
    return if (text.startsWith("http://", true) || text.startsWith("https://", true)) text else "http://$text"
}
