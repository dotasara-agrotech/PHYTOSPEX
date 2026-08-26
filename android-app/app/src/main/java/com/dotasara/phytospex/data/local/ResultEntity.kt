package com.dotasara.phytospex.data.local

import androidx.room.Entity
import androidx.room.PrimaryKey

/**
 * A saved diagnosis. Summary columns are indexed for the history list; the full
 * [SoilResult] is kept as JSON in [json] and deserialized on demand.
 *
 * The `sync*` columns make this table the **outbox** (F21). A scan is the one
 * thing a farmer cannot re-collect — the soil was sampled at a moment, in a
 * field, possibly hours from a road — so "we tried to upload this and it did not
 * work" has to be durable state, not a lost coroutine. Sync used to be
 * fire-and-forget, so a scan taken with no signal (the normal field condition)
 * never reached the portal and nothing anywhere recorded that it hadn't.
 */
@Entity(tableName = "results")
data class ResultEntity(
    @PrimaryKey val id: String,
    val createdAtMs: Long,
    val score: Int,
    val headline: String,
    val crop: String,
    val deviceSerial: String?,
    val json: String,
    /** When the portal acknowledged this scan. Null = still waiting in the outbox. */
    val syncedAt: Long? = null,
    /** Upload attempts so far. Drives the "still trying" vs "needs help" surface. */
    val syncAttempts: Int = 0,
    /** Why the last attempt failed — shown to the user and useful to support. */
    val lastSyncError: String? = null,
    /**
     * When we stopped trying, for a failure that retrying cannot fix — a payload
     * the portal refuses (400/413/422) or a local record whose JSON will not parse.
     *
     * This has to be a state of its own, and the absence of it was a real defect:
     * "pending" was `syncedAt IS NULL`, so a permanently-rejected row stayed in
     * the queue forever. It was re-read on every drain, it kept `pendingCount()`
     * above zero so the worker asked to be retried for ever, and — because the
     * batch is the twenty OLDEST unsent rows — twenty dead rows at the head of
     * the queue would have hidden every scan taken after them. That is the
     * silent scan loss `F21` exists to end, arriving through a different door.
     *
     * Still never deleted: the scan stays in history, the reason stays in
     * [lastSyncError], and a manual "Try now" clears this to reopen the row.
     */
    val syncFailedAt: Long? = null,
)
