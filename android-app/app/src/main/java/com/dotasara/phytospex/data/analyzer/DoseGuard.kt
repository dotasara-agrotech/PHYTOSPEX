package com.dotasara.phytospex.data.analyzer

import androidx.annotation.StringRes
import com.dotasara.phytospex.R
import com.dotasara.phytospex.domain.model.Recommendation
import com.dotasara.phytospex.util.StringProvider

/**
 * Safety net over fertilizer/amendment **doses** before they're ever shown to a
 * farmer. The on-device [RecommendationEngine] doses are hand-authored and safe,
 * but when online the Gemini layer ([com.dotasara.phytospex.data.ai.SoilAdvisor])
 * *replaces* the recommendations — and an LLM can hallucinate a dangerous amount
 * ("urea 500 kg/acre", "5 tonnes DAP"). Over-applying urea scorches crops and
 * pollutes groundwater, so an unsafe number must never reach the screen.
 *
 * Approach (deliberately conservative — avoid mangling good advice):
 *  1. parse the largest quantity in a dose and normalise it to **kg/acre**,
 *  2. identify the product(s) named and take the *highest* safe ceiling among them
 *     (so a legit multi-product dose like "DAP … or SSP …" isn't false-flagged),
 *  3. only when the parsed amount clearly exceeds the ceiling, cap the dose to a
 *     safe range and append a caution. Unparseable or in-range doses are untouched.
 */
object DoseGuard {

    private data class Product(val keys: List<String>, val maxKgPerAcre: Double, @StringRes val safeRes: Int)

    // Indicative single-application safe ceilings (kg/acre). Generous on purpose —
    // the goal is catching gross over-application, not second-guessing agronomy.
    private val products = listOf(
        Product(listOf("urea"), 130.0, R.string.dose_safe_urea),
        Product(listOf("dap", "diammonium"), 70.0, R.string.dose_safe_dap),
        Product(listOf("ssp", "single super"), 150.0, R.string.dose_safe_ssp),
        Product(listOf("muriate", "mop"), 60.0, R.string.dose_safe_mop),
        Product(listOf("sulphate of potash", "sop"), 60.0, R.string.dose_safe_sop),
        Product(listOf("gypsum"), 2000.0, R.string.dose_safe_gypsum),
        Product(listOf("lime"), 4000.0, R.string.dose_safe_lime),
        Product(listOf("zinc"), 12.0, R.string.dose_safe_zinc),
        Product(listOf("boron", "borax"), 4.0, R.string.dose_safe_borax),
        Product(listOf("farmyard", "fym", "manure", "compost", "vermicompost"), 15000.0, R.string.dose_safe_fym),
    )

    // If we can't identify the product but it's clearly a chemical fertilizer, use
    // this; anything above ABSURD is nonsense regardless of product.
    private const val GENERIC_CHEM_CEILING = 300.0
    private const val ABSURD_CEILING = 20_000.0

    fun sanitize(recommendations: List<Recommendation>, strings: StringProvider): List<Recommendation> =
        recommendations.map { guard(it, strings) }

    private fun guard(rec: Recommendation, strings: StringProvider): Recommendation {
        val dose = rec.dose ?: return rec
        // Parse the largest quantity in the dose, normalised to kg/acre (shared
        // parser so the calculator costs the same number we validate here).
        val amount = DoseParser.maxKgPerAcre(dose) ?: return rec // no parseable quantity → leave as-is

        val hay = (rec.title + " " + dose).lowercase()
        val matched = products.filter { p -> p.keys.any { hay.contains(it) } }
        val ceiling = when {
            matched.isNotEmpty() -> matched.maxOf { it.maxKgPerAcre }
            isChemicalFertilizer(hay) -> GENERIC_CHEM_CEILING
            else -> ABSURD_CEILING
        }
        if (amount <= ceiling) return rec // within safe range → untouched

        val safe = if (matched.size == 1) strings.get(matched.first().safeRes) else strings.get(R.string.dose_safe_generic)
        return rec.copy(dose = safe, reason = rec.reason.trimEnd() + "  " + strings.get(R.string.dose_caution))
    }

    private fun isChemicalFertilizer(hay: String): Boolean =
        listOf("urea", "npk", "fertilizer", "fertiliser", "nitrogen", "phosph", "potash", "potassium").any { hay.contains(it) }
}
