package com.dotasara.phytospex.data.internet

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import androidx.core.content.ContextCompat
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.CancellationTokenSource
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.tasks.await
import javax.inject.Inject
import javax.inject.Singleton

data class LatLon(val lat: Double, val lon: Double)

/** Reads the phone's GPS location via fused location. Returns null if location
 *  permission isn't granted or no fix is available. */
@Singleton
class LocationProvider @Inject constructor(
    @ApplicationContext private val context: Context,
) {
    fun hasPermission(): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED

    /**
     * Where the phone is now.
     *
     * lastLocation is tried first because it is instant and free, but it is only
     * accepted while it is still RECENT. It is the last fix the phone happens to
     * hold, which may be from this morning and thirty kilometres away — fine for
     * "roughly where am I" and wrong for stamping a soil reading, where the
     * answer becomes a point on a regional baseline other farmers are judged
     * against. Past the cutoff, pay for a real fix.
     */
    @SuppressLint("MissingPermission")
    suspend fun current(maxAgeMs: Long = FRESH_ENOUGH_MS): LatLon? {
        if (!hasPermission()) return null
        val client = LocationServices.getFusedLocationProviderClient(context)
        return runCatching {
            val last = client.lastLocation.await()
            val fresh = last?.takeIf { System.currentTimeMillis() - it.time <= maxAgeMs }
            val loc = fresh ?: client.getCurrentLocation(
                Priority.PRIORITY_BALANCED_POWER_ACCURACY,
                CancellationTokenSource().token,
            ).await()
            loc?.let { LatLon(it.latitude, it.longitude) }
        }.getOrNull()
    }

    private companion object {
        /**
         * Two minutes. A farmer walks between sample points in a field, so a fix
         * from a couple of minutes ago is the same field; one from an hour ago
         * may be the drive over.
         */
        const val FRESH_ENOUGH_MS = 2 * 60 * 1000L
    }
}
