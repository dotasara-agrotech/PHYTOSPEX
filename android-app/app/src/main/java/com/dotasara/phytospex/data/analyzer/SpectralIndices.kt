package com.dotasara.phytospex.data.analyzer

import com.dotasara.phytospex.domain.model.Spectrum

/**
 * Indices derived from an 8-band soil reflectance spectrum (405–940 nm). These
 * are the intermediate features the baseline transfer functions map to soil
 * properties. Kept pure + separate so they're unit-testable and documented.
 *
 * Physical intuition:
 *  - Darker soil in the visible ⇒ more organic matter / moisture.
 *  - The near-IR (740–940 nm) is generally brighter for dry mineral soil;
 *    water deepens the ~970 nm absorption, pulling 940 nm down.
 *  - Red vs. blue balance tracks iron/redness (soil type).
 */
data class SpectralIndices(
    val brightness: Float,   // mean reflectance, all bands (0..1)
    val visMean: Float,      // mean of 405..660
    val nirMean: Float,      // mean of 740..940
    val redness: Float,      // (R660-R470)/(R660+R470)
    val moisture: Float,     // (R850-R940)/(R850+R940), water-band proxy
    val nirVisSlope: Float,  // nirMean - visMean
) {
    companion object {
        private val VIS = listOf(405, 470, 530, 590, 660)
        private val NIR = listOf(740, 850, 940)

        fun from(spectrum: Spectrum): SpectralIndices {
            fun r(nm: Int): Float? = spectrum.reflectanceAt(nm)
            fun mean(nms: List<Int>): Float {
                val vals = nms.mapNotNull { r(it) }
                return if (vals.isEmpty()) 0f else vals.average().toFloat()
            }

            val all = spectrum.channels.map { it.reflectance }
            val brightness = if (all.isEmpty()) 0f else all.average().toFloat()
            val visMean = mean(VIS)
            val nirMean = mean(NIR)

            val r470 = r(470) ?: visMean
            val r660 = r(660) ?: visMean
            val r850 = r(850) ?: nirMean
            val r940 = r(940) ?: nirMean

            fun ratio(a: Float, b: Float): Float {
                val d = a + b
                return if (d <= 1e-6f) 0f else (a - b) / d
            }

            return SpectralIndices(
                brightness = brightness.coerceIn(0f, 1f),
                visMean = visMean.coerceIn(0f, 1f),
                nirMean = nirMean.coerceIn(0f, 1f),
                redness = ratio(r660, r470),
                moisture = ratio(r850, r940),
                nirVisSlope = (nirMean - visMean),
            )
        }
    }
}
