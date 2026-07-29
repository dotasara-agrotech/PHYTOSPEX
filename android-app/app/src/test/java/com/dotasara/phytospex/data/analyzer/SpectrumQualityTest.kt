package com.dotasara.phytospex.data.analyzer

import com.dotasara.phytospex.domain.model.Spectrum
import com.dotasara.phytospex.domain.model.SpectrumChannel
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SpectrumQualityTest {

    private val NM = listOf(405, 470, 530, 590, 660, 740, 850, 940)
    private fun spectrum(vararg r: Float) = Spectrum(
        channels = NM.mapIndexed { i, nm -> SpectrumChannel(nm = nm, reflectance = r[i]) },
    )

    @Test
    fun `a real rising soil curve is valid`() {
        assertTrue(SpectrumQuality.isValid(spectrum(0.12f, 0.18f, 0.26f, 0.31f, 0.34f, 0.52f, 0.61f, 0.58f)))
    }

    @Test
    fun `null spectrum is invalid`() {
        assertTrue(SpectrumQuality.assess(null) is SpectrumQuality.Verdict.Invalid)
    }

    @Test
    fun `all-zero spectrum is invalid (no light)`() {
        assertFalse(SpectrumQuality.isValid(spectrum(0f, 0f, 0f, 0f, 0f, 0f, 0f, 0f)))
    }

    @Test
    fun `fully saturated spectrum is invalid`() {
        assertFalse(SpectrumQuality.isValid(spectrum(1f, 1f, 1f, 1f, 1f, 1f, 1f, 1f)))
    }

    @Test
    fun `flat non-zero spectrum is invalid (no contrast)`() {
        assertFalse(SpectrumQuality.isValid(spectrum(0.3f, 0.3f, 0.3f, 0.3f, 0.3f, 0.3f, 0.3f, 0.3f)))
    }

    @Test
    fun `too few channels is invalid`() {
        val two = Spectrum(channels = listOf(SpectrumChannel(405, 0.1f), SpectrumChannel(940, 0.6f)))
        assertFalse(SpectrumQuality.isValid(two))
    }

    @Test
    fun `a faint but real curve just above the noise floor stays valid`() {
        // Low overall signal but with genuine vis→NIR contrast.
        assertTrue(SpectrumQuality.isValid(spectrum(0.03f, 0.04f, 0.05f, 0.06f, 0.07f, 0.10f, 0.12f, 0.11f)))
    }
}
