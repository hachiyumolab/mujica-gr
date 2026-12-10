package com.hachiyumolab.mujica

import android.content.Context
import android.net.Uri
import android.os.Bundle
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player

// 再生キューの作り方と、キューへの足し方。

// 利用者が「次に再生」「キューの最後に追加」で足した曲の目印
internal const val QUEUED_BY_USER = "mujica.queue.user"

// 保存済みの音声を優先し、通知と再生画面に同じ曲情報を渡す。
internal fun mediaItem(context: Context, baseUrl: String, track: Track, queued: Boolean = false): MediaItem {
    val artwork = Covers.of(baseUrl, track, 480)?.takeIf { it.startsWith("http") }
    return MediaItem.Builder()
        .setMediaId(track.id)
        .setUri(track.deviceUri ?: OfflineStore.sourceFor(context, baseUrl, track))
        .setMediaMetadata(
            MediaMetadata.Builder()
                .setTitle(track.displayTitle)
                .setArtist(track.displayArtist)
                .setAlbumTitle(track.album)
                .setArtworkUri(artwork?.let(Uri::parse))
                .setExtras(Bundle().apply {
                    putString(HISTORY_SCOPE, if (track.deviceUri == null) baseUrl.ifBlank { DEVICE_MUSIC_SCOPE } else DEVICE_MUSIC_SCOPE)
                    putString(HISTORY_ALBUM_ARTIST, track.albumArtist ?: track.artist)
                    putString(HISTORY_CONTENT_HASH, track.contentHash)
                    putBoolean(QUEUED_BY_USER, queued)
                })
                .build(),
        )
        .build()
}

// 表示中の一覧を、選んだ曲を開始位置にして再生する。
internal fun Player.playList(context: Context, baseUrl: String, list: List<Track>, index: Int, shuffle: Boolean = false) {
    if (list.isEmpty()) return
    shuffleModeEnabled = shuffle
    val start = if (shuffle) list.indices.random() else index.coerceIn(0, list.lastIndex)
    setMediaItems(list.map { mediaItem(context, baseUrl, it) }, start, 0L)
    prepare()
    play()
}

// これから再生する中に、利用者が足した曲があるか（あれば、置き換える前に確かめる）
internal fun Player.hasQueuedByUser(): Boolean =
    (currentMediaItemIndex + 1 until mediaItemCount).any { getMediaItemAt(it).mediaMetadata.extras?.getBoolean(QUEUED_BY_USER) == true }

internal fun Player.addToQueue(context: Context, baseUrl: String, tracks: List<Track>, next: Boolean) {
    if (tracks.isEmpty()) return
    val items = tracks.map { mediaItem(context, baseUrl, it, queued = true) }
    val empty = mediaItemCount == 0
    if (next && !empty) addMediaItems((currentMediaItemIndex + 1).coerceIn(0, mediaItemCount), items) else addMediaItems(items)
    if (empty) {
        prepare()
        play()
    }
}
