package com.hachiyumolab.mujica

import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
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
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.unit.dp
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import kotlinx.coroutines.delay

// 再生画面のダブルタップで、10 秒の送り・戻し

private const val SKIP_MS = 10_000L
private const val SIDE_RATIO = 0.4f // 左右それぞれ、幅のこの割合まで（まん中は、何もしない）
private const val MARK_MS = 700L // 「+10」を出しておく時間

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
    var skipped by remember { mutableIntStateOf(0) } // 押した側（0 は、印を出さない）
    var times by remember { mutableStateOf(0) } // 続けて押したときに、印を出し直す
    LaunchedEffect(times) {
        if (times > 0) {
            delay(MARK_MS)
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
                    times += 1
                }
            })
        },
        contentAlignment = Alignment.Center,
    ) {
        content()
        if (skipped != 0) {
            Surface(
                Modifier.align(if (skipped < 0) Alignment.CenterStart else Alignment.CenterEnd).padding(horizontal = 16.dp).size(72.dp),
                shape = CircleShape,
                color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.9f),
            ) {
                Box(contentAlignment = Alignment.Center) {
                    Text(if (skipped < 0) "−10" else "+10", style = MaterialTheme.typography.titleLarge)
                }
            }
        }
    }
}
