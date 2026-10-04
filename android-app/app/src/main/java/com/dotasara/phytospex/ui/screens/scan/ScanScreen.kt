package com.dotasara.phytospex.ui.screens.scan

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Biotech
import androidx.compose.material.icons.rounded.ErrorOutline
import androidx.compose.material.icons.rounded.LocationOn
import androidx.compose.material.icons.rounded.OpenWith
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.dotasara.phytospex.R
import com.dotasara.phytospex.domain.model.Crop
import com.dotasara.phytospex.domain.model.Plot
import com.dotasara.phytospex.presentation.ScanPhase
import com.dotasara.phytospex.presentation.ScanViewModel
import com.dotasara.phytospex.ui.components.PhytoCard
import androidx.compose.runtime.LaunchedEffect
import com.google.accompanist.permissions.ExperimentalPermissionsApi
import com.google.accompanist.permissions.isGranted
import com.google.accompanist.permissions.rememberPermissionState
import com.dotasara.phytospex.ui.components.PrimaryButton
import com.dotasara.phytospex.ui.components.SecondaryButton
import com.dotasara.phytospex.ui.components.ScreenScaffold
import com.dotasara.phytospex.ui.components.SectionHeader
import com.dotasara.phytospex.ui.components.SpectrumChart
import com.dotasara.phytospex.ui.navigation.AppNavigator
import com.dotasara.phytospex.ui.theme.AppTheme
import com.dotasara.phytospex.util.cropNameRes

/** Soil scan: pick a crop, press the sensor to the soil, watch the spectrum
 *  build live, then hand off to the result. */
@OptIn(ExperimentalPermissionsApi::class)
@Composable
fun ScanScreen(
    nav: AppNavigator,
    vm: ScanViewModel = hiltViewModel(),
) {
    val ui by vm.ui.collectAsStateWithLifecycle()
    val savedPlots by vm.savedPlots.collectAsStateWithLifecycle()

    // Ask here, once, where the answer is about to be used.
    //
    // Location was only ever requested on Field info and Plots, so a farmer who
    // went straight to scanning never granted it — and every reading they took
    // was stamped with no position and dropped out of the regional baselines
    // without anything saying so. Asking on arrival, rather than at the moment
    // the button is pressed, keeps the permission dialog away from the half
    // second where somebody is holding a probe in the soil.
    //
    // A refusal costs nothing visible: the scan still runs, and the plot's
    // coordinates are used if it has any.
    val locationPerm = rememberPermissionState(android.Manifest.permission.ACCESS_FINE_LOCATION)
    LaunchedEffect(Unit) {
        if (!locationPerm.status.isGranted) locationPerm.launchPermissionRequest()
    }

    LaunchedEffect(ui.phase, ui.resultId) {
        if (ui.phase == ScanPhase.Done && ui.resultId != null) {
            nav.toResult(ui.resultId!!)
            vm.reset()
        }
    }

    ScreenScaffold(
        title = stringResource(R.string.scan_title),
        onBack = nav::back,
        bottomBar = {
            when (ui.phase) {
                ScanPhase.Idle -> PrimaryButton(stringResource(R.string.scan_start), icon = Icons.Rounded.Biotech, onClick = vm::start)
                ScanPhase.Error -> PrimaryButton(stringResource(R.string.action_try_again), onClick = vm::start)
                ScanPhase.Reposition -> Column(verticalArrangement = Arrangement.spacedBy(AppTheme.dimens.sm)) {
                    PrimaryButton(
                        stringResource(R.string.scan_next_read, ui.readsDone + 1, ui.readsTarget),
                        icon = Icons.Rounded.Biotech,
                        onClick = vm::nextRead,
                    )
                    if (ui.canFinishEarly) {
                        SecondaryButton(stringResource(R.string.scan_finish_now, ui.readsDone), onClick = vm::finishNow)
                    }
                }
                else -> Unit
            }
        },
    ) {
        Spacer(Modifier.height(AppTheme.dimens.sm))
        when (ui.phase) {
            ScanPhase.Idle -> IdleBody(
                ui.crop, vm::setCrop, ui.plot, vm::setPlot, savedPlots, ui.selectedPlot, vm::selectPlot,
                ui.readsTarget, vm::setReadsTarget,
            )
            ScanPhase.Scanning -> ScanningBody(
                ui.samples.map { it.nm to it.reflectance }, ui.samples.size, ui.expectedChannels,
                read = ui.readsDone + 1, reads = ui.readsTarget,
            )
            ScanPhase.Reposition -> RepositionBody(ui.readsDone, ui.readsTarget, ui.lastReadRejected)
            ScanPhase.Analyzing -> Centered(stringResource(R.string.analyzing_title), stringResource(R.string.analyzing_body))
            ScanPhase.Done -> Centered(stringResource(R.string.action_done), stringResource(R.string.scan_done_body))
            ScanPhase.Error -> ErrorBody(ui.error ?: stringResource(R.string.scan_failed_default))
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun IdleBody(
    crop: Crop,
    onCrop: (Crop) -> Unit,
    plot: String,
    onPlot: (String) -> Unit,
    savedPlots: List<Plot>,
    selectedPlot: Plot?,
    onSelectPlot: (Plot?) -> Unit,
    readsTarget: Int,
    onReadsTarget: (Int) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(AppTheme.dimens.md)) {
        PhytoCard {
            Column(verticalArrangement = Arrangement.spacedBy(AppTheme.dimens.sm)) {
                Text(stringResource(R.string.scan_before_title), style = MaterialTheme.typography.titleMedium)
                Text(
                    stringResource(R.string.scan_before_body),
                    style = MaterialTheme.typography.bodyMedium,
                    color = AppTheme.colors.textMuted,
                )
            }
        }
        SectionHeader(stringResource(R.string.scan_crop_section))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(AppTheme.dimens.sm)) {
            Crop.entries.forEach { c ->
                FilterChip(
                    selected = crop == c,
                    onClick = { onCrop(c) },
                    label = { Text(stringResource(cropNameRes(c))) },
                    colors = FilterChipDefaults.filterChipColors(
                        selectedContainerColor = MaterialTheme.colorScheme.primary.copy(alpha = 0.18f),
                        selectedLabelColor = MaterialTheme.colorScheme.onBackground,
                    ),
                )
            }
        }
        SectionHeader(stringResource(R.string.scan_reads_section))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(AppTheme.dimens.sm)) {
            listOf(1, 3, 5).forEach { n ->
                FilterChip(
                    selected = readsTarget == n,
                    onClick = { onReadsTarget(n) },
                    label = {
                        Text(
                            stringResource(
                                when (n) {
                                    1 -> R.string.scan_reads_quick
                                    3 -> R.string.scan_reads_three
                                    else -> R.string.scan_reads_five
                                },
                            ),
                        )
                    },
                )
            }
        }
        Text(
            stringResource(R.string.scan_reads_hint),
            style = MaterialTheme.typography.bodySmall,
            color = AppTheme.colors.textMuted,
        )
        SectionHeader(stringResource(R.string.scan_plot_section))
        if (savedPlots.isNotEmpty()) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(AppTheme.dimens.sm)) {
                savedPlots.forEach { p ->
                    FilterChip(
                        selected = selectedPlot?.id == p.id,
                        onClick = { onSelectPlot(if (selectedPlot?.id == p.id) null else p) },
                        label = { Text(p.name) },
                        leadingIcon = if (p.hasLocation) {
                            { Icon(Icons.Rounded.LocationOn, contentDescription = null, modifier = Modifier.size(16.dp)) }
                        } else null,
                    )
                }
            }
            Spacer(Modifier.height(AppTheme.dimens.xs))
        }
        OutlinedTextField(
            value = plot,
            onValueChange = onPlot,
            singleLine = true,
            placeholder = { Text(stringResource(R.string.scan_plot_placeholder)) },
            shape = MaterialTheme.shapes.medium,
            modifier = Modifier.fillMaxWidth(),
        )
        Text(
            stringResource(if (savedPlots.isEmpty()) R.string.scan_plot_hint_empty else R.string.scan_plot_hint_saved),
            style = MaterialTheme.typography.bodySmall,
            color = AppTheme.colors.textMuted,
        )
    }
}

@Composable
private fun ScanningBody(points: List<Pair<Int, Float>>, done: Int, total: Int, read: Int, reads: Int) {
    Column(
        Modifier.fillMaxWidth(),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(AppTheme.dimens.md),
    ) {
        Text(stringResource(R.string.scan_scanning), style = MaterialTheme.typography.headlineSmall, color = MaterialTheme.colorScheme.onBackground)
        if (reads > 1) {
            Text(stringResource(R.string.scan_read_of, read, reads), style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.primary)
        }
        Text(stringResource(R.string.scan_wavelength, done, total), style = MaterialTheme.typography.bodyMedium, color = AppTheme.colors.textMuted)
        PhytoCard {
            SpectrumChart(points = points, expectedCount = total)
        }
        Text(
            stringResource(R.string.scan_hold_still),
            style = MaterialTheme.typography.bodyMedium,
            color = AppTheme.colors.textMuted,
            textAlign = TextAlign.Center,
        )
    }
}

@Composable
private fun RepositionBody(done: Int, total: Int, rejected: String?) {
    Column(
        Modifier.fillMaxWidth(),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(AppTheme.dimens.md),
    ) {
        Spacer(Modifier.height(AppTheme.dimens.lg))
        Icon(Icons.Rounded.OpenWith, contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(52.dp))
        Text(
            stringResource(R.string.scan_reads_done, done, total),
            style = MaterialTheme.typography.headlineSmall,
            color = MaterialTheme.colorScheme.onBackground,
        )
        Text(
            stringResource(R.string.scan_move_sensor),
            style = MaterialTheme.typography.bodyMedium,
            color = AppTheme.colors.textMuted,
            textAlign = TextAlign.Center,
        )
        rejected?.let {
            PhytoCard {
                Text(
                    stringResource(R.string.scan_read_rejected, it),
                    style = MaterialTheme.typography.bodyMedium,
                    color = AppTheme.colors.statusBad,
                )
            }
        }
    }
}

@Composable
private fun Centered(title: String, body: String) {
    Column(
        Modifier.fillMaxWidth(),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(AppTheme.dimens.lg),
    ) {
        Spacer(Modifier.height(AppTheme.dimens.xl))
        CircularProgressIndicator(modifier = Modifier.size(46.dp), strokeWidth = 2.dp, color = MaterialTheme.colorScheme.primary)
        Text(title, style = MaterialTheme.typography.titleLarge, color = MaterialTheme.colorScheme.onBackground)
        Text(body, style = MaterialTheme.typography.bodyMedium, color = AppTheme.colors.textMuted, textAlign = TextAlign.Center)
    }
}

@Composable
private fun ErrorBody(message: String) {
    Column(
        Modifier.fillMaxWidth(),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(AppTheme.dimens.md),
    ) {
        Spacer(Modifier.height(AppTheme.dimens.lg))
        Icon(Icons.Rounded.ErrorOutline, contentDescription = null, tint = AppTheme.colors.statusBad, modifier = Modifier.size(52.dp))
        Text(stringResource(R.string.scan_error_title), style = MaterialTheme.typography.headlineSmall, color = MaterialTheme.colorScheme.onBackground)
        Text(message, style = MaterialTheme.typography.bodyMedium, color = AppTheme.colors.textMuted, textAlign = TextAlign.Center)
    }
}
