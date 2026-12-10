package com.hachiyumolab.mujica

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.util.LruCache
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

// ジャケット画像の読み込み。サーバーには表示の大きさの縮小版を頼み、一度取った画像は使い回す。
// 端末の控え（キャッシュ）は上限を超えたら、古く使ったものから消す。
internal object Covers {
    private const val DISK_LIMIT = 80L * 1024 * 1024
    private const val DEVICE_PREFIX = "device:"
    private val parallel = Semaphore(4)
    private var written = 0L

    private val memory = object : LruCache<String, Bitmap>((Runtime.getRuntime().maxMemory() / 8).toInt()) {
        override fun sizeOf(key: String, value: Bitmap) = value.byteCount
    }

    // 曲のジャケットの場所。画像が無ければ null
    fun of(baseUrl: String, track: Track?, size: Int): String? = when {
        track == null -> null
        track.deviceUri != null -> DEVICE_PREFIX + track.deviceUri
        !track.hasCover || baseUrl.isBlank() -> null
        else -> runCatching { MujicaApi.coverUrl(baseUrl, track.id, size, track.coverHash) }.getOrNull()
    }

    fun cached(source: String?): Bitmap? = source?.let(memory::get)

    // 同じジャケットの、別の大きさの URL
    private fun otherSizes(source: String): List<String> =
        listOf(480, 160, 960).map { source.replace(Regex("size=\\d+"), "size=$it") }.filter { it != source }

    // 読み込むまでの間に見せる、手元にある別の大きさの画像
    fun preview(source: String?): Bitmap? = source?.let { cached(it) ?: otherSizes(it).firstNotNullOfOrNull(memory::get) }

    // 通信できないときは、前に取った別の大きさの画像を使う
    private fun stored(context: Context, source: String): Bitmap? = otherSizes(source).firstNotNullOfOrNull { other ->
        memory.get(other) ?: File(directory(context), digest(other)).takeIf(File::isFile)?.let { decode(it.readBytes()) }
    }

    suspend fun load(context: Context, source: String): Bitmap? {
        memory.get(source)?.let { return it }
        return withContext(Dispatchers.IO) {
            parallel.withPermit {
                memory.get(source) ?: try {
                    val bytes = if (source.startsWith(DEVICE_PREFIX)) {
                        embedded(context, Uri.parse(source.removePrefix(DEVICE_PREFIX)))
                    } else {
                        download(context.applicationContext, source)
                    }
                    bytes?.let { decode(it) }?.also { memory.put(source, it) }
                } catch (_: IOException) {
                    stored(context.applicationContext, source)
                } catch (_: RuntimeException) {
                    null // 読めないファイル・画像
                }
            }
        }
    }

    // 端末の曲に埋め込まれた画像
    private fun embedded(context: Context, uri: Uri): ByteArray? {
        val reader = MediaMetadataRetriever()
        return try {
            reader.setDataSource(context, uri)
            reader.embeddedPicture
        } finally {
            reader.release()
        }
    }

    private fun download(context: Context, source: String): ByteArray? {
        // 指紋の付いた URL は、中身が変わらないので控えを使える
        val file = if ("v=" in source) File(directory(context), digest(source)) else null
        if (file != null && file.isFile) {
            file.setLastModified(System.currentTimeMillis())
            return file.readBytes()
        }
        val connection = URL(source).openConnection() as HttpURLConnection
        try {
            connection.connectTimeout = 6_000
            connection.readTimeout = 20_000
            if (connection.responseCode !in 200..299) return null
            val bytes = connection.inputStream.use { it.readBytes() }
            if (file != null) {
                val part = File(file.path + ".part")
                part.writeBytes(bytes)
                if (!part.renameTo(file)) part.delete()
                trim(context, bytes.size.toLong())
            }
            return bytes
        } finally {
            connection.disconnect()
        }
    }

    // 大きな元の画像（端末の曲に埋め込まれたものなど）は、画面に必要な大きさまで小さく読む
    private fun decode(bytes: ByteArray): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= 960) sample *= 2
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
    }

    private fun directory(context: Context) = File(context.cacheDir, "covers").apply { mkdirs() }

    // 書くたびに全部を数えないよう、ある程度たまってから上限にそろえる
    @Synchronized
    private fun trim(context: Context, added: Long) {
        written += added
        if (written < DISK_LIMIT / 10) return
        written = 0
        val files = directory(context).listFiles().orEmpty().sortedByDescending { it.lastModified() }
        var total = 0L
        for (file in files) {
            total += file.length()
            if (total > DISK_LIMIT) file.delete()
        }
    }

    private fun digest(text: String): String =
        MessageDigest.getInstance("SHA-1").digest(text.toByteArray()).joinToString("") { "%02x".format(it) }
}
