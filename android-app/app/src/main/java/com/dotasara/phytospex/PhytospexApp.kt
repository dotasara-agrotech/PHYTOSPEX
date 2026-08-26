package com.dotasara.phytospex

import android.app.Application
import androidx.hilt.work.HiltWorkerFactory
import androidx.work.Configuration
import dagger.hilt.android.HiltAndroidApp
import javax.inject.Inject

/**
 * Application entry point. Hilt owns the object graph.
 *
 * WorkManager is configured here rather than left to its default startup
 * provider, so that workers can be `@HiltWorker` and take injected dependencies
 * — the scan outbox worker needs the DAO, the portal client and the JSON codec.
 * The default initializer is removed in the manifest to match; leaving both in
 * place gives you two WorkManagers and a confusing crash on the first enqueue.
 */
@HiltAndroidApp
class PhytospexApp : Application(), Configuration.Provider {

    @Inject lateinit var workerFactory: HiltWorkerFactory

    override val workManagerConfiguration: Configuration
        get() = Configuration.Builder()
            .setWorkerFactory(workerFactory)
            .build()
}
