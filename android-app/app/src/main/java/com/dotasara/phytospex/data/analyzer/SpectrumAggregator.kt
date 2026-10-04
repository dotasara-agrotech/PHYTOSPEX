package com.dotasara.phytospex.data.analyzer

import com.dotasara.phytospex.domain.model.Repeatability
import com.dotasara.phytospex.domain.model.RepeatGrade
import com.dotasara.phytospex.domain.model.Spectrum
import com.dotasara.phytospex.domain.model.SpectrumChannel
import kotlin.math.abs
import kotlin.math.sqrt

/**
 * Combines several reads of the same soil sample into one spectrum and says how
 * well they agreed.
 *
 * Why repeat at all: the firmware already averages conversions on each LED, so
 * electronic noise is small. What moves a reading is the *sample* — a stone, a
 * root, an air gap, uneven packing under the window. Reading the sample at
 * several spots and combining them averages that out, and the spread between
 * the reads tells us whether the result can be trusted.
 *
 * Per channel: drop values far from the median (robust MAD test), average the
 * rest, and compute the coefficient of variation. The grade drives both the
 * "readings agreed" line on the result and the diagnosis confidence.
 *
 * Pure and stateless, like [SpectrumQuality], so it is unit-testable.
 */
object SpectrumAggregator {

    /** Reads the scan flow asks for by default, and the fewest it will accept. */
    const val DEFAULT_READS = 5
    const val MIN_READS = 3

    /** CV limits per channel, in percent. */
    private const val GOOD_CV = 3f
    private const val FAIR_CV = 6f
    /** A value further than this many robust SDs from the median is an outlier. */
    private const val OUTLIER_Z = 3.5f
    /** Below this reflectance a channel's CV is meaningless (tiny denominators). */
    private const val CV_FLOOR = 0.02f

    data class Result(val spectrum: Spectrum, val repeatability: Repeatability)

    fun combine(reads: List<Spectrum>): Result {
        require(reads.isNotEmpty()) { "At least one read is needed." }
        val nms = reads.first().channels.map { it.nm }
        var rejected = 0
        val cvs = mutableListOf<Pair<Int, Float>>()

        val channels = nms.map { nm ->
            val values = reads.mapNotNull { r -> r.channels.firstOrNull { it.nm == nm }?.reflectance }
            val raws = reads.mapNotNull { r -> r.channels.firstOrNull { it.nm == nm }?.raw }
            val kept = rejectOutliers(values)
            rejected += values.size - kept.size
            val mean = kept.average().toFloat()
            cvs += nm to cvPct(kept, mean)
            SpectrumChannel(nm = nm, reflectance = mean, raw = median(raws.map { it.toDouble() }).toLong())
        }

        val temps = reads.mapNotNull { it.temperatureC }
        val spectrum = Spectrum(
            channels = channels,
            temperatureC = if (temps.isEmpty()) null else temps.average().toFloat(),
            calibrationApplied = reads.all { it.calibrationApplied },
            timestampMs = reads.maxOf { it.timestampMs },
        )

        val cvValues = cvs.map { it.second }
        val unstable = cvs.filter { it.second > GOOD_CV }.map { it.first }
        val maxCv = cvValues.maxOrNull() ?: 0f
        val grade = when {
            reads.size < 2 -> RepeatGrade.Fair // one read: agreement unknown
            maxCv <= GOOD_CV -> RepeatGrade.Good
            maxCv <= FAIR_CV || unstable.size <= 2 && maxCv <= FAIR_CV * 2 -> RepeatGrade.Fair
            else -> RepeatGrade.Poor
        }
        return Result(
            spectrum,
            Repeatability(
                reads = reads.size,
                rejected = rejected,
                meanCvPct = round1(cvValues.average().toFloat()),
                maxCvPct = round1(maxCv),
                unstableNm = unstable,
                grade = grade,
            ),
        )
    }

    /** Keeps values within [OUTLIER_Z] robust SDs of the median. Never drops below half. */
    internal fun rejectOutliers(values: List<Float>): List<Float> {
        if (values.size < 3) return values
        val med = median(values.map { it.toDouble() })
        val mad = median(values.map { abs(it - med) })
        if (mad <= 1e-9) return values
        val sigma = 1.4826 * mad
        val kept = values.filter { abs(it - med) / sigma <= OUTLIER_Z }
        return if (kept.size * 2 >= values.size) kept else values
    }

    private fun cvPct(values: List<Float>, mean: Float): Float {
        if (values.size < 2 || mean < CV_FLOOR) return 0f
        val sd = sqrt(values.sumOf { ((it - mean) * (it - mean)).toDouble() } / (values.size - 1))
        return (sd / mean * 100.0).toFloat()
    }

    private fun median(values: List<Double>): Double {
        if (values.isEmpty()) return 0.0
        val s = values.sorted()
        val m = s.size / 2
        return if (s.size % 2 == 1) s[m] else (s[m - 1] + s[m]) / 2.0
    }

    private fun round1(v: Float) = (v * 10f).toInt() / 10f
}
