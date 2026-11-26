package jp.mujica.gr.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import jp.mujica.gr.Album
import jp.mujica.gr.AlbumSort
import jp.mujica.gr.Browse
import jp.mujica.gr.Names
import jp.mujica.gr.Screen
import jp.mujica.gr.Track

private const val RECENT_LIMIT = 30 // ライブラリの最初の画面に出す、最近追加したアルバムの数（全部は「アルバム」で見る）

// 2 列のジャケットの並びで、左右の余白をそろえる（左の列は左に 16dp、右の列は右に 16dp）
private fun gridCellPadding(index: Int): PaddingValues =
    if (index % 2 == 0) PaddingValues(start = 16.dp, end = 6.dp) else PaddingValues(start = 6.dp, end = 16.dp)

// 設定の歯車（各タブの一番上の画面の右上だけ。めったに使わないので届きにくい所でよい：M1）
@Composable
fun SettingsAction() {
    val actions = LocalActions.current
    IconButton(onClick = { actions.open(Screen.Settings) }) { Icon(AppIcons.Settings, contentDescription = "設定") }
}

// ===== ライブラリ（最初の画面） =====
// 上に区分の一覧（アーティスト → アルバム → 曲 → 端末に保存した曲）、下に最近追加した項目（Apple Music と同じ形）。
// サーバーにつながらないときも、端末に保存した曲には入れるようにする（通信がないときの入口）
@Composable
fun LibraryHomeScreen() {
    val library = LocalLibrary.current
    val actions = LocalActions.current
    val now = remember { System.currentTimeMillis() }
    val groups = remember(library.albums) { Browse.recentAlbumGroups(library.albums, now) }
    val gated = library.baseUrl.isBlank() || library.tracks.isEmpty()

    LazyVerticalGrid(columns = GridCells.Fixed(2), modifier = Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 16.dp)) {
        item(span = { GridItemSpan(maxLineSpan) }) {
            ScreenTopBar(title = "ライブラリ") { SettingsAction() }
        }
        if (gated) {
            if (library.savedTracks.isNotEmpty()) {
                item(span = { GridItemSpan(maxLineSpan) }) {
                    CategoryRow(AppIcons.Downloaded, "端末に保存した曲", library.savedTracks.size) { actions.open(Screen.Saved) }
                }
            }
            item(span = { GridItemSpan(maxLineSpan) }) { LibraryGate() }
            return@LazyVerticalGrid
        }
        item(span = { GridItemSpan(maxLineSpan) }) {
            CategoryRow(AppIcons.Mic, "アーティスト", library.artists.size) { actions.open(Screen.Artists) }
        }
        item(span = { GridItemSpan(maxLineSpan) }) {
            CategoryRow(AppIcons.Album, "アルバム", library.albums.size) { actions.open(Screen.Albums) }
        }
        item(span = { GridItemSpan(maxLineSpan) }) {
            CategoryRow(AppIcons.Note, "曲", library.tracks.size) { actions.open(Screen.Songs) }
        }
        item(span = { GridItemSpan(maxLineSpan) }) {
            CategoryRow(AppIcons.Downloaded, "端末に保存した曲", library.savedTracks.size) { actions.open(Screen.Saved) }
        }
        // 最近追加した項目（期間ごと。全部で RECENT_LIMIT 枚まで）
        var left = RECENT_LIMIT
        for (group in groups) {
            if (left <= 0) break
            val shown = group.albums.take(left)
            left -= shown.size
            item(span = { GridItemSpan(maxLineSpan) }) {
                SectionTitle(if (group === groups.first()) "最近追加した項目 ・ ${group.label}" else group.label, "${shown.size} 枚")
            }
            itemsIndexed(shown, key = { _, album -> "recent-${group.label}-${album.key}" }) { index, album ->
                AlbumCard(
                    album = album,
                    subtitle = album.artist,
                    onClick = { actions.open(Screen.AlbumDetail(album.key)) },
                    modifier = Modifier.padding(gridCellPadding(index)),
                )
            }
        }
        if (groups.sumOf { it.albums.size } > RECENT_LIMIT) {
            item(span = { GridItemSpan(maxLineSpan) }) {
                TextButton(onClick = { actions.open(Screen.Albums) }, modifier = Modifier.padding(horizontal = 8.dp)) {
                    Text("すべてのアルバムを見る")
                }
            }
        }
    }
}

// ===== アーティスト =====

@Composable
fun ArtistsScreen() {
    val library = LocalLibrary.current
    val actions = LocalActions.current
    LazyColumn(modifier = Modifier.fillMaxSize(), state = rememberLazyListState()) {
        item { ScreenTopBar(title = "アーティスト", onBack = actions.back) }
        if (library.tracks.isEmpty()) {
            item { LibraryGate() }
        } else {
            item { CountLine("${Browse.formatCount(library.artists.size)} 人") }
            items(library.artists, key = { it.name }) { artist ->
                ArtistRow(artist) { actions.open(Screen.ArtistDetail(artist.name)) }
            }
        }
    }
}

// アーティストの画面：丸い印・名前 → 再生・シャッフル → アルバム（横に流れる 1 行）→ 曲。
// 少ないもの（アルバム）を先に、多いもの（曲）を後に。アルバムを横に流すと、曲が下に押し出されすぎない
@Composable
fun ArtistDetailScreen(name: String) {
    val library = LocalLibrary.current
    val actions = LocalActions.current
    val albums = remember(library.albums, name) { Browse.artistAlbums(library.albums, name) }
    val tracks = remember(library.tracks, library.albums, name) { Browse.artistTracks(library.tracks, library.albums, name) }
    val cover = albums.firstOrNull { it.coverTrackId != null }
    LazyColumn(modifier = Modifier.fillMaxSize(), state = rememberLazyListState()) {
        item { ScreenTopBar(title = "", onBack = actions.back) }
        if (tracks.isEmpty()) {
            item {
                EmptyState(
                    icon = AppIcons.Mic,
                    title = "このアーティストの曲は見つかりません",
                    body = "曲をライブラリから外したか、タグが変わった可能性があります。",
                )
            }
            return@LazyColumn
        }
        item {
            PageHeader(
                kind = "アーティスト",
                title = name,
                meta = "アルバム ${albums.size} 枚 ・ ${Browse.formatSummary(tracks.size, tracks.sumOf { it.durationMs })}",
                art = { ArtistArt(name, cover?.let { library.albumCover(it) }, Modifier.fillMaxSize()) },
                playEnabled = tracks.isNotEmpty(),
                onPlay = { actions.play(tracks, 0) },
                onShuffle = { actions.shuffle(tracks) },
            )
        }
        if (albums.isNotEmpty()) {
            item { SectionTitle("アルバム", "${albums.size} 枚") }
            item {
                LazyRow(contentPadding = PaddingValues(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    items(albums, key = { it.key }) { album ->
                        AlbumCard(
                            album = album,
                            subtitle = album.year?.toString() ?: "年不明",
                            onClick = { actions.open(Screen.AlbumDetail(album.key)) },
                            modifier = Modifier.width(140.dp),
                        )
                    }
                }
            }
        }
        item { SectionTitle("曲", "${Browse.formatCount(tracks.size)} 曲") }
        itemsIndexed(tracks, key = { _, t -> t.id }) { index, track ->
            TrackRow(track = track, onClick = { actions.play(tracks, index) }, onMore = { actions.showTrackActions(track, null) })
        }
    }
}

// ===== アルバム =====

@Composable
fun AlbumsScreen() {
    val library = LocalLibrary.current
    val actions = LocalActions.current
    var sort by rememberSaveable { mutableStateOf(AlbumSort.ARTIST) }
    val albums = remember(library.albums, sort) { Browse.sortAlbums(library.albums, sort) }
    LazyVerticalGrid(columns = GridCells.Fixed(2), modifier = Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 16.dp)) {
        item(span = { GridItemSpan(maxLineSpan) }) {
            ScreenTopBar(title = "アルバム", onBack = actions.back) {
                // 並べ替えは「見え方の設定」なので、題名の行の右に置く（デスクトップと同じ）
                SortMenu(sort) { sort = it }
            }
        }
        if (library.tracks.isEmpty()) {
            item(span = { GridItemSpan(maxLineSpan) }) { LibraryGate() }
            return@LazyVerticalGrid
        }
        item(span = { GridItemSpan(maxLineSpan) }) { CountLine("${Browse.formatCount(albums.size)} 枚 ・ ${sort.label}") }
        itemsIndexed(albums, key = { _, album -> album.key }) { index, album ->
            AlbumCard(
                album = album,
                subtitle = album.artist,
                onClick = { actions.open(Screen.AlbumDetail(album.key)) },
                modifier = Modifier.padding(gridCellPadding(index)),
            )
        }
    }
}

// アルバムの並べ方の選択（押すと選択肢が開く）
@Composable
private fun SortMenu(current: AlbumSort, onSelect: (AlbumSort) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        TextButton(onClick = { open = true }) { Text("並べ替え") }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            AlbumSort.entries.forEach { option ->
                DropdownMenuItem(
                    text = { Text(option.label) },
                    leadingIcon = {
                        if (option == current) Icon(AppIcons.Check, contentDescription = "選択中") else Spacer(Modifier.size(24.dp))
                    },
                    onClick = {
                        open = false
                        onSelect(option)
                    },
                )
            }
        }
    }
}

// アルバムの画面：ジャケット・題名・アーティスト（押せる）・年 → 再生・シャッフル → 曲（ディスク → 曲番号）。
// revealId があれば、その曲の行まで動かす（再生画面の曲名から来たとき）
@Composable
fun AlbumDetailScreen(key: String, revealId: String?) {
    val library = LocalLibrary.current
    val actions = LocalActions.current
    val album: Album? = library.albumByKey[key]
    val tracks = remember(album, library.byId) { album?.let { Browse.albumTrackOrder(library.tracksOf(it)) } ?: emptyList() }
    val sections = remember(tracks) { Browse.discSections(tracks) }
    val listState = rememberLazyListState()

    // 見せたい曲の行まで動かす（見出しの 2 行のあと。ディスクの見出しがあれば、そのぶん下）
    LaunchedEffect(revealId, tracks) {
        val at = tracks.indexOfFirst { it.id == revealId }
        if (revealId != null && at >= 0) {
            val discRows = if (sections.isEmpty()) 0 else sections.count { section -> tracks.indexOf(section.tracks.first()) <= at }
            listState.animateScrollToItem(2 + at + discRows)
        }
    }

    LazyColumn(modifier = Modifier.fillMaxSize(), state = listState) {
        item { ScreenTopBar(title = "", onBack = actions.back) }
        if (album == null) {
            item {
                EmptyState(
                    icon = AppIcons.Album,
                    title = "このアルバムは見つかりません",
                    body = "曲をライブラリから外したか、タグが変わった可能性があります。",
                )
            }
            return@LazyColumn
        }
        item {
            PageHeader(
                kind = "アルバム",
                title = album.title,
                metaLink = album.artist,
                onMetaLink = { actions.open(Screen.ArtistDetail(album.artist)) },
                meta = listOfNotNull(album.year?.toString(), Browse.formatSummary(tracks.size, album.durationMs)).joinToString(" ・ "),
                art = {
                    CoverArt(library.albumCover(album), RoundedCornerShape(12.dp), AppIcons.Note, Modifier.fillMaxSize())
                },
                playEnabled = tracks.isNotEmpty(),
                onPlay = { actions.play(tracks, 0) },
                onShuffle = { actions.shuffle(tracks) },
            )
        }
        // 行の 2 行目：アルバムのアーティストと違う曲（客演など）があるときはアーティスト、無ければ長さ
        // （同じアーティスト名を全部の行に並べない。デスクトップでアーティストの列を省くのと同じ考え）
        val guests = tracks.any { Names.artist(it) != album.artist }
        tracks.forEachIndexed { index, track ->
            val disc = track.discNumber ?: 1
            if (sections.isNotEmpty() && (index == 0 || (tracks[index - 1].discNumber ?: 1) != disc)) {
                item(key = "disc-$disc") { SectionTitle("ディスク $disc") }
            }
            item(key = track.id) {
                TrackRow(
                    track = track,
                    number = track.trackNumber?.toString() ?: "–",
                    subtitle = if (guests) Names.artist(track) else Browse.formatTime(track.durationMs),
                    onClick = { actions.play(tracks, index) },
                    onMore = { actions.showTrackActions(track, null) },
                )
            }
        }
    }
}

// ===== 曲・端末に保存した曲 =====

@Composable
fun SongsScreen() {
    val library = LocalLibrary.current
    val actions = LocalActions.current
    TrackListScreen(
        title = "曲",
        tracks = library.tracks,
        gateWhenEmpty = true,
        emptyTitle = "ライブラリに曲がありません",
        emptyBody = "",
        onBack = actions.back,
    )
}

@Composable
fun SavedScreen() {
    val library = LocalLibrary.current
    val actions = LocalActions.current
    TrackListScreen(
        title = "端末に保存した曲",
        tracks = library.savedTracks,
        gateWhenEmpty = false,
        emptyTitle = "端末に保存した曲はありません",
        emptyBody = "曲の「⋮」から「端末に保存」を選ぶと、通信がなくても聴けるようになります。",
        onBack = actions.back,
    )
}

// 曲の一覧の画面（曲・端末に保存した曲で共通）。上に件数と再生・シャッフル
@Composable
private fun TrackListScreen(
    title: String,
    tracks: List<Track>,
    gateWhenEmpty: Boolean,
    emptyTitle: String,
    emptyBody: String,
    onBack: () -> Unit,
) {
    val actions = LocalActions.current
    LazyColumn(modifier = Modifier.fillMaxSize(), state = rememberLazyListState()) {
        item { ScreenTopBar(title = title, onBack = onBack) }
        if (tracks.isEmpty()) {
            item {
                if (gateWhenEmpty) {
                    if (!LibraryGate()) EmptyState(AppIcons.Note, emptyTitle, emptyBody)
                } else {
                    EmptyState(AppIcons.Downloaded, emptyTitle, emptyBody)
                }
            }
            return@LazyColumn
        }
        item { ListActions(tracks) }
        itemsIndexed(tracks, key = { _, t -> t.id }) { index, track ->
            TrackRow(track = track, onClick = { actions.play(tracks, index) }, onMore = { actions.showTrackActions(track, null) })
        }
    }
}

// 一覧の上の、件数と シャッフル・再生（見出しの無い一覧で使う小さな形）。
// 再生は主な操作なので塗った丸いボタンにして右端に（右手の親指に近い：M1。Spotify と同じ並び）
@Composable
fun ListActions(tracks: List<Track>) {
    val actions = LocalActions.current
    Row(
        modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 12.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            Browse.formatSummary(tracks.size, tracks.sumOf { it.durationMs }),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.weight(1f),
        )
        IconButton(onClick = { actions.shuffle(tracks) }) { Icon(AppIcons.Shuffle, contentDescription = "シャッフル") }
        Spacer(Modifier.width(4.dp))
        FilledIconButton(onClick = { actions.play(tracks, 0) }, modifier = Modifier.size(48.dp)) {
            Icon(AppIcons.Play, contentDescription = "再生")
        }
    }
}

// 一覧の上の件数の 1 行
@Composable
fun CountLine(text: String) {
    Text(
        text = text,
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(start = 16.dp, end = 16.dp, bottom = 8.dp),
    )
}
