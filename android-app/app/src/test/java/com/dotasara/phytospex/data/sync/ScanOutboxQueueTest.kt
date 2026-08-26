package com.dotasara.phytospex.data.sync

import com.dotasara.phytospex.data.local.ResultDao
import com.dotasara.phytospex.data.local.ResultEntity
import com.dotasara.phytospex.domain.model.Crop
import com.dotasara.phytospex.domain.model.SoilResult
import io.mockk.coEvery
import io.mockk.mockk
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The outbox against a DAO that behaves like the real one.
 *
 * [ScanOutboxTest] mocks the DAO, which is right for asserting *which call* a
 * given outcome makes — but a mock answers `pendingCount()` with whatever the
 * test says, so it cannot see the queue itself misbehaving. It did not: a
 * permanently-rejected row was recorded with `recordSyncFailure`, which leaves
 * `syncedAt` NULL, so under the real query the row stayed pending for ever. The
 * mocked test passed because it stubbed `pendingCount()` to 0 — a test that
 * asserted the fix it was written to prove, and got the answer from its own
 * stub.
 *
 * This fake implements the two predicates that actually matter — what
 * `pendingForSync` selects and what `pendingCount` counts — so those regressions
 * fail here instead of on a farmer's phone.
 */
class ScanOutboxQueueTest {

    private val json = Json { ignoreUnknownKeys = true }

    /** A ResultDao with the outbox semantics of the real SQL, and nothing else. */
    private class FakeDao : ResultDao {
        val rows = linkedMapOf<String, ResultEntity>()

        override suspend fun pendingForSync(limit: Int): List<ResultEntity> =
            rows.values.filter { it.syncedAt == null && it.syncFailedAt == null }
                .sortedBy { it.createdAtMs }
                .take(limit)

        override suspend fun pendingCount(): Int =
            rows.values.count { it.syncedAt == null && it.syncFailedAt == null }

        override suspend fun markSynced(id: String, at: Long) {
            rows[id]?.let { rows[id] = it.copy(syncedAt = at, lastSyncError = null, syncFailedAt = null) }
        }

        override suspend fun recordSyncFailure(id: String, error: String) {
            rows[id]?.let { rows[id] = it.copy(syncAttempts = it.syncAttempts + 1, lastSyncError = error) }
        }

        override suspend fun recordPermanentFailure(id: String, error: String, at: Long) {
            rows[id]?.let {
                rows[id] = it.copy(syncAttempts = it.syncAttempts + 1, lastSyncError = error, syncFailedAt = at)
            }
        }

        override suspend fun reopenFailedForSync(): Int {
            val hit = rows.values.filter { it.syncedAt == null && it.syncFailedAt != null }
            hit.forEach { rows[it.id] = it.copy(syncFailedAt = null) }
            return hit.size
        }

        // Not part of the outbox contract.
        override suspend fun upsert(entity: ResultEntity) { rows[entity.id] = entity }
        override fun observeAll(): Flow<List<ResultEntity>> = flowOf(rows.values.toList())
        override suspend fun getById(id: String): ResultEntity? = rows[id]
        override suspend fun latest(): ResultEntity? = rows.values.maxByOrNull { it.createdAtMs }
        override suspend fun delete(id: String) { rows.remove(id) }
        override fun observePendingCount(): Flow<Int> = flowOf(rows.values.count { it.syncedAt == null && it.syncFailedAt == null })
        override fun observeFailedCount(): Flow<Int> = flowOf(rows.values.count { it.syncedAt == null && it.syncFailedAt != null })
    }

    private fun entity(id: String, at: Long, storedJson: String? = null): ResultEntity {
        val r = SoilResult(
            id = id, createdAtMs = at, score = 60, headline = "Reasonable soil",
            parameters = emptyList(), recommendations = emptyList(), spectrum = null,
            crop = Crop.Wheat, deviceSerial = "PHX-TEST",
        )
        return ResultEntity(
            id = id, createdAtMs = at, score = r.score, headline = r.headline,
            crop = r.crop.name, deviceSerial = r.deviceSerial,
            json = storedJson ?: json.encodeToString(SoilResult.serializer(), r),
        )
    }

    private fun outbox(dao: ResultDao, portal: PortalSyncClient) = ScanOutbox(dao, portal, json)

    /**
     * The regression this file exists for. A batch is the OLDEST unsent rows, so
     * rejected ones sitting at the head used to fill it on every pass and the
     * scan taken afterwards was never even attempted — silent loss, which is the
     * one thing F21 is for.
     */
    @Test
    fun `a rejected scan does not hide the scans behind it`() = runTest {
        val dao = FakeDao()
        repeat(ScanOutbox.BATCH) { i -> dao.upsert(entity("old-$i", at = i.toLong())) }
        dao.upsert(entity("fresh", at = 9_999L))

        val portal = mockk<PortalSyncClient>()
        coEvery { portal.enabled } returns true
        coEvery { portal.upload(any()) } answers {
            if (firstArg<SoilResult>().id == "fresh") SyncOutcome.Success
            else SyncOutcome.Permanent("rejected (400)")
        }

        // First pass clears the batch of doomed rows; second reaches the new scan.
        assertEquals(DrainOutcome.RetryLater, outbox(dao, portal).drain(now = { 1L }))
        assertEquals(DrainOutcome.Done, outbox(dao, portal).drain(now = { 2L }))

        assertEquals(2L, dao.rows["fresh"]!!.syncedAt)
        assertEquals(0, dao.pendingCount())
        // Nothing was thrown away to achieve that.
        assertEquals(ScanOutbox.BATCH + 1, dao.rows.size)
        assertTrue(dao.rows.values.count { it.syncFailedAt != null } == ScanOutbox.BATCH)
    }

    /**
     * With nothing left that can be sent, the worker is told Done. Reporting
     * RetryLater here is what made WorkManager back off and come back for ever
     * on a phone that had no work to do.
     */
    @Test
    fun `an outbox of only rejected scans stops asking to be retried`() = runTest {
        val dao = FakeDao()
        dao.upsert(entity("a", at = 1L))
        dao.upsert(entity("bad", at = 2L, storedJson = "{ not json"))

        val portal = mockk<PortalSyncClient>()
        coEvery { portal.enabled } returns true
        coEvery { portal.upload(any()) } returns SyncOutcome.Permanent("rejected (422)")

        assertEquals(DrainOutcome.Done, outbox(dao, portal).drain(now = { 5L }))
        assertEquals(DrainOutcome.Done, outbox(dao, portal).drain(now = { 6L }))
        assertEquals(0, dao.pendingCount())
        assertEquals(ScanOutbox.UNREADABLE, dao.rows["bad"]!!.lastSyncError)
    }

    /**
     * "Try now" is the farmer's way back in. A rejection is permanent for the
     * payload as the portal saw it, not for all time — an app update can fix it.
     */
    @Test
    fun `reopening a given-up scan puts it back in the queue and it can then succeed`() = runTest {
        val dao = FakeDao()
        dao.upsert(entity("a", at = 1L))

        val portal = mockk<PortalSyncClient>()
        coEvery { portal.enabled } returns true
        coEvery { portal.upload(any()) } returns SyncOutcome.Permanent("rejected (400)")
        outbox(dao, portal).drain(now = { 1L })
        assertEquals(0, dao.pendingCount())

        assertEquals(1, dao.reopenFailedForSync())
        assertEquals(1, dao.pendingCount())

        coEvery { portal.upload(any()) } returns SyncOutcome.Success
        assertEquals(DrainOutcome.Done, outbox(dao, portal).drain(now = { 2L }))
        assertEquals(2L, dao.rows["a"]!!.syncedAt)
        // Success clears the give-up stamp; a row that arrived is not a failure.
        assertEquals(null, dao.rows["a"]!!.syncFailedAt)
    }

    /** A network failure still keeps the row queued — that path must not regress. */
    @Test
    fun `a network failure leaves the scan in the queue`() = runTest {
        val dao = FakeDao()
        dao.upsert(entity("a", at = 1L))

        val portal = mockk<PortalSyncClient>()
        coEvery { portal.enabled } returns true
        coEvery { portal.upload(any()) } returns SyncOutcome.Retryable("no network")

        assertEquals(DrainOutcome.RetryLater, outbox(dao, portal).drain(now = { 1L }))
        assertEquals(1, dao.pendingCount())
        assertEquals(null, dao.rows["a"]!!.syncFailedAt)
        assertEquals(1, dao.rows["a"]!!.syncAttempts)
    }
}
