package com.dotasara.phytospex.data.local

import androidx.work.WorkManager
import com.dotasara.phytospex.data.sync.ScanSyncWorker
import com.dotasara.phytospex.domain.model.SoilResult
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.serialization.json.Json
import javax.inject.Inject
import javax.inject.Singleton

/** The stored JSON back into a domain result, or null if it will not parse. */
fun ResultEntity.toResultOrNull(json: Json): SoilResult? =
    runCatching { json.decodeFromString(SoilResult.serializer(), this.json) }.getOrNull()

/**
 * Stores and retrieves diagnoses. The domain [SoilResult] is serialized to JSON
 * for storage; summary columns power the history list cheaply.
 *
 * Saving puts the result in the **outbox** and asks [ScanSyncWorker] to drain it.
 * The save itself never waits on the network and never fails because of it: the
 * scan is on the phone the moment it is taken, and getting it to the portal is a
 * separate, retried, observable job.
 */
@Singleton
class ResultsRepository @Inject constructor(
    private val dao: ResultDao,
    private val json: Json,
    private val workManager: WorkManager,
) {
    suspend fun save(result: SoilResult) {
        dao.upsert(toEntity(result))
        ScanSyncWorker.schedule(workManager)
    }

    fun observeAll(): Flow<List<SoilResult>> =
        dao.observeAll().map { list -> list.mapNotNull { it.toResultOrNull(json) } }

    suspend fun get(id: String): SoilResult? = dao.getById(id)?.toResultOrNull(json)

    suspend fun latest(): SoilResult? = dao.latest()?.toResultOrNull(json)

    suspend fun delete(id: String) = dao.delete(id)

    /** How many scans are still waiting to reach the portal, and can still get there. */
    fun observePendingSyncCount(): Flow<Int> = dao.observePendingCount()

    /**
     * How many the portal refused, or that will not parse. Separate from pending
     * because it is a different thing to tell somebody: waiting resolves itself
     * when a signal arrives, this does not.
     */
    fun observeFailedSyncCount(): Flow<Int> = dao.observeFailedCount()

    /**
     * Nudge the outbox — used when someone knows they have a signal again.
     *
     * Given-up rows are put back in the queue first. A permanent rejection is
     * permanent for the payload as the portal saw it, not for all time: an app
     * update can fix what it refused. Asking again is exactly what the button
     * means, and if the answer is still no the rows go back to failed in one pass.
     */
    suspend fun requestSync() {
        dao.reopenFailedForSync()
        ScanSyncWorker.schedule(workManager, immediate = true)
    }

    /**
     * Stop draining. Called on sign-out, because the portal attributes a scan to
     * whichever account uploads it: without this, scans captured by one grower
     * could finish uploading under the next person to sign in on the same phone.
     *
     * This is a stop-gap, not the full answer. Properly, a row should remember
     * who captured it and only upload under that account — with a deliberate
     * hand-over when a guest creates an account and adopts their own history.
     * That is a product decision about shared handsets, tracked as `F35`.
     */
    fun cancelSync() = workManager.cancelUniqueWork(ScanSyncWorker.WORK_NAME)

    private fun toEntity(r: SoilResult) = ResultEntity(
        id = r.id,
        createdAtMs = r.createdAtMs,
        score = r.score,
        headline = r.headline,
        crop = r.crop.name,
        deviceSerial = r.deviceSerial,
        json = json.encodeToString(SoilResult.serializer(), r),
    )
}
