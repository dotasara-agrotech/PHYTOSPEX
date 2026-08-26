package com.dotasara.phytospex.data.local

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import kotlinx.coroutines.flow.Flow

@Dao
interface ResultDao {

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(entity: ResultEntity)

    @Query("SELECT * FROM results ORDER BY createdAtMs DESC")
    fun observeAll(): Flow<List<ResultEntity>>

    @Query("SELECT * FROM results WHERE id = :id")
    suspend fun getById(id: String): ResultEntity?

    @Query("SELECT * FROM results ORDER BY createdAtMs DESC LIMIT 1")
    suspend fun latest(): ResultEntity?

    @Query("DELETE FROM results WHERE id = :id")
    suspend fun delete(id: String)

    // --- outbox (F21) ---

    /**
     * Scans that can still be sent: not acknowledged, and not given up on.
     * Oldest first so a backlog uploads in the order it was captured. Bounded —
     * a worker run drains a batch and asks to be run again if more remain,
     * rather than holding a long transaction open on a phone that may be about
     * to lose its network.
     *
     * `syncFailedAt IS NULL` is load-bearing, not defensive. Without it a row the
     * portal will never accept stayed in this result set for ever, and since the
     * batch is the OLDEST rows, twenty such rows would fill it permanently and
     * every scan taken after them would never be attempted at all.
     */
    @Query(
        "SELECT * FROM results WHERE syncedAt IS NULL AND syncFailedAt IS NULL " +
            "ORDER BY createdAtMs ASC LIMIT :limit",
    )
    suspend fun pendingForSync(limit: Int): List<ResultEntity>

    /** Live count for the "N scans waiting to upload" surface. */
    @Query("SELECT COUNT(*) FROM results WHERE syncedAt IS NULL AND syncFailedAt IS NULL")
    fun observePendingCount(): Flow<Int>

    @Query("SELECT COUNT(*) FROM results WHERE syncedAt IS NULL AND syncFailedAt IS NULL")
    suspend fun pendingCount(): Int

    /**
     * Scans we have stopped trying to send. Counted separately because it is a
     * different sentence to the farmer: "waiting" resolves itself when a signal
     * arrives, "could not be sent" does not, and rolling the two into one number
     * would show a queue that never drains with nothing explaining why.
     */
    @Query("SELECT COUNT(*) FROM results WHERE syncedAt IS NULL AND syncFailedAt IS NOT NULL")
    fun observeFailedCount(): Flow<Int>

    /** Clears the failure state too: a row that has now arrived is not a failure. */
    @Query("UPDATE results SET syncedAt = :at, lastSyncError = NULL, syncFailedAt = NULL WHERE id = :id")
    suspend fun markSynced(id: String, at: Long)

    /** A failure worth retrying — the row stays in [pendingForSync]. */
    @Query("UPDATE results SET syncAttempts = syncAttempts + 1, lastSyncError = :error WHERE id = :id")
    suspend fun recordSyncFailure(id: String, error: String)

    /**
     * A failure retrying cannot fix. The row leaves the queue but NOT the phone:
     * the scan stays in history and the reason stays on the row.
     */
    @Query(
        "UPDATE results SET syncAttempts = syncAttempts + 1, lastSyncError = :error, " +
            "syncFailedAt = :at WHERE id = :id",
    )
    suspend fun recordPermanentFailure(id: String, error: String, at: Long)

    /**
     * Put given-up rows back in the queue. Only ever called from an explicit
     * "Try now": the reasons for a permanent rejection are not all permanent
     * forever — an app update can fix a payload the portal refused, and a
     * corrupt record can be re-read after a reinstall — so the farmer keeps a
     * way to ask again. It is bounded by being manual: if the answer is still
     * no, the rows go straight back to failed on the next pass.
     */
    @Query("UPDATE results SET syncFailedAt = NULL WHERE syncedAt IS NULL AND syncFailedAt IS NOT NULL")
    suspend fun reopenFailedForSync(): Int
}
