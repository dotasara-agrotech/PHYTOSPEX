package com.dotasara.phytospex.data.analyzer

import com.dotasara.phytospex.domain.model.Cause
import com.dotasara.phytospex.domain.model.Crop
import com.dotasara.phytospex.domain.model.Evidence
import com.dotasara.phytospex.domain.model.FollowUp
import com.dotasara.phytospex.domain.model.LeafEvidence
import com.dotasara.phytospex.domain.model.LeafSign
import com.dotasara.phytospex.domain.model.LeafSource
import com.dotasara.phytospex.domain.model.ParamLevel
import com.dotasara.phytospex.domain.model.RepeatGrade
import com.dotasara.phytospex.domain.model.Repeatability
import com.dotasara.phytospex.domain.model.SoilParameter
import com.dotasara.phytospex.domain.model.SoilParameter.ParamKey
import com.dotasara.phytospex.domain.model.YellowPattern
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DiagnosisEngineTest {

    private fun p(key: ParamKey, value: Float, level: ParamLevel) = SoilParameter(key, value, "", level, "")

    private val good = Repeatability(5, 0, 1f, 2f, emptyList(), RepeatGrade.Good)

    private val lowN = listOf(
        p(ParamKey.Nitrogen, 180f, ParamLevel.Low),
        p(ParamKey.OrganicCarbon, 0.35f, ParamLevel.Low),
        p(ParamKey.Ph, 7.0f, ParamLevel.Optimal),
        p(ParamKey.Salinity, 0.4f, ParamLevel.Optimal),
    )

    private val yellowLeaf = LeafEvidence(photos = 2, source = LeafSource.Offline, greenFrac = 0.5f, yellowFrac = 0.45f)

    private fun prob(r: com.dotasara.phytospex.domain.model.DiagnosisReport, c: Cause) =
        r.diagnoses.firstOrNull { it.cause == c }?.probability ?: 0f

    @Test
    fun `low soil N plus yellow old leaves is a confident nitrogen diagnosis`() {
        val r = DiagnosisEngine.diagnose(lowN, Crop.Wheat, yellowLeaf, YellowPattern.OldLeaves, good)
        assertEquals(Cause.Nitrogen, r.diagnoses.first().cause)
        assertTrue(r.confident)
        assertTrue(Evidence.SoilNLow in r.diagnoses.first().evidence)
        assertTrue(Evidence.PatternOldLeaves in r.diagnoses.first().evidence)
    }

    @Test
    fun `soil alone with no photo asks for a leaf photo`() {
        val r = DiagnosisEngine.diagnose(lowN, Crop.Wheat, null, YellowPattern.Unknown, good)
        assertEquals(FollowUp.LeafPhoto, r.followUp)
    }

    @Test
    fun `yellow young leaves on alkaline soil point to iron or zinc, not nitrogen`() {
        val params = listOf(
            p(ParamKey.Nitrogen, 320f, ParamLevel.Marginal),
            p(ParamKey.Ph, 8.8f, ParamLevel.High),
        )
        val r = DiagnosisEngine.diagnose(params, Crop.Rice, yellowLeaf, YellowPattern.YoungLeaves, good)
        val top = r.diagnoses.first().cause
        assertTrue("top was $top", top == Cause.Iron || top == Cause.Zinc || top == Cause.Alkalinity)
        assertTrue(prob(r, Cause.Iron) > prob(r, Cause.Nitrogen))
    }

    @Test
    fun `answering old vs young flips nitrogen against sulphur`() {
        val params = listOf(p(ParamKey.OrganicCarbon, 0.3f, ParamLevel.Low))
        val old = DiagnosisEngine.diagnose(params, Crop.Wheat, yellowLeaf, YellowPattern.OldLeaves, good)
        val young = DiagnosisEngine.diagnose(params, Crop.Wheat, yellowLeaf, YellowPattern.YoungLeaves, good)
        assertTrue(prob(old, Cause.Nitrogen) > prob(old, Cause.Sulphur))
        assertTrue(prob(young, Cause.Sulphur) > prob(young, Cause.Nitrogen))
    }

    @Test
    fun `an unclear nutrient picture asks which leaves are yellow`() {
        val params = listOf(p(ParamKey.OrganicCarbon, 0.3f, ParamLevel.Low))
        val r = DiagnosisEngine.diagnose(params, Crop.Wheat, yellowLeaf, YellowPattern.Unknown, good)
        assertEquals(FollowUp.YellowPattern, r.followUp)
    }

    @Test
    fun `pulses with low soil N are not diagnosed nitrogen deficient`() {
        val wheat = DiagnosisEngine.diagnose(lowN, Crop.Wheat, null, YellowPattern.Unknown, good)
        val pulses = DiagnosisEngine.diagnose(lowN, Crop.Pulses, null, YellowPattern.Unknown, good)
        assertTrue(prob(pulses, Cause.Nitrogen) < prob(wheat, Cause.Nitrogen))
    }

    @Test
    fun `AI-seen lesions and pest damage make pest or disease the top cause`() {
        val leaf = LeafEvidence(1, LeafSource.Ai, 0.7f, 0.05f, 0.2f, setOf(LeafSign.Lesions, LeafSign.PestDamage))
        val r = DiagnosisEngine.diagnose(emptyList(), Crop.Rice, leaf)
        assertEquals(Cause.PestOrDisease, r.diagnoses.first().cause)
    }

    @Test
    fun `inconsistent reads ask for a rescan before anything else`() {
        val poor = good.copy(grade = RepeatGrade.Poor)
        val r = DiagnosisEngine.diagnose(lowN, Crop.Wheat, null, YellowPattern.Unknown, poor)
        assertEquals(FollowUp.Rescan, r.followUp)
    }

    @Test
    fun `healthy soil and green leaves report nothing and ask nothing`() {
        val params = listOf(
            p(ParamKey.Nitrogen, 400f, ParamLevel.Optimal),
            p(ParamKey.Phosphorus, 60f, ParamLevel.Optimal),
            p(ParamKey.Potassium, 300f, ParamLevel.Optimal),
            p(ParamKey.Ph, 6.8f, ParamLevel.Optimal),
            p(ParamKey.Salinity, 0.3f, ParamLevel.Optimal),
            p(ParamKey.Moisture, 20f, ParamLevel.Optimal),
        )
        val green = LeafEvidence(2, LeafSource.Offline, greenFrac = 0.92f, yellowFrac = 0.03f, signs = setOf(LeafSign.Healthy))
        val r = DiagnosisEngine.diagnose(params, Crop.Maize, green, YellowPattern.NoYellowing, good)
        assertTrue(r.healthy)
        assertNull(r.followUp)
        assertFalse(r.confident)
    }
}
