package jp.mujica.gr

import android.content.Context
import android.net.Uri
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

// 端末に保存した曲（通信がなくても聴くため）。
// 音声は filesDir/offline/<曲の ID>.audio に置き、曲の情報は index.json にまとめる。
object OfflineStore {
    private const val INDEX_NAME = "index.json"

    private fun dir(context: Context): File = File(context.filesDir, "offline").apply { mkdirs() }

    private fun audioFile(context: Context, trackId: String): File = File(dir(context), "$trackId.audio")

    // 端末に保存済みか
    fun isSaved(context: Context, trackId: String): Boolean = audioFile(context, trackId).exists()

    // 再生に使う場所。保存済みなら端末のファイル、無ければ Mujica の音声の URL
    fun sourceFor(context: Context, baseUrl: String, track: Track): String =
        if (isSaved(context, track.id)) {
            Uri.fromFile(audioFile(context, track.id)).toString()
        } else {
            MujicaApi.audioUrl(baseUrl, track.id)
        }

    // 再生に使う場所（保存済みかどうかを先に知っているとき）。曲が多い一覧を流すとき、1 曲ずつファイルを確かめずに済む
    fun sourceFor(context: Context, baseUrl: String, track: Track, saved: Boolean): String =
        if (saved) Uri.fromFile(audioFile(context, track.id)).toString() else MujicaApi.audioUrl(baseUrl, track.id)

    // 保存済みの曲の一覧（保存した順）。音声ファイルが消えている曲は含めない
    suspend fun savedTracks(context: Context): List<Track> = withContext(Dispatchers.IO) {
        readIndex(context).filter { isSaved(context, it.id) }
    }

    // 保存済みの曲の ID の集合（一覧に「保存済み」の印を付けるため）
    suspend fun savedIds(context: Context): Set<String> = savedTracks(context).map { it.id }.toSet()

    // 曲を端末に保存する（音声を取り、曲の情報を index に加える）
    suspend fun save(context: Context, baseUrl: String, track: Track) {
        MujicaApi.saveAudio(baseUrl, track.id, audioFile(context, track.id))
        withContext(Dispatchers.IO) {
            writeIndex(context, readIndex(context).filter { it.id != track.id } + track)
        }
    }

    // 端末の保存を消す（Mujica の曲や Qi Drive のファイルには影響しない）
    suspend fun remove(context: Context, trackId: String) = withContext(Dispatchers.IO) {
        audioFile(context, trackId).delete()
        writeIndex(context, readIndex(context).filter { it.id != trackId })
    }

    private fun readIndex(context: Context): List<Track> {
        val index = File(dir(context), INDEX_NAME)
        if (!index.exists()) return emptyList()
        return MujicaApi.parseTrackPage(index.readText()).items
    }

    private fun writeIndex(context: Context, tracks: List<Track>) {
        File(dir(context), INDEX_NAME).writeText(MujicaApi.tracksToJsonText(tracks))
    }
}
