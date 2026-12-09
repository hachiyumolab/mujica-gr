package com.hachiyumolab.mujica

import android.animation.ValueAnimator
import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.dp
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.sin

// スキンの色で、再生音の強さに合わせて光と輪を描く。描画はタップを受け取らない。
@Composable
internal fun PlaybackPulse(enabled: Boolean, strength: Float, modifier: Modifier = Modifier) {
    if (!enabled || strength <= 0f) return
    val level = PlaybackAudioSettings.level.collectAsState()
    val colors = LocalSkinEffects.current
    val palette = listOf(colors.primary, colors.secondary, colors.accent)
    Canvas(modifier) {
        val energy = (level.value * 2.6f).coerceIn(0f, 1f)
        if (energy <= 0.005f || !ValueAnimator.areAnimatorsEnabled() || size.minDimension <= 0f) return@Canvas
        val scale = strength.coerceIn(0f, 1f)
        val origin = Offset(size.width * 0.5f, size.height * 0.29f)
        val radius = min(size.width, size.height) * (0.28f + energy * 0.16f)
        val glow = (0.09f + energy * 0.17f) * scale
        drawCircle(
            brush = Brush.radialGradient(
                listOf(palette[0].copy(alpha = glow), palette[1].copy(alpha = glow * 0.48f), palette[2].copy(alpha = 0f)),
                center = origin,
                radius = radius * 2,
            ),
            radius = radius * 2,
            center = origin,
        )
        repeat(3) { ring ->
            val path = Path()
            val band = radius * (0.72f + ring * 0.13f)
            for (point in 0 until 96) {
                val angle = point * (2 * PI / 96)
                val ripple = 1f + sin(angle * (5 + ring) + energy * 4 + ring).toFloat() * energy * scale * 0.13f
                val x = origin.x + cos(angle).toFloat() * band * ripple
                val y = origin.y + sin(angle).toFloat() * band * ripple
                if (point == 0) path.moveTo(x, y) else path.lineTo(x, y)
            }
            path.close()
            drawPath(path, palette[ring].copy(alpha = energy * scale * 0.42f), style = Stroke((1f + ring * 0.3f).dp.toPx()))
        }
    }
}
