package com.dotasara.phytospex.ui.screens.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.Logout
import androidx.compose.material.icons.rounded.MenuBook
import androidx.compose.material.icons.rounded.SupportAgent
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import android.app.Activity
import android.content.Context
import android.content.Intent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.core.content.FileProvider
import com.dotasara.phytospex.presentation.PrivacyViewModel
import java.io.File
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.dotasara.phytospex.BuildConfig
import com.dotasara.phytospex.R
import com.dotasara.phytospex.presentation.SettingsViewModel
import com.dotasara.phytospex.ui.components.ActionCard
import com.dotasara.phytospex.ui.components.PhytoCard
import com.dotasara.phytospex.ui.components.ScreenScaffold
import com.dotasara.phytospex.ui.components.SecondaryButton
import com.dotasara.phytospex.ui.components.SectionHeader
import com.dotasara.phytospex.ui.navigation.AppNavigator
import com.dotasara.phytospex.ui.theme.AppTheme
import com.dotasara.phytospex.util.LocaleHelper

@Composable
fun SettingsScreen(
    nav: AppNavigator,
    vm: SettingsViewModel = hiltViewModel(),
) {
    val display by vm.display.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val privacyVm: PrivacyViewModel = hiltViewModel()
    val privacy by privacyVm.ui.collectAsStateWithLifecycle()
    var confirmDelete by remember { mutableStateOf(false) }

    ScreenScaffold(title = stringResource(R.string.settings_title), onBack = nav::back) {
        SectionHeader(stringResource(R.string.settings_sec_language))
        PhytoCard {
            Column {
                Text(stringResource(R.string.settings_app_language), style = MaterialTheme.typography.titleMedium)
                Spacer(Modifier.height(AppTheme.dimens.sm))
                val current = LocaleHelper.getLanguage(context)
                Row(horizontalArrangement = Arrangement.spacedBy(AppTheme.dimens.sm)) {
                    LanguageChip(stringResource(R.string.settings_lang_system), LocaleHelper.SYSTEM, current, context)
                    LanguageChip("English", LocaleHelper.ENGLISH, current, context)
                    LanguageChip("हिन्दी", LocaleHelper.HINDI, current, context)
                }
            }
        }

        SectionHeader(stringResource(R.string.settings_sec_display))
        PhytoCard {
            Column {
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                    Column(Modifier.weight(1f)) {
                        Text(stringResource(R.string.settings_sunlight), style = MaterialTheme.typography.titleMedium)
                        Text(
                            stringResource(R.string.settings_sunlight_sub),
                            style = MaterialTheme.typography.bodyMedium,
                            color = AppTheme.colors.textMuted,
                        )
                    }
                    Switch(checked = display.highContrast, onCheckedChange = vm::setHighContrast)
                }
                Spacer(Modifier.height(AppTheme.dimens.md))
                Text(stringResource(R.string.settings_text_size), style = MaterialTheme.typography.titleMedium)
                Spacer(Modifier.height(AppTheme.dimens.sm))
                Row(horizontalArrangement = Arrangement.spacedBy(AppTheme.dimens.sm)) {
                    TextSizeChip(stringResource(R.string.settings_text_normal), 1.0f, display.textScale, vm::setTextScale)
                    TextSizeChip(stringResource(R.string.settings_text_large), 1.15f, display.textScale, vm::setTextScale)
                    TextSizeChip(stringResource(R.string.settings_text_larger), 1.30f, display.textScale, vm::setTextScale)
                }
            }
        }

        SectionHeader(stringResource(R.string.sec_help_support))
        ActionCard(
            title = stringResource(R.string.manual_title),
            subtitle = stringResource(R.string.settings_manual_sub),
            icon = Icons.Rounded.MenuBook,
            onClick = nav::toManual,
        )
        ActionCard(
            title = stringResource(R.string.contact_title),
            subtitle = stringResource(R.string.settings_contact_sub),
            icon = Icons.Rounded.SupportAgent,
            accent = MaterialTheme.colorScheme.secondary,
            onClick = nav::toContact,
        )

        SectionHeader(stringResource(R.string.settings_sec_privacy))
        PhytoCard {
            Column {
                privacy.notice?.let { n ->
                    Text(n.summary, style = MaterialTheme.typography.bodyMedium, color = AppTheme.colors.textMuted)
                    Spacer(Modifier.height(AppTheme.dimens.sm))
                    Text(
                        stringResource(R.string.settings_policy_version, n.policyVersion) +
                            if (n.retentionDays > 0) "  ·  " + stringResource(R.string.settings_retention_days, n.retentionDays) else "",
                        style = MaterialTheme.typography.labelSmall,
                        color = AppTheme.colors.textMuted,
                    )
                }
                if (privacy.hasAccount) {
                    Spacer(Modifier.height(AppTheme.dimens.md))
                    SecondaryButton(
                        text = stringResource(R.string.settings_export),
                        icon = Icons.Rounded.Download,
                        onClick = { privacyVm.export { json -> shareJson(context, json) } },
                    )
                    Spacer(Modifier.height(AppTheme.dimens.sm))
                    TextButton(onClick = { confirmDelete = true }) {
                        Text(stringResource(R.string.settings_delete_account), color = AppTheme.colors.statusBad)
                    }
                } else {
                    Spacer(Modifier.height(AppTheme.dimens.sm))
                    Text(
                        stringResource(R.string.settings_local_note),
                        style = MaterialTheme.typography.bodyMedium,
                        color = AppTheme.colors.textMuted,
                    )
                }
                privacy.message?.let {
                    Spacer(Modifier.height(AppTheme.dimens.sm))
                    Text(it, style = MaterialTheme.typography.bodyMedium, color = AppTheme.colors.statusBad)
                }
            }
        }

        if (confirmDelete) {
            AlertDialog(
                onDismissRequest = { confirmDelete = false },
                title = { Text(stringResource(R.string.settings_delete_title)) },
                text = { Text(stringResource(R.string.settings_delete_body)) },
                confirmButton = {
                    TextButton(onClick = {
                        confirmDelete = false
                        privacyVm.erase { nav.toLoginReplacingSplash() }
                    }) { Text(stringResource(R.string.action_delete), color = AppTheme.colors.statusBad) }
                },
                dismissButton = { TextButton(onClick = { confirmDelete = false }) { Text(stringResource(R.string.action_cancel)) } },
            )
        }

        SectionHeader(stringResource(R.string.settings_sec_account))
        SecondaryButton(
            text = stringResource(R.string.settings_sign_out),
            icon = Icons.Rounded.Logout,
            onClick = { vm.signOut { nav.toLoginReplacingSplash() } },
        )

        Spacer(Modifier.height(AppTheme.dimens.xxl))
        Text(
            text = "${stringResource(R.string.app_name)} · v${BuildConfig.VERSION_NAME}",
            style = MaterialTheme.typography.labelMedium,
            color = AppTheme.colors.textMuted,
            modifier = Modifier.fillMaxWidth(),
            textAlign = TextAlign.Center,
        )
        Text(
            text = stringResource(R.string.brand_copyright),
            style = MaterialTheme.typography.labelSmall,
            color = AppTheme.colors.textMuted,
            modifier = Modifier.fillMaxWidth(),
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(AppTheme.dimens.lg))
    }
}

@Composable
private fun TextSizeChip(label: String, scale: Float, current: Float, onSelect: (Float) -> Unit) {
    FilterChip(
        selected = kotlin.math.abs(current - scale) < 0.01f,
        onClick = { onSelect(scale) },
        label = { Text(label) },
    )
}

@Composable
private fun LanguageChip(label: String, lang: String, current: String, context: Context) {
    FilterChip(
        selected = current == lang,
        onClick = {
            if (current != lang) {
                LocaleHelper.setLanguage(context, lang)
                (context as? Activity)?.recreate()
            }
        },
        label = { Text(label) },
    )
}

/** Write the exported data JSON to a cache file and open the share sheet. */
private fun shareJson(context: Context, json: String) {
    val file = File(File(context.cacheDir, "exports").apply { mkdirs() }, "phytospex_my_data.json")
    file.writeText(json)
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
    val intent = Intent(Intent.ACTION_SEND).apply {
        type = "application/json"
        putExtra(Intent.EXTRA_STREAM, uri)
        putExtra(Intent.EXTRA_SUBJECT, "My PHYTOSPEX data")
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    context.startActivity(Intent.createChooser(intent, context.getString(R.string.settings_export)))
}
