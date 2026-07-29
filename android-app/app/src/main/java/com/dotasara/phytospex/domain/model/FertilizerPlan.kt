package com.dotasara.phytospex.domain.model

import androidx.annotation.StringRes

/**
 * A costed shopping list derived from the [Recommendation] doses for a given
 * plot area. Turns "Nitrogen is low → ≈ 45–55 kg/acre urea" into a concrete
 * "buy ≈ 100 kg (2.2 bags) of urea ≈ ₹600" for the farmer's actual acreage.
 *
 * This is a *derived*, transient view (recomputed from recommendations + area,
 * never persisted), so it is deliberately a plain data class — not part of the
 * serialized [SoilResult] blob. Product/nutrient names are resource ids so the
 * plan localizes with the app language (resolved in the card).
 */
data class FertilizerLineItem(
    @StringRes val productRes: Int,   // display name, e.g. R.string.fert_prod_urea
    @StringRes val nutrientRes: Int,  // e.g. R.string.fert_nut_n
    val perAcreKg: Double,    // indicative rate (dose midpoint), kg/acre
    val totalKg: Double,      // perAcreKg * areaAcres
    val bagKg: Double,        // standard retail bag size (kg)
    val bags: Double,         // totalKg / bagKg (0 for bulk inputs)
    val pricePerKg: Double,   // indicative retail ₹/kg
    val costRupees: Double,   // totalKg * pricePerKg
    val bulk: Boolean = false // true ⇒ sold loose (manure/compost); show tonnes, no bag count
)

/** The whole plan for one plot area, with a running total. */
data class FertilizerPlan(
    val areaAcres: Double,
    val items: List<FertilizerLineItem>,
    val totalCostRupees: Double,
) {
    val hasItems: Boolean get() = items.isNotEmpty()
}
