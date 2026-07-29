package com.dotasara.phytospex.domain.model

import androidx.annotation.ArrayRes
import androidx.annotation.StringRes

/**
 * Canonical crop growth stages, in order. Advice keys off this ordering; the
 * crop-specific *name*, timing window and actions live in the calendar
 * (`data/analyzer/CropCalendar`), so e.g. the Vegetative stage shows as
 * "Tillering" for wheat and "Squaring" for cotton.
 */
enum class CropStage(val order: Int) {
    Sowing(0),
    Vegetative(1),
    Reproductive(2),
    Maturity(3),
}

/**
 * One stage of a crop's calendar. Text is held as **resource ids** (not literals)
 * so the calendar localizes with the app language — the card resolves them with
 * `stringResource` / `stringArrayResource`. Names/windows/summaries are strings;
 * `actionsRes` points to a `<string-array>` of the stage's actions.
 */
data class CropStageInfo(
    val stage: CropStage,
    @StringRes val nameRes: Int,
    @StringRes val windowRes: Int,
    @StringRes val summaryRes: Int,
    @ArrayRes val actionsRes: Int,
)
