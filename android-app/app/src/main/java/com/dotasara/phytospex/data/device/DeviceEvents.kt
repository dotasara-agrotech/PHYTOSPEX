package com.dotasara.phytospex.data.device

import com.dotasara.phytospex.domain.model.ScanSample
import com.dotasara.phytospex.domain.model.Spectrum
import com.dotasara.phytospex.domain.model.Telemetry

/** Parsed frames from the device WebSocket (docs/API_CONTRACT.md, Part C). */
sealed interface DeviceEvent {
    data object SocketOpen : DeviceEvent
    data class SocketClosed(val reason: String) : DeviceEvent

    data class TelemetryTick(val telemetry: Telemetry) : DeviceEvent

    data class CalProgress(val op: String, val calType: String, val pct: Int) : DeviceEvent
    data class CalDone(val op: String, val calType: String, val ok: Boolean) : DeviceEvent

    data class ScanProgress(val op: String, val sample: ScanSample) : DeviceEvent
    data class ScanResult(val op: String, val spectrum: Spectrum) : DeviceEvent

    data class Fault(val op: String?, val error: String, val message: String?) : DeviceEvent
}
