package com.hachiyumolab.mujica

import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.media3.session.MediaController
import kotlin.math.abs
import kotlin.math.roundToInt

// 左右に払って曲送り（左へ払うと次の曲、右へ払うと前の曲）。再生画面と下の小さなプレーヤーで使う

private const val TRIGGER_DP = 128f // これだけ動かして離したら曲を移る（PWA と同じ）
private const val FOLLOW_DP = 32f // 中身が指に付いて動く幅

// 離した位置で決める。1 は次の曲、-1 は前の曲、0 は何もしない
internal fun swipeStep(dx: Float, trigger: Float): Int = when {
    dx <= -trigger -> 1
    dx >= trigger -> -1
    else -> 0
}

@Composable
internal fun TrackSwipeArea(controller: MediaController?, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    var dx by remember { mutableFloatStateOf(0f) }
    val density = LocalDensity.current
    val trigger = with(density) { TRIGGER_DP.dp.toPx() }
    val follow = with(density) { FOLLOW_DP.dp.toPx() }
    // 移る先が無い向きには、動かさない
    fun allowed(x: Float): Float = when {
        controller == null -> 0f
        x < 0f && !controller.hasNextMediaItem() -> 0f
        x > 0f && !controller.hasPreviousMediaItem() -> 0f
        else -> x.coerceIn(-trigger, trigger)
    }
    Box(
        modifier.pointerInput(controller, trigger) {
            var total = 0f
            detectHorizontalDragGestures(
                onDragStart = { total = 0f },
                onDragEnd = {
                    when (swipeStep(allowed(total), trigger)) {
                        1 -> controller?.seekToNextMediaItem()
                        -1 -> controller?.seekToPreviousMediaItem()
                    }
                    dx = 0f
                },
                onDragCancel = { dx = 0f },
            ) { change, amount ->
                change.consume()
                total += amount
                dx = allowed(total)
            }
        },
    ) {
        Box(Modifier.offset { IntOffset((dx / trigger * follow).roundToInt(), 0) }) { content() }
        if (dx != 0f) {
            val ratio = abs(dx) / trigger
            Icon(
                if (dx < 0f) MujicaIcons.Next else MujicaIcons.Previous,
                null,
                Modifier
                    .align(if (dx < 0f) Alignment.CenterEnd else Alignment.CenterStart)
                    .padding(horizontal = 12.dp)
                    .size(40.dp)
                    .graphicsLayer { alpha = ratio },
                tint = if (ratio >= 1f) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}
