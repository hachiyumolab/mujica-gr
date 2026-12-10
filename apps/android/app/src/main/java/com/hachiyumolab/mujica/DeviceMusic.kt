package com.hachiyumolab.mujica

import android.content.Context
import android.content.Intent
import android.media.MediaMetadataRetriever
import android.net.Uri
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

internal const val DEVICE_MUSIC_SCOPE = "device-music"

// 端末の曲はファイルを複製せず、ファイル選択で得た参照を保存する。
internal object DeviceMusic {
    private const val INDEX = "tracks"
    private val changes = Mutex()

    suspend fun list(context: Context): List<Track> = withContext(Dispatchers.IO) {
        changes.withLock { read(context) }
    }

    suspend fun add(context: Context, uris: List<Uri>): Pair<Int, Int> = withContext(Dispatchers.IO) {
        changes.withLock {
            val tracks = read(context).toMutableList()
            var added = 0
            var failed = 0
            for (uri in uris.distinct()) {
                if (tracks.any { it.deviceUri == uri.toString() }) continue
                val accepted = readTrack(context, uri)
                if (accepted == null) {
                    failed++
                    continue
                }
                try {
                    context.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
                } catch (_: SecurityException) {
                    failed++
                    continue
                }
                tracks.add(accepted)
                added++
            }
            if (added > 0) write(context, tracks)
            added to failed
        }
    }

    suspend fun remove(context: Context, track: Track) = withContext(Dispatchers.IO) {
        changes.withLock {
            write(context, read(context).filterNot { it.id == track.id })
            track.deviceUri?.let {
                runCatching { context.contentResolver.releasePersistableUriPermission(Uri.parse(it), Intent.FLAG_GRANT_READ_URI_PERMISSION) }
            }
        }
    }

    private fun readTrack(context: Context, uri: Uri): Track? {
        val reader = MediaMetadataRetriever()
        return try {
            reader.setDataSource(context, uri)
            if (reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO) != "yes") return null
            Track(
                id = "device-${UUID.randomUUID()}",
                title = reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE) ?: UploadSource.displayName(context, uri),
                artist = reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST),
                album = reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUM),
                durationMs = reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L,
                hasCover = false,
                sourceMissing = false,
                albumArtist = reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUMARTIST),
                genre = reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_GENRE),
                deviceUri = uri.toString(),
                trackNumber = number(reader, MediaMetadataRetriever.METADATA_KEY_CD_TRACK_NUMBER),
                discNumber = number(reader, MediaMetadataRetriever.METADATA_KEY_DISC_NUMBER),
            )
        } catch (_: Exception) {
            null
        } finally {
            runCatching { reader.release() }
        }
    }

    // 「3/12」のように全体の数が付いた番号は、前の数字を使う
    private fun number(reader: MediaMetadataRetriever, key: Int): Int? =
        reader.extractMetadata(key)?.substringBefore('/')?.trim()?.toIntOrNull()

    private fun read(context: Context): List<Track> {
        val saved = preferences(context).getString(INDEX, null) ?: return emptyList()
        return runCatching {
            val rows = JSONArray(saved)
            List(rows.length()) { index ->
                val row = rows.getJSONObject(index)
                MujicaApi.parseTrack(row).copy(deviceUri = row.getString("uri"))
            }
        }.getOrElse { emptyList() }
    }

    private fun write(context: Context, tracks: List<Track>) {
        val rows = JSONArray(tracks.map { MujicaApi.trackToJson(it).put("uri", it.deviceUri ?: JSONObject.NULL) })
        preferences(context).edit().putString(INDEX, rows.toString()).apply()
    }

    private fun preferences(context: Context) = context.getSharedPreferences("device_music", Context.MODE_PRIVATE)
}
