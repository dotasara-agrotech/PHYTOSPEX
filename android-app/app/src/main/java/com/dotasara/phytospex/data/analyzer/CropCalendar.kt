package com.dotasara.phytospex.data.analyzer

import com.dotasara.phytospex.R
import com.dotasara.phytospex.domain.model.Crop
import com.dotasara.phytospex.domain.model.CropStage
import com.dotasara.phytospex.domain.model.CropStageInfo

/**
 * Conservative, widely-accepted crop calendars for the crops the app advises on.
 * Content (names, windows, summaries, actions) lives in the calendar_strings.xml
 * resource files (res/values, res/values-hi) as resource ids so it localizes with
 * the app language; this file only maps each
 * crop+stage to those ids and holds the day-boundary math. Generated from
 * scripts/gen_calendar.py — edit the generator, not this file, for content.
 *
 * Timing is indicative and shifts with variety, sowing date and climate — the UI
 * says so. Values are agronomic guidance, not a prescription.
 */
object CropCalendar {

    /** All four stages for a crop, in growth order. */
    fun stages(crop: Crop): List<CropStageInfo> = calendars[crop] ?: generic

    /** The info for one stage of a crop (never null for a valid stage). */
    fun info(crop: Crop, stage: CropStage): CropStageInfo? =
        stages(crop).firstOrNull { it.stage == stage }

    /** Best-effort: which stage a crop is in at [daysAfterSowing]; null if negative. */
    fun stageForDaysAfterSowing(crop: Crop, daysAfterSowing: Int): CropStage? {
        if (daysAfterSowing < 0) return null
        val b = boundaries[crop] ?: genericBoundaries
        return when {
            daysAfterSowing < b[0] -> CropStage.Sowing
            daysAfterSowing < b[1] -> CropStage.Vegetative
            daysAfterSowing < b[2] -> CropStage.Reproductive
            else -> CropStage.Maturity
        }
    }

    // Day thresholds separating [Sowing | Vegetative | Reproductive | Maturity].
    private val genericBoundaries = intArrayOf(20, 45, 75)
    private val boundaries: Map<Crop, IntArray> = mapOf(
        Crop.Wheat to intArrayOf(20, 45, 90),
        Crop.Rice to intArrayOf(20, 45, 75),
        Crop.Maize to intArrayOf(20, 45, 70),
        Crop.Cotton to intArrayOf(30, 60, 110),
        Crop.Sugarcane to intArrayOf(45, 120, 270),
        Crop.Vegetables to intArrayOf(20, 40, 70),
        Crop.Pulses to intArrayOf(20, 40, 70),
    )

    private fun s(stage: CropStage, nameRes: Int, windowRes: Int, summaryRes: Int, actionsRes: Int) =
        CropStageInfo(stage, nameRes, windowRes, summaryRes, actionsRes)

    private val generic = listOf(
        s(CropStage.Sowing, R.string.cal_generic_sowing_name, R.string.cal_generic_sowing_window, R.string.cal_generic_sowing_summary, R.array.cal_generic_sowing_actions),
        s(CropStage.Vegetative, R.string.cal_generic_vegetative_name, R.string.cal_generic_vegetative_window, R.string.cal_generic_vegetative_summary, R.array.cal_generic_vegetative_actions),
        s(CropStage.Reproductive, R.string.cal_generic_reproductive_name, R.string.cal_generic_reproductive_window, R.string.cal_generic_reproductive_summary, R.array.cal_generic_reproductive_actions),
        s(CropStage.Maturity, R.string.cal_generic_maturity_name, R.string.cal_generic_maturity_window, R.string.cal_generic_maturity_summary, R.array.cal_generic_maturity_actions),
    )

    private val calendars: Map<Crop, List<CropStageInfo>> = mapOf(
        Crop.Wheat to listOf(
        s(CropStage.Sowing, R.string.cal_wheat_sowing_name, R.string.cal_wheat_sowing_window, R.string.cal_wheat_sowing_summary, R.array.cal_wheat_sowing_actions),
        s(CropStage.Vegetative, R.string.cal_wheat_vegetative_name, R.string.cal_wheat_vegetative_window, R.string.cal_wheat_vegetative_summary, R.array.cal_wheat_vegetative_actions),
        s(CropStage.Reproductive, R.string.cal_wheat_reproductive_name, R.string.cal_wheat_reproductive_window, R.string.cal_wheat_reproductive_summary, R.array.cal_wheat_reproductive_actions),
        s(CropStage.Maturity, R.string.cal_wheat_maturity_name, R.string.cal_wheat_maturity_window, R.string.cal_wheat_maturity_summary, R.array.cal_wheat_maturity_actions),
        ),
        Crop.Rice to listOf(
        s(CropStage.Sowing, R.string.cal_rice_sowing_name, R.string.cal_rice_sowing_window, R.string.cal_rice_sowing_summary, R.array.cal_rice_sowing_actions),
        s(CropStage.Vegetative, R.string.cal_rice_vegetative_name, R.string.cal_rice_vegetative_window, R.string.cal_rice_vegetative_summary, R.array.cal_rice_vegetative_actions),
        s(CropStage.Reproductive, R.string.cal_rice_reproductive_name, R.string.cal_rice_reproductive_window, R.string.cal_rice_reproductive_summary, R.array.cal_rice_reproductive_actions),
        s(CropStage.Maturity, R.string.cal_rice_maturity_name, R.string.cal_rice_maturity_window, R.string.cal_rice_maturity_summary, R.array.cal_rice_maturity_actions),
        ),
        Crop.Maize to listOf(
        s(CropStage.Sowing, R.string.cal_maize_sowing_name, R.string.cal_maize_sowing_window, R.string.cal_maize_sowing_summary, R.array.cal_maize_sowing_actions),
        s(CropStage.Vegetative, R.string.cal_maize_vegetative_name, R.string.cal_maize_vegetative_window, R.string.cal_maize_vegetative_summary, R.array.cal_maize_vegetative_actions),
        s(CropStage.Reproductive, R.string.cal_maize_reproductive_name, R.string.cal_maize_reproductive_window, R.string.cal_maize_reproductive_summary, R.array.cal_maize_reproductive_actions),
        s(CropStage.Maturity, R.string.cal_maize_maturity_name, R.string.cal_maize_maturity_window, R.string.cal_maize_maturity_summary, R.array.cal_maize_maturity_actions),
        ),
        Crop.Cotton to listOf(
        s(CropStage.Sowing, R.string.cal_cotton_sowing_name, R.string.cal_cotton_sowing_window, R.string.cal_cotton_sowing_summary, R.array.cal_cotton_sowing_actions),
        s(CropStage.Vegetative, R.string.cal_cotton_vegetative_name, R.string.cal_cotton_vegetative_window, R.string.cal_cotton_vegetative_summary, R.array.cal_cotton_vegetative_actions),
        s(CropStage.Reproductive, R.string.cal_cotton_reproductive_name, R.string.cal_cotton_reproductive_window, R.string.cal_cotton_reproductive_summary, R.array.cal_cotton_reproductive_actions),
        s(CropStage.Maturity, R.string.cal_cotton_maturity_name, R.string.cal_cotton_maturity_window, R.string.cal_cotton_maturity_summary, R.array.cal_cotton_maturity_actions),
        ),
        Crop.Sugarcane to listOf(
        s(CropStage.Sowing, R.string.cal_sugarcane_sowing_name, R.string.cal_sugarcane_sowing_window, R.string.cal_sugarcane_sowing_summary, R.array.cal_sugarcane_sowing_actions),
        s(CropStage.Vegetative, R.string.cal_sugarcane_vegetative_name, R.string.cal_sugarcane_vegetative_window, R.string.cal_sugarcane_vegetative_summary, R.array.cal_sugarcane_vegetative_actions),
        s(CropStage.Reproductive, R.string.cal_sugarcane_reproductive_name, R.string.cal_sugarcane_reproductive_window, R.string.cal_sugarcane_reproductive_summary, R.array.cal_sugarcane_reproductive_actions),
        s(CropStage.Maturity, R.string.cal_sugarcane_maturity_name, R.string.cal_sugarcane_maturity_window, R.string.cal_sugarcane_maturity_summary, R.array.cal_sugarcane_maturity_actions),
        ),
        Crop.Vegetables to listOf(
        s(CropStage.Sowing, R.string.cal_vegetables_sowing_name, R.string.cal_vegetables_sowing_window, R.string.cal_vegetables_sowing_summary, R.array.cal_vegetables_sowing_actions),
        s(CropStage.Vegetative, R.string.cal_vegetables_vegetative_name, R.string.cal_vegetables_vegetative_window, R.string.cal_vegetables_vegetative_summary, R.array.cal_vegetables_vegetative_actions),
        s(CropStage.Reproductive, R.string.cal_vegetables_reproductive_name, R.string.cal_vegetables_reproductive_window, R.string.cal_vegetables_reproductive_summary, R.array.cal_vegetables_reproductive_actions),
        s(CropStage.Maturity, R.string.cal_vegetables_maturity_name, R.string.cal_vegetables_maturity_window, R.string.cal_vegetables_maturity_summary, R.array.cal_vegetables_maturity_actions),
        ),
        Crop.Pulses to listOf(
        s(CropStage.Sowing, R.string.cal_pulses_sowing_name, R.string.cal_pulses_sowing_window, R.string.cal_pulses_sowing_summary, R.array.cal_pulses_sowing_actions),
        s(CropStage.Vegetative, R.string.cal_pulses_vegetative_name, R.string.cal_pulses_vegetative_window, R.string.cal_pulses_vegetative_summary, R.array.cal_pulses_vegetative_actions),
        s(CropStage.Reproductive, R.string.cal_pulses_reproductive_name, R.string.cal_pulses_reproductive_window, R.string.cal_pulses_reproductive_summary, R.array.cal_pulses_reproductive_actions),
        s(CropStage.Maturity, R.string.cal_pulses_maturity_name, R.string.cal_pulses_maturity_window, R.string.cal_pulses_maturity_summary, R.array.cal_pulses_maturity_actions),
        ),
    )
}
