package com.dotasara.phytospex.data.analyzer

import com.dotasara.phytospex.domain.model.Cause
import com.dotasara.phytospex.domain.model.Crop
import com.dotasara.phytospex.domain.model.Diagnosis
import com.dotasara.phytospex.domain.model.DiagnosisReport
import com.dotasara.phytospex.domain.model.Evidence
import com.dotasara.phytospex.domain.model.FollowUp
import com.dotasara.phytospex.domain.model.LeafEvidence
import com.dotasara.phytospex.domain.model.LeafSign
import com.dotasara.phytospex.domain.model.LeafSource
import com.dotasara.phytospex.domain.model.ParamLevel
import com.dotasara.phytospex.domain.model.RepeatGrade
import com.dotasara.phytospex.domain.model.Repeatability
import com.dotasara.phytospex.domain.model.SoilParameter
import com.dotasara.phytospex.domain.model.SoilParameter.ParamKey
import com.dotasara.phytospex.domain.model.YellowPattern
import kotlin.math.exp

/**
 * Weighs the possible causes of a crop problem against each other, the way an
 * agronomist does: start from how common each cause is for this crop, then let
 * every piece of evidence — soil scan, leaf photo, which leaves are yellow —
 * push the odds up or down. Soil and leaf evidence are combined, not shown side
 * by side, so "yellow leaves + low soil N" and "yellow young leaves + pH 8.6"
 * lead to different answers.
 *
 * Model: per-cause log-odds. Prior from the crop profile, plus a weight for each
 * observed piece of evidence (a naive-Bayes likelihood ratio, hand-set from
 * agronomy and meant to be re-fitted on labelled field cases). Soil evidence is
 * discounted when the repeated reads disagreed, and offline colour evidence is
 * discounted against the AI's richer signs.
 *
 * When the answer is not clear, [DiagnosisReport.followUp] names the single
 * cheapest thing that would separate the top candidates — a leaf photo, a
 * one-tap "old or young leaves?" question, a close-up of a lesion, or a rescan.
 *
 * Pure: no Android, no strings. The UI resolves causes and evidence to text.
 */
object DiagnosisEngine {

    /** A cause is reported at or above this probability. */
    const val REPORT_P = 0.35f
    /** The top cause is "clear" at or above this, with a margin over the next. */
    const val CONFIDENT_P = 0.6f
    private const val MARGIN = 0.15f
    private const val BASE_PRIOR = -2.2f // ≈ 10 %

    private val mobile = setOf(Cause.Nitrogen, Cause.Phosphorus, Cause.Potassium)
    private val immobile = setOf(Cause.Iron, Cause.Zinc, Cause.Sulphur, Cause.Boron)
    private val nutrients = mobile + immobile

    fun diagnose(
        params: List<SoilParameter>,
        crop: Crop,
        leaf: LeafEvidence? = null,
        pattern: YellowPattern = YellowPattern.Unknown,
        repeatability: Repeatability? = null,
    ): DiagnosisReport {
        val profile = CropProfiles.of(crop)
        val s = Scores()

        // --- Priors from the crop ---
        Cause.entries.forEach { s.add(it, BASE_PRIOR, null) }
        profile.sensitive.forEach { s.add(it, 0.6f, Evidence.CropSensitive) }
        if (profile.fixesNitrogen) s.add(Cause.Nitrogen, -1.2f, Evidence.CropFixesNitrogen)
        if (profile.flooded) s.add(Cause.Zinc, 0.3f, Evidence.FloodedCrop)

        // --- Soil evidence, discounted when the reads disagreed ---
        val soilW = when (repeatability?.grade) {
            RepeatGrade.Good -> 1f
            RepeatGrade.Fair, null -> 0.75f
            RepeatGrade.Poor -> 0.4f
        }
        soilEvidence(params.associateBy { it.key }, profile, s, soilW)

        // --- Leaf evidence ---
        // The farmer's own answer wins over one read off a photo.
        leaf?.let { leafEvidence(it, s, usePattern = pattern == YellowPattern.Unknown) }
        patternEvidence(pattern, s)

        // --- Rank ---
        val ranked = Cause.entries
            .map { c -> Diagnosis(c, sigmoid(s.logit(c)), s.evidenceFor(c)) }
            .sortedByDescending { it.probability }
        val reported = ranked.filter { it.probability >= REPORT_P }.take(4)
        val top = ranked[0]
        val second = ranked[1]
        val confident = top.probability >= CONFIDENT_P && top.probability - second.probability >= MARGIN

        return DiagnosisReport(
            diagnoses = reported.map { it.copy(probability = round2(it.probability)) },
            followUp = followUp(ranked, confident, leaf, pattern, repeatability, params.isNotEmpty()),
            confident = confident,
            healthy = reported.isEmpty(),
        )
    }

    private fun soilEvidence(by: Map<ParamKey, SoilParameter>, p: CropProfile, s: Scores, w: Float) {
        fun add(c: Cause, v: Float, e: Evidence) = s.add(c, v * w, e)

        by[ParamKey.Nitrogen]?.let {
            when (it.level) {
                ParamLevel.Low -> add(Cause.Nitrogen, 1.6f, Evidence.SoilNLow)
                ParamLevel.Marginal -> add(Cause.Nitrogen, 0.6f, Evidence.SoilNLow)
                ParamLevel.Optimal, ParamLevel.High -> s.add(Cause.Nitrogen, -0.8f * w, null)
                else -> Unit
            }
        }
        by[ParamKey.Phosphorus]?.let {
            if (it.level == ParamLevel.Low) add(Cause.Phosphorus, 1.4f, Evidence.SoilPLow)
            else if (it.level == ParamLevel.Optimal) s.add(Cause.Phosphorus, -0.6f * w, null)
        }
        by[ParamKey.Potassium]?.let {
            if (it.level == ParamLevel.Low) add(Cause.Potassium, 1.4f, Evidence.SoilKLow)
            else if (it.level == ParamLevel.Optimal) s.add(Cause.Potassium, -0.6f * w, null)
        }
        by[ParamKey.OrganicCarbon]?.let {
            when (it.level) {
                ParamLevel.Low -> {
                    add(Cause.Sulphur, 0.8f, Evidence.SoilOcVeryLow)
                    add(Cause.Nitrogen, 0.6f, Evidence.SoilOcVeryLow)
                    add(Cause.Zinc, 0.5f, Evidence.SoilOcVeryLow)
                    add(Cause.Boron, 0.3f, Evidence.SoilOcVeryLow)
                }
                ParamLevel.Marginal -> {
                    add(Cause.Sulphur, 0.4f, Evidence.SoilOcLow)
                    add(Cause.Zinc, 0.25f, Evidence.SoilOcLow)
                }
                else -> Unit
            }
        }
        by[ParamKey.Clay]?.takeIf { it.value < 15f }?.let {
            add(Cause.Potassium, 0.4f, Evidence.SoilSandy)
            add(Cause.Boron, 0.4f, Evidence.SoilSandy)
            add(Cause.Sulphur, 0.3f, Evidence.SoilSandy)
            add(Cause.Nitrogen, 0.3f, Evidence.SoilSandy)
            add(Cause.WaterStress, 0.3f, Evidence.SoilSandy)
        }
        by[ParamKey.Ph]?.let {
            val ph = it.value
            when {
                ph < p.phLow -> {
                    add(Cause.Acidity, 2.0f, Evidence.SoilPhLow)
                    add(Cause.Phosphorus, 0.4f, Evidence.SoilPhLow)
                }
                ph > p.phHigh -> {
                    add(Cause.Alkalinity, 1.8f, Evidence.SoilPhVeryHigh)
                    add(Cause.Iron, 1.0f, Evidence.SoilPhVeryHigh)
                    add(Cause.Zinc, 0.9f, Evidence.SoilPhVeryHigh)
                    add(Cause.Phosphorus, 0.3f, Evidence.SoilPhVeryHigh)
                }
                ph > p.phOptHigh -> {
                    add(Cause.Iron, 0.5f, Evidence.SoilPhHigh)
                    add(Cause.Zinc, 0.5f, Evidence.SoilPhHigh)
                }
                ph in p.phOptLow..p.phOptHigh -> {
                    s.add(Cause.Acidity, -1.0f * w, null)
                    s.add(Cause.Alkalinity, -1.0f * w, null)
                }
            }
        }
        by[ParamKey.Salinity]?.let {
            when (it.level) {
                ParamLevel.High -> add(Cause.Salinity, 2.2f, Evidence.SoilEcHigh)
                ParamLevel.Marginal -> add(Cause.Salinity, 0.8f, Evidence.SoilEcHigh)
                ParamLevel.Optimal -> s.add(Cause.Salinity, -1.0f * w, null)
                else -> Unit
            }
        }
        by[ParamKey.Moisture]?.let {
            when {
                it.value < p.moistureLow -> add(Cause.WaterStress, 1.8f, Evidence.SoilMoistureLow)
                it.value > 32f && !p.flooded -> {
                    add(Cause.Waterlogging, 1.4f, Evidence.SoilMoistureHigh)
                    add(Cause.Nitrogen, 0.3f, Evidence.SoilMoistureHigh) // denitrification/leaching
                }
                else -> s.add(Cause.WaterStress, -0.5f * w, null)
            }
        }
    }

    private fun leafEvidence(leaf: LeafEvidence, s: Scores, usePattern: Boolean) {
        val w = if (leaf.source == LeafSource.Ai) 1f else 0.7f
        fun add(c: Cause, v: Float, e: Evidence) = s.add(c, v * w, e)
        val signs = leaf.signs

        val yellow = leaf.yellowFrac > 0.25f || LeafSign.UniformYellowing in signs
        val green = (leaf.greenFrac > 0.75f && leaf.yellowFrac < 0.1f && leaf.brownFrac < 0.08f) ||
            (LeafSign.Healthy in signs && signs.size == 1)
        val brown = leaf.brownFrac > 0.12f || LeafSign.Necrosis in signs

        if (yellow) {
            add(Cause.Nitrogen, 0.9f, Evidence.LeafYellow)
            add(Cause.Sulphur, 0.6f, Evidence.LeafYellow)
            add(Cause.Iron, 0.5f, Evidence.LeafYellow)
            add(Cause.Zinc, 0.4f, Evidence.LeafYellow)
            add(Cause.Potassium, 0.3f, Evidence.LeafYellow)
            add(Cause.Waterlogging, 0.4f, Evidence.LeafYellow)
            if (LeafSign.UniformYellowing in signs) add(Cause.Nitrogen, 0.4f, Evidence.LeafYellow)
        }
        if (green) {
            (nutrients + Cause.Salinity).forEach { s.add(it, -0.9f * w, Evidence.LeafGreen) }
            s.add(Cause.PestOrDisease, -0.5f * w, Evidence.LeafGreen)
        }
        if (brown) {
            add(Cause.PestOrDisease, 0.8f, Evidence.LeafBrown)
            add(Cause.Potassium, 0.6f, Evidence.LeafBrown)
            add(Cause.Salinity, 0.5f, Evidence.LeafBrown)
            add(Cause.WaterStress, 0.4f, Evidence.LeafBrown)
        }
        if (LeafSign.InterveinalChlorosis in signs) {
            add(Cause.Iron, 1.4f, Evidence.LeafInterveinal)
            add(Cause.Zinc, 1.1f, Evidence.LeafInterveinal)
            s.add(Cause.Nitrogen, -0.5f * w, null)
        }
        if (LeafSign.MarginScorch in signs) {
            add(Cause.Potassium, 1.5f, Evidence.LeafMarginScorch)
            add(Cause.Salinity, 0.8f, Evidence.LeafMarginScorch)
        }
        if (LeafSign.PurpleTint in signs) add(Cause.Phosphorus, 1.6f, Evidence.LeafPurple)
        if (LeafSign.Spots in signs || LeafSign.Lesions in signs) {
            add(Cause.PestOrDisease, 2.0f, Evidence.LeafSpotsOrLesions)
            add(Cause.Zinc, 0.3f, Evidence.LeafSpotsOrLesions) // e.g. "khaira" in rice
        }
        if (LeafSign.PestDamage in signs) add(Cause.PestOrDisease, 2.5f, Evidence.LeafPest)
        if (LeafSign.Wilting in signs) {
            add(Cause.WaterStress, 1.4f, Evidence.LeafWilting)
            add(Cause.PestOrDisease, 0.6f, Evidence.LeafWilting)
            add(Cause.Salinity, 0.4f, Evidence.LeafWilting)
        }
        // A pattern read off the photo by the AI counts like the farmer's answer.
        if (usePattern) patternEvidence(leaf.pattern, s)
    }

    private fun patternEvidence(pattern: YellowPattern, s: Scores) {
        when (pattern) {
            YellowPattern.OldLeaves -> {
                s.add(Cause.Nitrogen, 1.2f, Evidence.PatternOldLeaves)
                s.add(Cause.Potassium, 0.9f, Evidence.PatternOldLeaves)
                s.add(Cause.Phosphorus, 0.5f, Evidence.PatternOldLeaves)
                s.add(Cause.Sulphur, -1.0f, null)
                s.add(Cause.Iron, -1.2f, null)
                s.add(Cause.Zinc, -0.3f, null)
                s.add(Cause.Boron, -1.0f, null)
            }
            YellowPattern.YoungLeaves -> {
                s.add(Cause.Iron, 1.2f, Evidence.PatternYoungLeaves)
                s.add(Cause.Sulphur, 1.2f, Evidence.PatternYoungLeaves)
                s.add(Cause.Zinc, 0.6f, Evidence.PatternYoungLeaves)
                s.add(Cause.Boron, 0.8f, Evidence.PatternYoungLeaves)
                s.add(Cause.Nitrogen, -1.2f, null)
                s.add(Cause.Potassium, -0.8f, null)
            }
            YellowPattern.AllLeaves -> {
                s.add(Cause.Nitrogen, 0.4f, Evidence.PatternAllLeaves)
                s.add(Cause.Sulphur, 0.4f, Evidence.PatternAllLeaves)
                s.add(Cause.Waterlogging, 0.4f, Evidence.PatternAllLeaves)
                s.add(Cause.WaterStress, 0.3f, Evidence.PatternAllLeaves)
            }
            YellowPattern.NoYellowing -> {
                s.add(Cause.Nitrogen, -1.0f, Evidence.PatternNone)
                s.add(Cause.Sulphur, -0.8f, null)
                s.add(Cause.Iron, -1.0f, null)
                s.add(Cause.Zinc, -0.5f, null)
            }
            YellowPattern.Unknown -> Unit
        }
    }

    /** The one next step that would best settle an unclear result. */
    private fun followUp(
        ranked: List<Diagnosis>,
        confident: Boolean,
        leaf: LeafEvidence?,
        pattern: YellowPattern,
        repeatability: Repeatability?,
        hasSoil: Boolean,
    ): FollowUp? {
        if (hasSoil && repeatability?.grade == RepeatGrade.Poor) return FollowUp.Rescan
        val top = ranked[0]
        val contenders = ranked.filter { it.probability >= REPORT_P }.take(3).map { it.cause }
        if (leaf == null && (!confident || top.cause in nutrients) && top.probability >= REPORT_P) {
            return FollowUp.LeafPhoto
        }
        val disease = ranked.first { it.cause == Cause.PestOrDisease }.probability
        val patternKnown = pattern != YellowPattern.Unknown ||
            (leaf?.pattern ?: YellowPattern.Unknown) != YellowPattern.Unknown
        val mixed = contenders.any { it in mobile } && contenders.any { it in immobile }
        if (!patternKnown && (mixed || !confident && contenders.any { it in nutrients })) {
            return FollowUp.YellowPattern
        }
        if (disease in 0.2f..CONFIDENT_P && leaf?.source != LeafSource.Ai) return FollowUp.LesionCloseUp
        return null
    }

    /** Running log-odds per cause, with the evidence that raised each. */
    private class Scores {
        private val logits = HashMap<Cause, Float>()
        private val support = HashMap<Cause, MutableMap<Evidence, Float>>()

        fun add(c: Cause, v: Float, e: Evidence?) {
            logits[c] = (logits[c] ?: 0f) + v
            if (e != null && v > 0f) {
                val m = support.getOrPut(c) { LinkedHashMap() }
                m[e] = (m[e] ?: 0f) + v
            }
        }

        fun logit(c: Cause) = logits[c] ?: BASE_PRIOR

        fun evidenceFor(c: Cause): List<Evidence> =
            support[c].orEmpty().entries
                .filter { it.key != Evidence.CropSensitive || support[c].orEmpty().size == 1 }
                .sortedByDescending { it.value }
                .map { it.key }
                .take(4)
    }

    private fun sigmoid(x: Float) = (1.0 / (1.0 + exp(-x.toDouble()))).toFloat()
    private fun round2(v: Float) = (v * 100f).toInt() / 100f
}
