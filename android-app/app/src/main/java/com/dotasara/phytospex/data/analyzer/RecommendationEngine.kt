package com.dotasara.phytospex.data.analyzer

import com.dotasara.phytospex.R
import com.dotasara.phytospex.domain.model.Crop
import com.dotasara.phytospex.domain.model.CropStage
import com.dotasara.phytospex.domain.model.Cause
import com.dotasara.phytospex.domain.model.DiagnosisReport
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

    /**
     * Actions for causes the diagnosis engine found likely that the soil rules
     * above did not already cover — the micronutrients no probe measures (Zn,
     * Fe, S, B) once leaf signs back them up, and N/P/K or salinity when leaf
     * signs confirm a problem the soil reading only hinted at. Each carries
     * [Recommendation.fromDiagnosis] so a later re-diagnosis replaces them.
     * Pest/disease never gets a chemical dose here: the farmer is sent to
     * confirm first, as the pest catalogue's safety rules require.
     */
    fun fromDiagnosis(
        report: DiagnosisReport,
        existing: List<Recommendation>,
        crop: Crop,
        strings: StringProvider,
    ): List<Recommendation> {
        val titles = existing.map { it.title }.toSet()
        val out = mutableListOf<Recommendation>()
        report.diagnoses.forEach { d ->
            val pct = (d.probability * 100).toInt()
            if (d.cause == Cause.PestOrDisease) {
                if (d.probability >= DiagnosisEngine.REPORT_P) out += Recommendation(
                    RecommendationKind.Practice,
                    title = strings.get(R.string.rec_pest_title),
                    dose = null,
                    reason = strings.get(R.string.rec_pest_reason, pct),
                    priority = 1,
                    fromDiagnosis = true,
                )
                return@forEach
            }
            if (d.probability < DX_ACTION_P) return@forEach
            val spec = dxAction(d.cause, crop, strings) ?: return@forEach
            if (spec.title in titles) return@forEach
            out += Recommendation(
                spec.kind,
                title = spec.title,
                dose = spec.dose,
                reason = strings.get(R.string.rec_dx_reason, strings.get(causeNameRes(d.cause)), pct),
                priority = spec.priority,
                fromDiagnosis = true,
            )
        }
        return out
    }

    /** Diagnosis probability at which an action is suggested. */
    const val DX_ACTION_P = 0.5f

    private data class Action(val kind: RecommendationKind, val title: String, val dose: String?, val priority: Int)

    private fun dxAction(cause: Cause, crop: Crop, s: StringProvider): Action? = when (cause) {
        Cause.Nitrogen -> Action(RecommendationKind.Fertilizer, s.get(R.string.rec_n_title), ureaDose(crop, s), 1)
        Cause.Phosphorus -> Action(RecommendationKind.Fertilizer, s.get(R.string.rec_p_title), s.get(R.string.rec_p_dose), 2)
        Cause.Potassium -> Action(RecommendationKind.Fertilizer, s.get(R.string.rec_k_title), s.get(R.string.rec_k_dose), 2)
        Cause.Zinc -> Action(RecommendationKind.Fertilizer, s.get(R.string.rec_zn_title), s.get(R.string.rec_zn_dose), 2)
        Cause.Iron -> Action(RecommendationKind.Fertilizer, s.get(R.string.rec_fe_title), s.get(R.string.rec_fe_dose), 2)
        Cause.Sulphur -> Action(RecommendationKind.Fertilizer, s.get(R.string.rec_s_title), s.get(R.string.rec_s_dose), 2)
        Cause.Boron -> Action(RecommendationKind.Fertilizer, s.get(R.string.rec_b_title), s.get(R.string.rec_b_dose), 3)
        Cause.Salinity -> Action(RecommendationKind.Practice, s.get(R.string.rec_salinity_title), s.get(R.string.rec_salinity_dose), 1)
        Cause.Acidity -> Action(RecommendationKind.Amendment, s.get(R.string.rec_lime_title), s.get(R.string.rec_lime_dose), 1)
        Cause.Alkalinity -> Action(RecommendationKind.Amendment, s.get(R.string.rec_gypsum_title), s.get(R.string.rec_gypsum_dose), 2)
        Cause.WaterStress -> Action(RecommendationKind.Irrigation, s.get(R.string.rec_moisture_low_title), s.get(R.string.rec_moisture_low_dose), 2)
        Cause.Waterlogging -> Action(RecommendationKind.Irrigation, s.get(R.string.rec_moisture_high_title), s.get(R.string.rec_moisture_high_dose), 2)
        Cause.PestOrDisease -> null
    }

    /** Farmer-facing name of a cause (shared with the result screen). */
    fun causeNameRes(cause: Cause): Int = when (cause) {
        Cause.Nitrogen -> R.string.dx_cause_nitrogen
        Cause.Phosphorus -> R.string.dx_cause_phosphorus
        Cause.Potassium -> R.string.dx_cause_potassium
        Cause.Sulphur -> R.string.dx_cause_sulphur
        Cause.Zinc -> R.string.dx_cause_zinc
        Cause.Iron -> R.string.dx_cause_iron
        Cause.Boron -> R.string.dx_cause_boron
        Cause.Salinity -> R.string.dx_cause_salinity
        Cause.Acidity -> R.string.dx_cause_acidity
        Cause.Alkalinity -> R.string.dx_cause_alkalinity
        Cause.WaterStress -> R.string.dx_cause_water_stress
        Cause.Waterlogging -> R.string.dx_cause_waterlogging
        Cause.PestOrDisease -> R.string.dx_cause_pest_disease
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
