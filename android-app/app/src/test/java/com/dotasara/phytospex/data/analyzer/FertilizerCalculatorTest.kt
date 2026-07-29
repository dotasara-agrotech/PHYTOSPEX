package com.dotasara.phytospex.data.analyzer

import com.dotasara.phytospex.R
import com.dotasara.phytospex.domain.model.Recommendation
import com.dotasara.phytospex.domain.model.RecommendationKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Verifies the costed plan against the *real* [RecommendationEngine] dose strings
 * — parsing, area scaling, product identification, and pricing. Numbers mirror
 * [FertilizerCatalog] (urea ₹6/kg·45 kg bag, DAP ₹27/kg, MOP ₹34/kg, gypsum ₹5/kg,
 * FYM ₹2/kg bulk).
 */
class FertilizerCalculatorTest {

    private fun rec(title: String, dose: String?, kind: RecommendationKind = RecommendationKind.Fertilizer) =
        Recommendation(kind = kind, title = title, dose = dose, reason = "because.", priority = 1)

    private fun items(recs: List<Recommendation>, acres: Double) =
        FertilizerCalculator.plan(recs, acres).items

    @Test
    fun `urea dose scales with area and prices correctly`() {
        // "≈ 45–55 kg/acre urea" → mid 50 kg/acre; 2 acres → 100 kg → ₹600, 100/45 ≈ 2.22 bags.
        val item = items(listOf(rec("Apply nitrogen (urea)", "≈ 45–55 kg/acre urea, in 2–3 split doses")), 2.0).single()
        assertEquals(R.string.fert_prod_urea, item.productRes)
        assertEquals(50.0, item.perAcreKg, 0.001)
        assertEquals(100.0, item.totalKg, 0.001)
        assertEquals(600.0, item.costRupees, 0.001)
        assertEquals(100.0 / 45.0, item.bags, 0.001)
    }

    @Test
    fun `multi-product dose costs the primary product from the first quantity`() {
        // "≈ 40–50 kg/acre DAP … (or 100 kg/acre SSP)" → DAP, mid 45 kg/acre @ ₹27.
        val item = items(listOf(rec("Apply phosphorus (DAP or SSP)", "≈ 40–50 kg/acre DAP at sowing (or 100 kg/acre SSP)")), 1.0).single()
        assertEquals(R.string.fert_prod_dap, item.productRes)
        assertEquals(45.0, item.perAcreKg, 0.001)
        assertEquals(45.0 * 27.0, item.costRupees, 0.001)
    }

    @Test
    fun `potash muriate is identified as MOP`() {
        val item = items(listOf(rec("Apply potassium (MOP)", "≈ 15–25 kg/acre muriate of potash")), 1.0).single()
        assertEquals(R.string.fert_prod_mop, item.productRes)
        assertEquals(20.0, item.perAcreKg, 0.001)
        assertEquals(20.0 * 34.0, item.costRupees, 0.001)
    }

    @Test
    fun `bulk organic manure is costed in tonnes with no bag count`() {
        val item = items(
            listOf(rec("Add organic matter", "2–3 t/acre well-rotted farmyard manure or compost", RecommendationKind.Amendment)),
            1.0,
        ).single()
        assertTrue(item.bulk)
        assertEquals(2500.0, item.totalKg, 0.001)   // mid 2.5 t
        assertEquals(0.0, item.bags, 0.001)
        assertEquals(5000.0, item.costRupees, 0.001)
    }

    @Test
    fun `gypsum amendment with a numeric dose is included`() {
        val item = items(
            listOf(rec("Apply gypsum and add organic matter", "≈ 100–200 kg/acre gypsum; retest after a season", RecommendationKind.Amendment)),
            1.0,
        ).single()
        assertEquals(R.string.fert_prod_gypsum, item.productRes)
        assertEquals(150.0, item.perAcreKg, 0.001)
        assertEquals(750.0, item.costRupees, 0.001)
    }

    @Test
    fun `non-purchasable and dose-less advice is excluded`() {
        val recs = listOf(
            rec("Apply agricultural lime", "Raise pH gradually; confirm with a lime-requirement test", RecommendationKind.Amendment),
            rec("Irrigate and mulch", "Water to field capacity; mulch to cut evaporation", RecommendationKind.Irrigation),
            rec("Maintain your soil", null, RecommendationKind.Practice),
        )
        assertTrue(items(recs, 1.0).isEmpty())
    }

    @Test
    fun `total sums the line items and doubling area doubles the total`() {
        val recs = listOf(
            rec("Apply nitrogen (urea)", "≈ 45–55 kg/acre urea, in 2–3 split doses"),
            rec("Apply potassium (MOP)", "≈ 15–25 kg/acre muriate of potash"),
        )
        val one = FertilizerCalculator.plan(recs, 1.0)
        val two = FertilizerCalculator.plan(recs, 2.0)
        assertEquals(50.0 * 6.0 + 20.0 * 34.0, one.totalCostRupees, 0.001) // 300 + 680 = 980
        assertEquals(one.totalCostRupees * 2.0, two.totalCostRupees, 0.001)
    }

    @Test
    fun `zero or negative area falls back to the default acre`() {
        val plan = FertilizerCalculator.plan(listOf(rec("Apply nitrogen (urea)", "≈ 45–55 kg/acre urea")), 0.0)
        assertEquals(FertilizerCalculator.DEFAULT_AREA_ACRES, plan.areaAcres, 0.001)
        assertEquals(50.0, plan.items.single().totalKg, 0.001)
    }

    @Test
    fun `empty recommendations yield an empty plan`() {
        val plan = FertilizerCalculator.plan(emptyList(), 1.0)
        assertTrue(plan.items.isEmpty())
        assertEquals(0.0, plan.totalCostRupees, 0.001)
        assertNull(plan.items.firstOrNull())
    }
}
