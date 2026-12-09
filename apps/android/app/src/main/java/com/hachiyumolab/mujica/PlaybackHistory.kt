package com.hachiyumolab.mujica

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.util.concurrent.Executors

internal const val HISTORY_SCOPE = "mujica.history.scope"
internal const val HISTORY_CONTENT_HASH = "mujica.history.contentHash"
internal const val HISTORY_ALBUM_ARTIST = "mujica.history.albumArtist"

internal data class PlaybackHistoryEntry(
    val trackId: String,
    val contentHash: String?,
    val title: String,
    val artist: String,
    val album: String,
    val albumArtist: String,
    val startedAt: Long,
    val counted: Boolean,
) {
    val trackKey: String get() = contentHash?.let { "hash:$it" } ?: "id:$trackId"
}

internal object PlaybackHistory {
    private const val TABLE = "listens"
    private const val SYNC_TABLE = "listen_sync"
    private const val HISTORY_COLUMNS = "track_id, content_hash, title, artist, album, album_artist, started_at, counted"

    private data class SyncEntry(val rowId: String, val at: Long, val pending: Boolean, val hidden: Boolean)
    // 書き込み順を保ち、再生スレッドでデータベースを開かない。
    private val writer = Executors.newSingleThreadExecutor()
    val revision = MutableStateFlow(0)

    @Volatile private var helper: HistoryDatabase? = null
    private fun database(context: Context): HistoryDatabase =
        helper ?: synchronized(this) {
            helper ?: HistoryDatabase(context.applicationContext).also { helper = it }
        }

    fun start(context: Context, scope: String, id: String, entry: PlaybackHistoryEntry) {
        write(context) {
            transaction {
                insertOrThrow(TABLE, null, entry.values(scope, id))
                putSync(scope, id, SyncEntry(id, entry.startedAt, pending = true, hidden = false))
            }
        }
    }

    fun count(context: Context, id: String) {
        write(context) {
            transaction {
                // サーバーで削除された再生を、時間の集計が終わったときに復活させない。
                val updated = update(TABLE, ContentValues().apply { put("counted", 1) }, "id = ?", arrayOf(id))
                if (updated != 0) {
                    execSQL(
                        "UPDATE $SYNC_TABLE SET pending = 1, at = MAX(at + 1, ?) WHERE row_id = ?",
                        arrayOf(System.currentTimeMillis(), id),
                    )
                }
            }
        }
    }

    fun clear(context: Context, scope: String) {
        write(context) {
            // 表示だけを隠し、サーバーへの送信待ちと再配信時の非表示設定は残す。
            execSQL("UPDATE $SYNC_TABLE SET hidden = 1 WHERE scope = ?", arrayOf(scope))
        }
    }

    suspend fun pending(context: Context, scope: String): List<ListeningRecord> = withContext(Dispatchers.IO) {
        if (scope.isBlank()) return@withContext emptyList()
        database(context).readableDatabase.rawQuery(
            """SELECT $HISTORY_COLUMNS, s.wire_id, s.at
               FROM $SYNC_TABLE s JOIN $TABLE l ON l.id = s.row_id AND l.scope = s.scope
               WHERE s.scope = ? AND s.pending = 1
               ORDER BY s.at, s.wire_id LIMIT 500""",
            arrayOf(scope),
        ).use { rows ->
            buildList {
                while (rows.moveToNext()) {
                    add(ListeningRecord("listen", rows.getString(8), rows.readEntry().wireValue(), rows.getLong(9)))
                }
            }
        }
    }

    suspend fun applyExchange(
        context: Context,
        scope: String,
        sent: List<ListeningRecord>,
        received: List<ListeningRecord>,
    ) = withContext(Dispatchers.IO) {
        if (scope.isBlank()) return@withContext
        val db = database(context).writableDatabase
        var changed = false
        db.transaction {
            for (record in received.filter { it.kind == "listen" }) {
                changed = applyRemote(scope, record) || changed
            }
            // 送信中に計上された再生の送信待ちは残す。
            for (record in sent.filter { it.kind == "listen" }) {
                execSQL(
                    "UPDATE $SYNC_TABLE SET pending = 0 WHERE scope = ? AND wire_id = ? AND at = ?",
                    arrayOf(scope, record.key, record.at),
                )
            }
        }
        if (changed) revision.update { it + 1 }
    }

    private fun SQLiteDatabase.applyRemote(scope: String, record: ListeningRecord): Boolean {
        val local = rawQuery(
            "SELECT row_id, at, pending, hidden FROM $SYNC_TABLE WHERE scope = ? AND wire_id = ?",
            arrayOf(scope, record.key),
        ).use { rows ->
            if (rows.moveToFirst()) SyncEntry(rows.getString(0), rows.getLong(1), rows.getInt(2) != 0, rows.getInt(3) != 0)
            else null
        }
        if (local != null && local.at > record.at) return false
        val hidden = local?.hidden == true

        // 同じ再生IDが別の接続先にもある場合、端末の主キーは分けておく。
        val rowId = local?.rowId ?: java.util.UUID.randomUUID().toString()
        if (record.value == null || record.value == JSONObject.NULL) {
            val deleted = delete(TABLE, "scope = ? AND id = ?", arrayOf(scope, rowId)) != 0
            putSync(scope, record.key, SyncEntry(rowId, record.at, pending = false, hidden = hidden))
            return !hidden && deleted
        }

        val incoming = parseWireValue(record.value as? JSONObject ?: return false) ?: return false
        val current = rawQuery("SELECT $HISTORY_COLUMNS FROM $TABLE WHERE scope = ? AND id = ?", arrayOf(scope, rowId))
            .use { if (it.moveToFirst()) it.readEntry() else null }
        // 一度計上した再生は、同期で計上前の状態に戻さない。
        val merged = incoming.copy(counted = incoming.counted || current?.counted == true)
        if (current != merged) {
            insertWithOnConflict(TABLE, null, merged.values(scope, rowId), SQLiteDatabase.CONFLICT_REPLACE)
        }
        putSync(scope, record.key, SyncEntry(rowId, record.at, pending = false, hidden = hidden))
        return !hidden && current != merged
    }

    suspend fun read(context: Context, scope: String): List<PlaybackHistoryEntry> = withContext(Dispatchers.IO) {
        if (scope.isBlank()) return@withContext emptyList()
        database(context).readableDatabase.rawQuery(
            """SELECT $HISTORY_COLUMNS
               FROM $TABLE l LEFT JOIN $SYNC_TABLE s ON l.id = s.row_id AND l.scope = s.scope
               WHERE l.scope = ? AND COALESCE(s.hidden, 0) = 0 ORDER BY l.started_at DESC""",
            arrayOf(scope),
        ).use { rows ->
            buildList { while (rows.moveToNext()) add(rows.readEntry()) }
        }
    }

    private fun SQLiteDatabase.transaction(operation: SQLiteDatabase.() -> Unit) {
        beginTransaction()
        try {
            operation(this)
            setTransactionSuccessful()
        } finally {
            endTransaction()
        }
    }

    private fun SQLiteDatabase.putSync(scope: String, key: String, entry: SyncEntry) {
        execSQL(
            "INSERT OR REPLACE INTO $SYNC_TABLE (scope, wire_id, row_id, at, pending, hidden) VALUES (?, ?, ?, ?, ?, ?)",
            arrayOf(scope, key, entry.rowId, entry.at, if (entry.pending) 1 else 0, if (entry.hidden) 1 else 0),
        )
    }

    private fun android.database.Cursor.readEntry() = PlaybackHistoryEntry(
        trackId = getString(0),
        contentHash = getString(1),
        title = getString(2),
        artist = getString(3),
        album = getString(4),
        albumArtist = getString(5),
        startedAt = getLong(6),
        counted = getInt(7) != 0,
    )

    private fun PlaybackHistoryEntry.values(scope: String, rowId: String) = ContentValues().apply {
        put("id", rowId)
        put("scope", scope)
        put("track_id", trackId)
        put("content_hash", contentHash)
        put("title", title)
        put("artist", artist)
        put("album", album)
        put("album_artist", albumArtist)
        put("started_at", startedAt)
        put("counted", if (counted) 1 else 0)
    }

    private fun PlaybackHistoryEntry.wireValue() = JSONObject()
        .put("track", JSONObject()
            .put("id", trackId)
            .put("contentHash", contentHash)
            .put("title", title)
            .put("artist", artist)
            .put("album", album)
            .put("albumArtist", albumArtist))
        .put("startedAt", startedAt)
        .put("counted", counted)

    private fun parseWireValue(value: JSONObject): PlaybackHistoryEntry? {
        val track = value.optJSONObject("track") ?: return null
        val id = (track.opt("id") as? String)?.takeIf(String::isNotBlank) ?: return null
        val startedAt = value.optLong("startedAt", -1)
        if (startedAt < 0) return null
        return PlaybackHistoryEntry(
            trackId = id,
            contentHash = (track.opt("contentHash") as? String)?.takeIf(String::isNotBlank),
            title = (track.opt("title") as? String)?.takeIf(String::isNotBlank) ?: id,
            artist = (track.opt("artist") as? String).orEmpty(),
            album = (track.opt("album") as? String).orEmpty(),
            albumArtist = (track.opt("albumArtist") as? String).orEmpty(),
            startedAt = startedAt,
            counted = value.optBoolean("counted"),
        )
    }

    private fun write(context: Context, operation: SQLiteDatabase.() -> Unit) {
        val application = context.applicationContext
        writer.execute {
            // 履歴の保存に失敗しても再生を続ける。
            runCatching { operation(database(application).writableDatabase) }
                .onSuccess { revision.update { it + 1 } }
        }
    }

    private class HistoryDatabase(context: Context) : SQLiteOpenHelper(context, "mujica-listening.db", null, 2) {
        override fun onCreate(db: SQLiteDatabase) {
            db.execSQL(
                """CREATE TABLE listens (
                    id TEXT PRIMARY KEY, scope TEXT NOT NULL, track_id TEXT NOT NULL, content_hash TEXT,
                    title TEXT NOT NULL, artist TEXT NOT NULL, album TEXT NOT NULL, album_artist TEXT NOT NULL,
                    started_at INTEGER NOT NULL, counted INTEGER NOT NULL
                )""",
            )
            db.execSQL("CREATE INDEX listens_scope_started ON listens(scope, started_at)")
            createSyncTable(db)
        }

        override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
            if (oldVersion < 2) {
                createSyncTable(db)
                // 同期開始前の履歴は時刻0で送り、サーバーの現在の値を優先する。
                db.execSQL(
                    "INSERT INTO $SYNC_TABLE (scope, wire_id, row_id, at, pending, hidden) SELECT scope, id, id, 0, 1, 0 FROM $TABLE",
                )
            }
        }

        private fun createSyncTable(db: SQLiteDatabase) {
            db.execSQL(
                """CREATE TABLE $SYNC_TABLE (
                    scope TEXT NOT NULL, wire_id TEXT NOT NULL, row_id TEXT NOT NULL,
                    at INTEGER NOT NULL, pending INTEGER NOT NULL, hidden INTEGER NOT NULL,
                    PRIMARY KEY (scope, wire_id)
                )""",
            )
            db.execSQL("CREATE INDEX listen_sync_row ON $SYNC_TABLE(row_id)")
            db.execSQL("CREATE INDEX listen_sync_pending ON $SYNC_TABLE(scope, pending, at, wire_id)")
        }
    }
}

// サービスのプレーヤーを観測し、画面を消している間の再生も記録する。
internal class PlaybackHistoryRecorder(context: Context, private val player: Player) : Player.Listener {
    private val context = context.applicationContext
    private val handler = Handler(Looper.getMainLooper())
    private var attempt: Attempt? = null

    private data class Attempt(
        val id: String,
        var position: Long? = null,
        var sampledAt: Long = 0,
        var heardMs: Double = 0.0,
        var counted: Boolean = false,
        var durationMs: Long = 0,
    )

    private val tick = object : Runnable {
        override fun run() {
            if (!player.isPlaying) return
            attempt?.durationMs = player.duration
            sample(player.currentPosition)
            handler.postDelayed(this, 500)
        }
    }

    init {
        player.addListener(this)
        updatePlayback()
    }

    override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
        acceptCount()
        attempt = null
        updatePlayback()
    }

    override fun onIsPlayingChanged(isPlaying: Boolean) {
        if (!isPlaying) sample(player.currentPosition)
        updatePlayback()
    }

    override fun onPositionDiscontinuity(oldPosition: Player.PositionInfo, newPosition: Player.PositionInfo, reason: Int) {
        sample(oldPosition.positionMs)
        attempt?.let {
            it.position = newPosition.positionMs.takeIf { player.isPlaying }
            it.sampledAt = SystemClock.elapsedRealtime()
        }
    }

    private fun updatePlayback() {
        handler.removeCallbacks(tick)
        if (!player.isPlaying) {
            attempt?.position = null
            return
        }
        val item = player.currentMediaItem ?: return
        val metadata = item.mediaMetadata
        val extras = metadata.extras ?: return
        val scope = extras.getString(HISTORY_SCOPE)?.takeIf(String::isNotBlank) ?: return
        val current = attempt ?: Attempt(java.util.UUID.randomUUID().toString()).also {
            attempt = it
            PlaybackHistory.start(context, scope, it.id, PlaybackHistoryEntry(
                trackId = item.mediaId,
                contentHash = extras.getString(HISTORY_CONTENT_HASH)?.takeIf(String::isNotBlank),
                title = metadata.title?.toString() ?: item.mediaId,
                artist = metadata.artist?.toString().orEmpty(),
                album = metadata.albumTitle?.toString().orEmpty(),
                albumArtist = extras.getString(HISTORY_ALBUM_ARTIST).orEmpty(),
                startedAt = System.currentTimeMillis(),
                counted = false,
            ))
        }
        current.position = player.currentPosition
        current.sampledAt = SystemClock.elapsedRealtime()
        current.durationMs = player.duration
        handler.postDelayed(tick, 500)
    }

    private fun sample(position: Long) {
        val current = attempt ?: return
        val now = SystemClock.elapsedRealtime()
        current.position?.let { previous ->
            // シークで飛んだ位置は聴取時間に含めない。
            val elapsed = (now - current.sampledAt) * player.playbackParameters.speed.toDouble()
            val delta = position - previous
            if (delta > 0 && delta <= elapsed + 250) current.heardMs += minOf(delta.toDouble(), elapsed)
        }
        current.position = position
        current.sampledAt = now
        acceptCount()
    }

    private fun acceptCount() {
        val current = attempt ?: return
        // PWA と同じく、30 秒と曲の半分のうち短い方まで聴いたら数える。
        val duration = current.durationMs
        val threshold = if (duration > 0) minOf(30_000.0, duration / 2.0) else 30_000.0
        if (current.counted || current.heardMs < threshold) return
        current.counted = true
        PlaybackHistory.count(context, current.id)
    }

    fun release() {
        if (player.isPlaying) sample(player.currentPosition)
        handler.removeCallbacks(tick)
        player.removeListener(this)
    }
}
