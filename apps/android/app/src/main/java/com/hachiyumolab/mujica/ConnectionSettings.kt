package com.hachiyumolab.mujica

import android.content.Context

// 接続先（Mujica の URL）を端末に覚えておく。
object ConnectionSettings {
    private const val PREFS = "mujica"
    private const val KEY_BASE_URL = "baseUrl"

    // 保存してある接続先（無ければ空）
    fun baseUrl(context: Context): String =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_BASE_URL, "") ?: ""

    // 接続先を保存する（前後の空白は取る）
    fun saveBaseUrl(context: Context, baseUrl: String) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_BASE_URL, baseUrl.trim())
            .apply()
    }
    fun deviceMode(context: Context): Boolean =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("device_mode", false)

    fun useDeviceMode(context: Context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean("device_mode", true).apply()
    }
}
