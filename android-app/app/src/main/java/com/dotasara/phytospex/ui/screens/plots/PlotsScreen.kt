package com.dotasara.phytospex.ui.screens.plots

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Delete
import androidx.compose.material.icons.rounded.LocationOn
import androidx.compose.material.icons.rounded.MyLocation
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.dotasara.phytospex.domain.model.Crop
import com.dotasara.phytospex.domain.model.Plot
import com.dotasara.phytospex.presentation.PlotsViewModel
import com.dotasara.phytospex.ui.components.PhytoCard
import com.dotasara.phytospex.ui.components.PrimaryButton
import com.dotasara.phytospex.ui.components.ScreenScaffold
import com.dotasara.phytospex.ui.navigation.AppNavigator
import com.dotasara.phytospex.ui.theme.AppTheme
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.google.accompanist.permissions.ExperimentalPermissionsApi
import com.google.accompanist.permissions.isGranted
import com.google.accompanist.permissions.rememberPermissionState

/** Manage the grower's fields/plots: each has a name, default crop, an optional
 *  captured GPS point + area. Scans can then be tagged to a plot (see ScanScreen). */
@Composable
fun PlotsScreen(
    nav: AppNavigator,
    vm: PlotsViewModel = hiltViewModel(),
) {
    val plots by vm.items.collectAsStateWithLifecycle()
    var showCreate by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf<Plot?>(null) }

    ScreenScaffold(
        title = "Fields & plots",
        onBack = nav::back,
        bottomBar = {
            PrimaryButton(text = "Add a field", icon = Icons.Rounded.Add, onClick = { showCreate = true })
        },
    ) {
        Spacer(Modifier.height(AppTheme.dimens.sm))
        if (plots.isEmpty()) {
            Text(
                "No fields yet. Add your plots to tag scans by field, capture their GPS, and track soil over time.",
                style = MaterialTheme.typography.bodyLarge,
                color = AppTheme.colors.textMuted,
                modifier = Modifier.padding(top = AppTheme.dimens.xl),
            )
        } else {
            plots.forEach { plot ->
                PlotCard(plot, onDelete = { confirmDelete = plot })
                Spacer(Modifier.height(AppTheme.dimens.cardGap))
            }
        }
        Spacer(Modifier.height(AppTheme.dimens.xxl))
    }

    if (showCreate) {
        CreatePlotDialog(vm = vm, onDismiss = { showCreate = false })
    }

    confirmDelete?.let { plot ->
        AlertDialog(
            onDismissRequest = { confirmDelete = null },
            title = { Text("Delete \"${plot.name}\"?") },
            text = { Text("This removes the field. Existing scan results are kept.") },
            confirmButton = {
                TextButton(onClick = { vm.delete(plot.id); confirmDelete = null }) {
                    Text("Delete", color = AppTheme.colors.statusBad)
                }
            },
            dismissButton = { TextButton(onClick = { confirmDelete = null }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun PlotCard(plot: Plot, onDelete: () -> Unit) {
    PhytoCard {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.weight(1f)) {
                Text(plot.name, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurface)
                val bits = buildList {
                    if (plot.crop != Crop.None) add(plot.crop.label)
                    plot.areaAcres?.let { add("${trim(it)} acre" + if (it == 1f) "" else "s") }
                }
                if (bits.isNotEmpty()) {
                    Text(bits.joinToString(" · "), style = MaterialTheme.typography.bodyMedium, color = AppTheme.colors.textMuted)
                }
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = AppTheme.dimens.xs)) {
                    Icon(
                        Icons.Rounded.LocationOn,
                        contentDescription = null,
                        tint = if (plot.hasLocation) MaterialTheme.colorScheme.primary else AppTheme.colors.textMuted,
                        modifier = Modifier.size(16.dp),
                    )
                    Text(
                        if (plot.hasLocation) "${fmt(plot.lat)}, ${fmt(plot.lon)}" else "No GPS saved",
                        style = MaterialTheme.typography.labelMedium,
                        color = AppTheme.colors.textMuted,
                        modifier = Modifier.padding(start = AppTheme.dimens.xs),
                    )
                }
            }
            IconButton(onClick = onDelete) {
                Icon(Icons.Rounded.Delete, contentDescription = "Delete", tint = AppTheme.colors.textMuted)
            }
        }
    }
}

@OptIn(ExperimentalPermissionsApi::class)
@Composable
private fun CreatePlotDialog(vm: PlotsViewModel, onDismiss: () -> Unit) {
    var name by remember { mutableStateOf("") }
    var crop by remember { mutableStateOf(Crop.None) }
    var area by remember { mutableStateOf("") }
    var note by remember { mutableStateOf("") }
    var lat by remember { mutableStateOf<Double?>(null) }
    var lon by remember { mutableStateOf<Double?>(null) }
    var capturing by remember { mutableStateOf(false) }
    val locationPerm = rememberPermissionState(android.Manifest.permission.ACCESS_FINE_LOCATION)

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Add a field") },
        text = {
            Column(
                verticalArrangement = Arrangement.spacedBy(AppTheme.dimens.sm),
                modifier = Modifier.verticalScroll(rememberScrollState()),
            ) {
                OutlinedTextField(
                    value = name, onValueChange = { name = it },
                    label = { Text("Field name") }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                )
                Text("Crop", style = MaterialTheme.typography.labelMedium, color = AppTheme.colors.textMuted)
                Row(
                    Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(AppTheme.dimens.xs),
                ) {
                    Crop.entries.forEach { c ->
                        FilterChip(selected = crop == c, onClick = { crop = c }, label = { Text(c.label) })
                    }
                }
                OutlinedTextField(
                    value = area, onValueChange = { area = it },
                    label = { Text("Area (acres, optional)") }, singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = note, onValueChange = { note = it },
                    label = { Text("Note (optional)") }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                )
                // GPS capture
                Row(verticalAlignment = Alignment.CenterVertically) {
                    TextButton(onClick = {
                        if (locationPerm.status.isGranted) {
                            capturing = true
                            vm.captureLocation { p -> lat = p?.lat; lon = p?.lon; capturing = false }
                        } else {
                            locationPerm.launchPermissionRequest()
                        }
                    }) {
                        Icon(Icons.Rounded.MyLocation, contentDescription = null, modifier = Modifier.size(18.dp))
                        Text(
                            "  " + when {
                                capturing -> "Getting location…"
                                lat != null -> "Location saved"
                                else -> "Capture current GPS"
                            },
                        )
                    }
                }
                if (lat != null) {
                    Text("${fmt(lat)}, ${fmt(lon)}", style = MaterialTheme.typography.labelMedium, color = AppTheme.colors.textMuted)
                }
            }
        },
        confirmButton = {
            TextButton(
                enabled = name.isNotBlank(),
                onClick = { vm.save(name, crop, lat, lon, area.toFloatOrNull(), note); onDismiss() },
            ) { Text("Save field") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

private fun fmt(v: Double?): String = v?.let { "%.4f".format(it) } ?: "—"
private fun trim(v: Float): String = if (v % 1f == 0f) v.toInt().toString() else "%.1f".format(v)
