package com.dotasara.phytospex.data.advisory

import com.dotasara.phytospex.R
import com.dotasara.phytospex.data.analyzer.DoseParser
import com.dotasara.phytospex.data.analyzer.FertilizerCatalog
import com.dotasara.phytospex.data.net.PortalConfig
import com.dotasara.phytospex.data.prefs.SessionManager
import com.dotasara.phytospex.domain.model.Crop
import com.dotasara.phytospex.domain.model.Recommendation
import com.dotasara.phytospex.domain.model.SoilParameter
import com.dotasara.phytospex.util.StringProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.math.roundToInt

/**
 * App-side of **F10 — grounded advisory** (portal API Part E-ADV).
 *
 * The portal owns the agronomy: a curated ICAR / Soil Health Card corpus with
 * per-parameter safe dose envelopes. This repository borrows it twice —
 * [ground] before the model speaks (so Gemini reasons from sourced bands), and
 * [clamp] after (so a dose that still came back too high is cut to the sourced
 * maximum, not merely flagged).
 *
 * Every call is best-effort by design. No portal configured, no token, no
 * network, a 500 — all return null / the input unchanged, and the caller keeps
 * the on-device rule-engine advice. [com.dotasara.phytospex.data.analyzer.DoseGuard]
 * still runs last as the offline safety net; this layer makes the *online* path
 * defensible, it does not replace the local one.
 */
@Singleton
class AdvisoryRepository @Inject constructor(
    private val api: AdvisoryApi,
    private val session: SessionManager,
    private val strings: StringProvider,
) {

    val enabled: Boolean get() = PortalConfig.isConfigured

    /** Source-cited grounding for a scan, or null if unavailable. */
    suspend fun ground(crop: Crop, parameters: List<SoilParameter>): GroundResponse? {
        if (!enabled || parameters.isEmpty()) return null
        val body = GroundRequest(
            crop = crop.takeIf { it != Crop.None }?.name,
            parameters = parameters.map { GroundParam(it.key.name, it.level.name, it.value) },
        )
        return call { api.ground(bearer(), body) }?.takeIf { it.promptContext.isNotBlank() }
    }

    /**
     * Validate the model's doses against the corpus and **rewrite** any the portal
     * clamped. Returns [recommendations] unchanged when the portal can't be reached
     * or has nothing to say — never fewer, never reordered.
     */
    suspend fun clamp(crop: Crop, recommendations: List<Recommendation>): List<Recommendation> {
        if (!enabled || recommendations.isEmpty()) return recommendations

        // Only recs we can express as {product, dosePerAcre} are checkable.
        val checkable = recommendations.mapIndexedNotNull { index, rec ->
            val dose = rec.dose ?: return@mapIndexedNotNull null
            val product = FertilizerCatalog.match((rec.title + " " + dose).lowercase())
                ?: return@mapIndexedNotNull null
            val kg = DoseParser.firstKgPerAcreMid(dose) ?: return@mapIndexedNotNull null
            Checkable(index, product.id, kg)
        }
        if (checkable.isEmpty()) return recommendations

        val body = ValidateRequest(
            crop = crop.takeIf { it != Crop.None }?.name,
            items = checkable.map { ValidateItem(it.productId, it.kgPerAcre) },
        )
        val response = call { api.validate(bearer(), body) } ?: return recommendations

        // Nutrients the portal says are over the safe ceiling in total.
        val excessive = response.nutrientTotals
            .filterValues { it.status == "excessive" }
            .keys

        val out = recommendations.toMutableList()
        checkable.forEachIndexed { i, item ->
            val verdict = response.items.getOrNull(i) ?: return@forEachIndexed
            val rec = out[item.index]

            // 1. An amendment the portal capped → replace the dose with the safe max.
            val capped = verdict.clampedDosePerAcre
            if (capped != null && capped > 0) {
                out[item.index] = rec.copy(
                    dose = strings.get(R.string.advisory_dose_capped, fmt(capped)),
                    reason = withCaution(rec.reason),
                )
                return@forEachIndexed
            }

            // 2. A fertilizer counted into a nutrient total that is over the ceiling.
            //    We can't attribute the excess to one product, so we caution rather
            //    than silently rewrite a number the corpus didn't actually set.
            if (verdict.status == "counted" && nutrientsOf(item.productId).any { it in excessive }) {
                out[item.index] = rec.copy(reason = withCaution(rec.reason))
            }
        }
        return out
    }

    // --- internals ---

    private data class Checkable(val index: Int, val productId: String, val kgPerAcre: Double)

    /** Which nutrient totals a product contributes to, matching the portal's keys. */
    private fun nutrientsOf(productId: String): Set<String> = when (productId) {
        "urea" -> setOf("N")
        "dap" -> setOf("N", "P2O5")
        "ssp" -> setOf("P2O5")
        "mop", "sop" -> setOf("K2O")
        else -> emptySet()
    }

    private fun withCaution(reason: String): String =
        if (reason.contains(strings.get(R.string.dose_caution))) reason
        else reason.trimEnd() + "  " + strings.get(R.string.dose_caution)

    private suspend fun bearer(): String? = session.token()?.let { "Bearer $it" }

    private suspend fun <T> call(block: suspend () -> T): T? = withContext(Dispatchers.IO) {
        runCatching { block() }.getOrNull()
    }

    private fun fmt(v: Double): String =
        if (v >= 10) v.roundToInt().toString() else "%.1f".format(v)
}
