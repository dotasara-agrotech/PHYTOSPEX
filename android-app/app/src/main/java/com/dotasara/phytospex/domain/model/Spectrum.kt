package com.dotasara.phytospex.domain.model

import kotlinx.serialization.Serializable

/** One wavelength's reading from a scan. */
@Serializable
data class SpectrumChannel(
    val nm: Int,
    val reflectance: Float, // 0..1, calibration-applied
    val raw: Long = 0,      // 24-bit ADS1220 count (diagnostics)
)

/** A full soil reflectance scan (8 channels, 405–940 nm). */
@Serializable
data class Spectrum(
    val channels: List<SpectrumChannel>,
    val temperatureC: Float? = null,
    val calibrationApplied: Boolean = true,
    val timestampMs: Long = 0,
) {
    fun reflectanceAt(nm: Int): Float? = channels.firstOrNull { it.nm == nm }?.reflectance
}

/** Progress event during a live scan (one per wavelength). */
data class ScanSample(
    val index: Int,
    val of: Int,
    val nm: Int,
    val reflectance: Float,
)
