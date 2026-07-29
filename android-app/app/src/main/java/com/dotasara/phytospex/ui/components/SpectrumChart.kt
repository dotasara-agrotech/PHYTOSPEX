package com.dotasara.phytospex.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.unit.dp
import com.dotasara.phytospex.ui.theme.AppTheme

/** Approximate display colour for a wavelength (nm). NIR shown as deep tones. */
fun wavelengthColor(nm: Int): Color = when {
    nm < 430 -> Color(0xFF7B5EA7) // violet
    nm < 490 -> Color(0xFF3F6FB0) // blue
    nm < 560 -> Color(0xFF5E9E5B) // green
    nm < 600 -> Color(0xFFC9A227) // yellow
    nm < 700 -> Color(0xFFB4573B) // red
    nm < 800 -> Color(0xFF8B3A2E) // deep red
    else -> Color(0xFF5A4632)      // near-infrared
}

/**
 * Plots an 8-band reflectance spectrum: points coloured by wavelength, joined by
 * a soft line, over a 0..1 reflectance axis. Used live during a scan and on the
 * result. [points] = (nm, reflectance 0..1), ascending by nm.
 */
@Composable
fun SpectrumChart(
    points: List<Pair<Int, Float>>,
    modifier: Modifier = Modifier,
    expectedCount: Int = 8,
) {
    val axis = AppTheme.colors.hairline
    val line = MaterialTheme.colorScheme.primary
    Column(modifier.fillMaxWidth()) {
        Canvas(
            Modifier
                .fillMaxWidth()
                .height(150.dp)
                .padding(vertical = AppTheme.dimens.sm),
        ) {
            val w = size.width
            val h = size.height
            val slots = maxOf(expectedCount, points.size, 1)
            fun x(i: Int) = if (slots == 1) w / 2f else w * (i.toFixedFraction(slots))
            fun y(refl: Float) = h - (refl.coerceIn(0f, 1f) * h)

            // baseline + midline
            drawLine(axis, Offset(0f, h), Offset(w, h), strokeWidth = 2f)
            drawLine(axis, Offset(0f, h / 2f), Offset(w, h / 2f), strokeWidth = 1f)

            if (points.isNotEmpty()) {
                val path = Path()
                points.forEachIndexed { i, (_, refl) ->
                    val px = x(i)
                    val py = y(refl)
                    if (i == 0) path.moveTo(px, py) else path.lineTo(px, py)
                }
                drawPath(path, line, style = androidx.compose.ui.graphics.drawscope.Stroke(width = 3f))

                points.forEachIndexed { i, (nm, refl) ->
                    drawCircle(wavelengthColor(nm), radius = 7f, center = Offset(x(i), y(refl)))
                }
            }
        }
        // wavelength labels
        Row(Modifier.fillMaxWidth()) {
            points.forEach { (nm, _) ->
                Text(
                    text = nm.toString(),
                    style = MaterialTheme.typography.labelSmall,
                    color = AppTheme.colors.textMuted,
                    modifier = Modifier.weight(1f),
                )
            }
        }
    }
}

/** Fraction across [slots] positions, centered within the width. */
private fun Int.toFixedFraction(slots: Int): Float =
    if (slots <= 1) 0.5f else (this + 0.5f) / slots
