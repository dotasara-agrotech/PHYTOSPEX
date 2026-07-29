package com.dotasara.phytospex.data.analyzer

import com.dotasara.phytospex.domain.model.Spectrum
import kotlin.math.sqrt

/**
 * Guards against fabricated results. A real soil reflectance curve always has
 * spectral contrast — the visible bands sit low (0.1–0.35) and the near-IR rises
 * (0.5–0.6), giving a wide spread. A device with **no optical hardware** (missing
 * photodiode / LEDs / ADC) instead returns a degenerate vector: all zeros, all
 * saturated, or perfectly flat. If we let that through, the transfer functions
 * happily map it to a confident-looking soil profile — a lie.
 *
 * So before ANY value is derived, the spectrum must pass this check. If it fails,
 * the app shows an honest "no signal" error instead of a report. This is a
 * backstop independent of the firmware's own self-checks (defense in depth).
 *
 * Thresholds are deliberately loose: genuine soil clears them by a wide margin,
 * while a dead sensor never does.
 */
object SpectrumQuality {

    /** Reflectance at/below this counts as "rail low" (no light). */
    private const val EPS = 0.005f
    /** Minimum spread (max − min) a real 405–940 nm soil curve shows. */
    private const val MIN_RANGE = 0.03f
    /** Minimum standard deviation across channels. */
    private const val MIN_STDDEV = 0.008f
    /** Fewer channels than this can't be a real 8-band scan. */
    private const val MIN_CHANNELS = 4

    sealed interface Verdict {
        data object Valid : Verdict
        data class Invalid(val reason: String) : Verdict
    }

    fun assess(spectrum: Spectrum?): Verdict {
        val channels = spectrum?.channels
            ?: return Verdict.Invalid("No scan data was received from the device.")
        if (channels.size < MIN_CHANNELS)
            return Verdict.Invalid("The device returned too few wavelengths (${channels.size}) to be a real scan.")

        val r = channels.map { it.reflectance }
        val min = r.minOrNull() ?: 0f
        val max = r.maxOrNull() ?: 0f
        val range = max - min
        val mean = r.average().toFloat()
        val stddev = sqrt(r.map { (it - mean) * (it - mean) }.average()).toFloat()
        val railedLow = r.count { it <= EPS }
        val railedHigh = r.count { it >= 1f - EPS }

        return when {
            r.all { it <= EPS } -> Verdict.Invalid(
                "No light reached the sensor — every channel read zero. The optical sensor may be missing, disconnected, or blocked.",
            )
            r.all { it >= 1f - EPS } -> Verdict.Invalid(
                "Every channel is fully saturated — that isn't a soil reading. Recalibrate away from direct sunlight.",
            )
            railedLow + railedHigh >= channels.size - 1 -> Verdict.Invalid(
                "Almost every channel is pinned at its limit — there is no real optical signal.",
            )
            range < MIN_RANGE -> Verdict.Invalid(
                "The spectrum is flat, with no contrast between wavelengths — the LEDs or photodiode may not be working.",
            )
            stddev < MIN_STDDEV -> Verdict.Invalid(
                "The readings show no meaningful variation — this looks like a sensor fault, not soil.",
            )
            else -> Verdict.Valid
        }
    }

    fun isValid(spectrum: Spectrum?): Boolean = assess(spectrum) is Verdict.Valid
}
