package com.dotasara.phytospex.data.analyzer

import com.dotasara.phytospex.domain.analyzer.SoilAnalyzer
import com.dotasara.phytospex.domain.model.AnalysisInput
import com.dotasara.phytospex.domain.model.SoilParameter.ParamKey
import com.dotasara.phytospex.domain.model.SoilResult
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Transparent, offline baseline. Maps the 8-band Vis–NIR reflectance to raw soil
 * values via documented first-order transfer functions, then hands them to
 * [SoilResultAssembler] for classification, scoring and advice. Everything comes
 * from light — there are no chemical probes. Runs fully offline; when online, the
 * Gemini layer (GeminiClient / SoilAdvisor) enriches the advice on top.
 */
@Singleton
class BaselineSoilAnalyzer @Inject constructor(
    private val assembler: SoilResultAssembler,
) : SoilAnalyzer {

    override suspend fun analyze(input: AnalysisInput): SoilResult {
        // Only derive soil values from a spectrum that passes the integrity check.
        // A blank/flat spectrum (no optics) is treated as "no soil scan" so it can
        // never be turned into fabricated readings, on any code path.
        val spectrum = input.spectrum?.takeIf { SpectrumQuality.isValid(it) }
        val raw = spectrum?.let { rawValues(SpectralIndices.from(it)) } ?: emptyMap()
        return assembler.assemble(raw, input, spectrum, leafFindings(input))
    }

    /** Reflectance indices → raw parameter values (physical intuition in comments). */
    private fun rawValues(ix: SpectralIndices): Map<ParamKey, Float> {
        val oc = (1.6f - 2.6f * ix.visMean).coerceIn(0.15f, 1.8f)          // darker vis ⇒ more OC
        val om = (oc * 1.724f).coerceIn(0.2f, 3.2f)                        // Van Bemmelen
        val moisture = ((1f - ix.nirMean) * 40f + ix.moisture * 80f).coerceIn(2f, 45f)
        val clay = (12f + ix.redness * 70f + (1f - ix.nirMean) * 25f).coerceIn(5f, 60f)
        val cec = (clay * 0.4f + oc * 3.0f + 2f).coerceIn(2f, 40f)         // clay + carbon
        val n = (120f + oc * 260f).coerceIn(100f, 700f)                    // tracks OC
        val ph = (6.8f + ix.redness * 3.0f - (1f - ix.brightness) * 1.2f).coerceIn(4.5f, 9.2f)
        val ec = (0.3f + ix.brightness * 1.2f).coerceIn(0.1f, 4.0f)
        val p = (30f + ix.redness * 40f - (1f - ix.brightness) * 10f).coerceIn(8f, 90f)
        val k = (160f + ix.nirVisSlope * 200f + ix.redness * 80f).coerceIn(60f, 400f)

        return mapOf(
            ParamKey.OrganicCarbon to oc,
            ParamKey.Moisture to moisture,
            ParamKey.Clay to clay,
            ParamKey.OrganicMatter to om,
            ParamKey.Cec to cec,
            ParamKey.Nitrogen to n,
            ParamKey.Ph to ph,
            ParamKey.Salinity to ec,
            ParamKey.Phosphorus to p,
            ParamKey.Potassium to k,
        )
    }

    private fun leafFindings(input: AnalysisInput): List<String> =
        if (input.photos.isEmpty()) emptyList()
        else listOf("${input.photos.size} leaf photo(s) attached — see the leaf check.")
}
