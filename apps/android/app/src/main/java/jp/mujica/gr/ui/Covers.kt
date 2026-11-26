package jp.mujica.gr.ui

import android.graphics.BitmapFactory
import android.util.LruCache
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.net.HttpURLConnection
import java.net.URL
import java.util.Collections

// ジャケットの読み込みと、表示の部品。画像の部品（Coil など）を足さずに済むよう、ここで読む（依存を増やさない）。
// 読んだ画像は、画面を移っても読み直さないよう、端末のメモリに少し覚えておく。
object CoverCache {
    private const val MAX_BYTES = 48 * 1024 * 1024 // 覚えておく画像の合計（およそ 48MB）
    private const val MAX_PX = 512 // 一覧のジャケットはこれより大きく読まない（メモリを節約する）

    private val cache = object : LruCache<String, ImageBitmap>(MAX_BYTES) {
        override fun sizeOf(key: String, value: ImageBitmap): Int = value.width * value.height * 4
    }

    // 読めなかった URL（同じ失敗を何度も繰り返さない）
    private val failed: MutableSet<String> = Collections.synchronizedSet(mutableSetOf<String>())

    // 覚えている画像（まだ読んでいなければ null）
    fun peek(url: String): ImageBitmap? = cache.get(url)

    // 画像を読む。読めなければ null（ジャケットの無い曲として表示する）
    suspend fun load(url: String): ImageBitmap? = withContext(Dispatchers.IO) {
        cache.get(url)?.let { return@withContext it }
        if (url in failed) return@withContext null
        val bytes = try {
            download(url)
        } catch (e: Exception) {
            null
        }
        if (bytes == null) {
            failed += url
            return@withContext null
        }
        // まず大きさだけを読み、MAX_PX に近い大きさまで縮めて読む
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        var sample = 1
        while (bounds.outWidth / (sample * 2) >= MAX_PX && bounds.outHeight / (sample * 2) >= MAX_PX) sample *= 2
        val options = BitmapFactory.Options().apply { inSampleSize = sample }
        val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
        if (bitmap == null) {
            failed += url
            return@withContext null
        }
        val image = bitmap.asImageBitmap()
        cache.put(url, image)
        image
    }

    // 接続先が変わったときなどに、覚えた失敗を忘れる（サーバーが戻ったら読み直せるように）
    fun forgetFailures() = failed.clear()

    private fun download(url: String): ByteArray? {
        val connection = URL(url).openConnection() as HttpURLConnection
        try {
            connection.connectTimeout = 10_000
            connection.readTimeout = 20_000
            if (connection.responseCode !in 200..299) return null
            return connection.inputStream.use { it.readBytes() }
        } finally {
            connection.disconnect()
        }
    }
}

// ジャケットを表示する。読めるまで（読めないときも）は、地の色に印（placeholder）を出す。
// 大きさと形は呼ぶ側の modifier と shape で決める
@Composable
fun CoverArt(url: String?, shape: Shape, placeholder: ImageVector, modifier: Modifier = Modifier) {
    val image by produceState(initialValue = url?.let { CoverCache.peek(it) }, url) {
        value = if (url == null) null else CoverCache.load(url)
    }
    Box(
        modifier = modifier.clip(shape).background(MaterialTheme.colorScheme.surfaceVariant),
        contentAlignment = Alignment.Center,
    ) {
        val bitmap = image
        if (bitmap != null) {
            Image(bitmap = bitmap, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        } else {
            Icon(placeholder, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.fillMaxSize(0.4f))
        }
    }
}
