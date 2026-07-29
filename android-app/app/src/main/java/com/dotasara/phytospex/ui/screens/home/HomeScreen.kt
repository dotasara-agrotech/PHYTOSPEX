package com.dotasara.phytospex.ui.screens.home

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.History
import androidx.compose.material.icons.rounded.Map
import androidx.compose.material.icons.rounded.MenuBook
import androidx.compose.material.icons.rounded.PhotoCamera
import androidx.compose.material.icons.rounded.Sensors
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material.icons.rounded.Spa
import androidx.compose.material.icons.rounded.SupportAgent
import androidx.compose.material.icons.rounded.Terrain
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.dotasara.phytospex.R
import com.dotasara.phytospex.presentation.HomeViewModel
import com.dotasara.phytospex.ui.components.ActionCard
import com.dotasara.phytospex.ui.components.PhytoCard
import com.dotasara.phytospex.ui.components.ScreenScaffold
import com.dotasara.phytospex.ui.components.SectionHeader
import com.dotasara.phytospex.ui.components.Status
import com.dotasara.phytospex.ui.components.StatusChip
import com.dotasara.phytospex.ui.navigation.AppNavigator
import com.dotasara.phytospex.ui.theme.AppTheme

/** Home dashboard — the hub. Greeting is live from the session; device/recent go live in later phases. */
@Composable
fun HomeScreen(
    nav: AppNavigator,
    vm: HomeViewModel = hiltViewModel(),
) {
    val ui by vm.ui.collectAsStateWithLifecycle()

    ScreenScaffold(
        title = null,
        actions = {
            IconButton(onClick = nav::toSettings) {
                Icon(Icons.Rounded.Settings, contentDescription = stringResource(R.string.settings_title),
                    tint = MaterialTheme.colorScheme.onBackground)
            }
        },
    ) {
        Spacer(Modifier.height(AppTheme.dimens.sm))
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.weight(1f)) {
                Text(
                    ui.greeting,
                    style = MaterialTheme.typography.displayMedium,
                    color = MaterialTheme.colorScheme.onBackground,
                )
                if (ui.subtitle.isNotBlank()) {
                    Text(
                        ui.subtitle,
                        style = MaterialTheme.typography.bodyMedium,
                        color = AppTheme.colors.textMuted,
                    )
                }
            }
            Icon(
                Icons.Rounded.Spa,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.primary,
                modifier = Modifier.height(36.dp),
            )
        }

        Spacer(Modifier.height(AppTheme.dimens.md))

        // Live device status card
        PhytoCard(onClick = if (ui.deviceConnected) nav::toDevice else nav::toConnect) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(
                    Icons.Rounded.Sensors,
                    contentDescription = null,
                    tint = if (ui.deviceConnected) MaterialTheme.colorScheme.primary else AppTheme.colors.textMuted,
                )
                Column(Modifier.weight(1f).padding(start = AppTheme.dimens.lg)) {
                    if (ui.deviceConnected) {
                        Text(ui.deviceName ?: "PHYTOSPEX", style = MaterialTheme.typography.titleMedium)
                        Text(
                            ui.batteryPercent?.let { stringResource(R.string.home_device_battery, it) }
                                ?: stringResource(R.string.home_device_connected),
                            style = MaterialTheme.typography.bodyMedium,
                            color = AppTheme.colors.textMuted,
                        )
                    } else {
                        Text(stringResource(R.string.home_device_none_title), style = MaterialTheme.typography.titleMedium)
                        Text(stringResource(R.string.home_device_none_body),
                            style = MaterialTheme.typography.bodyMedium,
                            color = AppTheme.colors.textMuted)
                    }
                }
                if (ui.deviceConnected) {
                    StatusChip(stringResource(R.string.home_status_live), Status.Good)
                }
            }
        }

        // Guided first-scan nudge — only until the grower has their first result.
        if (!ui.hasResults) {
            Spacer(Modifier.height(AppTheme.dimens.md))
            PhytoCard(onClick = nav::toConnect) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(
                        Icons.Rounded.Terrain,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.primary,
                    )
                    Column(Modifier.weight(1f).padding(start = AppTheme.dimens.lg)) {
                        Text(
                            stringResource(R.string.home_first_scan_title),
                            style = MaterialTheme.typography.titleMedium,
                            color = MaterialTheme.colorScheme.primary,
                        )
                        Text(
                            stringResource(R.string.home_first_scan_body),
                            style = MaterialTheme.typography.bodyMedium,
                            color = AppTheme.colors.textMuted,
                        )
                    }
                }
            }
        }

        SectionHeader(stringResource(R.string.home_sec_start))
        ActionCard(
            title = stringResource(R.string.home_new_scan),
            subtitle = stringResource(R.string.home_new_scan_sub),
            icon = Icons.Rounded.Terrain,
            onClick = nav::toConnect,
        )
        ActionCard(
            title = stringResource(R.string.home_ai_camera),
            subtitle = stringResource(R.string.home_ai_camera_sub),
            icon = Icons.Rounded.PhotoCamera,
            accent = MaterialTheme.colorScheme.secondary,
            onClick = nav::toCamera,
        )

        SectionHeader(stringResource(R.string.home_sec_explore))
        ActionCard(
            title = stringResource(R.string.home_field_info),
            subtitle = stringResource(R.string.home_field_info_sub),
            icon = Icons.Rounded.Terrain,
            accent = AppTheme.colors.info,
            onClick = nav::toFieldInfo,
        )
        ActionCard(
            title = stringResource(R.string.home_plots),
            subtitle = stringResource(R.string.home_plots_sub),
            icon = Icons.Rounded.Map,
            accent = AppTheme.colors.info,
            onClick = nav::toPlots,
        )
        ActionCard(
            title = stringResource(R.string.home_history),
            subtitle = stringResource(R.string.home_history_sub),
            icon = Icons.Rounded.History,
            accent = AppTheme.colors.textMuted,
            onClick = nav::toHistory,
        )

        SectionHeader(stringResource(R.string.sec_help_support))
        ActionCard(
            title = stringResource(R.string.manual_title),
            subtitle = stringResource(R.string.home_manual_sub),
            icon = Icons.Rounded.MenuBook,
            onClick = nav::toManual,
        )
        ActionCard(
            title = stringResource(R.string.contact_title),
            subtitle = stringResource(R.string.home_contact_sub),
            icon = Icons.Rounded.SupportAgent,
            accent = MaterialTheme.colorScheme.secondary,
            onClick = nav::toContact,
        )
    }
}
