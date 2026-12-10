package com.hachiyumolab.mujica

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import java.time.LocalDate

@Composable
internal fun HomeScreen(model: AppModel, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxSize()) {
        ScreenHeader("Muj¡c@", leading = {
            // アプリのアイコンと同じ、黒い地に人物と音符の印
            Box(Modifier.padding(end = 10.dp).size(34.dp).clip(RoundedCornerShape(9.dp)).background(colorResource(R.color.mujica_icon_background))) {
                Image(painterResource(R.drawable.ic_launcher_foreground), null, Modifier.fillMaxSize())
            }
        }) {
            IconButton(onClick = { model.open(Screen.Settings) }) { Icon(MujicaIcons.Settings, "設定") }
        }
        Chips(HomeTab.entries, model.homeTab, { it.label }, Modifier.padding(bottom = 8.dp)) { model.homeTab = it }
        ConnectionNotice(model)
        when (model.homeTab) {
            HomeTab.PICKS -> Picks(model, Modifier.weight(1f))
            HomeTab.REFLECTION -> {
                val actions = LocalActions.current
                ListeningReflection(model, Modifier.weight(1f)) { entry ->
                    val song = model.resolve(entry)
                    if (song != null) actions.play(listOf(song), 0) else model.notify("この曲はライブラリにありません")
                }
            }
        }
    }
}

// サーバーに接続できないときの知らせ（前に読んだ一覧は、そのまま見せる）
@Composable
internal fun ConnectionNotice(model: AppModel) {
    if (model.loadError == null || model.library.isEmpty()) return
    Row(
        Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.errorContainer).padding(start = 16.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            "サーバーに接続できません。端末に保存した曲は再生できます。",
            Modifier.weight(1f).padding(vertical = 8.dp),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onErrorContainer,
        )
        TextButton(onClick = { model.refresh() }) { Text("再試行") }
    }
}

// 曲がまだ無いときの表示（読み込み中・接続できない・端末だけで使っている）
@Composable
internal fun LibraryPlaceholder(model: AppModel, modifier: Modifier = Modifier) {
    Box(modifier.fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
        when {
            model.loading -> CircularProgressIndicator(Modifier.padding(top = 64.dp))
            model.loadError != null -> EmptyState(model.loadError!!, "接続先とネットワークを確認してください。") {
                Button(onClick = { model.refresh() }) { Text("再読み込み") }
                TextButton(onClick = { model.open(Screen.Settings) }) { Text("接続先を確認") }
            }
            model.baseUrl.isBlank() -> EmptyState("まだ曲がありません", "端末にある音声ファイルを追加すると、ここに並びます。") {
                AddDeviceMusicButton(model)
            }
            else -> EmptyState("まだ曲がありません", "サーバーに曲を追加すると、ここに並びます。")
        }
    }
}

@Composable
private fun Picks(model: AppModel, modifier: Modifier) {
    if (model.library.isEmpty()) {
        LibraryPlaceholder(model, modifier)
        return
    }
    val albums = model.albums
    val today = remember(albums, LocalDate.now()) { todaysAlbum(albums, LocalDate.now().toEpochDay()) }
    val newest = remember(albums) { newestAlbums(albums) }
    val history = rememberRecentTracks(model.baseUrl.ifBlank { DEVICE_MUSIC_SCOPE })
    val recent = remember(history, model.byId) { history.mapNotNull(model::resolve).map { it.albumKey }.distinct() }
    val recentAlbums = remember(recent, albums) { recent.mapNotNull { key -> albums.firstOrNull { it.key == key } }.take(12) }

    LazyColumn(modifier, state = model.listState(Screen.Home), contentPadding = PaddingValues(bottom = 24.dp)) {
        item { FavoritesCard(model) }
        today?.let { album -> item { TodayCard(model, album) } }
        item { AlbumShelf(model, "最近追加したアルバム", newest) }
        if (recentAlbums.isNotEmpty()) item { AlbumShelf(model, "最近聴いたアルバム", recentAlbums) }
    }
}

@Composable
private fun HomeCard(content: @Composable () -> Unit) {
    OutlinedCard(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), shape = MaterialTheme.shapes.large) {
        Box(Modifier.padding(16.dp)) { content() }
    }
}

@Composable
private fun FavoritesCard(model: AppModel) {
    val actions = LocalActions.current
    model.marks.revision // お気に入りを変えたら、件数を数え直す
    val favorites = model.marked(TrackMark.FAVORITE)
    HomeCard {
        Row(
            Modifier.fillMaxWidth().clickable { model.open(Screen.MarkPage(TrackMark.FAVORITE)) },
            verticalAlignment = Alignment.CenterVertically,
        ) {
            MarkArt(TrackMark.FAVORITE, Modifier.size(80.dp))
            Spacer(Modifier.width(16.dp))
            Column(Modifier.weight(1f)) {
                Text("お気に入り", style = MaterialTheme.typography.titleLarge)
                Text(
                    if (favorites.isEmpty()) "まだ曲がありません" else "${favorites.size} 曲",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            if (favorites.isNotEmpty()) {
                Button(onClick = { actions.play(favorites, 0) }) { IconLabel(MujicaIcons.Play, "再生") }
            } else {
                OutlinedButton(onClick = { model.openRoot(Screen.Search) }) { Text("曲を探す") }
            }
        }
    }
}

@Composable
private fun TodayCard(model: AppModel, album: Album) {
    val actions = LocalActions.current
    HomeCard {
        Column {
            Row(
                Modifier.fillMaxWidth().clickable { model.open(Screen.AlbumPage(album.key)) },
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Cover(Covers.of(model.baseUrl, album.cover, 480), Modifier.size(112.dp), corner = 10.dp)
                Spacer(Modifier.width(16.dp))
                Column(Modifier.weight(1f)) {
                    Text("今日の 1 枚", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary)
                    Text(album.title, style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Text(
                        "${album.artist} ・ ${album.tracks.size} 曲",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            Spacer(Modifier.height(12.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = { actions.play(album.tracks, 0) }) { IconLabel(MujicaIcons.Play, "再生") }
                OutlinedButton(onClick = { model.open(Screen.AlbumPage(album.key)) }) { Text("アルバムを開く") }
            }
        }
    }
}

@Composable
private fun AlbumShelf(model: AppModel, title: String, albums: List<Album>) {
    Column(Modifier.padding(top = 8.dp)) {
        SectionTitle(title)
        LazyRow(contentPadding = PaddingValues(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            items(albums, key = { it.key.toString() }) { album ->
                Tile(
                    album.title,
                    album.artist,
                    Covers.of(model.baseUrl, album.cover, 480),
                    onClick = { model.open(Screen.AlbumPage(album.key)) },
                    modifier = Modifier.width(144.dp),
                )
            }
        }
    }
}

// お気に入り・スター付きの、色の付いた四角い絵
@Composable
internal fun MarkArt(kind: TrackMark, modifier: Modifier = Modifier) {
    val colors = LocalMarkColors.current
    val color = if (kind == TrackMark.FAVORITE) colors.like else colors.star
    Box(modifier.clip(RoundedCornerShape(10.dp)).background(color.copy(alpha = 0.18f)), contentAlignment = Alignment.Center) {
        Icon(if (kind == TrackMark.FAVORITE) MujicaIcons.Heart else MujicaIcons.Star, null, Modifier.fillMaxSize(0.46f), color)
    }
}
