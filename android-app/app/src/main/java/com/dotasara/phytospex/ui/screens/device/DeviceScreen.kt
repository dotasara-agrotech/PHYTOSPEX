package com.dotasara.phytospex.ui.screens.device

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.LinkOff
import androidx.compose.material.icons.rounded.MonitorHeart
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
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
import com.dotasara.phytospex.domain.model.Battery
import com.dotasara.phytospex.domain.model.CalibrationInfo
import com.dotasara.phytospex.domain.model.CalibrationState
import com.dotasara.phytospex.domain.model.ConnectionState
import com.dotasara.phytospex.domain.model.DeviceInfo
import com.dotasara.phytospex.domain.model.Telemetry
import com.dotasara.phytospex.presentation.DeviceViewModel
import com.dotasara.phytospex.ui.components.PhytoCard
import com.dotasara.phytospex.ui.components.PrimaryButton
import com.dotasara.phytospex.ui.components.ScreenScaffold
import com.dotasara.phytospex.ui.components.SecondaryButton
import com.dotasara.phytospex.ui.components.SectionHeader
import com.dotasara.phytospex.ui.components.Status
import com.dotasara.phytospex.ui.components.StatusChip
import com.dotasara.phytospex.ui.components.ThinDivider
import com.dotasara.phytospex.ui.components.ValueRow
import com.dotasara.phytospex.ui.navigation.AppNavigator
import com.dotasara.phytospex.ui.theme.AppTheme

/**
 * Live device detail. Identity comes from the connection state; battery /
 * temperature / calibration update in real time from the telemetry WebSocket.
 */
@Composable
fun DeviceScreen(
    nav: AppNavigator,
    vm: DeviceViewModel = hiltViewModel(),
) {
    val connection by vm.connection.collectAsStateWithLifecycle()
    val telemetry by vm.telemetry.collectAsStateWithLifecycle()

    val info = (connection as? ConnectionState.Connected)?.info

    if (info == null) {
        DisconnectedState(nav)
        return
    }

    ScreenScaffold(
        title = deviceTitle(info),
        onBack = nav::back,
        actions = {
            Row {
                IconButton(onClick = nav::toDeviceHealth) {
                    Icon(Icons.Rounded.MonitorHeart, contentDescription = stringResource(R.string.cd_device_health),
                        tint = MaterialTheme.colorScheme.onBackground)
                }
                IconButton(onClick = { vm.disconnect(); nav.toHome() }) {
                    Icon(Icons.Rounded.LinkOff, contentDescription = stringResource(R.string.cd_disconnect),
                        tint = MaterialTheme.colorScheme.onBackground)
                }
            }
        },
        bottomBar = {
            Row(horizontalArrangement = Arrangement.spacedBy(AppTheme.dimens.md)) {
                SecondaryButton(
                    text = stringResource(R.string.device_calibrate),
                    onClick = nav::toCalibrate,
                    modifier = Modifier.weight(1f),
                )
                PrimaryButton(
                    text = stringResource(R.string.device_scan),
                    onClick = nav::toScan,
                    modifier = Modifier.weight(1f),
                )
            }
        },
    ) {
        Spacer(Modifier.height(AppTheme.dimens.sm))
        SectionHeader(stringResource(R.string.dev_sec_health))
        HealthCard(telemetry)

        SectionHeader(stringResource(R.string.dev_sec_device))
        PhytoCard {
            Column {
                ValueRow(stringResource(R.string.dev_serial), info.serialNumber)
                ThinDivider()
                ValueRow(stringResource(R.string.dev_model), info.model)
                ThinDivider()
                ValueRow(stringResource(R.string.dev_firmware), info.firmwareVersion.ifBlank { "—" })
                ThinDivider()
                ValueRow(
                    stringResource(R.string.dev_channels),
                    if (info.channelsNm.isEmpty()) "—"
                    else "${info.channelsNm.size} · ${info.channelsNm.first()}–${info.channelsNm.last()} nm",
                )
                if (telemetry?.signalRssi != null) {
                    ThinDivider()
                    ValueRow(stringResource(R.string.dev_signal), "${telemetry?.signalRssi} dBm")
                }
            }
        }
        Spacer(Modifier.height(AppTheme.dimens.sm))
    }
}

@Composable
private fun HealthCard(telemetry: Telemetry?) {
    PhytoCard {
        Column {
            val batt = telemetry?.battery
            ValueRow(stringResource(R.string.dev_battery), batt.batteryText()) {
                StatusChip(batt.batteryChip(), batt.batteryStatus())
            }
            ThinDivider()
            val tc = telemetry?.temperatureC
            ValueRow(stringResource(R.string.dev_temperature), tc?.let { "%.1f °C".format(it) } ?: "—") {
                val label = when {
                    tc == null -> "—"
                    tc < 0f || tc > 45f -> stringResource(R.string.dev_temp_check)
                    else -> stringResource(R.string.dev_temp_normal)
                }
                StatusChip(label, tempStatus(tc))
            }
            ThinDivider()
            val cal = telemetry?.calibration
            ValueRow(stringResource(R.string.dev_calibration), cal.calText()) {
                StatusChip(cal.calChip(), cal.calStatus())
            }
        }
    }
}

private fun deviceTitle(info: DeviceInfo): String {
    // Show the friendly suffix of the serial, e.g. PHX-24-0A1B2C -> 0A1B2C.
    val tail = info.serialNumber.substringAfterLast('-', info.serialNumber)
    return "PHYTOSPEX-$tail"
}

@Composable
private fun Battery?.batteryText(): String =
    if (this == null) "—" else stringResource(R.string.dev_battery_text, percent, "%.2f".format(voltage))

@Composable
private fun Battery?.batteryChip(): String = when {
    this == null -> "—"
    charging -> stringResource(R.string.dev_batt_charging)
    percent < 10 -> stringResource(R.string.dev_batt_critical)
    percent < 30 -> stringResource(R.string.status_low)
    else -> stringResource(R.string.status_good)
}

private fun Battery?.batteryStatus(): Status = when {
    this == null -> Status.Neutral
    charging -> Status.Info
    percent < 10 -> Status.Bad
    percent < 30 -> Status.Low
    else -> Status.Good
}

private fun tempStatus(t: Float?): Status = when {
    t == null -> Status.Neutral
    t < 0f || t > 45f -> Status.Low
    else -> Status.Good
}

@Composable
private fun CalibrationInfo?.calText(): String {
    if (this == null || state == CalibrationState.None) return stringResource(R.string.dev_cal_not)
    return when (state) {
        CalibrationState.Valid -> ageSec?.let { stringResource(R.string.dev_cal_valid_age, friendlyAge(it)) } ?: stringResource(R.string.dev_cal_valid)
        CalibrationState.Stale -> stringResource(R.string.dev_cal_stale)
        CalibrationState.None -> stringResource(R.string.dev_cal_not)
    }
}

@Composable
private fun CalibrationInfo?.calChip(): String = when (this?.state) {
    null, CalibrationState.None -> stringResource(R.string.dev_cal_needed)
    CalibrationState.Valid -> stringResource(R.string.dev_cal_ready)
    CalibrationState.Stale -> stringResource(R.string.dev_cal_chip_stale)
}

private fun CalibrationInfo?.calStatus(): Status = when (this?.state) {
    null, CalibrationState.None -> Status.Bad
    CalibrationState.Valid -> Status.Good
    CalibrationState.Stale -> Status.Low
}

@Composable
private fun friendlyAge(sec: Long): String = when {
    sec < 60 -> stringResource(R.string.dev_age_now)
    sec < 3600 -> stringResource(R.string.dev_age_min, sec / 60)
    else -> stringResource(R.string.dev_age_hr, sec / 3600)
}

@Composable
private fun DisconnectedState(nav: AppNavigator) {
    ScreenScaffold(title = stringResource(R.string.dev_title), onBack = nav::toHome) {
        Spacer(Modifier.height(AppTheme.dimens.xxl))
        Column(
            Modifier.fillMaxWidth(),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(AppTheme.dimens.md),
        ) {
            Icon(
                Icons.Rounded.LinkOff,
                contentDescription = null,
                tint = AppTheme.colors.textMuted,
                modifier = Modifier.size(48.dp),
            )
            Text(
                stringResource(R.string.home_device_none_title),
                style = MaterialTheme.typography.titleLarge,
                color = MaterialTheme.colorScheme.onBackground,
            )
            Text(
                stringResource(R.string.dev_disconnected_body),
                style = MaterialTheme.typography.bodyMedium,
                color = AppTheme.colors.textMuted,
                textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(AppTheme.dimens.md))
            PrimaryButton(text = stringResource(R.string.connect_action), onClick = nav::toConnect)
        }
    }
}
