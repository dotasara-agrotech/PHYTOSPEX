package com.dotasara.phytospex.data.analyzer

import com.dotasara.phytospex.domain.model.AnalysisInput
import com.dotasara.phytospex.domain.model.ParamLevel
import com.dotasara.phytospex.domain.model.Recommendation
import com.dotasara.phytospex.domain.model.RecommendationKind
import com.dotasara.phytospex.domain.model.SoilParameter
import com.dotasara.phytospex.domain.model.SoilParameter.ParamKey
import com.dotasara.phytospex.R
import com.dotasara.phytospex.domain.model.SoilResult
import com.dotasara.phytospex.domain.model.Spectrum
import com.dotasara.phytospex.util.StringProvider
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.math.roundToInt

/**
 * Everything after raw parameter values: classify each against agronomic ranges,
 * size a confidence band (tighter when a model gives a confidence), score, write
 * notes, ask [RecommendationEngine] for advice, and package a [SoilResult].
 *
 * Used by [BaselineSoilAnalyzer] (values from transfer functions) so
 * classification and advice live in exactly one place.
 *
 * Thresholds that depend on the crop (pH, salinity) come from [CropProfiles];
 * the finished result is then run through [DiagnosisEngine] by [withDiagnosis],
 * which callers repeat whenever new evidence arrives (a leaf photo, an answer).
 */
@Singleton
class SoilResultAssembler @Inject constructor(
    private val strings: StringProvider,
) {

    /** Canonical display order. */
    private val order = listOf(
        ParamKey.OrganicCarbon, ParamKey.Moisture, ParamKey.Clay, ParamKey.OrganicMatter,
        ParamKey.Cec, ParamKey.Nitrogen, ParamKey.Ph, ParamKey.Salinity,
        ParamKey.Phosphorus, ParamKey.Potassium,
    )

    fun assemble(
        rawValues: Map<ParamKey, Float>,
        input: AnalysisInput,
        spectrum: Spectrum?,
        leafFindings: List<String>,
        confidence: Map<ParamKey, Float>? = null,
    ): SoilResult {
        val profile = CropProfiles.of(input.crop)
        val params = order.mapNotNull { key ->
            rawValues[key]?.let { v -> buildParam(key, v, confidence?.get(key), profile) }
        }
        val score = if (params.isEmpty()) 0 else scoreOf(params)
        val recs = if (params.isNotEmpty()) {
            RecommendationEngine.recommend(params, input.crop, strings)
        } else {
            listOf(
                Recommendation(
                    RecommendationKind.Practice,
                    strings.get(R.string.rec_scan_title),
                    null,
                    strings.get(R.string.rec_scan_reason),
                    1,
                ),
            )
        }
        val result = SoilResult(
            id = UUID.randomUUID().toString(),
            createdAtMs = System.currentTimeMillis(),
            score = score,
            headline = headline(score, params, spectrum != null),
            parameters = params,
            recommendations = DoseGuard.sanitize(recs, strings),
            spectrum = spectrum,
            crop = input.crop,
            deviceSerial = null,
            leafFindings = leafFindings,
            lat = input.context?.lat,
            lon = input.context?.lon,
            repeatability = input.repeatability,
        )
        return withDiagnosis(result)
    }

    /**
     * (Re)runs the diagnosis on everything the result now holds — soil values,
     * read agreement, leaf evidence, the farmer's answer — and swaps in the
     * actions it suggests. Recommendations from the soil rules or the online AI
     * are kept; only earlier diagnosis-made ones are replaced.
     */
    fun withDiagnosis(result: SoilResult): SoilResult {
        if (result.parameters.isEmpty() && result.leafEvidence == null) {
            return result.copy(diagnosis = null, recommendations = result.recommendations.filterNot { it.fromDiagnosis })
        }
        val report = DiagnosisEngine.diagnose(
            params = result.parameters,
            crop = result.crop,
            leaf = result.leafEvidence,
            pattern = result.yellowPattern,
            repeatability = result.repeatability,
        )
        val base = result.recommendations.filterNot { it.fromDiagnosis }
        val extra = RecommendationEngine.fromDiagnosis(report, base, result.crop, strings)
        val maintain = strings.get(R.string.rec_maintain_title)
        val kept = if (extra.isEmpty()) base else base.filterNot { it.title == maintain }
        val recs = DoseGuard.sanitize(extra, strings) + kept
        return result.copy(
            diagnosis = report,
            recommendations = recs.sortedWith(compareBy({ it.priority }, { it.kind.ordinal })),
        )
    }

    private fun buildParam(key: ParamKey, value: Float, confidence: Float?, profile: CropProfile): SoilParameter {
        val level = levelFor(key, value, profile)
        val band = bandFor(key, value, confidence)
        return SoilParameter(key, value, unitFor(key), level, noteFor(key, level, value), band.first, band.second)
    }

    private fun unitFor(key: ParamKey) = when (key) {
        ParamKey.OrganicCarbon, ParamKey.Moisture, ParamKey.Clay, ParamKey.OrganicMatter -> "%"
        ParamKey.Cec -> "cmol/kg"
        ParamKey.Nitrogen, ParamKey.Phosphorus, ParamKey.Potassium -> "kg/ha"
        ParamKey.Ph -> ""
        ParamKey.Salinity -> "dS/m"
    }

    // Base band width (fraction of value, or absolute for pH/EC); tightened by confidence.
    private fun bandFor(key: ParamKey, v: Float, confidence: Float?): Pair<Float, Float> {
        val conf = confidence?.coerceIn(0f, 1f)
        return when (key) {
            ParamKey.Ph -> absBand(v, 0.6f * scale(conf, 1.4f), 3.5f)
            ParamKey.Salinity -> absBand(v, 0.4f * scale(conf, 1.4f), 0f)
            else -> {
                val base = when (key) {
                    ParamKey.OrganicCarbon -> 0.12f
                    ParamKey.Moisture -> 0.15f
                    ParamKey.Clay -> 0.18f
                    ParamKey.OrganicMatter -> 0.2f
                    ParamKey.Cec -> 0.25f
                    ParamKey.Nitrogen -> 0.2f
                    else -> 0.4f // P, K
                }
                fracBand(v, base * scale(conf, 1.2f))
            }
        }
    }

    // confidence 1.0 => multiplier ~ (ceiling-1)=small band; null => 1.0 (default band).
    private fun scale(conf: Float?, ceiling: Float): Float =
        if (conf == null) 1f else (ceiling - conf).coerceIn(0.2f, ceiling)

    private fun fracBand(v: Float, f: Float) = (v * (1f - f)).coerceAtLeast(0f) to v * (1f + f)
    private fun absBand(v: Float, d: Float, min: Float) = (v - d).coerceAtLeast(min) to (v + d)

    // --- Classification ---
    private fun levelFor(key: ParamKey, v: Float, p: CropProfile): ParamLevel = when (key) {
        ParamKey.Clay -> ParamLevel.Optimal // texture, not scored
        ParamKey.OrganicCarbon -> range(v, 0.4f, 0.75f, 1.5f)
        ParamKey.Moisture -> range(v, 8f, 15f, 32f)
        ParamKey.OrganicMatter -> range(v, 0.7f, 1.3f, 4f)
        ParamKey.Cec -> lowMidHigh(v, 10f, 25f)
        ParamKey.Nitrogen -> lowMidHigh(v, 280f, 560f)
        ParamKey.Phosphorus -> lowMidHigh(v, 22f, 56f)
        ParamKey.Potassium -> lowMidHigh(v, 108f, 280f)
        ParamKey.Ph -> when {
            v < p.phLow -> ParamLevel.Low
            v < p.phOptLow -> ParamLevel.Marginal
            v <= p.phOptHigh -> ParamLevel.Optimal
            v <= p.phHigh -> ParamLevel.Marginal
            else -> ParamLevel.High
        }
        ParamKey.Salinity -> when {
            v < p.ecThreshold -> ParamLevel.Optimal
            v <= p.ecThreshold * 2f -> ParamLevel.Marginal
            else -> ParamLevel.High
        }
    }

    // Low < a; Marginal < b; Optimal <= c; else High.
    private fun range(v: Float, a: Float, b: Float, c: Float) = when {
        v < a -> ParamLevel.Low
        v < b -> ParamLevel.Marginal
        v <= c -> ParamLevel.Optimal
        else -> ParamLevel.High
    }

    // Low < a; Marginal <= b; else Optimal (higher is better).
    private fun lowMidHigh(v: Float, a: Float, b: Float) = when {
        v < a -> ParamLevel.Low
        v <= b -> ParamLevel.Marginal
        else -> ParamLevel.Optimal
    }

    // --- Scoring (fertility-relevant params only) ---
    private fun scoreOf(params: List<SoilParameter>): Int {
        val weights = mapOf(
            ParamKey.OrganicCarbon to 1.3f, ParamKey.Moisture to 0.9f, ParamKey.Nitrogen to 1.2f,
            ParamKey.Ph to 1.0f, ParamKey.Salinity to 0.9f, ParamKey.Phosphorus to 1.0f,
            ParamKey.Potassium to 1.0f,
        )
        var num = 0f; var den = 0f
        params.forEach { p ->
            val w = weights[p.key] ?: return@forEach
            num += pointsFor(p.level) * w; den += w
        }
        return if (den == 0f) 0 else (num / den).roundToInt().coerceIn(0, 100)
    }

    private fun pointsFor(level: ParamLevel) = when (level) {
        ParamLevel.Optimal -> 100f; ParamLevel.Marginal -> 65f
        ParamLevel.High -> 45f; ParamLevel.Low -> 30f; ParamLevel.Unknown -> 60f
    }

    private fun headline(score: Int, params: List<SoilParameter>, hasSoil: Boolean): String {
        if (!hasSoil) return strings.get(R.string.hl_no_soil)
        val band = strings.get(
            when {
                score >= 75 -> R.string.hl_band_healthy
                score >= 60 -> R.string.hl_band_fair
                score >= 45 -> R.string.hl_band_attention
                else -> R.string.hl_band_poor
            },
        )
        val issues = params
            .filter { it.key != ParamKey.Clay && (it.level == ParamLevel.Low || it.level == ParamLevel.High) }
            .sortedByDescending { if (it.level == ParamLevel.Low || it.level == ParamLevel.High) 2 else 1 }
            .take(2)
            .joinToString(", ") { paramShortName(it.key) }
        return if (issues.isBlank()) band else strings.get(R.string.hl_with_issues, band, issues)
    }

    /** Short farmer-facing parameter name for the headline's "watch …" list. */
    private fun paramShortName(key: ParamKey): String = strings.get(
        when (key) {
            ParamKey.OrganicCarbon -> R.string.param_short_organic_carbon
            ParamKey.Moisture -> R.string.param_short_moisture
            ParamKey.Clay -> R.string.param_short_clay
            ParamKey.OrganicMatter -> R.string.param_short_organic_matter
            ParamKey.Cec -> R.string.param_short_cec
            ParamKey.Nitrogen -> R.string.param_short_nitrogen
            ParamKey.Ph -> R.string.param_short_ph
            ParamKey.Salinity -> R.string.param_short_salinity
            ParamKey.Phosphorus -> R.string.param_short_phosphorus
            ParamKey.Potassium -> R.string.param_short_potassium
        },
    )

    // --- Notes ---
    private fun noteFor(key: ParamKey, level: ParamLevel, value: Float): String = when (key) {
        ParamKey.OrganicCarbon -> strings.get(
            when (level) {
                ParamLevel.Low -> R.string.note_oc_low
                ParamLevel.Marginal -> R.string.note_oc_marginal
                ParamLevel.High -> R.string.note_oc_high
                else -> R.string.note_oc_ok
            },
        )
        ParamKey.OrganicMatter -> strings.get(if (level == ParamLevel.Low) R.string.note_om_low else R.string.note_om_ok)
        ParamKey.Moisture -> strings.get(
            when (level) {
                ParamLevel.Low -> R.string.note_moisture_low
                ParamLevel.High -> R.string.note_moisture_high
                else -> R.string.note_moisture_ok
            },
        )
        ParamKey.Clay -> textureNote(value)
        ParamKey.Cec -> strings.get(if (level == ParamLevel.Low) R.string.note_cec_low else R.string.note_cec_ok)
        ParamKey.Nitrogen -> nutrientNote(R.string.nutrient_name_nitrogen, level)
        ParamKey.Phosphorus -> nutrientNote(R.string.nutrient_name_phosphorus, level)
        ParamKey.Potassium -> nutrientNote(R.string.nutrient_name_potassium, level)
        ParamKey.Ph -> strings.get(
            when {
                level == ParamLevel.Low -> R.string.note_ph_acidic  // crop-specific limits
                level == ParamLevel.High -> R.string.note_ph_alkaline
                else -> R.string.note_ph_ok
            },
        )
        ParamKey.Salinity -> strings.get(
            when (level) {
                ParamLevel.High -> R.string.note_salinity_high
                ParamLevel.Marginal -> R.string.note_salinity_marginal
                else -> R.string.note_salinity_ok
            },
        )
    }

    private fun nutrientNote(nameRes: Int, level: ParamLevel): String {
        val id = when (level) {
            ParamLevel.Low -> R.string.note_nutrient_low
            ParamLevel.Marginal -> R.string.note_nutrient_marginal
            ParamLevel.High -> R.string.note_nutrient_high
            else -> R.string.note_nutrient_ok
        }
        return strings.get(id, strings.get(nameRes))
    }

    private fun textureNote(clay: Float): String {
        val t = when {
            clay < 10f -> R.string.texture_sandy
            clay < 20f -> R.string.texture_sandy_loam
            clay < 35f -> R.string.texture_loam
            clay < 45f -> R.string.texture_clay_loam
            else -> R.string.texture_clay
        }
        return strings.get(R.string.note_texture, strings.get(t))
    }
}
