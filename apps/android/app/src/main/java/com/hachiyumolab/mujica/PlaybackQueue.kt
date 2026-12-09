package com.hachiyumolab.mujica

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

internal data class PlaybackRequest(val tracks: List<Track>, val index: Int) {
    companion object {
        // 参照切れを除いても、タップした行の位置を保つ。同じ曲が複数ある場合も行で判断する。
        fun from(tracks: List<Track>, selected: Int, savedIds: Set<String>): PlaybackRequest? {
            if (selected !in tracks.indices) return null
            val playable = tracks.withIndex().filter { (_, track) -> !track.sourceMissing || track.id in savedIds }
            val index = playable.indexOfFirst { it.index == selected }
            if (index == -1) return null
            return PlaybackRequest(playable.map { it.value }, index)
        }
    }
}

internal data class RestoredPlayback(val tracks: List<Track>, val position: Long)

internal data class ResumeQueue(val ids: List<String>, val index: Int, val position: Long) {
    // 一部だけ復元して元のキューを上書きしない。
    fun resolve(available: Map<String, Track>): RestoredPlayback? {
        val tracks = ids.map { available[it] ?: return null }
        val current = tracks.getOrNull(index) ?: return null
        val maxPosition = current.durationMs.takeIf { it > 0 } ?: Long.MAX_VALUE
        return RestoredPlayback(tracks, position.coerceIn(0L, maxPosition))
    }

    fun encode(): String = JSONObject()
        .put("ids", JSONArray(ids))
        .put("index", index)
        .put("position", position)
        .toString()

    companion object {
        fun decode(text: String): ResumeQueue? {
            return try {
                val snapshot = JSONObject(text)
                val ids = snapshot.getJSONArray("ids")
                val index = snapshot.getInt("index")
                if (index !in 0 until ids.length()) return null
                val tracks = List(ids.length()) { ids.opt(it) as? String ?: return null }
                if (tracks.any(String::isBlank)) return null
                ResumeQueue(tracks, index, snapshot.getLong("position").coerceAtLeast(0L))
            } catch (_: JSONException) {
                null
            }
        }
    }
}
