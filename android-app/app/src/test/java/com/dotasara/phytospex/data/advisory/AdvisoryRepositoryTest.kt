package com.dotasara.phytospex.data.advisory

import com.dotasara.phytospex.R
import com.dotasara.phytospex.data.net.PortalConfig
import com.dotasara.phytospex.data.prefs.SessionManager
import com.dotasara.phytospex.domain.model.Crop
import com.dotasara.phytospex.domain.model.ParamLevel
import com.dotasara.phytospex.domain.model.Recommendation
import com.dotasara.phytospex.domain.model.RecommendationKind
import com.dotasara.phytospex.domain.model.SoilParameter
import com.dotasara.phytospex.util.FakeStringProvider
import io.mockk.coEvery
import io.mockk.every
import io.mockk.mockk
import io.mockk.mockkObject
import io.mockk.unmockkObject
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * F10 — the app half of grounded advisory. These cover the contract this layer
 * owes the rest of the app: it may *narrow* advice, but it must never drop,
 * reorder or invent a recommendation, and it must degrade to a no-op whenever
 * the portal is absent or unhappy.
 */
class AdvisoryRepositoryTest {

    private val api = mockk<AdvisoryApi>()
    private val session = mockk<SessionManager>()
    private val strings = FakeStringProvider()
    private val repo = AdvisoryRepository(api, session, strings)

    private val caution = FakeStringProvider.token(R.string.dose_caution)

    @Before
    fun setUp() {
        // Pin the portal as configured so the suite doesn't depend on whatever
        // PORTAL_BASE_URL happens to be in the local build.
        mockkObject(PortalConfig)
        every { PortalConfig.isConfigured } returns true
        coEvery { session.token() } returns "test-token"
    }

    @After
    fun tearDown() = unmockkObject(PortalConfig)

    private fun rec(title: String, dose: String?, priority: Int = 1) = Recommendation(
        kind = RecommendationKind.Fertilizer,
        title = title,
        dose = dose,
        reason = "because the soil says so",
        priority = priority,
    )

    // --- clamp ---

    @Test
    fun `clamped amendment gets the safe-maximum dose and a caution`() = runTest {
        val recs = listOf(rec("Apply lime", "5000 kg/acre"))
        coEvery { api.validate(any(), any()) } returns ValidateResponse(
            items = listOf(
                ValidatedItem(product = "lime", dosePerAcre = 5000.0, kind = "amendment",
                    status = "above_max", clampedDosePerAcre = 800.0),
            ),
            ok = false,
            flags = listOf("lime exceeds safe maximum"),
        )

        val out = repo.clamp(Crop.Wheat, recs)

        assertEquals(1, out.size)
        assertEquals(FakeStringProvider.token(R.string.advisory_dose_capped, "800"), out[0].dose)
        assertTrue("caution should be appended", out[0].reason.endsWith(caution))
        assertEquals("title must not change", "Apply lime", out[0].title)
    }

    @Test
    fun `fertilizer in an excessive nutrient total is cautioned but its dose is untouched`() = runTest {
        val recs = listOf(rec("Apply urea", "400 kg/acre"))
        coEvery { api.validate(any(), any()) } returns ValidateResponse(
            items = listOf(ValidatedItem(product = "urea", dosePerAcre = 400.0,
                kind = "fertilizer", status = "counted")),
            nutrientTotals = mapOf("N" to NutrientTotal(appliedKgPerAcre = 184.0,
                safeMaxKgPerAcre = 72.0, status = "excessive")),
            ok = false,
        )

        val out = repo.clamp(Crop.Wheat, recs)

        assertEquals("dose is the portal's to clamp, not ours", "400 kg/acre", out[0].dose)
        assertTrue(out[0].reason.endsWith(caution))
    }

    @Test
    fun `a nutrient total within range changes nothing`() = runTest {
        val recs = listOf(rec("Apply urea", "55 kg/acre"))
        coEvery { api.validate(any(), any()) } returns ValidateResponse(
            items = listOf(ValidatedItem(product = "urea", dosePerAcre = 55.0,
                kind = "fertilizer", status = "counted")),
            nutrientTotals = mapOf("N" to NutrientTotal(appliedKgPerAcre = 25.0,
                safeMaxKgPerAcre = 72.0, status = "ok")),
            ok = true,
        )

        assertEquals(recs, repo.clamp(Crop.Wheat, recs))
    }

    @Test
    fun `a portal failure leaves the advice exactly as it was`() = runTest {
        val recs = listOf(rec("Apply lime", "5000 kg/acre"))
        coEvery { api.validate(any(), any()) } throws java.io.IOException("offline")

        // Same content AND same order — the local DoseGuard still runs after this.
        assertEquals(recs, repo.clamp(Crop.Wheat, recs))
    }

    @Test
    fun `recommendations with no parseable product or dose are never sent`() = runTest {
        val recs = listOf(
            rec("Irrigate at tillering", null),
            rec("Improve drainage", "as needed"),
        )
        // No stub for api.validate: if the repo called it, mockk would fail the test.
        assertSame(recs, repo.clamp(Crop.Wheat, recs))
    }

    @Test
    fun `an empty recommendation list short-circuits`() = runTest {
        assertEquals(emptyList<Recommendation>(), repo.clamp(Crop.Wheat, emptyList()))
    }

    @Test
    fun `clamp is a no-op when no portal is configured`() = runTest {
        every { PortalConfig.isConfigured } returns false
        val recs = listOf(rec("Apply lime", "5000 kg/acre"))
        assertSame(recs, repo.clamp(Crop.Wheat, recs))
    }

    // --- ground ---

    @Test
    fun `ground returns null when the portal sends a blank promptContext`() = runTest {
        coEvery { api.ground(any(), any()) } returns GroundResponse(promptContext = "  ")
        assertNull(repo.ground(Crop.Wheat, listOf(param())))
    }

    @Test
    fun `ground returns null on failure rather than propagating`() = runTest {
        coEvery { api.ground(any(), any()) } throws java.io.IOException("offline")
        assertNull(repo.ground(Crop.Wheat, listOf(param())))
    }

    @Test
    fun `ground passes the app's own enum names through to the portal`() = runTest {
        val captured = mutableListOf<GroundRequest>()
        coEvery { api.ground(any(), capture(captured)) } returns
            GroundResponse(promptContext = "AUTHORITATIVE GROUNDING — …")

        val result = repo.ground(Crop.Wheat, listOf(param()))

        assertEquals("Wheat", captured.single().crop)
        assertEquals("OrganicCarbon", captured.single().parameters.single().key)
        assertEquals("Low", captured.single().parameters.single().level)
        assertEquals("AUTHORITATIVE GROUNDING — …", result?.promptContext)
    }

    @Test
    fun `ground omits the crop when the farmer picked none`() = runTest {
        val captured = mutableListOf<GroundRequest>()
        coEvery { api.ground(any(), capture(captured)) } returns
            GroundResponse(promptContext = "x")

        repo.ground(Crop.None, listOf(param()))

        assertNull("Crop.None is not an agronomic crop", captured.single().crop)
    }

    private fun param() = SoilParameter(
        key = SoilParameter.ParamKey.OrganicCarbon,
        value = 0.35f,
        unit = "%",
        level = ParamLevel.Low,
        note = "",
    )
}
