package com.dotasara.phytospex.data.analyzer

import com.dotasara.phytospex.R
import com.dotasara.phytospex.domain.model.AnalysisInput
import com.dotasara.phytospex.domain.model.ParamLevel
import com.dotasara.phytospex.domain.model.SoilParameter.ParamKey
import com.dotasara.phytospex.domain.model.Spectrum
import com.dotasara.phytospex.util.FakeStringProvider
import com.dotasara.phytospex.util.FakeStringProvider.Companion.token
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Verifies the assembler resolves the *right* headline / note resource for a
 * given parameter + level, via [FakeStringProvider] (echoes chosen id + args) —
 * so the checks survive translation.
 */
class SoilResultAssemblerTest {

    private val assembler = SoilResultAssembler(FakeStringProvider())
    private val dummySpectrum = Spectrum(channels = emptyList())

    private fun noteFor(key: ParamKey, value: Float): String =
        assembler.assemble(mapOf(key to value), AnalysisInput(), dummySpectrum, emptyList())
            .parameters.first { it.key == key }.note

    @Test
    fun `no soil scan yields the scan-prompt headline and recommendation`() {
        val r = assembler.assemble(emptyMap(), AnalysisInput(), null, emptyList())
        assertEquals(token(R.string.hl_no_soil), r.headline)
        assertEquals(token(R.string.rec_scan_title), r.recommendations.single().title)
        assertEquals(0, r.score)
    }

    @Test
    fun `low nitrogen note names the nutrient and the headline flags it`() {
        val r = assembler.assemble(mapOf(ParamKey.Nitrogen to 120f), AnalysisInput(), dummySpectrum, emptyList())
        val n = r.parameters.single()
        assertEquals(ParamLevel.Low, n.level)
        assertEquals(token(R.string.note_nutrient_low, token(R.string.nutrient_name_nitrogen)), n.note)
        assertTrue(r.headline.contains(token(R.string.param_short_nitrogen)))
    }

    @Test
    fun `acidic pH and sandy texture pick the right note resources`() {
        assertEquals(token(R.string.note_ph_acidic), noteFor(ParamKey.Ph, 5.0f))
        assertEquals(token(R.string.note_texture, token(R.string.texture_sandy)), noteFor(ParamKey.Clay, 8f))
    }
}
