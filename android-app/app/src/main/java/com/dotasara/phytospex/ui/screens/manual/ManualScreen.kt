package com.dotasara.phytospex.ui.screens.manual

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Agriculture
import androidx.compose.material.icons.rounded.Assessment
import androidx.compose.material.icons.rounded.BatteryChargingFull
import androidx.compose.material.icons.rounded.Biotech
import androidx.compose.material.icons.rounded.Build
import androidx.compose.material.icons.rounded.Cloud
import androidx.compose.material.icons.rounded.HelpOutline
import androidx.compose.material.icons.rounded.Info
import androidx.compose.material.icons.rounded.PhotoCamera
import androidx.compose.material.icons.rounded.PowerSettingsNew
import androidx.compose.material.icons.rounded.Science
import androidx.compose.material.icons.rounded.Shield
import androidx.compose.material.icons.rounded.Tune
import androidx.compose.material.icons.rounded.Widgets
import androidx.compose.material.icons.rounded.Wifi
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import com.dotasara.phytospex.R
import com.dotasara.phytospex.ui.components.ExpandableCard
import com.dotasara.phytospex.ui.components.ManualText
import com.dotasara.phytospex.ui.components.NumberedStep
import com.dotasara.phytospex.ui.components.ScreenScaffold
import com.dotasara.phytospex.ui.components.SectionHeader
import com.dotasara.phytospex.ui.navigation.AppNavigator
import com.dotasara.phytospex.ui.theme.AppTheme

private data class ManualSection(
    val title: String,
    val icon: ImageVector,
    val body: @Composable () -> Unit,
)

/**
 * The user manual: how to use PHYTOSPEX and every feature it needs. Content is
 * an accordion so a farmer can jump straight to a task. Text lives in the
 * manual_strings.xml resource files (localized); generated from
 * scripts/gen_manual.py — edit the generator, not this file, for content.
 */
@Composable
fun ManualScreen(nav: AppNavigator) {
    ScreenScaffold(title = stringResource(R.string.manual_title), onBack = nav::back) {
        SectionHeader(stringResource(R.string.man_getting_started))
        manualSections().forEachIndexed { i, s ->
            ExpandableCard(title = s.title, icon = s.icon, initiallyExpanded = i == 0) {
                s.body()
            }
        }
        Spacer(Modifier.height(AppTheme.dimens.lg))
        ManualText(stringResource(R.string.man_tip))
        Spacer(Modifier.height(AppTheme.dimens.xl))
    }
}

@Composable
private fun manualSections(): List<ManualSection> = listOf(
    ManualSection(stringResource(R.string.man_intro_title), Icons.Rounded.Info) {
        Column {
            ManualText(stringResource(R.string.man_intro_b1))
            ManualText(stringResource(R.string.man_intro_b2))
        }
    },
    ManualSection(stringResource(R.string.man_device_title), Icons.Rounded.Widgets) {
        Column {
            ManualText(stringResource(R.string.man_device_b1))
            NumberedStep(1, stringResource(R.string.man_device_b2))
            NumberedStep(2, stringResource(R.string.man_device_b3))
            NumberedStep(3, stringResource(R.string.man_device_b4))
            NumberedStep(4, stringResource(R.string.man_device_b5))
            NumberedStep(5, stringResource(R.string.man_device_b6))
        }
    },
    ManualSection(stringResource(R.string.man_charge_title), Icons.Rounded.BatteryChargingFull) {
        Column {
            NumberedStep(1, stringResource(R.string.man_charge_b1))
            NumberedStep(2, stringResource(R.string.man_charge_b2))
            NumberedStep(3, stringResource(R.string.man_charge_b3))
            ManualText(stringResource(R.string.man_charge_b4))
        }
    },
    ManualSection(stringResource(R.string.man_power_title), Icons.Rounded.PowerSettingsNew) {
        Column {
            NumberedStep(1, stringResource(R.string.man_power_b1))
            NumberedStep(2, stringResource(R.string.man_power_b2))
            ManualText(stringResource(R.string.man_power_b3))
        }
    },
    ManualSection(stringResource(R.string.man_wifi_title), Icons.Rounded.Wifi) {
        Column {
            NumberedStep(1, stringResource(R.string.man_wifi_b1))
            NumberedStep(2, stringResource(R.string.man_wifi_b2))
            NumberedStep(3, stringResource(R.string.man_wifi_b3))
            NumberedStep(4, stringResource(R.string.man_wifi_b4))
            ManualText(stringResource(R.string.man_wifi_b5))
        }
    },
    ManualSection(stringResource(R.string.man_calibrate_title), Icons.Rounded.Tune) {
        Column {
            ManualText(stringResource(R.string.man_calibrate_b1))
            NumberedStep(1, stringResource(R.string.man_calibrate_b2))
            NumberedStep(2, stringResource(R.string.man_calibrate_b3))
            NumberedStep(3, stringResource(R.string.man_calibrate_b4))
            NumberedStep(4, stringResource(R.string.man_calibrate_b5))
        }
    },
    ManualSection(stringResource(R.string.man_sample_title), Icons.Rounded.Agriculture) {
        Column {
            NumberedStep(1, stringResource(R.string.man_sample_b1))
            NumberedStep(2, stringResource(R.string.man_sample_b2))
            NumberedStep(3, stringResource(R.string.man_sample_b3))
            NumberedStep(4, stringResource(R.string.man_sample_b4))
            ManualText(stringResource(R.string.man_sample_b5))
        }
    },
    ManualSection(stringResource(R.string.man_scan_title), Icons.Rounded.Biotech) {
        Column {
            NumberedStep(1, stringResource(R.string.man_scan_b1))
            NumberedStep(2, stringResource(R.string.man_scan_b2))
            NumberedStep(3, stringResource(R.string.man_scan_b3))
            NumberedStep(4, stringResource(R.string.man_scan_b4))
        }
    },
    ManualSection(stringResource(R.string.man_camera_title), Icons.Rounded.PhotoCamera) {
        Column {
            ManualText(stringResource(R.string.man_camera_b1))
            NumberedStep(1, stringResource(R.string.man_camera_b2))
            NumberedStep(2, stringResource(R.string.man_camera_b3))
            NumberedStep(3, stringResource(R.string.man_camera_b4))
            NumberedStep(4, stringResource(R.string.man_camera_b5))
        }
    },
    ManualSection(stringResource(R.string.man_results_title), Icons.Rounded.Assessment) {
        Column {
            ManualText(stringResource(R.string.man_results_b1))
            NumberedStep(1, stringResource(R.string.man_results_b2))
            NumberedStep(2, stringResource(R.string.man_results_b3))
            NumberedStep(3, stringResource(R.string.man_results_b4))
            NumberedStep(4, stringResource(R.string.man_results_b5))
            ManualText(stringResource(R.string.man_results_b6))
        }
    },
    ManualSection(stringResource(R.string.man_advice_title), Icons.Rounded.Science) {
        Column {
            ManualText(stringResource(R.string.man_advice_b1))
            ManualText(stringResource(R.string.man_advice_b2))
        }
    },
    ManualSection(stringResource(R.string.man_fieldinfo_title), Icons.Rounded.Cloud) {
        Column {
            ManualText(stringResource(R.string.man_fieldinfo_b1))
        }
    },
    ManualSection(stringResource(R.string.man_care_title), Icons.Rounded.Build) {
        Column {
            NumberedStep(1, stringResource(R.string.man_care_b1))
            NumberedStep(2, stringResource(R.string.man_care_b2))
            NumberedStep(3, stringResource(R.string.man_care_b3))
            NumberedStep(4, stringResource(R.string.man_care_b4))
        }
    },
    ManualSection(stringResource(R.string.man_trouble_title), Icons.Rounded.HelpOutline) {
        Column {
            ManualText(stringResource(R.string.man_trouble_b1))
            ManualText(stringResource(R.string.man_trouble_b2))
            ManualText(stringResource(R.string.man_trouble_b3))
            ManualText(stringResource(R.string.man_trouble_b4))
            ManualText(stringResource(R.string.man_trouble_b5))
        }
    },
    ManualSection(stringResource(R.string.man_safety_title), Icons.Rounded.Shield) {
        Column {
            NumberedStep(1, stringResource(R.string.man_safety_b1))
            NumberedStep(2, stringResource(R.string.man_safety_b2))
            NumberedStep(3, stringResource(R.string.man_safety_b3))
            NumberedStep(4, stringResource(R.string.man_safety_b4))
        }
    },
)
