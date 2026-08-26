package com.dotasara.phytospex.data.sync

import com.dotasara.phytospex.data.local.ResultDao
import com.dotasara.phytospex.data.local.toResultOrNull
import kotlinx.serialization.json.Json
import javax.inject.Inject
import javax.inject.Singleton

/** What a drain pass concluded. */
enum class DrainOutcome {
    /** Nothing left to send (or nothing to send to). */
    Done,

    /** Something is still pending — run again after a backoff. */
    RetryLater,
}

/**
 * Drains pending scans to the portal (F21).
 *
 * This holds the decisions — what is done, what is retried, what is given up on —
 * separately from [ScanSyncWorker], which only supplies WorkManager's scheduling
 * and constraints. Keeping them apart means these rules are unit-testable on the
 * JVM, without a device: they guard a farmer's scan against permanent loss, so
 * they deserve tests that run on every commit.
 *
 * One rule outranks the others: **a drain never deletes a scan.** Success stamps
 * it; every kind of failure leaves the row in place with a recorded reason.
 *
 * A failure that retrying cannot fix is stamped `syncFailedAt` and leaves the
 * QUEUE, which is not the same as leaving the phone. Recording it as an ordinary
 * failure instead — as this did at first — left it pending for ever: the worker
 * kept asking to be retried because the count never reached zero, and once
 * twenty such rows had collected they filled the oldest-first batch and hid
 * every scan taken after them from the drain entirely.
 */
@Singleton
class ScanOutbox @Inject constructor(
    private val dao: ResultDao,
    private val portal: PortalSyncClient,
    private val json: Json,
) {
    suspend fun drain(now: () -> Long = System::currentTimeMillis): DrainOutcome {
        if (!portal.enabled) return DrainOutcome.Done // no portal configured: nothing to do, ever

        val batch = dao.pendingForSync(BATCH)
        if (batch.isEmpty()) return DrainOutcome.Done

        for (row in batch) {
            val result = row.toResultOrNull(json)
            if (result == null) {
                // The stored JSON will not parse, so no number of retries helps.
                // Keep the row — the farmer still sees the scan in their history —
                // and take it OUT of the queue rather than letting one bad record
                // wedge the backlog behind it.
                dao.recordPermanentFailure(row.id, UNREADABLE, now())
                continue
            }
            when (val outcome = portal.upload(result)) {
                is SyncOutcome.Success -> dao.markSynced(row.id, now())
                is SyncOutcome.Permanent -> dao.recordPermanentFailure(row.id, outcome.reason, now())
                is SyncOutcome.Retryable -> {
                    dao.recordSyncFailure(row.id, outcome.reason)
                    // Stop on the first retryable failure. If the tower is gone it
                    // is gone for the next scan too, and hammering it just burns a
                    // battery that may be a day from a charger.
                    return DrainOutcome.RetryLater
                }
            }
        }

        // Batch cleared and more waiting → come straight back for the rest.
        return if (dao.pendingCount() > 0) DrainOutcome.RetryLater else DrainOutcome.Done
    }

    companion object {
        const val BATCH = 20
        const val UNREADABLE = "unreadable local record"
    }
}
