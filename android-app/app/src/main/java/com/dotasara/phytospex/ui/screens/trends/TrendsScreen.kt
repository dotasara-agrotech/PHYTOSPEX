package com.dotasara.phytospex.ui.screens.trends

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ShowChart
import androidx.compose.material.icons.automirrored.rounded.TrendingDown
import androidx.compose.material.icons.automirrored.rounded.TrendingFlat
import androidx.compose.material.icons.automirrored.rounded.TrendingUp
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.dotasara.phytospex.domain.model.SoilResult
import com.dotasara.phytospex.presentation.TrendsViewModel
import com.dotasara.phytospex.ui.components.ComingSoon
import com.dotasara.phytospex.ui.components.PhytoCard
import com.dotasara.phytospex.ui.components.ScreenScaffold
import com.dotasara.phytospex.ui.components.SectionHeader
import com.dotasara.phytospex.ui.navigation.AppNavigator
import com.dotasara.phytospex.ui.theme.AppTheme
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Soil-score trends over time, optionally filtered to a plot, with per-scan deltas. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun TrendsScreen(
    nav: AppNavigator,
    vm: TrendsViewModel = hiltViewModel(),
) {
    val ui by vm.ui.collectAsStateWithLifecycle()

    ScreenScaffold(title = "Trends", onBack = nav::back) {
        if (ui.filtered.isEmpty() && ui.selectedPlot == null) {
            ComingSoon(
                label = "No trends yet",
                icon = Icons.AutoMirrored.Rounded.ShowChart,
                note = "Run a few soil scans (tag them with a plot name) and their soil " +
                    "score over time will chart here.",
            )
            return@ScreenScaffold
        }

        if (ui.plots.isNotEmpty()) {
            Spacer(Modifier.height(AppTheme.dimens.sm))
            FlowRow(
                horizontalArrangement = androidx.compose.foundation.layout.Arrangement.spacedBy(AppTheme.dimens.sm),
            ) {
                FilterChip(selected = ui.selectedPlot == null, onClick = { vm.selectPlot(null) }, label = { Text("All plots") })
                ui.plots.forEach { p ->
                    FilterChip(selected = ui.selectedPlot == p, onClick = { vm.selectPlot(p) }, label = { Text(p) })
                }
            }
        }

        SectionHeader("Soil score over time")
        PhytoCard {
            Column {
                ScoreTrendChart(ui.filtered.map { it.score })
                if (ui.filtered.size >= 2) {
                    Spacer(Modifier.height(AppTheme.dimens.sm))
                    Row(Modifier.fillMaxWidth()) {
                        Text(dateShort(ui.filtered.first().createdAtMs), style = MaterialTheme.typography.labelSmall, color = AppTheme.colors.textMuted, modifier = Modifier.weight(1f))
                        Text(dateShort(ui.filtered.last().createdAtMs), style = MaterialTheme.typography.labelSmall, color = AppTheme.colors.textMuted)
                    }
                }
            }
        }

        SectionHeader("Scans")
        val descending = ui.filtered.reversed()
        descending.forEachIndexed { i, r ->
            val previous = descending.getOrNull(i + 1)?.score
            ScanTrendRow(r, previous, onClick = { nav.toResult(r.id) })
        }
        Spacer(Modifier.height(AppTheme.dimens.lg))
    }
}

@Composable
private fun ScoreTrendChart(scores: List<Int>) {
    val axis = AppTheme.colors.hairline
    val line = MaterialTheme.colorScheme.primary
    Canvas(
        Modifier
            .fillMaxWidth()
            .height(160.dp)
            .padding(vertical = AppTheme.dimens.sm),
    ) {
        val w = size.width
        val h = size.height
        fun y(score: Int) = h - (score.coerceIn(0, 100) / 100f) * h
        // gridlines at 0 / 50 / 100
        listOf(0, 50, 100).forEach { g ->
            drawLine(axis, Offset(0f, y(g)), Offset(w, y(g)), strokeWidth = if (g == 50) 1f else 2f)
        }
        if (scores.isEmpty()) return@Canvas
        fun x(i: Int) = if (scores.size == 1) w / 2f else w * (i.toFloat() / (scores.size - 1))
        if (scores.size >= 2) {
            val path = Path()
            scores.forEachIndexed { i, s -> if (i == 0) path.moveTo(x(i), y(s)) else path.lineTo(x(i), y(s)) }
            drawPath(path, line, style = Stroke(width = 3f))
        }
        scores.forEachIndexed { i, s -> drawCircle(scoreColorRaw(s), radius = 7f, center = Offset(x(i), y(s))) }
    }
}

@Composable
private fun ScanTrendRow(result: SoilResult, previousScore: Int?, onClick: () -> Unit) {
    PhytoCard(onClick = onClick) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Surface(shape = CircleShape, color = scoreColor(result.score).copy(alpha = 0.16f), modifier = Modifier.size(44.dp)) {
                androidx.compose.foundation.layout.Box(contentAlignment = Alignment.Center) {
                    Text("${result.score}", style = MaterialTheme.typography.titleMedium, color = scoreColor(result.score))
                }
            }
            Column(Modifier.weight(1f).padding(start = AppTheme.dimens.lg)) {
                Text(
                    "${dateShort(result.createdAtMs)} · ${result.crop.label}" + (result.plot?.let { " · $it" } ?: ""),
                    style = MaterialTheme.typography.titleMedium,
                )
                Text(result.headline, style = MaterialTheme.typography.bodyMedium, color = AppTheme.colors.textMuted, maxLines = 1)
            }
            if (previousScore != null) {
                val delta = result.score - previousScore
                val (icon, color) = when {
                    delta > 0 -> Icons.AutoMirrored.Rounded.TrendingUp to AppTheme.colors.statusGood
                    delta < 0 -> Icons.AutoMirrored.Rounded.TrendingDown to AppTheme.colors.statusBad
                    else -> Icons.AutoMirrored.Rounded.TrendingFlat to AppTheme.colors.textMuted
                }
                Icon(icon, contentDescription = null, tint = color, modifier = Modifier.size(18.dp))
                Text(
                    if (delta > 0) "+$delta" else "$delta",
                    style = MaterialTheme.typography.bodyMedium,
                    color = color,
                    modifier = Modifier.padding(start = 2.dp),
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

private fun scoreColorRaw(score: Int): Color = when {
    score >= 70 -> Color(0xFF7C8B6A)
    score >= 50 -> Color(0xFFC9A227)
    else -> Color(0xFFB4573B)
}

private fun dateShort(ms: Long): String =
    SimpleDateFormat("d MMM", Locale.getDefault()).format(Date(ms))
