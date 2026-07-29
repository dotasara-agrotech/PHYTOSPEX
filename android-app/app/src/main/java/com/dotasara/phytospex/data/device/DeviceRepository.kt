package com.dotasara.phytospex.data.device

import com.dotasara.phytospex.BuildConfig
import com.dotasara.phytospex.data.device.dto.CalibrateRequest
import com.dotasara.phytospex.data.device.dto.CommandAck
import com.dotasara.phytospex.data.device.dto.ScanRequest
import com.dotasara.phytospex.domain.model.ConnectionState
import com.dotasara.phytospex.domain.model.Spectrum
import com.dotasara.phytospex.domain.model.Telemetry
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.Dispatchers
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Single source of truth for the connected device. Owns the WiFi join, pulls
 * identity + telemetry, and streams live [DeviceEvent]s (calibration / scan)
 * from the WebSocket. Everything the UI needs is exposed as flows.
 */
@Singleton
class DeviceRepository @Inject constructor(
    private val wifi: WifiConnector,
    private val api: DeviceApi,
    private val webSocket: DeviceWebSocket,
    private val pairings: DevicePairingStore,
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private val _connection = MutableStateFlow<ConnectionState>(ConnectionState.Disconnected)
    val connection: StateFlow<ConnectionState> = _connection.asStateFlow()

    private val _telemetry = MutableStateFlow<Telemetry?>(null)
    val telemetry: StateFlow<Telemetry?> = _telemetry.asStateFlow()

    /** Calibration + scan progress/results for the active operation (Phase 4 UI). */
    private val _events = MutableSharedFlow<DeviceEvent>(extraBufferCapacity = 32)
    val events: SharedFlow<DeviceEvent> = _events.asSharedFlow()

    private var wsJob: Job? = null

    init {
        // If the device network drops (powered off, out of range), reset state.
        scope.launch { wifi.connectionLost.collect { handleDrop() } }
    }

    val isConnected: Boolean get() = _connection.value is ConnectionState.Connected

    /** Whether a device has been paired before (enables one-tap reconnect). */
    suspend fun hasPairing(): Boolean = pairings.last() != null

    /**
     * Join the device AP, read identity, then start live telemetry.
     * With [pairing] (from the QR/label), joins that exact unit with its per-device
     * key and remembers it. With none, reuses the last pairing; failing that, falls
     * back to the SSID-prefix + shared key (dev / mock / legacy AP_PER_DEVICE=0).
     */
    suspend fun connect(pairing: DevicePairing? = null) {
        if (_connection.value is ConnectionState.Connecting) return
        _connection.value = ConnectionState.Connecting("Waiting for the device…")
        try {
            val use = pairing ?: pairings.last()
            if (use != null) {
                wifi.connect(ssid = use.ssid, passphrase = use.passphrase, exact = true)
            } else {
                wifi.connect(
                    ssid = BuildConfig.DEVICE_SSID_PREFIX,
                    passphrase = BuildConfig.DEVICE_AP_PASSPHRASE.takeIf { it.isNotBlank() },
                    exact = false,
                )
            }
            _connection.value = ConnectionState.Connecting("Reading device…")
            val info = api.getInfo().toDomain()
            if (pairing != null) pairings.save(pairing) // remember only after a successful join
            _connection.value = ConnectionState.Connected(info)
            startTelemetry()
        } catch (e: Exception) {
            wifi.disconnect()
            _connection.value = ConnectionState.Failed(
                e.message ?: "Couldn't connect to the device.",
            )
        }
    }

    fun disconnect() {
        wsJob?.cancel()
        wsJob = null
        wifi.disconnect()
        _telemetry.value = null
        _connection.value = ConnectionState.Disconnected
    }

    suspend fun refreshTelemetry(): Telemetry? = runCatching {
        api.getTelemetry().toDomain().also { _telemetry.value = it }
    }.getOrNull()

    suspend fun calibrate(type: String): CommandAck = api.calibrate(CalibrateRequest(type))

    suspend fun scan(integrationMs: Int? = null, averages: Int? = null, note: String? = null): CommandAck =
        api.scan(ScanRequest(integrationMs, averages, note))

    suspend fun lastScan(): Spectrum = api.getLastScan().toDomain()

    suspend fun selfTest() = api.selfTest().toDomain()

    private fun startTelemetry() {
        wsJob?.cancel()
        wsJob = scope.launch {
            // Seed once via REST so the UI has data before the first WS tick.
            runCatching { _telemetry.value = api.getTelemetry().toDomain() }
            webSocket.connect(wsUrl()).collect { event ->
                when (event) {
                    is DeviceEvent.TelemetryTick -> _telemetry.value = event.telemetry
                    is DeviceEvent.SocketClosed -> _events.tryEmit(event)
                    is DeviceEvent.SocketOpen -> Unit
                    else -> _events.tryEmit(event)
                }
            }
        }
    }

    private fun handleDrop() {
        wsJob?.cancel()
        wsJob = null
        _telemetry.value = null
        if (_connection.value is ConnectionState.Connected) {
            _connection.value = ConnectionState.Failed("The device disconnected.")
        }
    }

    private fun wsUrl(): String {
        val base = BuildConfig.DEVICE_BASE_URL.trimEnd('/')
        val ws = base.replaceFirst("https://", "wss://").replaceFirst("http://", "ws://")
        return "$ws/ws"
    }
}
