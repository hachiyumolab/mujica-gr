package com.hachiyumolab.mujica

import android.database.sqlite.SQLiteException
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import java.text.Collator
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

private enum class HistoryPeriod(val label: String) {
    MONTH("今月"), YEAR("今年"), ALL("すべて"),
}
private enum class HistoryGroup(val label: String) {
    TRACK("曲"), ARTIST("アーティスト"), ALBUM("アルバム"),
}

private data class HistorySnapshot(
    val scope: String,
    val entries: List<PlaybackHistoryEntry> = emptyList(),
    val loading: Boolean = true,
    val failed: Boolean = false,
)

@Composable
private fun rememberHistory(scope: String): HistorySnapshot {
    val context = LocalContext.current
    val revision by PlaybackHistory.revision.collectAsState()
    val snapshot by produceState(HistorySnapshot(scope), context, scope, revision) {
        try {
            value = HistorySnapshot(scope, PlaybackHistory.read(context, scope), loading = false)
        } catch (_: SQLiteException) {
            value = HistorySnapshot(scope, loading = false, failed = true)
        }
    }
    return snapshot.takeIf { it.scope == scope } ?: HistorySnapshot(scope)
}

@Composable
internal fun rememberRecentTracks(scope: String): List<PlaybackHistoryEntry> {
    val entries = rememberHistory(scope).entries
    return remember(entries) { entries.distinctBy { it.trackKey }.take(20) }
}

@Composable
internal fun ListeningReflection(
    baseUrl: String,
    modifier: Modifier = Modifier,
    onPlay: (PlaybackHistoryEntry) -> Unit,
) {
    val history = rememberHistory(baseUrl)
    var period by rememberSaveable { mutableStateOf(HistoryPeriod.MONTH) }
    var kind by rememberSaveable { mutableStateOf(HistoryGroup.TRACK) }
    val today = LocalDate.now()
    val rankings = remember(history.entries, period, kind, today) { rankHistory(history.entries, period, kind, today) }
    val rediscover = remember(history.entries, today) { rediscoverHistory(history.entries, today) }

    LazyColumn(modifier = modifier) {
        item {
            Text("再生ランキング", style = MaterialTheme.typography.titleMedium)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                HistoryPeriod.entries.forEach { option ->
                    FilterChip(selected = period == option, onClick = { period = option }, label = { Text(option.label) })
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                HistoryGroup.entries.forEach { option ->
                    FilterChip(selected = kind == option, onClick = { kind = option }, label = { Text(option.label) })
                }
            }
        }
        if (rankings.isEmpty()) item {
            Text(when {
                history.failed -> "再生履歴を読み込めませんでした"
                history.loading -> "読み込み中…"
                else -> "この期間の再生履歴はありません"
            })
        }
        items(rankings.take(30)) { ranking ->
            val entry = ranking.entry
            val label = when (kind) {
                HistoryGroup.TRACK -> entry.title
                HistoryGroup.ARTIST -> entry.artist.ifBlank { "アーティスト不明" }
                HistoryGroup.ALBUM -> entry.album.ifBlank { "アルバムなし" }
            }
            val detail = when (kind) {
                HistoryGroup.TRACK -> entry.artist
                HistoryGroup.ARTIST -> ""
                HistoryGroup.ALBUM -> entry.albumArtist.ifBlank { entry.artist }
            }
            ReflectionRow(label, detail, ranking.count, if (kind == HistoryGroup.TRACK) ({ onPlay(entry) }) else null)
        }
        if (rediscover.isNotEmpty()) {
            item { Text("もう一度聴く", modifier = Modifier.padding(top = 16.dp), style = MaterialTheme.typography.titleMedium) }
            items(rediscover.take(20)) { ranking ->
                ReflectionRow(ranking.entry.title, ranking.entry.artist, ranking.count) { onPlay(ranking.entry) }
            }
        }
    }
}

@Composable
private fun ReflectionRow(label: String, detail: String, count: Int, onPlay: (() -> Unit)?) {
    val action = if (onPlay == null) Modifier else Modifier.clickable(onClick = onPlay)
    Row(
        modifier = Modifier.fillMaxWidth().then(action).padding(vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(label, style = MaterialTheme.typography.bodyLarge)
            if (detail.isNotBlank()) Text(detail, style = MaterialTheme.typography.bodySmall)
        }
        Text("$count 回", style = MaterialTheme.typography.bodySmall)
    }
}

private data class HistoryRanking(val entry: PlaybackHistoryEntry, val count: Int)

private fun rankHistory(
    entries: List<PlaybackHistoryEntry>,
    period: HistoryPeriod,
    kind: HistoryGroup,
    today: LocalDate,
): List<HistoryRanking> {
    val zone = ZoneId.systemDefault()
    val start = when (period) {
        HistoryPeriod.MONTH -> today.withDayOfMonth(1)
        HistoryPeriod.YEAR -> today.withDayOfYear(1)
        HistoryPeriod.ALL -> null
    }
    val end = when (period) {
        HistoryPeriod.MONTH -> start?.plusMonths(1)
        HistoryPeriod.YEAR -> start?.plusYears(1)
        HistoryPeriod.ALL -> null
    }
    val from = start?.atStartOfDay(zone)?.toInstant()?.toEpochMilli() ?: Long.MIN_VALUE
    val until = end?.atStartOfDay(zone)?.toInstant()?.toEpochMilli() ?: Long.MAX_VALUE
    val collator = Collator.getInstance()
    return entries.asSequence()
        .filter { it.counted && it.startedAt >= from && it.startedAt < until }
        .groupBy {
            when (kind) {
                HistoryGroup.TRACK -> it.trackKey to ""
                HistoryGroup.ARTIST -> it.artist to ""
                HistoryGroup.ALBUM -> it.albumArtist.ifBlank { it.artist } to it.album
            }
        }
        .values.map { HistoryRanking(it.first(), it.size) }
        .sortedWith { a, b ->
            val byCount = b.count.compareTo(a.count)
            if (byCount != 0) byCount else {
                fun label(row: HistoryRanking) = when (kind) {
                    HistoryGroup.TRACK -> row.entry.title
                    HistoryGroup.ARTIST -> row.entry.artist
                    HistoryGroup.ALBUM -> row.entry.album
                }
                collator.compare(label(a), label(b))
            }
        }
}

private fun rediscoverHistory(entries: List<PlaybackHistoryEntry>, today: LocalDate): List<HistoryRanking> {
    val cutoff = today.minusDays(30).atStartOfDay(ZoneId.systemDefault()).toInstant()
    return entries.groupBy { it.trackKey }.values.mapNotNull { listens ->
        val latest = listens.first()
        val count = listens.count { it.counted }
        if (count >= 2 && Instant.ofEpochMilli(latest.startedAt) <= cutoff) HistoryRanking(latest, count) else null
    }.sortedWith(compareByDescending<HistoryRanking> { it.count }.thenBy { it.entry.startedAt })
}
