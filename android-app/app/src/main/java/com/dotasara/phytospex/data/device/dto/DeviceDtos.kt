package com.dotasara.phytospex.data.device.dto

import com.dotasara.phytospex.domain.model.Battery
import com.dotasara.phytospex.domain.model.CalibrationInfo
import com.dotasara.phytospex.domain.model.CalibrationState
import com.dotasara.phytospex.domain.model.CheckStatus
import com.dotasara.phytospex.domain.model.DeviceInfo
import com.dotasara.phytospex.domain.model.FactoryCal
import com.dotasara.phytospex.domain.model.SelfTestCheck
import com.dotasara.phytospex.domain.model.SelfTestResult
import com.dotasara.phytospex.domain.model.Spectrum
import com.dotasara.phytospex.domain.model.SpectrumChannel
import com.dotasara.phytospex.domain.model.Telemetry
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * Wire DTOs mirroring docs/API_CONTRACT.md. Kept separate from domain models so
 * the JSON shape and the app's models can evolve independently. `@SerialName`
 * is used where the JSON key differs from a Kotlin-friendly name.
 */

@Serializable
data class InfoDto(
    val apiVersion: Int = 1,
    val serialNumber: String,
    val model: String = "PHYTOSPEX-1",
    val hardwareRev: String = "",
    val firmwareVersion: String = "",
    val mcu: String = "ESP32-S3",
    val channels: List<Int> = emptyList(),
    val features: List<String> = emptyList(),
    val manufactured: String? = null,
    val factoryCal: FactoryCalDto? = null,
    val uptimeMs: Long = 0,
) {
    fun toDomain() = DeviceInfo(
        serialNumber = serialNumber,
        model = model,
        hardwareRev = hardwareRev,
        firmwareVersion = firmwareVersion,
        mcu = mcu,
        channelsNm = channels,
        features = features,
        manufactured = manufactured,
        factoryCal = factoryCal?.toDomain(),
    )
}

@Serializable
data class FactoryCalDto(
    val date: String = "",
    val referenceTile: String = "",
    val serialVerified: Boolean = false,
) {
    fun toDomain() = FactoryCal(date = date, referenceTile = referenceTile, serialVerified = serialVerified)
}

@Serializable
data class SelfTestDto(
    val apiVersion: Int = 1,
    val op: String = "",
    val overall: String = "pass",
    val checks: List<CheckDto> = emptyList(),
) {
    fun toDomain() = SelfTestResult(
        overall = statusOf(overall),
        checks = checks.map { it.toDomain() },
    )
}

@Serializable
data class CheckDto(
    val name: String = "",
    val status: String = "pass",
    val detail: String = "",
) {
    fun toDomain() = SelfTestCheck(name = name, status = statusOf(status), detail = detail)
}

private fun statusOf(s: String) = when (s.lowercase()) {
    "fail" -> CheckStatus.Fail
    "warn" -> CheckStatus.Warn
    else -> CheckStatus.Pass
}

@Serializable
data class BatteryDto(
    val percent: Int = 0,
    val voltage: Float = 0f,
    val charging: Boolean = false,
    val source: String? = null,
) {
    fun toDomain() = Battery(percent = percent, voltage = voltage, charging = charging)
}

@Serializable
data class CalibrationDto(
    val state: String = "none",
    val ageSec: Long? = null,
    val tempAtCalC: Float? = null,
    val white: Boolean = false,
    val dark: Boolean = false,
) {
    fun toDomain() = CalibrationInfo(
        state = when (state.lowercase()) {
            "valid" -> CalibrationState.Valid
            "stale" -> CalibrationState.Stale
            else -> CalibrationState.None
        },
        ageSec = ageSec,
        tempAtCalC = tempAtCalC,
        white = white,
        dark = dark,
    )
}

@Serializable
data class TelemetryDto(
    val apiVersion: Int = 1,
    val battery: BatteryDto = BatteryDto(),
    val temperatureC: Float = 0f,
    val calibration: CalibrationDto = CalibrationDto(),
    val signalRssi: Int? = null,
    val busy: Boolean = false,
    val uptimeMs: Long = 0,
) {
    fun toDomain() = Telemetry(
        battery = battery.toDomain(),
        temperatureC = temperatureC,
        calibration = calibration.toDomain(),
        signalRssi = signalRssi,
        busy = busy,
    )
}

@Serializable
data class ChannelDto(
    val nm: Int,
    val raw: Long = 0,
    val reflectance: Float = 0f,
) {
    fun toDomain() = SpectrumChannel(nm = nm, reflectance = reflectance, raw = raw)
}

@Serializable
data class ScanResultDto(
    val apiVersion: Int = 1,
    val op: String = "",
    val timestampMs: Long = 0,
    val integrationMs: Int = 0,
    val averages: Int = 1,
    val temperatureC: Float? = null,
    val calibrationApplied: Boolean = true,
    val channels: List<ChannelDto> = emptyList(),
) {
    fun toDomain() = Spectrum(
        channels = channels.map { it.toDomain() },
        temperatureC = temperatureC,
        calibrationApplied = calibrationApplied,
        timestampMs = timestampMs,
    )
}

// --- Request bodies ---

@Serializable
data class CalibrateRequest(val type: String) // "white" | "dark"

@Serializable
data class ScanRequest(
    val integrationMs: Int? = null,
    val averages: Int? = null,
    val note: String? = null,
)

@Serializable
data class CommandAck(
    val apiVersion: Int = 1,
    val accepted: Boolean = false,
    val op: String? = null,
    val type: String? = null,
)

@Serializable
data class ErrorDto(
    val apiVersion: Int = 1,
    val error: String = "unknown",
    val message: String? = null,
)
