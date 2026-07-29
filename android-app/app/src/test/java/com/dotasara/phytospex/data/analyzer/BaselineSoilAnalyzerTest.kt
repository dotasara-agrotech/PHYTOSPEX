package com.dotasara.phytospex.data.analyzer

import com.dotasara.phytospex.R
import com.dotasara.phytospex.domain.model.AnalysisInput
import com.dotasara.phytospex.domain.model.Crop
import com.dotasara.phytospex.domain.model.ParamLevel
import com.dotasara.phytospex.domain.model.RecommendationKind
import com.dotasara.phytospex.domain.model.Spectrum
import com.dotasara.phytospex.domain.model.SpectrumChannel
import com.dotasara.phytospex.util.FakeStringProvider
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BaselineSoilAnalyzerTest {

    private val analyzer = BaselineSoilAnalyzer(SoilResultAssembler(FakeStringProvider()))

    private val NM = listOf(405, 470, 530, 590, 660, 740, 850, 940)

    // Realistic soil reflectance curves: low in the visible, rising into the NIR.
    private fun spectrum(vararg r: Float) = Spectrum(
        channels = NM.mapIndexed { i, nm -> SpectrumChannel(nm = nm, reflectance = r[i]) },
    )
    // A healthy mid soil (the reference curve).
    private val healthy = spectrum(0.12f, 0.18f, 0.26f, 0.31f, 0.34f, 0.52f, 0.61f, 0.58f)
    // Dark, organic-rich soil (low visible).
    private val fertile = spectrum(0.09f, 0.12f, 0.16f, 0.19f, 0.21f, 0.34f, 0.40f, 0.37f)
    // Bright, poor soil (high visible ⇒ low organic carbon).
    private val poor = spectrum(0.40f, 0.46f, 0.52f, 0.57f, 0.60f, 0.75f, 0.82f, 0.78f)

    @Test
    fun `produces the full parameter set and a valid score`() = runTest {
        val result = analyzer.analyze(AnalysisInput(spectrum = healthy))
        assertEquals(10, result.parameters.size)
        assertTrue(result.score in 0..100)
        assertTrue(result.recommendations.isNotEmpty())
        assertTrue(result.hasSoil)
        // Every parameter carries a confidence band.
        assertTrue(result.parameters.all { it.bandLow != null && it.bandHigh != null })
        // Organic carbon and the NPK set are all present.
        val keys = result.parameters.map { it.key.name }
        assertTrue(keys.containsAll(listOf("OrganicCarbon", "Nitrogen", "Phosphorus", "Potassium", "Ph")))
    }

    @Test
    fun `dark fertile soil scores higher than bright poor soil`() = runTest {
        val f = analyzer.analyze(AnalysisInput(spectrum = fertile))
        val p = analyzer.analyze(AnalysisInput(spectrum = poor))
        assertTrue("fertile (${f.score}) should beat poor (${p.score})", f.score > p.score)
    }

    @Test
    fun `bright low-organic soil recommends nitrogen or organic matter`() = runTest {
        val result = analyzer.analyze(AnalysisInput(spectrum = poor, crop = Crop.Wheat))
        val om = result.parameters.first { it.key.name == "OrganicMatter" }
        assertEquals(ParamLevel.Low, om.level)
        val kinds = result.recommendations.map { it.kind }
        assertTrue(
            kinds.contains(RecommendationKind.Fertilizer) || kinds.contains(RecommendationKind.Amendment),
        )
    }

    @Test
    fun `photo-only input returns no soil and a scan prompt`() = runTest {
        val result = analyzer.analyze(AnalysisInput(spectrum = null))
        assertTrue(result.parameters.isEmpty())
        assertEquals(0, result.score)
        // The only recommendation is the "run a soil scan" prompt (resource-resolved).
        assertEquals(FakeStringProvider.token(R.string.rec_scan_title), result.recommendations.single().title)
    }

    // --- Integrity: a device with no working optics must NOT yield readings ---

    @Test
    fun `all-zero spectrum (no optics) produces no soil readings`() = runTest {
        val blank = spectrum(0f, 0f, 0f, 0f, 0f, 0f, 0f, 0f)
        val result = analyzer.analyze(AnalysisInput(spectrum = blank))
        assertTrue("must not fabricate parameters", result.parameters.isEmpty())
        assertEquals(0, result.score)
        assertFalse(result.hasSoil)
    }

    @Test
    fun `flat spectrum (dead sensor) produces no soil readings`() = runTest {
        val flat = spectrum(0.3f, 0.3f, 0.3f, 0.3f, 0.3f, 0.3f, 0.3f, 0.3f)
        val result = analyzer.analyze(AnalysisInput(spectrum = flat))
        assertTrue("a contrast-free spectrum is not soil", result.parameters.isEmpty())
        assertFalse(result.hasSoil)
    }

    @Test
    fun `saturated spectrum produces no soil readings`() = runTest {
        val saturated = spectrum(1f, 1f, 1f, 1f, 1f, 1f, 1f, 1f)
        val result = analyzer.analyze(AnalysisInput(spectrum = saturated))
        assertTrue(result.parameters.isEmpty())
        assertFalse(result.hasSoil)
    }
}
