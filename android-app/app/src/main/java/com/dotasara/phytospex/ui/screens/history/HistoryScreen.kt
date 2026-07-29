package com.dotasara.phytospex.ui.screens.history

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.History
import androidx.compose.material.icons.rounded.ShowChart
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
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
