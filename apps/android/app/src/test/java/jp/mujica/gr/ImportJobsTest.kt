package jp.mujica.gr

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// フォルダの取り込み（取り込みジョブ）の表示と操作の決まりごとのテスト（実行: ./gradlew testDebugUnitTest）
class ImportJobsTest {

    @Test
    fun statusLabelsAreJapaneseAndUnknownStatusesAreShownAsTheyAre() {
        assertEquals("取り込み中", ImportJobs.statusLabel("running"))
        assertEquals("完了", ImportJobs.statusLabel("completed"))
        assertEquals("something-new", ImportJobs.statusLabel("something-new"))
    }

    @Test
    fun onlyQueuedRunningAndCancellingJobsAreActive() {
        assertTrue(ImportJobs.isActive("queued"))
        assertTrue(ImportJobs.isActive("running"))
        assertTrue(ImportJobs.isActive("cancelling"))
        assertFalse(ImportJobs.isActive("completed"))
        assertFalse(ImportJobs.isActive("interrupted"))
    }

    @Test
    fun cancelAndResumeFollowTheServerRules() {
        // 動いているものは停止できる。終わったものや中断・停止・失敗のものは再開できる
        assertTrue(ImportJobs.canCancel("running"))
        assertFalse(ImportJobs.canCancel("completed"))
        assertTrue(ImportJobs.canResume("interrupted"))
        assertTrue(ImportJobs.canResume("failed"))
        assertFalse(ImportJobs.canResume("running"))
    }

    @Test
    fun progressTextShowsProcessedTotalImportedAndFailed() {
        assertEquals("12 / 40 件（取り込み 10、失敗 2）", ImportJobs.progressText(total = 40, processed = 12, imported = 10, failed = 2))
    }

    @Test
    fun onlyTheThreeKnownActionsAreAllowed() {
        assertEquals(setOf("cancel", "resume", "retry-failures"), ImportJobs.actions)
    }

    @Test
    fun parseImportJobReadsTheServerFieldsAndNullError() {
        val job = MujicaApi.parseImportJob(
            JSONObject(
                """{"id":"j1","source_path":"","status":"running","total":40,"processed":12,"imported":10,"failed":2,"error":null,"created_at":"x","updated_at":"y","failures":[],"failures_truncated":false}""",
            ),
        )
        assertEquals("j1", job.id)
        assertEquals("", job.sourcePath)
        assertEquals("running", job.status)
        assertEquals(40, job.total)
        assertEquals(12, job.processed)
        assertEquals(10, job.imported)
        assertEquals(2, job.failed)
        assertNull(job.error)
    }

    @Test
    fun parseImportJobsKeepsTheListOrder() {
        val jobs = MujicaApi.parseImportJobs(
            """[{"id":"new","source_path":"A","status":"queued"},{"id":"old","source_path":"B","status":"completed"}]""",
        )
        assertEquals(listOf("new", "old"), jobs.map { it.id })
    }

    @Test
    fun failuresCanBeRetriedOnlyWhenTheJobIsNotActive() {
        assertTrue(ImportJobs.canRetryFailures("completed", failed = 2))
        assertFalse(ImportJobs.canRetryFailures("running", failed = 2))
        assertFalse(ImportJobs.canRetryFailures("completed", failed = 0))
    }

    @Test
    fun progressRatioIsOneWhenCompletedAndZeroWhileCounting() {
        assertEquals(1f, ImportJobs.progressRatio("completed", total = 0, processed = 0), 0f)
        assertEquals(0f, ImportJobs.progressRatio("running", total = 0, processed = 0), 0f)
        assertEquals(0.25f, ImportJobs.progressRatio("running", total = 40, processed = 10), 0.0001f)
        assertEquals(1f, ImportJobs.progressRatio("running", total = 10, processed = 12), 0f)
    }
}
