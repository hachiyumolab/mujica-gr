package com.hachiyumolab.mujica

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch

// 再生画面は、下から出るシート。指に付いて下がり、離したところで閉じるか戻るかを決める（数値は PWA と同じ）

private const val CLOSE_RATIO = 0.25f // 画面の高さのこの割合より下げて離したら閉じる
private const val FLICK_DP_PER_SEC = 600f // 下向きにこれより速く払って離したら、短くても閉じる
private const val OPEN_MS = 340
private const val SETTLE_MS = 280
private val EASE = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)

internal fun shouldCloseSheet(ratio: Float, velocity: Float, flick: Float): Boolean =
    ratio > 0f && (ratio > CLOSE_RATIO || velocity > flick)

// behind は後ろの画面。シートを下げた分だけ濃くなる。sheet には、指で下げる操作を受ける Modifier を渡す
@Composable
internal fun PlayerSheet(
    open: Boolean,
    onClose: () -> Unit,
    behind: @Composable () -> Unit,
    sheet: @Composable (Modifier) -> Unit,
) {
    // 0 は開ききった状態、1 は下まで下げた状態
    val closed = remember { Animatable(if (open) 0f else 1f) }
    LaunchedEffect(open) {
        closed.animateTo(if (open) 0f else 1f, tween(if (open) OPEN_MS else SETTLE_MS, easing = EASE))
    }
    val showBehind by remember(open) { derivedStateOf { !open || closed.value > 0f } }
    val showSheet by remember(open) { derivedStateOf { open || closed.value < 1f } }
    val scope = rememberCoroutineScope()
    val close by rememberUpdatedState(onClose)
    val flick = with(LocalDensity.current) { FLICK_DP_PER_SEC.dp.toPx() }
    val background = MaterialTheme.colorScheme.background

    BoxWithConstraints(Modifier.fillMaxSize()) {
        val height = constraints.maxHeight.toFloat().coerceAtLeast(1f)
        fun drag(dy: Float) {
            scope.launch(start = CoroutineStart.UNDISPATCHED) { closed.snapTo((closed.value + dy / height).coerceIn(0f, 1f)) }
        }
        fun settle(velocity: Float) {
            if (shouldCloseSheet(closed.value, velocity, flick)) close()
            else scope.launch { closed.animateTo(0f, tween(SETTLE_MS, easing = EASE)) }
        }
        // スクロールできる中身の上では、スクロールしきったあとの下向きの動きで、シートを下げる
        val nested = remember(height, flick) {
            object : NestedScrollConnection {
                override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                    if (source != NestedScrollSource.Drag || available.y >= 0f || closed.value <= 0f) return Offset.Zero
                    drag(available.y)
                    return Offset(0f, available.y)
                }

                override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
                    if (source != NestedScrollSource.Drag || available.y <= 0f) return Offset.Zero
                    drag(available.y)
                    return Offset(0f, available.y)
                }

                override suspend fun onPreFling(available: Velocity): Velocity {
                    if (closed.value <= 0f) return Velocity.Zero
                    settle(available.y)
                    return available
                }
            }
        }
        val draggable = rememberDraggableState { drag(it) }
        val dragModifier = Modifier
            .nestedScroll(nested)
            .draggable(draggable, Orientation.Vertical, onDragStopped = { settle(it) })

        if (showBehind) {
            Box(Modifier.fillMaxSize().graphicsLayer { alpha = closed.value }) { behind() }
        }
        if (showSheet) {
            Box(
                Modifier
                    .fillMaxSize()
                    .graphicsLayer {
                        translationY = closed.value * height
                        clip = closed.value > 0f
                        shape = RoundedCornerShape(topStart = 22.dp, topEnd = 22.dp)
                    }
                    // 開ききっているときは透かして、後ろの演出を見せる。下げ始めたら、すぐ塗りつぶす
                    .drawBehind { drawRect(background, alpha = (closed.value * 8f).coerceAtMost(1f)) },
            ) { sheet(dragModifier) }
        }
    }
}
