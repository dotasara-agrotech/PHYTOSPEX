package com.dotasara.phytospex.data.sync

import com.dotasara.phytospex.data.local.ResultDao
import com.dotasara.phytospex.data.local.ResultEntity
import com.dotasara.phytospex.domain.model.Crop
import com.dotasara.phytospex.domain.model.SoilResult
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The outbox stands between a farmer's scan and permanent loss, so its decisions
 * are tested directly: what gets marked done, what gets retried, and — the rule
 * that matters most — that nothing is ever thrown away.
 *
 * Before F21 this path was `runCatching { post(result) }` inside a fire-and-forget
 * coroutine: a scan taken out of signal vanished with no record anywhere. Each
 * test below is a case that used to lose data.
 */
class ScanOutboxTest {

    private val json = Json { ignoreUnknownKeys = true }
    private val dao = mockk<ResultDao>(relaxed = true)
    private val portal = mockk<PortalSyncClient>()
    private val outbox = ScanOutbox(dao, portal, json)

    private fun sample(id: String) = SoilResult(
        id = id,
        createdAtMs = 1_000L,
        score = 60,
        headline = "Reasonable soil",
        parameters = emptyList(),
        recommendations = emptyList(),
        spectrum = null,
        crop = Crop.Wheat,
        deviceSerial = "PHX-TEST",
    )

    private fun entity(id: String, storedJson: String? = null): ResultEntity {
        val r = sample(id)
        return ResultEntity(
            id = id,
            createdAtMs = r.createdAtMs,
            score = r.score,
            headline = r.headline,
            crop = r.crop.name,
            deviceSerial = r.deviceSerial,
            json = storedJson ?: json.encodeToString(SoilResult.serializer(), r),
        )
    }

    /** A row the portal accepts is stamped synced, so it is never re-sent. */
    @Test
    fun `successful upload marks the row synced`() = runTest {
        coEvery { portal.enabled } returns true
        coEvery { dao.pendingForSync(any()) } returns listOf(entity("a"))
        coEvery { dao.pendingCount() } returns 0
        coEvery { portal.upload(any()) } returns SyncOutcome.Success

        val outcome = outbox.drain(now = { 42L })

        assertEquals(DrainOutcome.Done, outcome)
        coVerify(exactly = 1) { dao.markSynced("a", 42L) }
    }

    /**
     * No signal is the normal field condition, not an error: the row stays
     * pending, the reason is recorded, and the caller is told to come back.
     * This is precisely the case the old client silently dropped.
     */
    @Test
    fun `network failure retries and keeps the scan pending`() = runTest {
        coEvery { portal.enabled } returns true
        coEvery { dao.pendingForSync(any()) } returns listOf(entity("a"))
        coEvery { portal.upload(any()) } returns SyncOutcome.Retryable("no network")

        val outcome = outbox.drain()

        assertEquals(DrainOutcome.RetryLater, outcome)
        coVerify(exactly = 0) { dao.markSynced(any(), any()) }
        coVerify { dao.recordSyncFailure("a", "no network") }
        coVerify(exactly = 0) { dao.delete(any()) }
    }

    /**
     * A payload the portal will never accept stops being retried — but is not
     * deleted. `recordPermanentFailure`, not `recordSyncFailure`: the second one
     * leaves the row pending, which is what wedged the queue.
     */
    @Test
    fun `permanent rejection stops retrying without discarding the scan`() = runTest {
        coEvery { portal.enabled } returns true
        coEvery { dao.pendingForSync(any()) } returns listOf(entity("a"))
        coEvery { dao.pendingCount() } returns 0
        coEvery { portal.upload(any()) } returns SyncOutcome.Permanent("rejected (400)")

        val outcome = outbox.drain(now = { 9L })

        assertEquals(DrainOutcome.Done, outcome)
        coVerify { dao.recordPermanentFailure("a", "rejected (400)", 9L) }
        coVerify(exactly = 0) { dao.recordSyncFailure("a", any()) }
        coVerify(exactly = 0) { dao.delete(any()) }
    }

    /** One unreadable row must not wedge the backlog behind it. */
    @Test
    fun `an unreadable row is skipped and the rest of the batch still uploads`() = runTest {
        coEvery { portal.enabled } returns true
        coEvery { dao.pendingForSync(any()) } returns listOf(
            entity("bad", storedJson = "{ not json"),
            entity("good"),
        )
        coEvery { dao.pendingCount() } returns 0
        coEvery { portal.upload(any()) } returns SyncOutcome.Success

        outbox.drain(now = { 7L })

        coVerify { dao.recordPermanentFailure("bad", ScanOutbox.UNREADABLE, 7L) }
        coVerify { dao.markSynced("good", 7L) }
        coVerify(exactly = 0) { dao.delete(any()) }
    }

    /**
     * A backlog bigger than one batch keeps the worker coming back rather than
     * declaring success with scans still queued.
     */
    @Test
    fun `a full batch with more waiting asks to run again`() = runTest {
        coEvery { portal.enabled } returns true
        coEvery { dao.pendingForSync(any()) } returns listOf(entity("a"))
        coEvery { dao.pendingCount() } returns 5
        coEvery { portal.upload(any()) } returns SyncOutcome.Success

        assertEquals(DrainOutcome.RetryLater, outbox.drain())
    }

    /**
     * The first network failure ends the pass: the second scan is not attempted,
     * because the tower that just refused one upload will refuse the next.
     */
    @Test
    fun `a failure stops the pass instead of hammering a dead network`() = runTest {
        coEvery { portal.enabled } returns true
        coEvery { dao.pendingForSync(any()) } returns listOf(entity("a"), entity("b"))
        coEvery { portal.upload(any()) } returns SyncOutcome.Retryable("timeout")

        outbox.drain()

        coVerify(exactly = 1) { portal.upload(any()) }
        coVerify(exactly = 0) { dao.recordSyncFailure("b", any()) }
    }

    /** With no portal configured there is nothing to do — and nothing to retry forever. */
    @Test
    fun `no portal configured completes without touching the outbox`() = runTest {
        coEvery { portal.enabled } returns false

        assertEquals(DrainOutcome.Done, outbox.drain())
        coVerify(exactly = 0) { dao.pendingForSync(any()) }
    }

    /** An empty outbox is a no-op success, not a retry loop. */
    @Test
    fun `an empty outbox completes`() = runTest {
        coEvery { portal.enabled } returns true
        coEvery { dao.pendingForSync(any()) } returns emptyList()

        assertEquals(DrainOutcome.Done, outbox.drain())
        coVerify(exactly = 0) { dao.pendingCount() }
    }
}
