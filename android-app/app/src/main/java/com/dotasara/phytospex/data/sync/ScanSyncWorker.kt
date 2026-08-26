package com.dotasara.phytospex.data.sync

import android.content.Context
import androidx.hilt.work.HiltWorker
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import dagger.assisted.Assisted
import dagger.assisted.AssistedInject
import java.util.concurrent.TimeUnit

/**
 * Runs the scan outbox on WorkManager's schedule (F21).
 *
 * Deliberately thin: [ScanOutbox] owns what to send and what to do when sending
 * fails; this class owns only "with a network, with backoff, surviving app death
 * and reboot". A farmer can scan ten plots out of signal, put the phone in a
 * pocket, drive home, and have the backlog upload itself hours later without
 * opening the app.
 */
@HiltWorker
class ScanSyncWorker @AssistedInject constructor(
    @Assisted context: Context,
    @Assisted params: WorkerParameters,
    private val outbox: ScanOutbox,
) : CoroutineWorker(context, params) {

    override suspend fun doWork(): Result = when (outbox.drain()) {
        DrainOutcome.Done -> Result.success()
        DrainOutcome.RetryLater -> Result.retry()
    }

    companion object {
        const val WORK_NAME = "scan-outbox-sync"

        /**
         * Ask for a drain.
         *
         * @param immediate what an explicit "Try now" means, and why it is not
         * the default. Saving a scan uses [ExistingWorkPolicy.KEEP], so a burst
         * of scans in a field produces one uploader rather than one per scan.
         * But KEEP also leaves a run that is BACKING OFF alone — and exponential
         * backoff reaches hours — so a farmer who has just walked back into
         * signal and pressed the button would have seen nothing happen for the
         * rest of the afternoon. A deliberate retry replaces the waiting run so
         * it starts as soon as there is a network, which is the only reading of
         * that button that is not a lie.
         */
        fun schedule(workManager: WorkManager, immediate: Boolean = false) {
            val request = OneTimeWorkRequestBuilder<ScanSyncWorker>()
                .setConstraints(
                    Constraints.Builder()
                        .setRequiredNetworkType(NetworkType.CONNECTED)
                        .build(),
                )
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build()
            val policy = if (immediate) ExistingWorkPolicy.REPLACE else ExistingWorkPolicy.KEEP
            workManager.enqueueUniqueWork(WORK_NAME, policy, request)
        }
    }
}
