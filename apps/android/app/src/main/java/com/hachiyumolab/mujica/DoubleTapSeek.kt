package com.hachiyumolab.mujica

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationVector1D
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import kotlin.math.PI
import kotlin.math.sin

// 再生画面のダブルタップで、10 秒の送り・戻し

private const val SKIP_MS = 10_000L
private const val SIDE_RATIO = 0.4f // 左右それぞれ、幅のこの割合まで（まん中は、何もしない）
private const val MARK_MS = 700 // 演出の長さ

// 左側は戻し（-1）、右側は送り（1）、まん中は何もしない（0）
internal fun tapSide(x: Float, width: Float): Int = when {
    width <= 0f -> 0
    x <= width * SIDE_RATIO -> -1
    x >= width - width * SIDE_RATIO -> 1
    else -> 0
}

// 送り・戻しの行き先。曲の長さが分からないとき（0 以下）は、上限を付けない
internal fun skipTarget(position: Long, duration: Long, side: Int): Long {
    val target = (position + side * SKIP_MS).coerceAtLeast(0L)
    return if (duration > 0) target.coerceAtMost(duration) else target
}

// 中身の左側・右側を 2 回続けて押すと、10 秒戻す・送る。ボタンやリンクの上では、そちらの操作が働く
@Composable
internal fun SeekTapArea(controller: MediaController, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    var skipped by remember { mutableIntStateOf(0) } // 押した側（0 は、演出を出さない）
    var times by remember { mutableIntStateOf(0) } // 続けて押したときに、演出を出し直す
    var point by remember { mutableStateOf(Offset.Zero) } // 波紋の中心
    val progress = remember { Animatable(0f) }
    LaunchedEffect(times) {
        if (times > 0) {
            progress.snapTo(0f)
            progress.animateTo(1f, tween(MARK_MS, easing = LinearEasing))
            skipped = 0
        }
    }
    Box(
        modifier.pointerInput(controller) {
            detectTapGestures(onDoubleTap = { offset ->
                val side = tapSide(offset.x, size.width.toFloat())
                if (side != 0 && controller.isCommandAvailable(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM)) {
                    controller.seekTo(skipTarget(controller.currentPosition, controller.duration, side))
                    skipped = side
                    point = offset
                    times += 1
                }
            })
        },
        contentAlignment = Alignment.Center,
    ) {
        content()
        if (skipped != 0) SkipEffect(skipped, point, progress, Modifier.matchParentSize())
    }
}

// 光はすぐ出て、終わりに消える
internal fun skipAlpha(progress: Float): Float = when {
    progress < 0.12f -> progress / 0.12f
    progress > 0.7f -> (1f - progress) / 0.3f
    else -> 1f
}.coerceIn(0f, 1f)

@Composable
private fun SkipEffect(side: Int, point: Offset, progress: Animatable<Float, AnimationVector1D>, modifier: Modifier) {
    val color = MaterialTheme.colorScheme.onSurface
    Box(modifier.graphicsLayer { alpha = skipAlpha(progress.value) }) {
        // 押した側の半円と、押した場所から広がる波紋
        Canvas(Modifier.matchParentSize()) {
            val width = size.width * 0.46f
            val left = if (side < 0) -width else size.width - width
            val half = Path().apply { addOval(Rect(left, -size.height * 0.1f, left + width * 2, size.height * 1.1f)) }
            clipPath(half) {
                drawRect(color.copy(alpha = 0.12f))
                val ripple = (progress.value / 0.85f).coerceAtMost(1f)
                drawCircle(color.copy(alpha = 0.16f * (1f - ripple)), radius = (12 + 168 * ripple).dp.toPx(), center = point)
            }
        }
        Column(
            Modifier.align(if (side < 0) Alignment.CenterStart else Alignment.CenterEnd).fillMaxWidth(0.4f),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            // 向きの矢印が、内側から順に光る
            Canvas(Modifier.size(46.dp, 16.dp).graphicsLayer { scaleX = if (side < 0) -1f else 1f }) {
                val arrow = 14.dp.toPx()
                repeat(3) { i ->
                    val wave = ((progress.value * MARK_MS - i * 100) / 450f).coerceIn(0f, 1f)
                    val x = i * (arrow + 2.dp.toPx())
                    val triangle = Path().apply {
                        moveTo(x, 0f)
                        lineTo(x + arrow, size.height / 2)
                        lineTo(x, size.height)
                        close()
                    }
                    drawPath(triangle, color.copy(alpha = 0.25f + 0.75f * sin(wave * PI).toFloat()))
                }
            }
            Text(
                if (side < 0) "−10" else "+10",
                Modifier.padding(top = 8.dp),
                color = color,
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.ExtraBold,
            )
        }
    }
}
