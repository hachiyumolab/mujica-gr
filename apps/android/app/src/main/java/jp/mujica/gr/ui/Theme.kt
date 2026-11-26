package jp.mujica.gr.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

// デザイントークン（docs/design.md と同じ値）を、Material の色の役割に当てる。
// 色の値はここにだけ書き、画面は MaterialTheme.colorScheme の役割で使う（生の色を画面に書かない）。
// ライトの主役（primary）は、ボタンの白い文字が読めるよう、少し濃い青（design.md の --link と同じ値）にする。

private val LightColors = lightColorScheme(
    primary = Color(0xFF2881E2), // --link（ライト）
    onPrimary = Color(0xFFFFFFFF), // --text-on-accent
    primaryContainer = Color(0xFFE3EFFB), // --accent-soft を地に重ねた色
    onPrimaryContainer = Color(0xFF1C70CA), // --accent-active
    secondary = Color(0xFFA154E8), // --brand-purple
    onSecondary = Color(0xFFFFFFFF),
    tertiary = Color(0xFFE8549C), // --brand-pink
    onTertiary = Color(0xFFFFFFFF),
    background = Color(0xFFFCFBFE), // --bg
    onBackground = Color(0xFF1D1A26), // --text
    surface = Color(0xFFFCFBFE), // --bg
    onSurface = Color(0xFF1D1A26), // --text
    surfaceVariant = Color(0xFFECE8F5), // --field
    onSurfaceVariant = Color(0xFF6C667C), // --text-muted
    outline = Color(0xFF9B95AA), // --text-faint
    outlineVariant = Color(0xFFE4DFEF), // --border
    error = Color(0xFFD83A3F), // --danger
    onError = Color(0xFFFFFFFF),
    surfaceContainerLowest = Color(0xFFFFFFFF), // --surface-raised
    surfaceContainerLow = Color(0xFFF8F6FC),
    surfaceContainer = Color(0xFFF5F3FB), // --surface
    surfaceContainerHigh = Color(0xFFF0EDF8),
    surfaceContainerHighest = Color(0xFFECE8F5), // --field
)

private val DarkColors = darkColorScheme(
    primary = Color(0xFF54A1E8), // --accent
    onPrimary = Color(0xFF0E2236), // 明るい青の上は、白より濃い紺のほうが読みやすい
    primaryContainer = Color(0xFF1E3550), // --accent-soft を地に重ねた色
    onPrimaryContainer = Color(0xFFA1C8F2), // --accent-active（ダーク）
    secondary = Color(0xFFA154E8),
    onSecondary = Color(0xFFFFFFFF),
    tertiary = Color(0xFFE8549C),
    onTertiary = Color(0xFFFFFFFF),
    background = Color(0xFF14101F), // --bg
    onBackground = Color(0xFFECE8F6), // --text
    surface = Color(0xFF14101F), // --bg
    onSurface = Color(0xFFECE8F6), // --text
    surfaceVariant = Color(0xFF282340), // --field
    onSurfaceVariant = Color(0xFFA49DBB), // --text-muted
    outline = Color(0xFF6C6584), // --text-faint
    outlineVariant = Color(0xFF332C4A), // --border
    error = Color(0xFFFF6469), // --danger
    onError = Color(0xFF14101F),
    surfaceContainerLowest = Color(0xFF0F0C18),
    surfaceContainerLow = Color(0xFF18142A),
    surfaceContainer = Color(0xFF1C1830), // --surface
    surfaceContainerHigh = Color(0xFF241F3A), // --surface-raised
    surfaceContainerHighest = Color(0xFF282340), // --field
)

// アプリの見た目。OS のライト／ダークに合わせる
@Composable
fun MujicaTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = if (isSystemInDarkTheme()) DarkColors else LightColors, content = content)
}
