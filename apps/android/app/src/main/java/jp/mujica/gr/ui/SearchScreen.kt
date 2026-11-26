package jp.mujica.gr.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import jp.mujica.gr.Browse
import jp.mujica.gr.Screen

private const val MAX_ARTISTS = 5 // 画面に収まる数だけ出す（もっと見たいときは語を足して絞る）
private const val MAX_ALBUMS = 10

// 検索：上に検索欄（タブを開いたらすぐ打てる）、打つたびに結果を出す。
// 結果は アーティスト → アルバム → 曲（少ない区分を先に、多い区分を最後に。デスクトップと同じ並び：P7）
@Composable
fun SearchScreen() {
    val library = LocalLibrary.current
    val actions = LocalActions.current
    val focus = remember { FocusRequester() }
    val focusManager = LocalFocusManager.current
    val query = library.searchQuery
    val tracks = remember(query, library.search) { library.search.search(query) }
    val albums = remember(query, library.albums) { Browse.searchAlbums(library.albums, query) }
    val artists = remember(query, library.artists) { Browse.searchArtists(library.artists, query) }

    // 何も打っていないときは、開いたらすぐ打てるようにする（検索のタブを開く目的は打つこと）
    LaunchedEffect(Unit) {
        if (query.isEmpty()) runCatching { focus.requestFocus() }
    }

    Column(modifier = Modifier.fillMaxSize()) {
        ScreenTopBar(title = "検索") { SettingsAction() }
        OutlinedTextField(
            value = query,
            onValueChange = { library.searchQuery = it },
            placeholder = { Text("曲・アルバム・アーティスト") },
            leadingIcon = { Icon(AppIcons.Search, contentDescription = null) },
            trailingIcon = {
                if (query.isNotEmpty()) {
                    IconButton(onClick = { library.searchQuery = "" }) { Icon(AppIcons.Close, contentDescription = "検索語を消す") }
                }
            },
            singleLine = true,
            shape = RoundedCornerShape(28.dp),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            // キーボードの「検索」で、キーボードを閉じて結果を見やすくする（結果は打つたびに出ている）
            keyboardActions = KeyboardActions(onSearch = { focusManager.clearFocus() }),
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).focusRequester(focus),
        )

        LazyColumn(modifier = Modifier.fillMaxSize(), state = rememberLazyListState(), contentPadding = PaddingValues(bottom = 16.dp)) {
            if (library.tracks.isEmpty()) {
                item { LibraryGate() }
                return@LazyColumn
            }
            if (query.isBlank()) {
                item {
                    CountLine("曲名・アーティスト・アルバム・ジャンルから探します。ひらがなとカタカナ、全角と半角の違いは気にしなくて大丈夫です。")
                }
                return@LazyColumn
            }
            if (tracks.isEmpty() && albums.isEmpty() && artists.isEmpty()) {
                item {
                    EmptyState(
                        icon = AppIcons.Search,
                        title = "見つかりませんでした",
                        body = "語を減らすか、別の書き方（ひらがな・カタカナ・英字）で試してください。",
                    )
                }
                return@LazyColumn
            }
            if (artists.isNotEmpty()) {
                item { SectionTitle("アーティスト", if (artists.size > MAX_ARTISTS) "上位 $MAX_ARTISTS 人" else null) }
                items(artists.take(MAX_ARTISTS), key = { "artist-${it.name}" }) { artist ->
                    ArtistRow(artist) { actions.open(Screen.ArtistDetail(artist.name)) }
                }
            }
            if (albums.isNotEmpty()) {
                item { SectionTitle("アルバム", if (albums.size > MAX_ALBUMS) "上位 $MAX_ALBUMS 枚" else null) }
                item {
                    LazyRow(contentPadding = PaddingValues(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        items(albums.take(MAX_ALBUMS), key = { it.key }) { album ->
                            AlbumCard(
                                album = album,
                                subtitle = album.artist,
                                onClick = { actions.open(Screen.AlbumDetail(album.key)) },
                                modifier = Modifier.width(140.dp),
                            )
                        }
                    }
                }
            }
            if (tracks.isNotEmpty()) {
                item { SectionTitle("曲", "${Browse.formatCount(tracks.size)} 曲") }
                itemsIndexed(tracks, key = { _, t -> "track-${t.id}" }) { index, track ->
                    TrackRow(track = track, onClick = { actions.play(tracks, index) }, onMore = { actions.showTrackActions(track, null) })
                }
            }
        }
    }
}
