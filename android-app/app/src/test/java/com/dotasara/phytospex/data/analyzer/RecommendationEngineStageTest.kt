package com.dotasara.phytospex.data.analyzer

import com.dotasara.phytospex.R
import com.dotasara.phytospex.domain.model.Crop
import com.dotasara.phytospex.domain.model.CropStage
import com.dotasara.phytospex.domain.model.ParamLevel
import com.dotasara.phytospex.domain.model.SoilParameter
import com.dotasara.phytospex.domain.model.SoilParameter.ParamKey
import com.dotasara.phytospex.util.FakeStringProvider
import com.dotasara.phytospex.util.FakeStringProvider.Companion.token
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * With text externalized to resources, these assert on *which* string resource
 * the engine selects for a given stage (structure), not on translatable prose —
 * verified through [FakeStringProvider], which echoes the chosen id + args.
 */
class RecommendationEngineStageTest {

    private val strings = FakeStringProvider()

    private val lowNitrogen = listOf(
        SoilParameter(ParamKey.Nitrogen, value = 120f, unit = "kg/ha", level = ParamLevel.Low, note = ""),
    )

    private fun nitrogenRec(stage: CropStage?) =
        RecommendationEngine.recommend(lowNitrogen, Crop.Wheat, strings, stage)
            .first { it.title == token(R.string.rec_n_title) }

    @Test
    fun `no stage leaves the nitrogen reason free of any stage timing note`() {
        val reason = nitrogenRec(null).reason
        // reason == the base template only (id + the formatted N value), no stage note appended.
        assertEquals(token(R.string.rec_n_reason, "120"), reason)
    }

    @Test
    fun `each stage appends its own timing note, without changing the dose`() {
        val baseDose = nitrogenRec(null).dose // wheat urea dose
        assertEquals(token(R.string.rec_urea_wheat_cotton), baseDose)

        val stageNote = mapOf(
            CropStage.Sowing to R.string.rec_n_stage_sowing,
            CropStage.Vegetative to R.string.rec_n_stage_vegetative,
            CropStage.Reproductive to R.string.rec_n_stage_reproductive,
            CropStage.Maturity to R.string.rec_n_stage_maturity,
        )
        for ((stage, noteId) in stageNote) {
            val rec = nitrogenRec(stage)
            assertEquals("dose must not change with stage", baseDose, rec.dose)
            assertTrue("stage $stage appends its note", rec.reason.contains(token(noteId)))
            // and never leaks another stage's note
            stageNote.values.filter { it != noteId }.forEach {
                assertFalse(rec.reason.contains(token(it)))
            }
        }
    }
}
