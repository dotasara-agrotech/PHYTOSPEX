package com.dotasara.phytospex.data.analyzer

import com.dotasara.phytospex.R
import com.dotasara.phytospex.domain.model.AnalysisInput
import com.dotasara.phytospex.domain.model.Crop
import com.dotasara.phytospex.domain.model.LeafEvidence
import com.dotasara.phytospex.domain.model.LeafSign
import com.dotasara.phytospex.domain.model.LeafSource
import com.dotasara.phytospex.domain.model.ParamLevel
import com.dotasara.phytospex.domain.model.SoilParameter.ParamKey
import com.dotasara.phytospex.domain.model.Spectrum
import com.dotasara.phytospex.domain.model.YellowPattern
import com.dotasara.phytospex.util.FakeStringProvider
import com.dotasara.phytospex.util.FakeStringProvider.Companion.token
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Crop-specific thresholds, diagnosis-driven actions, and the leaf colour classifier. */
class CropAwareDiagnosisTest {

    private val assembler = SoilResultAssembler(FakeStringProvider())
    private val spectrum = Spectrum(channels = emptyList())

    private fun levelOf(key: ParamKey, v: Float, crop: Crop) =
        assembler.assemble(mapOf(key to v), AnalysisInput(crop = crop), spectrum, emptyList())
            .parameters.single().level

    @Test
    fun `general crop keeps the previous pH and salinity thresholds`() {
        assertEquals(ParamLevel.Low, levelOf(ParamKey.Ph, 5.4f, Crop.None))
        assertEquals(ParamLevel.Marginal, levelOf(ParamKey.Ph, 5.8f, Crop.None))
        assertEquals(ParamLevel.Optimal, levelOf(ParamKey.Ph, 7.5f, Crop.None))
        assertEquals(ParamLevel.High, levelOf(ParamKey.Ph, 8.3f, Crop.None))
        assertEquals(ParamLevel.Optimal, levelOf(ParamKey.Salinity, 0.9f, Crop.None))
        assertEquals(ParamLevel.Marginal, levelOf(ParamKey.Salinity, 2.0f, Crop.None))
        assertEquals(ParamLevel.High, levelOf(ParamKey.Salinity, 2.1f, Crop.None))
    }

    @Test
    fun `thresholds follow the crop`() {
        // Rice tolerates pH 5.6; vegetables do not want 7.6.
        assertEquals(ParamLevel.Optimal, levelOf(ParamKey.Ph, 5.6f, Crop.Rice))
        assertEquals(ParamLevel.Marginal, levelOf(ParamKey.Ph, 7.6f, Crop.Vegetables))
        // Cotton shrugs off EC 2.0 that would harm pulses.
        assertEquals(ParamLevel.Optimal, levelOf(ParamKey.Salinity, 2.0f, Crop.Cotton))
        assertEquals(ParamLevel.High, levelOf(ParamKey.Salinity, 2.0f, Crop.Pulses))
    }

    @Test
    fun `a likely zinc problem adds a zinc action that is replaced on re-diagnosis`() {
        val base = assembler.assemble(
            mapOf(ParamKey.Ph to 8.8f, ParamKey.OrganicCarbon to 0.3f),
            AnalysisInput(crop = Crop.Rice),
            spectrum,
            emptyList(),
        )
        val leaf = LeafEvidence(2, LeafSource.Ai, 0.5f, 0.4f, 0f, setOf(LeafSign.InterveinalChlorosis))
        val withLeaf = assembler.withDiagnosis(base.copy(leafEvidence = leaf, yellowPattern = YellowPattern.YoungLeaves))
        val dx = withLeaf.recommendations.filter { it.fromDiagnosis }
        assertTrue(dx.any { it.title == token(R.string.rec_zn_title) || it.title == token(R.string.rec_fe_title) })

        // Removing the evidence removes the actions it produced; nothing duplicates.
        val again = assembler.withDiagnosis(withLeaf.copy(leafEvidence = null, yellowPattern = YellowPattern.NoYellowing))
        assertTrue(again.recommendations.none { it.title == token(R.string.rec_fe_title) })
        assertEquals(again.recommendations.size, again.recommendations.map { it.title }.toSet().size)
    }

    @Test
    fun `no soil and no photo yields no diagnosis`() {
        val r = assembler.assemble(emptyMap(), AnalysisInput(), null, emptyList())
        assertNull(r.diagnosis)
    }

    @Test
    fun `leaf colour classifier separates leaf tissue from background`() {
        assertEquals(LeafColour.Class.Green, LeafColour.classify(60, 140, 50))
        assertEquals(LeafColour.Class.Yellow, LeafColour.classify(210, 200, 60))
        assertEquals(LeafColour.Class.Brown, LeafColour.classify(120, 75, 35))
        assertEquals(LeafColour.Class.Background, LeafColour.classify(120, 170, 230)) // sky
        assertEquals(LeafColour.Class.Background, LeafColour.classify(240, 240, 240)) // glare
    }

    @Test
    fun `fractions are of the leaf, and soil-coloured frames are not called necrosis`() {
        val leafy = LeafColour.Counter().apply {
            repeat(70) { add(60, 140, 50) }
            repeat(30) { add(210, 200, 60) }
            repeat(100) { add(120, 170, 230) } // sky, ignored
        }.fractions()!!
        assertEquals(0.7f, leafy.green, 0.01f)
        assertEquals(0.3f, leafy.yellow, 0.01f)

        val mostlySoil = LeafColour.Counter().apply {
            repeat(20) { add(60, 140, 50) }
            repeat(80) { add(120, 75, 35) }
        }.fractions()!!
        assertEquals(0f, mostlySoil.brown, 0.001f)
    }
}
