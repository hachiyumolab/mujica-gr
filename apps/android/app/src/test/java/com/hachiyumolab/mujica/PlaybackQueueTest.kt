package com.hachiyumolab.mujica

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PlaybackQueueTest {
    private fun track(id: String, missing: Boolean = false, duration: Long = 120_000L) =
        Track(id, id, null, null, duration, false, missing)

    @Test
    fun selectedOccurrenceKeepsItsPlaceAfterMissingTracksAreFiltered() {
        val song = track("song")
        val tracks = listOf(song, track("missing", missing = true), song)
        assertEquals(PlaybackRequest(listOf(song, song), 1), PlaybackRequest.from(tracks, 2, emptySet()))
        assertNull(PlaybackRequest.from(tracks, 1, emptySet()))
    }

    @Test
    fun missingSourceCanPlayFromAnOfflineCopy() {
        val song = track("saved", missing = true)
        assertEquals(PlaybackRequest(listOf(song), 0), PlaybackRequest.from(listOf(song), 0, setOf(song.id)))
    }

    @Test
    fun restoreKeepsOrderAndClampsPositionWhenDurationHasChanged() {
        val first = track("a")
        val second = track("b", duration = 32_000)
        val saved = ResumeQueue(listOf(second.id, first.id, second.id), 2, 45_000)
        assertEquals(saved, ResumeQueue.decode(saved.encode()))
        assertEquals(RestoredPlayback(listOf(second, first, second), 32_000), saved.resolve(mapOf("a" to first, "b" to second)))
        assertNull(saved.resolve(mapOf("b" to second)))
    }

    @Test
    fun invalidSnapshotCannotReplaceTheQueue() {
        assertNull(ResumeQueue.decode("""{"ids":["song"],"index":1,"position":0}"""))
        assertNull(ResumeQueue.decode("""{"ids":[null],"index":0,"position":0}"""))
        assertNull(ResumeQueue.decode("中断された書き込み"))
    }
}
