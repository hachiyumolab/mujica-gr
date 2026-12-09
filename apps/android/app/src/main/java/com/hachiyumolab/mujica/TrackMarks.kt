package com.hachiyumolab.mujica

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.json.JSONArray
import org.json.JSONObject

internal enum class TrackMark(val wireKey: String, val legacyKey: String) {
    FAVORITE("like", "favorite"), STAR("star", "star"),
}

private data class MarkState(val record: ListeningRecord, val dirty: Boolean)

internal class TrackMarks(context: Context, baseUrl: String, private val onChanged: () -> Unit) {
    private val preferences = context.getSharedPreferences("track_marks", Context.MODE_PRIVATE)
    private val scope = baseUrl.trim().trimEnd('/')
    private val storage = "sync:$scope"
    private val records = readRecords()
    private val legacy = TrackMark.entries.associateWith { kind ->
        preferences.getStringSet(legacyKey(kind), emptySet()).orEmpty().toMutableSet()
    }

    var revision by mutableStateOf(0)
        private set

    private fun legacyKey(kind: TrackMark) = "${kind.legacyKey}:$scope"
    private fun recordKey(kind: String, key: String) = kind to key

    private fun readRecords(): MutableMap<Pair<String, String>, MarkState> {
        val stored = preferences.getString(storage, null) ?: return mutableMapOf()
        return runCatching {
            val array = JSONArray(stored)
            (0 until array.length()).associate { index ->
                val item = array.getJSONObject(index)
                val record = ListeningRecord.decode(item)
                recordKey(record.kind, record.key) to MarkState(record, item.getBoolean("dirty"))
            }.toMutableMap()
        }.getOrElse { mutableMapOf() }
    }

    private fun persist() {
        val saved = JSONArray(records.values.map { it.record.encode().put("dirty", it.dirty) })
        val editor = preferences.edit().putString(storage, saved.toString())
        legacy.forEach { (kind, keys) -> editor.putStringSet(legacyKey(kind), keys.toSet()) }
        editor.apply()
        revision++
    }

    private fun trackKeys(track: Track) =
        listOfNotNull(track.contentHash?.takeIf(String::isNotBlank)?.let { "hash:$it" }, "id:${track.id}")

    fun contains(kind: TrackMark, track: Track): Boolean {
        revision // Compose に端末内の操作とサーバーからの反映を通知する。
        return trackKeys(track).any { key ->
            val known = records[recordKey(kind.wireKey, key)]
            if (known != null) known.record.value != null else key in legacy.getValue(kind)
        }
    }

    fun toggle(kind: TrackMark, track: Track) {
        val keys = trackKeys(track)
        val removing = contains(kind, track)
        val changedKeys = if (removing) keys.filter { key ->
            records[recordKey(kind.wireKey, key)]?.record?.value != null || key in legacy.getValue(kind)
        } else listOf(keys.first())
        for (key in changedKeys) {
            val id = recordKey(kind.wireKey, key)
            val previous = records[id]?.record?.at ?: 0L
            records[id] = MarkState(ListeningRecord(kind.wireKey, key, if (removing) null else track.syncMemory(),
                maxOf(System.currentTimeMillis(), previous + 1)), true)
        }
        legacy.getValue(kind).removeAll(keys.toSet())
        persist()
        onChanged()
    }

    // 同期前からある印は、サーバー側で後から外された印を復活させないように時刻 0 で送る。
    fun migrate(catalog: Collection<Track>) {
        if (legacy.values.all { it.isEmpty() }) return
        var changed = false
        for (track in catalog) {
            for (kind in TrackMark.entries) {
                for (key in trackKeys(track)) {
                    if (!legacy.getValue(kind).remove(key)) continue
                    val id = recordKey(kind.wireKey, key)
                    records.putIfAbsent(id, MarkState(ListeningRecord(kind.wireKey, key, track.syncMemory(), 0L), true))
                    changed = true
                }
            }
        }
        if (changed) persist()
    }

    fun select(kind: TrackMark, catalog: Collection<Track>): List<Track> {
        val order = records[recordKey("order", kind.wireKey)]?.record?.value as? JSONArray
        val ranks = if (order == null) emptyMap() else buildMap {
            for (index in 0 until order.length()) (order.opt(index) as? String)?.let { put(it, index) }
        }
        return catalog.filter { contains(kind, it) }
            .distinctBy { trackKeys(it).first() }
            .sortedBy { track -> trackKeys(track).mapNotNull(ranks::get).minOrNull() ?: Int.MAX_VALUE }
    }

    fun pending(): List<ListeningRecord> = records.values.filter { it.dirty }.map { it.record }

    fun applyExchange(sent: List<ListeningRecord>, received: List<ListeningRecord>) {
        val acknowledgements = sent.associateBy { recordKey(it.kind, it.key) }
        var changed = false
        for (record in received) {
            if (record.kind != "like" && record.kind != "star" && record.kind != "order") continue
            val id = recordKey(record.kind, record.key)
            val current = records[id]
            if (current?.dirty == true && current.record !== acknowledgements[id] && current.record.at > record.at) continue
            if (current != null && !current.dirty && current.record.at > record.at) continue
            records[id] = MarkState(record, false)
            changed = changed || current == null || current.dirty || current.record.at != record.at || current.record.value?.toString() != record.value?.toString()
        }
        for ((id, record) in acknowledgements) {
            val current = records[id] ?: continue
            if (current.dirty && current.record === record) {
                records[id] = current.copy(dirty = false)
                changed = true
            }
        }
        if (changed) persist()
    }
}
