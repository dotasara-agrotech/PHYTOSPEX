package com.dotasara.phytospex.ui.screens.connect

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ErrorOutline
import androidx.compose.material.icons.rounded.QrCodeScanner
import androidx.compose.material.icons.rounded.WifiTethering
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.dotasara.phytospex.data.device.DevicePairing
import androidx.compose.ui.res.stringResource
import com.dotasara.phytospex.R
import com.dotasara.phytospex.domain.model.ConnectionState
import com.dotasara.phytospex.presentation.ConnectViewModel
import com.dotasara.phytospex.ui.components.PhytoCard
import com.dotasara.phytospex.ui.components.PrimaryButton
import com.dotasara.phytospex.ui.components.ScreenScaffold
import com.dotasara.phytospex.ui.components.SecondaryButton
import com.dotasara.phytospex.ui.navigation.AppNavigator
import com.dotasara.phytospex.ui.theme.AppTheme

/**
 * Connect over WiFi. One tap opens the OS device picker (SSID prefix pattern via
 * WifiNetworkSpecifier); on success we pull identity and move to the device
 * screen. Real, hardware-facing — no simulation.
 */
@Composable
fun ConnectScreen(
    nav: AppNavigator,
    vm: ConnectViewModel = hiltViewModel(),
) {
    val state by vm.connection.collectAsStateWithLifecycle()
    var showPair by remember { mutableStateOf(false) }

    LaunchedEffect(state) {
        if (state is ConnectionState.Connected) nav.toDevice()
    }

    ScreenScaffold(
        title = stringResource(R.string.connect_action),
        onBack = { vm.reset(); nav.back() },
        bottomBar = {
            when (state) {
                is ConnectionState.Connecting -> Unit
                else -> PrimaryButton(
                    text = if (state is ConnectionState.Failed) stringResource(R.string.action_try_again) else stringResource(R.string.connect_action),
                    icon = Icons.Rounded.WifiTethering,
                    onClick = vm::connect,
                )
            }
        },
    ) {
        Spacer(Modifier.height(AppTheme.dimens.xl))
        when (val s = state) {
            is ConnectionState.Connecting -> ConnectingBody(s.label)
            is ConnectionState.Failed -> FailedBody(s.reason)
            else -> IdleBody()
        }
        if (state !is ConnectionState.Connecting) {
            Spacer(Modifier.height(AppTheme.dimens.lg))
            SecondaryButton(
                text = stringResource(R.string.connect_pair_new),
                icon = Icons.Rounded.QrCodeScanner,
                onClick = { showPair = true },
            )
        }

        if (showPair) {
            PairDialog(
                parseQr = vm::parseQr,
                onDismiss = { showPair = false },
                onPair = { ssid, pass -> showPair = false; vm.pairAndConnect(ssid, pass) },
            )
        }
    }
}

@Composable
private fun PairDialog(
    parseQr: (String) -> DevicePairing?,
    onDismiss: () -> Unit,
    onPair: (ssid: String, passphrase: String) -> Unit,
) {
    var ssid by remember { mutableStateOf("") }
    var pass by remember { mutableStateOf("") }
    var scanning by remember { mutableStateOf(false) }

    if (scanning) {
        Dialog(
            onDismissRequest = { scanning = false },
            properties = DialogProperties(usePlatformDefaultWidth = false),
        ) {
            QrScannerView(
                onResult = { raw ->
                    parseQr(raw)?.let { p -> ssid = p.ssid; pass = p.passphrase }
                    scanning = false
                },
                onClose = { scanning = false },
            )
        }
        return
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.connect_pair_title)) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(AppTheme.dimens.sm)) {
                Text(
                    stringResource(R.string.connect_pair_body),
                    style = MaterialTheme.typography.bodyMedium,
                    color = AppTheme.colors.textMuted,
                )
                SecondaryButton(
                    text = stringResource(R.string.connect_scan_qr),
                    icon = Icons.Rounded.QrCodeScanner,
                    onClick = { scanning = true },
                )
                OutlinedTextField(
                    // Also accepts a pasted "WIFI:…" QR string (auto-fills both fields).
                    value = ssid,
                    onValueChange = { v -> parseQr(v)?.let { p -> ssid = p.ssid; pass = p.passphrase } ?: run { ssid = v } },
                    label = { Text(stringResource(R.string.connect_field_network)) },
                    singleLine = true, modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = pass, onValueChange = { pass = it },
                    label = { Text(stringResource(R.string.connect_field_password)) },
                    singleLine = true, modifier = Modifier.fillMaxWidth(),
                )
            }
        },
        confirmButton = {
            TextButton(
                enabled = ssid.isNotBlank() && pass.isNotBlank(),
                onClick = { onPair(ssid, pass) },
            ) { Text(stringResource(R.string.connect_pair_confirm)) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.action_cancel)) } },
    )
}

@Composable
private fun IdleBody() {
    Column(
        Modifier.fillMaxWidth(),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(AppTheme.dimens.lg),
    ) {
        Icon(
            Icons.Rounded.WifiTethering,
            contentDescription = null,
            tint = MaterialTheme.colorScheme.primary,
            modifier = Modifier.size(64.dp),
        )
        Text(
            stringResource(R.string.connect_idle_title),
            style = MaterialTheme.typography.headlineSmall,
            color = MaterialTheme.colorScheme.onBackground,
            textAlign = TextAlign.Center,
        )
        PhytoCard {
            Column(verticalArrangement = Arrangement.spacedBy(AppTheme.dimens.sm)) {
                Step("1", stringResource(R.string.connect_step1))
                Step("2", stringResource(R.string.connect_step2))
                Step("3", stringResource(R.string.connect_step3))
            }
        }
        Text(
            stringResource(R.string.connect_idle_note),
            style = MaterialTheme.typography.bodyMedium,
            color = AppTheme.colors.textMuted,
            textAlign = TextAlign.Center,
        )
    }
}

@Composable
private fun ConnectingBody(label: String) {
    Column(
        Modifier.fillMaxWidth(),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(AppTheme.dimens.lg),
    ) {
        Spacer(Modifier.height(AppTheme.dimens.xl))
        CircularProgressIndicator(
            modifier = Modifier.size(48.dp),
            strokeWidth = 2.dp,
            color = MaterialTheme.colorScheme.primary,
        )
        Text(
            label,
            style = MaterialTheme.typography.titleLarge,
            color = MaterialTheme.colorScheme.onBackground,
        )
        Text(
            stringResource(R.string.connect_dialog_note),
            style = MaterialTheme.typography.bodyMedium,
            color = AppTheme.colors.textMuted,
            textAlign = TextAlign.Center,
        )
    }
}

@Composable
private fun FailedBody(reason: String) {
    Column(
        Modifier.fillMaxWidth(),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(AppTheme.dimens.md),
    ) {
        Icon(
            Icons.Rounded.ErrorOutline,
            contentDescription = null,
            tint = AppTheme.colors.statusBad,
            modifier = Modifier.size(56.dp),
        )
        Text(
            stringResource(R.string.connect_failed_title),
            style = MaterialTheme.typography.headlineSmall,
            color = MaterialTheme.colorScheme.onBackground,
        )
        Text(
            reason,
            style = MaterialTheme.typography.bodyMedium,
            color = AppTheme.colors.textMuted,
            textAlign = TextAlign.Center,
        )
        Text(
            stringResource(R.string.connect_failed_hint),
            style = MaterialTheme.typography.bodyMedium,
            color = AppTheme.colors.textMuted,
            textAlign = TextAlign.Center,
        )
    }
}

@Composable
private fun Step(number: String, text: String) {
    androidx.compose.foundation.layout.Row(Modifier.fillMaxWidth()) {
        Text(
            "$number.",
            style = MaterialTheme.typography.titleMedium,
            color = MaterialTheme.colorScheme.primary,
        )
        Text(
            text,
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.padding(start = AppTheme.dimens.md),
        )
    }
}
