package com.hachiyumolab.mujica

import android.content.Context
import android.net.Uri
import android.util.AtomicFile
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.io.File
import java.io.FileNotFoundException

// 端末に保存した曲（通信がなくても聴くため）。
// 音声は filesDir/offline/<曲の ID>.audio に置き、曲の情報は index.json にまとめる。
object OfflineStore {
    private const val INDEX_NAME = "index.json"
    // 複数の保存・削除で音声と一覧の更新が重ならないようにする。
    private val changes = Mutex()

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

    // 保存済みの曲の一覧（保存した順）。音声ファイルが消えている曲は含めない
    suspend fun savedTracks(context: Context): List<Track> = changes.withLock {
        withContext(Dispatchers.IO) { readIndex(context).filter { isSaved(context, it.id) } }
    }

    // 保存済みの曲の ID の集合（一覧に「保存済み」の印を付けるため）
    suspend fun savedIds(context: Context): Set<String> = savedTracks(context).map { it.id }.toSet()

    // 曲を端末に保存する（音声を取り、曲の情報を index に加える）
    suspend fun save(context: Context, baseUrl: String, track: Track) = changes.withLock {
        MujicaApi.saveAudio(baseUrl, track.id, audioFile(context, track.id))
        withContext(Dispatchers.IO) {
            writeIndex(context, readIndex(context).filter { it.id != track.id } + track)
        }
    }

    // 端末の保存を消す。音源は、サーバーの音楽フォルダに残る。
    suspend fun remove(context: Context, trackId: String) = changes.withLock {
        withContext(Dispatchers.IO) {
            audioFile(context, trackId).delete()
            writeIndex(context, readIndex(context).filter { it.id != trackId })
        }
    }

    private fun readIndex(context: Context): List<Track> {
        val index = AtomicFile(File(dir(context), INDEX_NAME))
        val bytes = try {
            index.readFully()
        } catch (_: FileNotFoundException) {
            return emptyList()
        }
        return MujicaApi.parseTrackPage(bytes.toString(Charsets.UTF_8)).items
    }

    private fun writeIndex(context: Context, tracks: List<Track>) {
        val index = AtomicFile(File(dir(context), INDEX_NAME))
        val output = index.startWrite()
        try {
            output.write(MujicaApi.tracksToJsonText(tracks).toByteArray(Charsets.UTF_8))
            index.finishWrite(output)
        } catch (e: Exception) {
            index.failWrite(output)
            throw e
        }
    }
}
