package com.dotasara.phytospex.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.dotasara.phytospex.ui.theme.AppTheme

/** Semantic status a value/telemetry can be in. */
enum class Status { Good, Low, Bad, Info, Neutral }

@Composable
fun Status.color(): Color = when (this) {
    Status.Good -> AppTheme.colors.statusGood
    Status.Low -> AppTheme.colors.statusLow
    Status.Bad -> AppTheme.colors.statusBad
    Status.Info -> AppTheme.colors.info
    Status.Neutral -> AppTheme.colors.textMuted
}

/** Pill with a leading dot: e.g. "Low N", "Calibrated", "Charging". */
@Composable
fun StatusChip(
    text: String,
    status: Status,
    modifier: Modifier = Modifier,
) {
    val c = status.color()
    Surface(
        shape = CircleShape,
        color = c.copy(alpha = 0.14f),
        modifier = modifier,
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
        ) {
            androidx.compose.foundation.layout.Box(
                Modifier
                    .size(7.dp)
                    .clip(CircleShape)
                    .background(c),
            )
            Text(
                text = text,
                style = MaterialTheme.typography.labelMedium,
                color = c.darken(),
                modifier = Modifier.padding(start = 6.dp),
            )
        }
    }
}

/** Quiet info pill (no dot) — for reference/internet data tags. */
@Composable
fun InfoPill(text: String, modifier: Modifier = Modifier) {
    Surface(
        shape = CircleShape,
        color = AppTheme.colors.surfaceMuted,
        modifier = modifier,
    ) {
        Text(
            text = text,
            style = MaterialTheme.typography.labelSmall,
            color = AppTheme.colors.textMuted,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
        )
    }
}

/** Slightly darken a status color for legible text on its tint. */
private fun Color.darken(factor: Float = 0.72f): Color =
    Color(red * factor, green * factor, blue * factor, alpha)
