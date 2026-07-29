package com.dotasara.phytospex.data.analyzer

import com.dotasara.phytospex.domain.model.FertilizerLineItem
import com.dotasara.phytospex.domain.model.FertilizerPlan
import com.dotasara.phytospex.domain.model.Recommendation
import com.dotasara.phytospex.domain.model.RecommendationKind

/**
 * Turns the fertilizer/amendment [Recommendation]s into a costed shopping list
 * for the farmer's actual plot area: for each input we know a product for, it
 * reads the per-acre dose (via [DoseParser], the same numbers [DoseGuard]
 * validates), scales to the area, and prices it from [FertilizerCatalog].
 *
 * Pure and stateless (like [SpectrumQuality]/[DoseGuard]) so it is verifiable
 * outside the app. Only recommendations that (a) are Fertilizer/Amendment, (b)
 * name a catalog product, and (c) carry a parseable quantity produce a line —
 * advice like "confirm with a lime-requirement test" or "improve drainage" is
 * skipped, so nothing costless or non-purchasable shows up.
 */
object FertilizerCalculator {

    const val DEFAULT_AREA_ACRES = 1.0

    fun plan(recommendations: List<Recommendation>, areaAcres: Double): FertilizerPlan {
        val area = if (areaAcres > 0.0) areaAcres else DEFAULT_AREA_ACRES
        val items = recommendations.mapNotNull { lineItem(it, area) }
        val total = items.sumOf { it.costRupees }
        return FertilizerPlan(area, items, total)
    }

    private fun lineItem(rec: Recommendation, area: Double): FertilizerLineItem? {
        if (rec.kind != RecommendationKind.Fertilizer && rec.kind != RecommendationKind.Amendment) return null
        val dose = rec.dose ?: return null
        val hay = (rec.title + " " + dose).lowercase()
        val product = FertilizerCatalog.match(hay) ?: return null
        val perAcreKg = DoseParser.firstKgPerAcreMid(dose) ?: return null
        if (perAcreKg <= 0.0) return null

        val totalKg = perAcreKg * area
        val bags = if (product.bulk) 0.0 else totalKg / product.bagKg
        val cost = totalKg * product.pricePerKg
        return FertilizerLineItem(
            productRes = product.displayRes,
            nutrientRes = product.nutrientRes,
            perAcreKg = perAcreKg,
            totalKg = totalKg,
            bagKg = product.bagKg,
            bags = bags,
            pricePerKg = product.pricePerKg,
            costRupees = cost,
            bulk = product.bulk,
        )
    }
}
