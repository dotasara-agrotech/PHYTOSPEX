package com.dotasara.phytospex.data.analyzer

import com.dotasara.phytospex.R
import com.dotasara.phytospex.domain.model.Crop
import com.dotasara.phytospex.domain.model.CropStage
import com.dotasara.phytospex.domain.model.ParamLevel
import com.dotasara.phytospex.domain.model.Recommendation
import com.dotasara.phytospex.domain.model.RecommendationKind
import com.dotasara.phytospex.domain.model.SoilParameter
import com.dotasara.phytospex.domain.model.SoilParameter.ParamKey
import com.dotasara.phytospex.util.StringProvider

/**
 * Turns classified soil parameters into ranked, plain-language actions. Rules
 * are intentionally transparent and conservative; doses are indicative per-acre
 * starting points (split as advised), not a prescription — the UI says so.
 *
 * All farmer-facing text is resolved through [StringProvider] so the advice is
 * generated in the in-app language (English / हिन्दी) at scan time — the offline
 * counterpart to Gemini's online, language-aware enrichment.
 *
 * When a crop [CropStage] is known, nitrogen advice is *timed* to the stage (a
 * top-dress at tillering is useful; the same nitrogen at grain fill is not). The
 * measured amounts never change — only the timing guidance — so a stage never
 * makes the advice unsafe. Amounts still pass [DoseGuard] downstream.
 */
object RecommendationEngine {

    fun recommend(
        params: List<SoilParameter>,
        crop: Crop,
        strings: StringProvider,
        stage: CropStage? = null,
    ): List<Recommendation> {
        val byKey = params.associateBy { it.key }
        val out = mutableListOf<Recommendation>()

        byKey[ParamKey.Ph]?.let { ph ->
            when (ph.level) {
                ParamLevel.Low -> out += Recommendation(
                    RecommendationKind.Amendment,
                    title = strings.get(R.string.rec_lime_title),
                    dose = strings.get(R.string.rec_lime_dose),
                    reason = strings.get(R.string.rec_lime_reason, fmt(ph.value)),
                    priority = 1,
                )
                ParamLevel.High -> out += Recommendation(
                    RecommendationKind.Amendment,
                    title = strings.get(R.string.rec_gypsum_title),
                    dose = strings.get(R.string.rec_gypsum_dose),
                    reason = strings.get(R.string.rec_gypsum_reason, fmt(ph.value)),
                    priority = 2,
                )
                else -> Unit
            }
        }

        byKey[ParamKey.Nitrogen]?.takeIf { it.level == ParamLevel.Low }?.let { n ->
            out += Recommendation(
                RecommendationKind.Fertilizer,
                title = strings.get(R.string.rec_n_title),
                dose = ureaDose(crop, strings),
                reason = strings.get(R.string.rec_n_reason, fmt(n.value)) + stageNitrogenNote(stage, strings),
                priority = 1,
            )
        }

        byKey[ParamKey.Phosphorus]?.takeIf { it.level == ParamLevel.Low }?.let { p ->
            out += Recommendation(
                RecommendationKind.Fertilizer,
                title = strings.get(R.string.rec_p_title),
                dose = strings.get(R.string.rec_p_dose),
                reason = strings.get(R.string.rec_p_reason, fmt(p.value)),
                priority = 2,
            )
        }

        byKey[ParamKey.Potassium]?.takeIf { it.level == ParamLevel.Low }?.let { k ->
            out += Recommendation(
                RecommendationKind.Fertilizer,
                title = strings.get(R.string.rec_k_title),
                dose = strings.get(R.string.rec_k_dose),
                reason = strings.get(R.string.rec_k_reason, fmt(k.value)),
                priority = 3,
            )
        }

        byKey[ParamKey.OrganicMatter]?.takeIf { it.level == ParamLevel.Low || it.level == ParamLevel.Marginal }?.let { om ->
            out += Recommendation(
                RecommendationKind.Amendment,
                title = strings.get(R.string.rec_om_title),
                dose = strings.get(R.string.rec_om_dose),
                reason = strings.get(R.string.rec_om_reason, levelWord(om.level, strings), fmt(om.value)),
                priority = 2,
            )
        }

        byKey[ParamKey.Salinity]?.takeIf { it.level == ParamLevel.High }?.let { ec ->
            out += Recommendation(
                RecommendationKind.Practice,
                title = strings.get(R.string.rec_salinity_title),
                dose = strings.get(R.string.rec_salinity_dose),
                reason = strings.get(R.string.rec_salinity_reason, fmt(ec.value)),
                priority = 1,
            )
        }

        byKey[ParamKey.Moisture]?.let { m ->
            when (m.level) {
                ParamLevel.Low -> out += Recommendation(
                    RecommendationKind.Irrigation,
                    title = strings.get(R.string.rec_moisture_low_title),
                    dose = strings.get(R.string.rec_moisture_low_dose),
                    reason = strings.get(R.string.rec_moisture_low_reason, fmt(m.value)),
                    priority = 3,
                )
                ParamLevel.High -> out += Recommendation(
                    RecommendationKind.Irrigation,
                    title = strings.get(R.string.rec_moisture_high_title),
                    dose = strings.get(R.string.rec_moisture_high_dose),
                    reason = strings.get(R.string.rec_moisture_high_reason, fmt(m.value)),
                    priority = 4,
                )
                else -> Unit
            }
        }

        if (out.isEmpty()) {
            out += Recommendation(
                RecommendationKind.Practice,
                title = strings.get(R.string.rec_maintain_title),
                dose = null,
                reason = strings.get(R.string.rec_maintain_reason),
                priority = 5,
            )
        }

        return out.sortedWith(compareBy({ it.priority }, { it.kind.ordinal }))
    }

    private fun ureaDose(crop: Crop, strings: StringProvider): String = strings.get(
        when (crop) {
            Crop.Rice, Crop.Sugarcane, Crop.Maize -> R.string.rec_urea_rice_maize_cane
            Crop.Wheat, Crop.Cotton -> R.string.rec_urea_wheat_cotton
            Crop.Vegetables -> R.string.rec_urea_vegetables
            Crop.Pulses -> R.string.rec_urea_pulses
            Crop.None -> R.string.rec_urea_general
        },
    )

    /** Stage-specific nitrogen *timing* (amounts are unchanged). Empty if no stage. */
    private fun stageNitrogenNote(stage: CropStage?, strings: StringProvider): String {
        val id = when (stage) {
            CropStage.Sowing -> R.string.rec_n_stage_sowing
            CropStage.Vegetative -> R.string.rec_n_stage_vegetative
            CropStage.Reproductive -> R.string.rec_n_stage_reproductive
            CropStage.Maturity -> R.string.rec_n_stage_maturity
            null -> return ""
        }
        return " " + strings.get(id)
    }

    private fun levelWord(level: ParamLevel, strings: StringProvider): String = strings.get(
        when (level) {
            ParamLevel.Low -> R.string.level_word_low
            ParamLevel.Marginal -> R.string.level_word_marginal
            ParamLevel.High -> R.string.level_word_high
            ParamLevel.Optimal -> R.string.level_word_optimal
            ParamLevel.Unknown -> R.string.level_word_unknown
        },
    )

    private fun fmt(v: Float): String =
        if (v >= 100f) v.toInt().toString() else "%.1f".format(v)
}
