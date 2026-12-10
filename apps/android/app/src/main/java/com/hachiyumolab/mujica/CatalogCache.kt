package com.hachiyumolab.mujica

import android.content.Context
import android.util.AtomicFile
import org.json.JSONObject
import java.io.File

// 最後に読んだ曲の一覧を 1 つだけ覚えておく。起動してすぐ一覧を出し、圏外でも中身が分かるようにする。
internal object CatalogCache {
    private fun file(context: Context) = AtomicFile(File(context.filesDir, "catalog.json"))

    fun read(context: Context, endpoint: String): List<Track> {
        if (endpoint.isBlank()) return emptyList()
        return runCatching {
            val saved = JSONObject(file(context).readFully().toString(Charsets.UTF_8))
            if (saved.getString("endpoint") != endpoint) emptyList()
            else MujicaApi.parseTrackPage(saved.getString("page")).items
        }.getOrDefault(emptyList())
    }

    // 前の内容は置き換える（接続先ごとのファイルを増やさない）
    fun save(context: Context, endpoint: String, tracks: List<Track>) {
        val target = file(context)
        val text = JSONObject().put("endpoint", endpoint).put("page", MujicaApi.tracksToJsonText(tracks)).toString()
        val output = target.startWrite()
        try {
            output.write(text.toByteArray(Charsets.UTF_8))
            target.finishWrite(output)
        } catch (e: java.io.IOException) {
            target.failWrite(output) // 覚えられなくても、画面の表示は続ける
        }
    }
}
