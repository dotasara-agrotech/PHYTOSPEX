package com.dotasara.phytospex.ui.screens.result

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.PhotoCamera
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.FilterChip
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import com.dotasara.phytospex.R
import com.dotasara.phytospex.data.analyzer.RecommendationEngine
import com.dotasara.phytospex.domain.model.Diagnosis
import com.dotasara.phytospex.domain.model.DiagnosisReport
import com.dotasara.phytospex.domain.model.Evidence
import com.dotasara.phytospex.domain.model.FollowUp
import com.dotasara.phytospex.domain.model.RepeatGrade
import com.dotasara.phytospex.domain.model.Repeatability
import com.dotasara.phytospex.domain.model.YellowPattern
import com.dotasara.phytospex.ui.components.PhytoCard
import com.dotasara.phytospex.ui.components.SecondaryButton
import com.dotasara.phytospex.ui.components.SectionHeader
import com.dotasara.phytospex.ui.components.Status
import com.dotasara.phytospex.ui.components.StatusChip
import com.dotasara.phytospex.ui.components.ThinDivider
import com.dotasara.phytospex.ui.components.color
import com.dotasara.phytospex.ui.theme.AppTheme

/** Callbacks for the diagnosis follow-up step. */
data class DiagnosisActions(
    val onLeafPhoto: () -> Unit,
    val onRescan: () -> Unit,
    val onPattern: (YellowPattern) -> Unit,
)

/**
 * "What is likely wrong": the engine's ranked causes with the evidence behind
 * each, and — when the answer is not clear — the one step that would settle it.
 */
@Composable
fun DiagnosisSection(report: DiagnosisReport, pattern: YellowPattern, actions: DiagnosisActions) {
    SectionHeader(stringResource(R.string.sec_diagnosis))
    PhytoCard {
        Column(verticalArrangement = Arrangement.spacedBy(AppTheme.dimens.sm)) {
            when {
                report.healthy -> Text(
                    stringResource(R.string.dx_healthy),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                else -> {
                    Text(
                        stringResource(if (report.confident) R.string.dx_confident else R.string.dx_unsure),
                        style = MaterialTheme.typography.bodyMedium,
                        color = AppTheme.colors.textMuted,
                    )
                    report.diagnoses.forEachIndexed { i, d ->
                        if (i > 0) ThinDivider()
                        DiagnosisRow(d)
                    }
                }
            }
            if (pattern != YellowPattern.Unknown) {
                Text(
                    stringResource(R.string.dx_you_said, stringResource(patternRes(pattern))),
                    style = MaterialTheme.typography.labelMedium,
                    color = AppTheme.colors.textMuted,
                )
            }
        }
    }
    report.followUp?.let { FollowUpCard(it, actions) }
}

@Composable
private fun DiagnosisRow(d: Diagnosis) {
    val pct = (d.probability * 100).toInt()
    val status = when {
        d.probability >= 0.6f -> Status.Bad
        d.probability >= 0.45f -> Status.Low
        else -> Status.Neutral
    }
    Column(Modifier.padding(vertical = AppTheme.dimens.xs)) {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
            Text(
                stringResource(RecommendationEngine.causeNameRes(d.cause)),
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.weight(1f),
            )
            StatusChip(stringResource(R.string.dx_likelihood, pct), status)
        }
        LinearProgressIndicator(
            progress = { d.probability },
            color = status.color(),
            trackColor = AppTheme.colors.surfaceMuted,
            modifier = Modifier.fillMaxWidth().padding(vertical = AppTheme.dimens.xs),
        )
        if (d.evidence.isNotEmpty()) {
            Text(
                stringResource(R.string.dx_because, d.evidence.map { stringResource(evidenceRes(it)) }.joinToString(" · ")),
                style = MaterialTheme.typography.bodySmall,
                color = AppTheme.colors.textMuted,
            )
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FollowUpCard(f: FollowUp, actions: DiagnosisActions) {
    SectionHeader(stringResource(R.string.sec_dx_next))
    PhytoCard {
        Column(verticalArrangement = Arrangement.spacedBy(AppTheme.dimens.sm)) {
            Text(
                stringResource(
                    when (f) {
                        FollowUp.LeafPhoto -> R.string.dx_next_photo
                        FollowUp.YellowPattern -> R.string.dx_next_pattern
                        FollowUp.LesionCloseUp -> R.string.dx_next_lesion
                        FollowUp.Rescan -> R.string.dx_next_rescan
                    },
                ),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurface,
            )
            when (f) {
                FollowUp.LeafPhoto, FollowUp.LesionCloseUp -> SecondaryButton(
                    stringResource(R.string.dx_action_photo),
                    onClick = actions.onLeafPhoto,
                    icon = Icons.Rounded.PhotoCamera,
                )
                FollowUp.Rescan -> SecondaryButton(
                    stringResource(R.string.dx_action_rescan),
                    onClick = actions.onRescan,
                    icon = Icons.Rounded.Refresh,
                )
                FollowUp.YellowPattern -> FlowRow(horizontalArrangement = Arrangement.spacedBy(AppTheme.dimens.sm)) {
                    listOf(
                        YellowPattern.OldLeaves, YellowPattern.YoungLeaves,
                        YellowPattern.AllLeaves, YellowPattern.NoYellowing,
                    ).forEach { p ->
                        FilterChip(
                            selected = false,
                            onClick = { actions.onPattern(p) },
                            label = { Text(stringResource(patternRes(p))) },
                        )
                    }
                }
            }
        }
    }
}

/** One line under the soil readings: did the repeated reads agree? */
@Composable
fun RepeatabilityLine(r: Repeatability) {
    val (status, res) = when (r.grade) {
        RepeatGrade.Good -> Status.Good to R.string.rep_good
        RepeatGrade.Fair -> Status.Low to R.string.rep_fair
        RepeatGrade.Poor -> Status.Bad to R.string.rep_poor
    }
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier.fillMaxWidth().padding(top = AppTheme.dimens.sm),
    ) {
        Text(
            if (r.reads > 1) stringResource(R.string.rep_line, r.reads, r.meanCvPct, r.maxCvPct)
            else stringResource(R.string.rep_single),
            style = MaterialTheme.typography.bodySmall,
            color = AppTheme.colors.textMuted,
            modifier = Modifier.weight(1f),
        )
        StatusChip(stringResource(res), status)
    }
}

private fun patternRes(p: YellowPattern): Int = when (p) {
    YellowPattern.OldLeaves -> R.string.dx_pattern_old
    YellowPattern.YoungLeaves -> R.string.dx_pattern_young
    YellowPattern.AllLeaves -> R.string.dx_pattern_all
    YellowPattern.NoYellowing -> R.string.dx_pattern_none
    YellowPattern.Unknown -> R.string.dx_pattern_unknown
}

private fun evidenceRes(e: Evidence): Int = when (e) {
    Evidence.SoilNLow -> R.string.ev_soil_n_low
    Evidence.SoilPLow -> R.string.ev_soil_p_low
    Evidence.SoilKLow -> R.string.ev_soil_k_low
    Evidence.SoilOcLow -> R.string.ev_soil_oc_low
    Evidence.SoilOcVeryLow -> R.string.ev_soil_oc_very_low
    Evidence.SoilSandy -> R.string.ev_soil_sandy
    Evidence.SoilPhLow -> R.string.ev_soil_ph_low
    Evidence.SoilPhHigh -> R.string.ev_soil_ph_high
    Evidence.SoilPhVeryHigh -> R.string.ev_soil_ph_very_high
    Evidence.SoilEcHigh -> R.string.ev_soil_ec_high
    Evidence.SoilMoistureLow -> R.string.ev_soil_moisture_low
    Evidence.SoilMoistureHigh -> R.string.ev_soil_moisture_high
    Evidence.LeafYellow -> R.string.ev_leaf_yellow
    Evidence.LeafGreen -> R.string.ev_leaf_green
    Evidence.LeafBrown -> R.string.ev_leaf_brown
    Evidence.LeafInterveinal -> R.string.ev_leaf_interveinal
    Evidence.LeafMarginScorch -> R.string.ev_leaf_margin
    Evidence.LeafPurple -> R.string.ev_leaf_purple
    Evidence.LeafSpotsOrLesions -> R.string.ev_leaf_spots
    Evidence.LeafPest -> R.string.ev_leaf_pest
    Evidence.LeafWilting -> R.string.ev_leaf_wilting
    Evidence.PatternOldLeaves -> R.string.ev_pattern_old
    Evidence.PatternYoungLeaves -> R.string.ev_pattern_young
    Evidence.PatternAllLeaves -> R.string.ev_pattern_all
    Evidence.PatternNone -> R.string.ev_pattern_none
    Evidence.CropSensitive -> R.string.ev_crop_sensitive
    Evidence.CropFixesNitrogen -> R.string.ev_crop_fixes_n
    Evidence.FloodedCrop -> R.string.ev_flooded
}
