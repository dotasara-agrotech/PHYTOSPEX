package com.dotasara.phytospex.ui.screens.fieldinfo

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AcUnit
import androidx.compose.material.icons.rounded.Cloud
import androidx.compose.material.icons.rounded.Grain
import androidx.compose.material.icons.rounded.LocationOff
import androidx.compose.material.icons.rounded.Thunderstorm
import androidx.compose.material.icons.rounded.WaterDrop
import androidx.compose.material.icons.rounded.WbSunny
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.dotasara.phytospex.data.internet.FieldSnapshot
import com.dotasara.phytospex.data.internet.ForecastDay
import com.dotasara.phytospex.presentation.FieldInfoViewModel
import com.dotasara.phytospex.ui.components.InfoPill
import com.dotasara.phytospex.ui.components.PhytoCard
import com.dotasara.phytospex.ui.components.PrimaryButton
import com.dotasara.phytospex.ui.components.ScreenScaffold
import com.dotasara.phytospex.ui.components.SectionHeader
import com.dotasara.phytospex.ui.components.ThinDivider
import com.dotasara.phytospex.ui.components.ValueRow
import com.dotasara.phytospex.ui.navigation.AppNavigator
import com.dotasara.phytospex.ui.theme.AppTheme
import com.google.accompanist.permissions.ExperimentalPermissionsApi
import com.google.accompanist.permissions.isGranted
import com.google.accompanist.permissions.rememberPermissionState
import java.text.SimpleDateFormat
import java.util.Locale

/** GPS + internet reference for the farmer: current weather, a short forecast,
 *  and typical regional topsoil — clearly labelled as reference, not a reading. */
@OptIn(ExperimentalPermissionsApi::class)
@Composable
fun FieldInfoScreen(
    nav: AppNavigator,
    vm: FieldInfoViewModel = hiltViewModel(),
) {
    val ui by vm.ui.collectAsStateWithLifecycle()
    val permission = rememberPermissionState(android.Manifest.permission.ACCESS_FINE_LOCATION)

    LaunchedEffect(permission.status.isGranted) {
        if (permission.status.isGranted && ui.snapshot == null && !ui.loading && ui.error == null) {
            vm.load()
        }
    }

    ScreenScaffold(title = "Field & soil info", onBack = nav::back) {
        Spacer(Modifier.height(AppTheme.dimens.sm))
        when {
            !permission.status.isGranted -> PermissionBody { permission.launchPermissionRequest() }
            ui.loading -> LoadingBody()
            ui.error != null -> ErrorBody(ui.error!!) { vm.load() }
            ui.snapshot != null -> SnapshotBody(ui.snapshot!!)
        }
    }
}

@Composable
private fun PermissionBody(onGrant: () -> Unit) {
    Column(
        Modifier.fillMaxWidth().padding(top = AppTheme.dimens.xl),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(AppTheme.dimens.md),
    ) {
        Icon(Icons.Rounded.LocationOff, contentDescription = null, tint = AppTheme.colors.textMuted, modifier = Modifier.size(52.dp))
        Text("Location needed", style = MaterialTheme.typography.headlineSmall, color = MaterialTheme.colorScheme.onBackground)
        Text(
            "We use your GPS location to show local weather and typical soil for your field.",
            style = MaterialTheme.typography.bodyMedium,
            color = AppTheme.colors.textMuted,
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(AppTheme.dimens.sm))
        PrimaryButton("Allow location", onClick = onGrant)
    }
}

@Composable
private fun LoadingBody() {
    Column(
        Modifier.fillMaxWidth().padding(top = AppTheme.dimens.xxl),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(AppTheme.dimens.md),
    ) {
        CircularProgressIndicator(modifier = Modifier.size(40.dp), strokeWidth = 2.dp, color = MaterialTheme.colorScheme.primary)
        Text("Getting your field conditions…", style = MaterialTheme.typography.bodyMedium, color = AppTheme.colors.textMuted)
    }
}

@Composable
private fun ErrorBody(message: String, onRetry: () -> Unit) {
    Column(
        Modifier.fillMaxWidth().padding(top = AppTheme.dimens.xl),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(AppTheme.dimens.md),
    ) {
        Text(message, style = MaterialTheme.typography.bodyLarge, color = AppTheme.colors.textMuted, textAlign = TextAlign.Center)
        PrimaryButton("Try again", onClick = onRetry)
    }
}

@Composable
private fun SnapshotBody(snapshot: FieldSnapshot) {
    // Weather
    snapshot.weather?.let { w ->
        SectionHeader("Weather now")
        PhytoCard {
            Column {
                val (label, icon) = wmo(w.now.code)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(icon, contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(40.dp))
                    Column(Modifier.padding(start = AppTheme.dimens.lg)) {
                        Text(
                            w.now.tempC?.let { "%.0f °C".format(it) } ?: "—",
                            style = MaterialTheme.typography.displayMedium,
                            color = MaterialTheme.colorScheme.onBackground,
                        )
                        Text(label, style = MaterialTheme.typography.bodyMedium, color = AppTheme.colors.textMuted)
                    }
                }
                ThinDivider()
                ValueRow("Humidity", w.now.humidity?.let { "$it%" } ?: "—")
                ThinDivider()
                ValueRow("Rain (now)", w.now.precipMm?.let { "%.1f mm".format(it) } ?: "—")
            }
        }

        if (w.forecast.isNotEmpty()) {
            SectionHeader("Next days")
            PhytoCard {
                Column {
                    w.forecast.take(4).forEachIndexed { i, day ->
                        if (i > 0) ThinDivider()
                        ForecastRow(day)
                    }
                }
            }
        }
    }

    // Soil reference
    snapshot.soil?.let { s ->
        SectionHeader("Typical soil here")
        PhytoCard {
            Column(verticalArrangement = Arrangement.spacedBy(AppTheme.dimens.xs)) {
                Row(Modifier.fillMaxWidth()) {
                    InfoPill("Reference")
                }
                s.phH2o?.let { ValueRow("Soil pH (topsoil)", "%.1f".format(it)) }
                s.organicCarbonGkg?.let {
                    if (s.phH2o != null) ThinDivider()
                    ValueRow("Organic carbon", "%.1f g/kg".format(it))
                }
                Text(
                    s.note,
                    style = MaterialTheme.typography.bodyMedium,
                    color = AppTheme.colors.textMuted,
                    modifier = Modifier.padding(top = AppTheme.dimens.xs),
                )
            }
        }
    }

    if (snapshot.weather == null && snapshot.soil == null) {
        Text(
            "Couldn't reach weather or soil data. Check your internet connection.",
            style = MaterialTheme.typography.bodyMedium,
            color = AppTheme.colors.textMuted,
            modifier = Modifier.padding(top = AppTheme.dimens.xl),
            textAlign = TextAlign.Center,
        )
    }
    Spacer(Modifier.height(AppTheme.dimens.lg))
}

@Composable
private fun ForecastRow(day: ForecastDay) {
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth().padding(vertical = AppTheme.dimens.sm)) {
        Text(weekday(day.date), style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurface, modifier = Modifier.weight(1f))
        day.rainMm?.let {
            Icon(Icons.Rounded.WaterDrop, contentDescription = null, tint = AppTheme.colors.info, modifier = Modifier.size(16.dp))
            Text(" %.0f mm".format(it), style = MaterialTheme.typography.bodyMedium, color = AppTheme.colors.textMuted, modifier = Modifier.padding(end = AppTheme.dimens.md))
        }
        Text(
            "${day.tMinC?.let { "%.0f".format(it) } ?: "—"}° / ${day.tMaxC?.let { "%.0f".format(it) } ?: "—"}°",
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurface,
        )
    }
}

private fun wmo(code: Int?): Pair<String, ImageVector> = when (code) {
    0 -> "Clear sky" to Icons.Rounded.WbSunny
    1, 2, 3 -> "Partly cloudy" to Icons.Rounded.Cloud
    45, 48 -> "Fog" to Icons.Rounded.Cloud
    in 51..67 -> "Rain" to Icons.Rounded.WaterDrop
    in 71..77 -> "Snow" to Icons.Rounded.AcUnit
    in 80..82 -> "Rain showers" to Icons.Rounded.Grain
    in 95..99 -> "Thunderstorm" to Icons.Rounded.Thunderstorm
    else -> "—" to Icons.Rounded.Cloud
}

private fun weekday(iso: String): String = runCatching {
    val d = SimpleDateFormat("yyyy-MM-dd", Locale.US).parse(iso)
    SimpleDateFormat("EEE d MMM", Locale.getDefault()).format(d!!)
}.getOrDefault(iso)
