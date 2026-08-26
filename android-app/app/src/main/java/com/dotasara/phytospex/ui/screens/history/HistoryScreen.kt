package com.dotasara.phytospex.ui.screens.history

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CloudUpload
import androidx.compose.material.icons.rounded.History
import androidx.compose.material.icons.rounded.ShowChart
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.dotasara.phytospex.R
import com.dotasara.phytospex.domain.model.SoilResult
import com.dotasara.phytospex.presentation.HistoryViewModel
import com.dotasara.phytospex.ui.components.ComingSoon
import com.dotasara.phytospex.ui.components.PhytoCard
import com.dotasara.phytospex.ui.components.ScreenScaffold
import com.dotasara.phytospex.ui.navigation.AppNavigator
import com.dotasara.phytospex.ui.theme.AppTheme
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun HistoryScreen(
    nav: AppNavigator,
    vm: HistoryViewModel = hiltViewModel(),
) {
    val items by vm.items.collectAsStateWithLifecycle()
    val pending by vm.pendingSync.collectAsStateWithLifecycle()
    val failed by vm.failedSync.collectAsStateWithLifecycle()

    ScreenScaffold(
        title = "History",
        onBack = nav::back,
        actions = {
            androidx.compose.material3.IconButton(onClick = nav::toTrends) {
                Icon(
                    Icons.Rounded.ShowChart,
                    contentDescription = "Trends",
                    tint = MaterialTheme.colorScheme.onBackground,
                )
            }
        },
    ) {
        if (pending > 0 || failed > 0) {
            Spacer(Modifier.height(AppTheme.dimens.sm))
            PendingSyncCard(count = pending, failed = failed, onRetry = vm::retrySync)
        }
        if (items.isEmpty()) {
            ComingSoon(
                label = "No results yet",
                icon = Icons.Rounded.History,
                note = "Your saved soil scans will appear here.",
            )
        } else {
            Spacer(Modifier.height(AppTheme.dimens.sm))
            items.forEach { r ->
                HistoryRow(r, onClick = { nav.toResult(r.id) })
            }
            Spacer(Modifier.height(AppTheme.dimens.lg))
        }
    }
}

/**
 * "N scans waiting to upload" (F21). Shown whenever the outbox is non-empty,
 * including with an empty history — a farmer whose very first scan has not
 * uploaded yet is exactly who needs to know it is safe on the phone.
 *
 * [failed] is a separate line rather than added to [count], because the two
 * resolve differently: waiting clears itself when a signal arrives, refused does
 * not. Rolling them together would show a number that never reaches zero with
 * nothing on screen explaining why. Both lines say the scan is still on the
 * phone, because it is — nothing here is ever deleted.
 */
@Composable
private fun PendingSyncCard(count: Int, failed: Int, onRetry: () -> Unit) {
    PhytoCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(
                Icons.Rounded.CloudUpload,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.primary,
                modifier = Modifier.size(24.dp),
            )
            Spacer(Modifier.width(AppTheme.dimens.md))
            Column(Modifier.weight(1f)) {
                if (count > 0) {
                    Text(
                        pluralStringResource(R.plurals.sync_pending_title, count, count),
                        style = MaterialTheme.typography.titleMedium,
                        color = MaterialTheme.colorScheme.onBackground,
                    )
                    Text(
                        stringResource(R.string.sync_pending_body),
                        style = MaterialTheme.typography.bodySmall,
                        color = AppTheme.colors.textMuted,
                    )
                }
                if (failed > 0) {
                    if (count > 0) Spacer(Modifier.height(AppTheme.dimens.xs))
                    Text(
                        pluralStringResource(R.plurals.sync_failed_title, failed, failed),
                        style = MaterialTheme.typography.titleMedium,
                        color = MaterialTheme.colorScheme.onBackground,
                    )
                    Text(
                        stringResource(R.string.sync_failed_body),
                        style = MaterialTheme.typography.bodySmall,
                        color = AppTheme.colors.textMuted,
                    )
                }
            }
            TextButton(onClick = onRetry) { Text(stringResource(R.string.sync_retry)) }
        }
    }
}

@Composable
private fun HistoryRow(result: SoilResult, onClick: () -> Unit) {
    PhytoCard(onClick = onClick) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Surface(
                shape = CircleShape,
                color = scoreColor(result.score).copy(alpha = 0.16f),
                modifier = Modifier.size(46.dp),
            ) {
                androidx.compose.foundation.layout.Box(contentAlignment = Alignment.Center) {
                    Text(
                        "${result.score}",
                        style = MaterialTheme.typography.titleMedium,
                        color = scoreColor(result.score),
                    )
                }
            }
            Column(Modifier.weight(1f).padding(start = AppTheme.dimens.lg)) {
                Text(result.headline, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurface, maxLines = 2)
                Text(
                    "${formatDate(result.createdAtMs)} · ${result.crop.label}",
                    style = MaterialTheme.typography.bodyMedium,
                    color = AppTheme.colors.textMuted,
                )
            }
        }
    }
}

@Composable
private fun scoreColor(score: Int) = when {
    score >= 70 -> AppTheme.colors.statusGood
    score >= 50 -> AppTheme.colors.statusLow
    else -> AppTheme.colors.statusBad
}

private fun formatDate(ms: Long): String =
    SimpleDateFormat("d MMM yyyy, HH:mm", Locale.getDefault()).format(Date(ms))
