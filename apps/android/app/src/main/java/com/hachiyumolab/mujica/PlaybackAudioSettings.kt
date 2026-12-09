package com.hachiyumolab.mujica

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

internal object PlaybackAudioSettings {
    private const val STORE = "playback_audio"
    private const val NORMALIZE = "normalize"
    private const val CROSSFADE = "crossfade"

    private val measuredLevel = MutableStateFlow(0f)
    val level: StateFlow<Float> = measuredLevel.asStateFlow()
    private val crossfadeSetting = MutableStateFlow(false)
    internal val crossfadeEnabled: StateFlow<Boolean> = crossfadeSetting.asStateFlow()

    @Volatile
    internal var normalizationEnabled = false
        private set

    private var playing = false

    fun normalize(context: Context): Boolean = context
        .getSharedPreferences(STORE, Context.MODE_PRIVATE)
        .getBoolean(NORMALIZE, false)

    fun setNormalize(context: Context, enabled: Boolean) {
        normalizationEnabled = enabled
        context.getSharedPreferences(STORE, Context.MODE_PRIVATE).edit()
            .putBoolean(NORMALIZE, enabled)
            .apply()
    }

    fun crossfade(context: Context): Boolean = context
        .getSharedPreferences(STORE, Context.MODE_PRIVATE)
        .getBoolean(CROSSFADE, false)

    fun setCrossfade(context: Context, enabled: Boolean) {
        crossfadeSetting.value = enabled
        context.getSharedPreferences(STORE, Context.MODE_PRIVATE).edit()
            .putBoolean(CROSSFADE, enabled)
            .apply()
    }

    internal fun load(context: Context) {
        normalizationEnabled = normalize(context)
        crossfadeSetting.value = crossfade(context)
    }

    @Synchronized
    internal fun updatePlaying(value: Boolean) {
        playing = value
        if (!value) measuredLevel.value = 0f
    }

    @Synchronized
    internal fun publishLevel(value: Float) {
        measuredLevel.value = if (playing) value else 0f
    }
}
