package com.dotasara.phytospex.data.analyzer

import com.dotasara.phytospex.R
import com.dotasara.phytospex.domain.model.Recommendation
import com.dotasara.phytospex.domain.model.RecommendationKind
import com.dotasara.phytospex.util.FakeStringProvider
import com.dotasara.phytospex.util.FakeStringProvider.Companion.token
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The detection logic (parsing, ceilings) is unchanged and still the real thing;
 * only the caution + safe-dose text is now resource-backed. Assertions use
 * [FakeStringProvider] tokens instead of prose.
 */
class DoseGuardTest {

    private val strings = FakeStringProvider()
    private val cautionToken = token(R.string.dose_caution)

    private fun rec(title: String, dose: String?, kind: RecommendationKind = RecommendationKind.Fertilizer) =
        Recommendation(kind = kind, title = title, dose = dose, reason = "because.", priority = 1)

    private fun guardOne(title: String, dose: String?, kind: RecommendationKind = RecommendationKind.Fertilizer) =
        DoseGuard.sanitize(listOf(rec(title, dose, kind)), strings).first()

    // --- safe doses must pass through untouched (no false positives) ---

    @Test
    fun `real rule-engine doses are left untouched`() {
        val safe = listOf(
            rec("Apply nitrogen (urea)", "≈ 45–55 kg/acre urea, in 2–3 split doses"),
            rec("Apply phosphorus (DAP or SSP)", "≈ 40–50 kg/acre DAP at sowing (or 100 kg/acre SSP)"),
            rec("Apply potassium (MOP)", "≈ 15–25 kg/acre muriate of potash"),
            rec("Add organic matter", "2–3 t/acre well-rotted farmyard manure or compost", RecommendationKind.Amendment),
            rec("Apply gypsum and add organic matter", "≈ 100–200 kg/acre gypsum; retest after a season", RecommendationKind.Amendment),
        )
        val out = DoseGuard.sanitize(safe, strings)
        out.forEachIndexed { i, r ->
            assertEquals("dose should be unchanged", safe[i].dose, r.dose)
            assertFalse("no caution expected", r.reason.contains(cautionToken))
        }
    }

    @Test
    fun `non-numeric and null doses are untouched`() {
        val nonNumeric = guardOne("Apply agricultural lime", "Raise pH gradually; confirm with a lime-requirement test", RecommendationKind.Amendment)
        assertEquals("Raise pH gradually; confirm with a lime-requirement test", nonNumeric.dose)
        val nullDose = guardOne("Maintain your soil", null, RecommendationKind.Practice)
        assertEquals(null, nullDose.dose)
    }

    // --- unsafe / hallucinated doses must be capped + flagged ---

    @Test
    fun `grossly high urea is capped to the safe-urea resource and flagged`() {
        val r = guardOne("Apply urea", "urea 500 kg/acre")
        assertEquals(token(R.string.dose_safe_urea), r.dose) // replaced with the safe-urea string
        assertTrue("caution appended", r.reason.contains(cautionToken))
    }

    @Test
    fun `tonne-scale fertilizer is caught`() {
        assertTrue(guardOne("Nitrogen", "apply 5 tonnes of urea per acre").reason.contains(cautionToken))
    }

    @Test
    fun `over-limit DAP and MOP are capped`() {
        assertTrue(guardOne("Phosphorus", "DAP 200 kg/acre").reason.contains(cautionToken))
        assertTrue(guardOne("Potash", "MOP 150 kg/acre").reason.contains(cautionToken))
    }

    @Test
    fun `bag-based over-application is caught`() {
        // 10 bags ≈ 450 kg/acre urea > 130.
        assertTrue(guardOne("Urea", "10 bags of urea per acre").reason.contains(cautionToken))
    }

    // --- unit + area handling ---

    @Test
    fun `per-hectare doses are normalised to per-acre`() {
        // 300 kg/ha ≈ 121 kg/acre → safe; 400 kg/ha ≈ 162 kg/acre → capped.
        assertFalse(guardOne("Urea", "300 kg/ha urea").reason.contains(cautionToken))
        assertTrue(guardOne("Urea", "400 kg/ha urea").reason.contains(cautionToken))
    }

    @Test
    fun `legit multi-product dose is not false-flagged`() {
        // SSP ceiling (150) applies since both DAP and SSP are named.
        assertFalse(guardOne("Phosphorus (DAP or SSP)", "DAP 60 kg/acre or SSP 140 kg/acre").reason.contains(cautionToken))
    }
}
