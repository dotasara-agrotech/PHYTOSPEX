package com.dotasara.phytospex

import android.app.Application
import dagger.hilt.android.HiltAndroidApp

/**
 * Application entry point. Hilt owns the object graph.
 *
 * WorkManager + a HiltWorkerFactory are added in Phase 5 (portal sync), together
 * with the androidx hilt-compiler and the manifest initializer override.
 */
@HiltAndroidApp
class PhytospexApp : Application()
