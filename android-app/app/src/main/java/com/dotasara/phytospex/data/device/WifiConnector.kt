package com.dotasara.phytospex.data.device

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.wifi.WifiNetworkSpecifier
import android.os.PatternMatcher
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.suspendCancellableCoroutine
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

class DeviceConnectException(message: String) : Exception(message)

/**
 * Joins a PHYTOSPEX SoftAP using [WifiNetworkSpecifier] with an SSID *prefix*
 * pattern. The OS presents its device picker (no location scanning needed), the
 * app auto-joins with the shared passphrase, and the resulting [Network] is
 * pinned into [NetworkBinder] so device sockets use it. The join persists until
 * [disconnect] — internet keeps flowing over the default network.
 */
@Singleton
class WifiConnector @Inject constructor(
    @ApplicationContext private val context: Context,
    private val binder: NetworkBinder,
) {
    private val cm = context.getSystemService(ConnectivityManager::class.java)
    private var callback: ConnectivityManager.NetworkCallback? = null

    private val _connectionLost = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
    /** Emits when a previously-connected device network drops (e.g. powered off). */
    val connectionLost: SharedFlow<Unit> = _connectionLost

    /**
     * Requests a connection to a PHYTOSPEX AP. With [exact] = true, [ssid] is the
     * full network name (pairing a specific unit with its per-device key); with
     * [exact] = false, [ssid] is treated as an SSID *prefix* (the OS picker lists
     * matching units — used for the shared-key/dev path).
     * Suspends until the network is available, or throws on cancel/timeout.
     */
    suspend fun connect(
        ssid: String,
        passphrase: String?,
        exact: Boolean = false,
        timeoutMs: Int = 60_000,
    ): Network {
        disconnect() // drop any previous request first

        val specifier = WifiNetworkSpecifier.Builder()
            .apply {
                if (exact) setSsid(ssid)
                else setSsidPattern(PatternMatcher(ssid, PatternMatcher.PATTERN_PREFIX))
            }
            .apply { if (!passphrase.isNullOrEmpty()) setWpa2Passphrase(passphrase) }
            .build()

        val request = NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .setNetworkSpecifier(specifier)
            .build()

        return suspendCancellableCoroutine { cont ->
            val cb = object : ConnectivityManager.NetworkCallback() {
                private var settled = false

                override fun onAvailable(network: Network) {
                    binder.set(network)
                    if (!settled) {
                        settled = true
                        cont.resume(network)
                    }
                }

                override fun onUnavailable() {
                    if (!settled) {
                        settled = true
                        cont.resumeWithException(
                            DeviceConnectException("No device selected or the connection timed out."),
                        )
                    }
                }

                override fun onLost(network: Network) {
                    binder.set(null)
                    _connectionLost.tryEmit(Unit)
                }
            }
            callback = cb

            try {
                cm.requestNetwork(request, cb, timeoutMs)
            } catch (e: SecurityException) {
                callback = null
                cont.resumeWithException(
                    DeviceConnectException("Missing WiFi permission to connect."),
                )
                return@suspendCancellableCoroutine
            } catch (e: RuntimeException) {
                callback = null
                cont.resumeWithException(
                    DeviceConnectException(e.message ?: "Could not start WiFi connection."),
                )
                return@suspendCancellableCoroutine
            }

            cont.invokeOnCancellation { disconnect() }
        }
    }

    /** Releases the device network and clears the binding. */
    fun disconnect() {
        callback?.let { runCatching { cm.unregisterNetworkCallback(it) } }
        callback = null
        binder.set(null)
    }
}
