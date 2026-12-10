package com.hachiyumolab.mujica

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
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

@Composable
internal fun SearchScreen(model: AppModel, modifier: Modifier = Modifier) {
    val actions = LocalActions.current
    val focus = LocalFocusManager.current
    val scope = rememberCoroutineScope()
    val state = model.listState(Screen.Search)
    val query = model.query
    val songs = remember(query, model.library) { searchTracks(model.library, query) }
    val key = searchKey(query).trim()
    val artists = remember(key, model.artists) {
        if (key.isEmpty()) emptyList() else model.artists.filter { key in searchKey(it.name) }.take(5)
    }
    val albums = remember(key, model.albums) {
        if (key.isEmpty()) emptyList() else model.albums.filter { key in searchKey(it.title) }.take(12)
    }

    // 言葉を変えたら、結果の先頭から見せる
    fun search(text: String) {
        model.query = text
        scope.launch { state.scrollToItem(0) }
    }

    Column(modifier.fillMaxSize()) {
        ScreenHeader("検索")
        OutlinedTextField(
            value = query,
            onValueChange = ::search,
            placeholder = { Text("曲・アーティスト・アルバム") },
            leadingIcon = { Icon(MujicaIcons.Search, null) },
            trailingIcon = if (query.isEmpty()) null else {
                { IconButton(onClick = { search("") }) { Icon(MujicaIcons.Close, "入力を消去") } }
            },
            singleLine = true,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { focus.clearFocus() }),
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
        )
        when {
            query.isBlank() -> EmptyState("曲を探す", "曲名やアーティスト名で検索できます。", MujicaIcons.Search)
            songs.isEmpty() && artists.isEmpty() && albums.isEmpty() ->
                EmptyState("「${query.trim()}」に一致する曲はありません", icon = MujicaIcons.Search)
            else -> LazyColumn(Modifier.weight(1f).padding(top = 8.dp), state = state) {
                if (artists.isNotEmpty()) {
                    item { SectionTitle("アーティスト") }
                    items(artists, key = { "artist:${it.name}" }) { group ->
                        GroupRow(group.name, "${group.tracks.size} 曲", Covers.of(model.baseUrl, group.cover, 160), round = true) {
                            focus.clearFocus()
                            model.open(Screen.ArtistPage(group.name))
                        }
                    }
                }
                if (albums.isNotEmpty()) {
                    item { SectionTitle("アルバム") }
                    item {
                        LazyRow(contentPadding = PaddingValues(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            items(albums, key = { it.key.toString() }) { album ->
                                Tile(album.title, album.artist, Covers.of(model.baseUrl, album.cover, 480), {
                                    focus.clearFocus()
                                    model.open(Screen.AlbumPage(album.key))
                                }, Modifier.width(128.dp))
                            }
                        }
                    }
                }
                if (songs.isNotEmpty()) {
                    item { SectionTitle("曲（${songs.size}）") }
                    itemsIndexed(songs, key = { _, track -> track.id }) { index, track ->
                        TrackRow(track, onClick = { focus.clearFocus(); actions.play(songs, index) })
                    }
                }
            }
        }
    }
}
