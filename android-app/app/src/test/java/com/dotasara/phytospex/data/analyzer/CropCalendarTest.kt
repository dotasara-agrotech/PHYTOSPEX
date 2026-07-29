package com.dotasara.phytospex.data.analyzer

import com.dotasara.phytospex.R
import com.dotasara.phytospex.domain.model.Crop
import com.dotasara.phytospex.domain.model.CropStage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CropCalendarTest {

    @Test
    fun `every crop has all four stages in growth order with actions`() {
        for (crop in Crop.entries) {
            val stages = CropCalendar.stages(crop)
            assertEquals("four stages for ${crop.label}", CropStage.entries.size, stages.size)
            assertEquals(
                "stages in order for ${crop.label}",
                CropStage.entries.map { it.order },
                stages.map { it.stage.order },
            )
            stages.forEach { info ->
                assertNotNull(CropCalendar.info(crop, info.stage))
                // Every stage carries valid (non-zero) name/window/summary/action resource ids.
                assertTrue("${crop.label}/${info.stage} name res", info.nameRes != 0)
                assertTrue("${crop.label}/${info.stage} window res", info.windowRes != 0)
                assertTrue("${crop.label}/${info.stage} summary res", info.summaryRes != 0)
                assertTrue("${crop.label}/${info.stage} actions res", info.actionsRes != 0)
            }
        }
    }

    @Test
    fun `None falls back to the generic calendar and crops map to their own stage resources`() {
        assertEquals(4, CropCalendar.stages(Crop.None).size)
        assertEquals(R.string.cal_wheat_vegetative_name, CropCalendar.info(Crop.Wheat, CropStage.Vegetative)?.nameRes)
        assertEquals(R.string.cal_cotton_vegetative_name, CropCalendar.info(Crop.Cotton, CropStage.Vegetative)?.nameRes)
    }

    @Test
    fun `days-after-sowing maps to the right wheat stage`() {
        // wheat boundaries [20, 45, 90]
        assertEquals(CropStage.Sowing, CropCalendar.stageForDaysAfterSowing(Crop.Wheat, 0))
        assertEquals(CropStage.Sowing, CropCalendar.stageForDaysAfterSowing(Crop.Wheat, 19))
        assertEquals(CropStage.Vegetative, CropCalendar.stageForDaysAfterSowing(Crop.Wheat, 20))
        assertEquals(CropStage.Reproductive, CropCalendar.stageForDaysAfterSowing(Crop.Wheat, 45))
        assertEquals(CropStage.Maturity, CropCalendar.stageForDaysAfterSowing(Crop.Wheat, 90))
        assertEquals(CropStage.Maturity, CropCalendar.stageForDaysAfterSowing(Crop.Wheat, 150))
    }

    @Test
    fun `sugarcane long season maps correctly and negative days are null`() {
        // sugarcane boundaries [45, 120, 270]
        assertEquals(CropStage.Vegetative, CropCalendar.stageForDaysAfterSowing(Crop.Sugarcane, 100))
        assertEquals(CropStage.Reproductive, CropCalendar.stageForDaysAfterSowing(Crop.Sugarcane, 200))
        assertEquals(CropStage.Maturity, CropCalendar.stageForDaysAfterSowing(Crop.Sugarcane, 300))
        assertNull(CropCalendar.stageForDaysAfterSowing(Crop.Wheat, -1))
    }
}
