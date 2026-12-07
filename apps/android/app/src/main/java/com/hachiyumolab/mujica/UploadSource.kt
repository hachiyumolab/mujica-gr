package com.hachiyumolab.mujica

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody
import okio.BufferedSink
import okio.source
import java.io.IOException

// 端末で選んだファイル（Uri）を、読みながら送るための本体。
// 大きなファイルでも、全部をメモリに読み込まずに送れる。
class UriRequestBody(
    private val context: Context,
    private val uri: Uri,
    private val length: Long,
) : RequestBody() {

    override fun contentType() = "application/octet-stream".toMediaType()

    // 長さが分からないときは -1（送る側はそれでも送れる）
    override fun contentLength(): Long = length

    override fun writeTo(sink: BufferedSink) {
        val input = context.contentResolver.openInputStream(uri)
            ?: throw IOException("ファイルを開けませんでした")
        input.use { sink.writeAll(it.source()) }
    }
}

// 端末のファイルの名前とサイズを、ファイル選択で得た Uri から読む
object UploadSource {

    // ファイルの名前（分からなければ null）
    fun displayName(context: Context, uri: Uri): String? =
        query(context, uri, OpenableColumns.DISPLAY_NAME)?.let { it as? String }

    // ファイルの大きさ（分からなければ -1）
    fun size(context: Context, uri: Uri): Long =
        (query(context, uri, OpenableColumns.SIZE) as? Long) ?: -1L

    private fun query(context: Context, uri: Uri, column: String): Any? {
        val cursor = context.contentResolver.query(uri, arrayOf(column), null, null, null) ?: return null
        cursor.use {
            if (!it.moveToFirst()) return null
            val index = it.getColumnIndex(column)
            if (index < 0 || it.isNull(index)) return null
            return when (column) {
                OpenableColumns.SIZE -> it.getLong(index)
                else -> it.getString(index)
            }
        }
    }
}
