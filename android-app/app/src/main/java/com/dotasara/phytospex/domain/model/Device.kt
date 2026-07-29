package com.dotasara.phytospex.domain.model

/** Static identity + specs of a connected PHYTOSPEX (from GET /api/info). */
data class DeviceInfo(
    val serialNumber: String,
    val model: String,
    val hardwareRev: String,
    val firmwareVersion: String,
    val mcu: String,
    val channelsNm: List<Int>,
    val features: List<String>,
    val manufactured: String? = null,
    val factoryCal: FactoryCal? = null,
)

/** Factory calibration record tying the serial to its end-of-line golden-tile test. */
data class FactoryCal(
    val date: String,
    val referenceTile: String,   // "pass" / "fail"
    val serialVerified: Boolean,
)

enum class CheckStatus { Pass, Warn, Fail }

data class SelfTestCheck(
    val name: String,
    val status: CheckStatus,
    val detail: String,
)

/** Result of a device self-test (POST /api/selftest). */
data class SelfTestResult(
    val overall: CheckStatus,
    val checks: List<SelfTestCheck>,
)

/** Battery state (MAX17048 fuel gauge). */
data class Battery(
    val percent: Int,
    val voltage: Float,
    val charging: Boolean,
)

enum class CalibrationState { None, Valid, Stale }

data class CalibrationInfo(
    val state: CalibrationState,
    val ageSec: Long? = null,
    val tempAtCalC: Float? = null,
    val white: Boolean = false,
    val dark: Boolean = false,
)

/** Live device health (GET /api/telemetry, or the WS telemetry tick). */
data class Telemetry(
    val battery: Battery,
    val temperatureC: Float,
    val calibration: CalibrationInfo,
    val signalRssi: Int? = null,
    val busy: Boolean = false,
)

/** How the app is connected to a device. */
sealed interface ConnectionState {
    data object Disconnected : ConnectionState
    data class Connecting(val label: String) : ConnectionState
    data class Connected(val info: DeviceInfo) : ConnectionState
    data class Failed(val reason: String) : ConnectionState
}

/** A device discovered over WiFi (SSID + signal). */
data class FoundDevice(
    val ssid: String,
    val rssiDbm: Int,
) {
    /** 0..4 bars from RSSI. */
    val bars: Int
        get() = when {
            rssiDbm >= -50 -> 4
            rssiDbm >= -60 -> 3
            rssiDbm >= -70 -> 2
            rssiDbm >= -80 -> 1
            else -> 0
        }
}
