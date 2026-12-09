package com.hachiyumolab.mujica

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

// サーバーで最後に確認したプレイリストを、圏外でも保存済み音源から開けるようにする。
internal object PlaylistCache {
    private const val PREFERENCES = "playlist_cache"

    fun read(context: Context, endpoint: String): List<Playlist> {
        if (endpoint.isBlank()) return emptyList()
        val saved = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).getString(endpoint, null)
            ?: return emptyList()
        return runCatching { MujicaApi.parsePlaylists(saved) }.getOrDefault(emptyList())
    }

    fun save(context: Context, endpoint: String, playlists: List<Playlist>) {
        val saved = JSONArray(playlists.map { playlist ->
            JSONObject().put("id", playlist.id).put("name", playlist.name)
                .put("track_ids", JSONArray(playlist.trackIds))
        })
        context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
            .edit().putString(endpoint, saved.toString()).apply()
    }
}
