package com.hachiyumolab.mujica

import android.content.Context
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.roundToInt
import kotlin.math.sqrt

// 配信の PCM から代表音量を推定する。小さい部分や無音で補正量を引き上げない。
internal class PlaybackGain {
    private var representativePower = 0.0
    private var gain = 1.0

    fun advance(power: Double, seconds: Double, enabled: Boolean): Double {
        if (!enabled) {
            gain = 1.0
            representativePower = 0.0
            return gain
        }
        if (power >= maxOf(SILENCE_POWER, representativePower * 0.1)) {
            representativePower = if (representativePower == 0.0) power else {
                val weight = 1 - exp(-seconds / 3.0)
                representativePower + (power - representativePower) * weight
            }
        }
        val wanted = if (representativePower > 0) (0.1 / sqrt(representativePower)).coerceAtMost(MAX_GAIN) else 1.0
        // 大きい曲では早めに下げ、小さい曲の持ち上げは緩やかにする。
        val tau = if (wanted < gain) 0.20 else 1.0
        gain += (wanted - gain) * (1 - exp(-seconds / tau))
        return gain
    }

    companion object {
        internal const val PCM_SCALE = 32768.0
        internal const val HEADROOM_AMPLITUDE = 0.8912509381337456 // -1 dB
        private const val MAX_GAIN = 1.9952623149688795 // +6 dB
        private const val SILENCE_POWER = 0.00000063095734448 // -62 dB

        fun peakLimitedGain(gain: Double, peak: Int): Double =
            if (peak == 0) gain else minOf(gain, HEADROOM_AMPLITUDE * PCM_SCALE / peak)
    }
}

@OptIn(UnstableApi::class)
internal class PlaybackPcmProcessor(private val publishMeter: Boolean) : BaseAudioProcessor() {
    private var dynamics = PlaybackGain()
    private var smoothedLevel = 0.0
    private var levelElapsed = 0.0
    private var previousGain = 1.0

    override fun onConfigure(inputAudioFormat: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat =
        if (inputAudioFormat.encoding == C.ENCODING_PCM_16BIT) inputAudioFormat else AudioProcessor.AudioFormat.NOT_SET

    override fun onFlush() {
        dynamics = PlaybackGain()
        smoothedLevel = 0.0
        levelElapsed = 0.0
        previousGain = 1.0
    }

    override fun queueInput(inputBuffer: ByteBuffer) {
        val size = inputBuffer.remaining()
        if (size == 0) return

        // ソースの位置を動かさず、左右を足す前に別々に二乗する。
        val pcm = inputBuffer.duplicate().order(ByteOrder.LITTLE_ENDIAN)
        var power = 0.0
        var peak = 0
        var count = 0
        while (pcm.remaining() >= Short.SIZE_BYTES) {
            val value = pcm.short.toInt()
            power += value.toDouble() * value
            peak = maxOf(peak, abs(value))
            count++
        }
        if (count != 0) power /= count * PlaybackGain.PCM_SCALE * PlaybackGain.PCM_SCALE
        val seconds = count.toDouble() / (inputAudioFormat.sampleRate * inputAudioFormat.channelCount)
        val enabled = PlaybackAudioSettings.normalizationEnabled
        val estimatedGain = dynamics.advance(power, seconds, enabled)
        val gain = if (enabled) PlaybackGain.peakLimitedGain(estimatedGain, peak) else 1.0
        val output = replaceOutputBuffer(size).order(ByteOrder.LITTLE_ENDIAN)
        if (enabled && count != 0) {
            // バッファの途中でゲインを滑らかに変え、上限だけはピークに合わせてすぐ下げる。
            val start = PlaybackGain.peakLimitedGain(previousGain, peak)
            val channels = inputAudioFormat.channelCount
            val frames = maxOf(1, count / channels)
            val delta = (gain - start) / frames
            val source = inputBuffer.duplicate().order(ByteOrder.LITTLE_ENDIAN)
            repeat(count) { sample ->
                val sampleGain = start + delta * ((sample / channels) + 1).coerceAtMost(frames)
                output.putShort((source.short * sampleGain).roundToInt().toShort())
            }
            output.put(source)
            inputBuffer.position(inputBuffer.limit())
        } else {
            output.put(inputBuffer)
        }
        previousGain = gain
        output.flip()

        // 実際に音声へ掛けるゲインを反映し、画面は毎秒最大約25回更新する。
        val level = (sqrt(power) * gain * 4).coerceIn(0.0, 1.0)
        val response = if (level > smoothedLevel) 0.045 else 0.16
        if (!publishMeter) return
        smoothedLevel += (level - smoothedLevel) * (1 - exp(-seconds / response))
        levelElapsed += seconds
        if (levelElapsed >= 0.04) {
            PlaybackAudioSettings.publishLevel(smoothedLevel.toFloat())
            levelElapsed = 0.0
        }
    }
}

@OptIn(UnstableApi::class)
internal class PlaybackRenderers(context: Context, private val publishMeter: Boolean = true) : DefaultRenderersFactory(context) {
    override fun buildAudioSink(
        context: Context,
        enableFloatOutput: Boolean,
        enableAudioTrackPlaybackParams: Boolean,
    ): AudioSink = DefaultAudioSink.Builder(context)
        .setEnableAudioTrackPlaybackParams(enableAudioTrackPlaybackParams)
        // 16 ビット PCM の経路で、メーターとノーマライズを同じ音声に適用する。
        .setAudioProcessors(arrayOf(PlaybackPcmProcessor(publishMeter)))
        .build()
}
