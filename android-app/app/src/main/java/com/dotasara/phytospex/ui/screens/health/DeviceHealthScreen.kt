package com.dotasara.phytospex.ui.screens.health

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.LinkOff
import androidx.compose.material.icons.rounded.Verified
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.dotasara.phytospex.domain.model.CheckStatus
import com.dotasara.phytospex.domain.model.ConnectionState
import com.dotasara.phytospex.domain.model.SelfTestCheck
import com.dotasara.phytospex.presentation.DeviceHealthViewModel
import com.dotasara.phytospex.presentation.SelfTestState
import com.dotasara.phytospex.ui.components.PhytoCard
import com.dotasara.phytospex.ui.components.PrimaryButton
import com.dotasara.phytospex.ui.components.ScreenScaffold
import com.dotasara.phytospex.ui.components.SectionHeader
import com.dotasara.phytospex.ui.components.Status
import com.dotasara.phytospex.ui.components.StatusChip
import com.dotasara.phytospex.ui.components.ThinDivider
import com.dotasara.phytospex.ui.components.ValueRow
import com.dotasara.phytospex.ui.navigation.AppNavigator
import com.dotasara.phytospex.ui.theme.AppTheme

@Composable
fun DeviceHealthScreen(
    nav: AppNavigator,
    vm: DeviceHealthViewModel = hiltViewModel(),
) {
    val connection by vm.connection.collectAsStateWithLifecycle()
    val telemetry by vm.telemetry.collectAsStateWithLifecycle()
    val selfTest by vm.selfTest.collectAsStateWithLifecycle()
    val info = (connection as? ConnectionState.Connected)?.info

    if (info == null) {
        ScreenScaffold(title = "Device health", onBack = nav::back) {
            Spacer(Modifier.height(AppTheme.dimens.xxl))
            Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                Icon(Icons.Rounded.LinkOff, contentDescription = null, tint = AppTheme.colors.textMuted, modifier = Modifier.size(48.dp))
                Spacer(Modifier.height(AppTheme.dimens.md))
                Text("Connect the device to view its health.", style = MaterialTheme.typography.bodyMedium, color = AppTheme.colors.textMuted)
            }
        }
        return
    }

    ScreenScaffold(
        title = "Device health",
        onBack = nav::back,
        bottomBar = {
            PrimaryButton(
                text = if (selfTest.result == null) "Run self-test" else "Run again",
                loading = selfTest.running,
                onClick = vm::runSelfTest,
            )
        },
    ) {
        Spacer(Modifier.height(AppTheme.dimens.sm))

        SectionHeader("Identity")
        PhytoCard {
            Column {
                ValueRow("Serial number", info.serialNumber)
                ThinDivider()
                ValueRow("Model", info.model)
                ThinDivider()
                ValueRow("Firmware", info.firmwareVersion.ifBlank { "—" })
                ThinDivider()
                ValueRow("Hardware", info.hardwareRev.ifBlank { "—" })
            }
        }

        info.factoryCal?.let { fc ->
            SectionHeader("Factory calibration")
            PhytoCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(
                        Icons.Rounded.Verified,
                        contentDescription = null,
                        tint = if (fc.referenceTile.equals("pass", true)) AppTheme.colors.statusGood else AppTheme.colors.statusBad,
                        modifier = Modifier.size(36.dp),
                    )
                    Column(Modifier.weight(1f).padding(start = AppTheme.dimens.lg)) {
                        Text(
                            if (fc.referenceTile.equals("pass", true)) "Reference-tile test passed" else "Reference-tile test: ${fc.referenceTile}",
                            style = MaterialTheme.typography.titleMedium,
                        )
                        Text(
                            "Calibrated ${fc.date}" + if (fc.serialVerified) " · serial verified" else "",
                            style = MaterialTheme.typography.bodyMedium,
                            color = AppTheme.colors.textMuted,
                        )
                    }
                }
            }
        }

        SectionHeader("Live")
        PhytoCard {
            Column {
                ValueRow("Battery", telemetry?.battery?.let { "${it.percent}%  ·  ${"%.2f".format(it.voltage)} V" } ?: "—")
                ThinDivider()
                ValueRow("Temperature", telemetry?.temperatureC?.let { "%.1f °C".format(it) } ?: "—")
            }
        }

        SectionHeader("Self-test")
        SelfTestBody(selfTest)

        Spacer(Modifier.height(AppTheme.dimens.md))
        Text(
            "Runs a quick check of the battery gauge, temperature sensor, optical " +
                "ADC, LED channels and calibration.",
            style = MaterialTheme.typography.bodySmall,
            color = AppTheme.colors.textMuted,
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth(),
        )
        Spacer(Modifier.height(AppTheme.dimens.md))
    }
}

@Composable
private fun SelfTestBody(state: SelfTestState) {
    when {
        state.error != null -> PhytoCard {
            Text(state.error, style = MaterialTheme.typography.bodyMedium, color = AppTheme.colors.statusBad)
        }
        state.result != null -> PhytoCard {
            Column {
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth().padding(bottom = AppTheme.dimens.sm)) {
                    Text("Overall", style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                    StatusChip(state.result.overall.label(), state.result.overall.toStatus())
                }
                state.result.checks.forEach { c ->
                    ThinDivider()
                    CheckRow(c)
                }
            }
        }
        else -> PhytoCard {
            Text(
                "Tap Run self-test to check the device's sensors and optics.",
                style = MaterialTheme.typography.bodyMedium,
                color = AppTheme.colors.textMuted,
            )
        }
    }
}

@Composable
private fun CheckRow(check: SelfTestCheck) {
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth().padding(vertical = AppTheme.dimens.sm)) {
        Column(Modifier.weight(1f)) {
            Text(check.name, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurface)
            if (check.detail.isNotBlank()) {
                Text(check.detail, style = MaterialTheme.typography.bodyMedium, color = AppTheme.colors.textMuted)
            }
        }
        StatusChip(check.status.label(), check.status.toStatus())
    }
}

private fun CheckStatus.label() = when (this) {
    CheckStatus.Pass -> "Pass"
    CheckStatus.Warn -> "Warn"
    CheckStatus.Fail -> "Fail"
}

private fun CheckStatus.toStatus() = when (this) {
    CheckStatus.Pass -> Status.Good
    CheckStatus.Warn -> Status.Low
    CheckStatus.Fail -> Status.Bad
}
