package com.dotasara.phytospex.data.export

import android.content.Context
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.pdf.PdfDocument
import com.dotasara.phytospex.domain.model.ParamLevel
import com.dotasara.phytospex.domain.model.SoilResult
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.math.roundToInt

/**
 * Renders a [SoilResult] to a shareable PDF or CSV in the app cache. Uses the
 * platform [PdfDocument] (no dependencies). Files land in cacheDir/exports and
 * are shared via the app's FileProvider.
 */
@Singleton
class ReportExporter @Inject constructor(
    @ApplicationContext private val context: Context,
) {
    private fun exportsDir(): File =
        File(context.cacheDir, "exports").apply { mkdirs() }

    private fun stamp(ms: Long) =
        SimpleDateFormat("yyyyMMdd_HHmm", Locale.US).format(Date(ms))

    suspend fun exportCsv(result: SoilResult): File = withContext(Dispatchers.IO) {
        val sb = StringBuilder()
        sb.append("PHYTOSPEX soil report\n")
        sb.append("Date,${SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.US).format(Date(result.createdAtMs))}\n")
        sb.append("Crop,${result.crop.label}\n")
        sb.append("Device,${result.deviceSerial ?: ""}\n")
        sb.append("Soil score,${result.score}/100\n")
        sb.append("Summary,\"${result.headline}\"\n\n")
        sb.append("Parameter,Value,Unit,Band low,Band high,Status\n")
        result.parameters.forEach { p ->
            sb.append("${p.key.display},${fmt(p.value)},${p.unit},")
            sb.append("${p.bandLow?.let { fmt(it) } ?: ""},${p.bandHigh?.let { fmt(it) } ?: ""},")
            sb.append("${levelWord(p.level)}\n")
        }
        sb.append("\nRecommendations\n")
        result.recommendations.forEach { r ->
            sb.append("\"${r.title}\",\"${r.dose ?: ""}\",\"${r.reason}\"\n")
        }
        val file = File(exportsDir(), "phytospex_${stamp(result.createdAtMs)}.csv")
        file.writeText(sb.toString())
        file
    }

    suspend fun exportPdf(result: SoilResult): File = withContext(Dispatchers.IO) {
        val doc = PdfDocument()
        val pageW = 595; val pageH = 842 // A4 @ 72 dpi
        val info = PdfDocument.PageInfo.Builder(pageW, pageH, 1).create()
        val page = doc.startPage(info)
        val c = page.canvas

        val margin = 40f
        var y = 56f
        val ink = 0xFF3A342B.toInt()
        val muted = 0xFF8A8172.toInt()
        val sage = 0xFF7C8B6A.toInt()

        val h1 = paint(ink, 22f, Typeface.NORMAL)
        val h2 = paint(ink, 15f, Typeface.BOLD)
        val body = paint(ink, 12f, Typeface.NORMAL)
        val small = paint(muted, 10f, Typeface.NORMAL)
        val accent = paint(sage, 13f, Typeface.BOLD)

        c.drawText("PHYTOSPEX soil report", margin, y, h1)
        y += 18f
        c.drawText("Dotasara Agrotech", margin, y, small)
        y += 24f

        c.drawText("Date: ${SimpleDateFormat("d MMM yyyy, HH:mm", Locale.getDefault()).format(Date(result.createdAtMs))}", margin, y, body)
        y += 16f
        c.drawText("Crop: ${result.crop.label}    Device: ${result.deviceSerial ?: "—"}", margin, y, body)
        y += 26f

        c.drawText("Soil score: ${result.score}/100", margin, y, h2)
        y += 16f
        c.drawText(result.headline, margin, y, accent)
        y += 26f

        // Parameters table
        c.drawText("Soil readings", margin, y, h2); y += 18f
        c.drawText("Parameter", margin, y, small)
        c.drawText("Value", margin + 220f, y, small)
        c.drawText("Range", margin + 320f, y, small)
        c.drawText("Status", margin + 440f, y, small)
        y += 6f
        c.drawLine(margin, y, pageW - margin, y, paint(0xFFD9CDB8.toInt(), 1f, Typeface.NORMAL))
        y += 16f
        result.parameters.forEach { p ->
            c.drawText(p.key.display, margin, y, body)
            c.drawText("${fmt(p.value)} ${p.unit}".trim(), margin + 220f, y, body)
            val band = if (p.bandLow != null && p.bandHigh != null) "${fmt(p.bandLow)}–${fmt(p.bandHigh)}" else "—"
            c.drawText(band, margin + 320f, y, body)
            c.drawText(levelWord(p.level), margin + 440f, y, body)
            y += 18f
        }
        y += 12f

        // Recommendations
        c.drawText("Recommendations", margin, y, h2); y += 18f
        result.recommendations.forEach { r ->
            c.drawText("• ${r.title}${r.dose?.let { "  —  $it" } ?: ""}", margin, y, body)
            y += 16f
            y = wrap(c, r.reason, margin + 12f, y, pageW - margin, small, 14f)
            y += 8f
        }

        // Footer
        val footer = paint(muted, 9f, Typeface.NORMAL)
        c.drawText(
            "Readings from the device's 8-wavelength light scan — guidance, not a lab certificate. © Dotasara Agrotech",
            margin, pageH - 30f, footer,
        )

        doc.finishPage(page)
        val file = File(exportsDir(), "phytospex_${stamp(result.createdAtMs)}.pdf")
        file.outputStream().use { doc.writeTo(it) }
        doc.close()
        file
    }

    /**
     * A concise, plain-text SMS summary a farmer can forward from their phone's
     * messaging app (no SEND_SMS permission — the UI launches an SMS intent).
     * Kept short (a couple of segments) and free of emoji for feature-phone reach.
     */
    fun buildSmsSummary(result: SoilResult): String {
        val issues = result.parameters
            .filter { it.level == ParamLevel.Low || it.level == ParamLevel.High }
            .take(3)
            .joinToString(", ") { "${it.key.display.substringBefore(" (")} ${levelWord(it.level).lowercase()}" }
        val top = result.recommendations.firstOrNull()
        return buildString {
            append("PHYTOSPEX soil report\n")
            append("Score ${result.score}/100 - ${result.headline}\n")
            if (issues.isNotBlank()) append("Watch: $issues\n")
            top?.let { append("Do: ${it.title}${it.dose?.let { d -> " ($d)" } ?: ""}\n") }
            append("- Dotasara Agrotech")
        }.let(::toSmsSafe)
    }

    // Fold typographic punctuation to ASCII so an English summary stays in compact
    // GSM-7 SMS segments. Leaves other Unicode (e.g. Hindi) intact — Hindi SMS is
    // UCS-2 by nature.
    private fun toSmsSafe(s: String) = s
        .replace('·', '-').replace('–', '-').replace('—', '-')
        .replace('≈', '~').replace('×', 'x').replace("₹", "Rs ")

    /**
     * A one-page, printable **Soil Health Card** — laid out like the familiar
     * government SHC (boxed card, meta grid, rated parameter table) so farmers and
     * extension officers recognise it. Shared as a PDF via the FileProvider.
     */
    suspend fun exportSoilHealthCard(result: SoilResult): File = withContext(Dispatchers.IO) {
        val doc = PdfDocument()
        val pageW = 595; val pageH = 842 // A4 @ 72 dpi
        val info = PdfDocument.PageInfo.Builder(pageW, pageH, 1).create()
        val page = doc.startPage(info)
        val c = page.canvas

        val ink = 0xFF3A342B.toInt(); val muted = 0xFF8A8172.toInt(); val hair = 0xFFD9CDB8.toInt()
        val margin = 36f; val right = pageW - margin

        val title = paint(ink, 20f, Typeface.BOLD)
        val small = paint(muted, 10f, Typeface.NORMAL)
        val label = paint(muted, 9f, Typeface.NORMAL)
        val body = paint(ink, 11f, Typeface.NORMAL)
        val h2 = paint(ink, 13f, Typeface.BOLD)
        val line = paint(hair, 1f, Typeface.NORMAL)

        // Outer card border
        val border = Paint().apply { color = hair; style = Paint.Style.STROKE; strokeWidth = 1.5f; isAntiAlias = true }
        c.drawRoundRect(margin, 32f, right, pageH - 32f, 10f, 10f, border)

        // Header
        c.drawText("SOIL HEALTH CARD", margin + 16f, 62f, title)
        c.drawText("Dotasara Agrotech · PHYTOSPEX Vis–NIR soil scan", margin + 16f, 78f, small)
        c.drawLine(margin + 12f, 92f, right - 12f, 92f, line)

        var y = 118f
        val col2 = margin + (right - margin) / 2f
        fun metaCell(l: String, v: String, x: Float) { c.drawText(l.uppercase(), x, y, label); c.drawText(v, x, y + 13f, body) }
        metaCell("Date", SimpleDateFormat("d MMM yyyy", Locale.getDefault()).format(Date(result.createdAtMs)), margin + 16f)
        metaCell("Crop", result.crop.label, col2); y += 32f
        metaCell("Plot", result.plot ?: "—", margin + 16f)
        metaCell("Device", result.deviceSerial ?: "—", col2); y += 34f

        c.drawText("Soil health score: ${result.score}/100 — ${result.headline}", margin + 16f, y, h2)
        y += 24f

        // Rated parameter table
        val tX = margin + 16f; val cVal = margin + 210f; val cRange = margin + 300f; val cRating = right - 96f
        c.drawText("PARAMETER", tX, y, label); c.drawText("VALUE", cVal, y, label)
        c.drawText("TYPICAL RANGE", cRange, y, label); c.drawText("RATING", cRating, y, label)
        y += 6f; c.drawLine(margin + 12f, y, right - 12f, y, line); y += 15f
        result.parameters.forEach { p ->
            c.drawText(p.key.display, tX, y, body)
            c.drawText("${fmt(p.value)} ${p.unit}".trim(), cVal, y, body)
            c.drawText(if (p.bandLow != null && p.bandHigh != null) "${fmt(p.bandLow)}–${fmt(p.bandHigh)}" else "—", cRange, y, body)
            c.drawText(levelWord(p.level), cRating, y, paint(ratingColor(p.level), 11f, Typeface.BOLD))
            y += 18f
        }
        y += 12f

        // Recommendations
        c.drawText("Recommended action", margin + 16f, y, h2); y += 18f
        result.recommendations.take(5).forEach { r ->
            c.drawText("• ${r.title}${r.dose?.let { "  —  $it" } ?: ""}", margin + 16f, y, body); y += 14f
            y = wrap(c, r.reason, margin + 28f, y, right - 16f, small, 13f); y += 6f
        }

        c.drawText(
            "Guidance from an 8-band light scan — not a certified lab test. Confirm large applications with a local lab/agronomist.",
            margin + 16f, pageH - 46f, small,
        )

        doc.finishPage(page)
        val file = File(exportsDir(), "phytospex_shc_${stamp(result.createdAtMs)}.pdf")
        file.outputStream().use { doc.writeTo(it) }
        doc.close()
        file
    }

    private fun ratingColor(l: ParamLevel) = when (l) {
        ParamLevel.Low -> 0xFFB4573B.toInt()
        ParamLevel.High, ParamLevel.Marginal -> 0xFFC9A227.toInt()
        ParamLevel.Optimal -> 0xFF7C8B6A.toInt()
        ParamLevel.Unknown -> 0xFF8A8172.toInt()
    }

    private fun paint(color: Int, size: Float, style: Int) = Paint().apply {
        this.color = color
        textSize = size
        isAntiAlias = true
        typeface = Typeface.create(Typeface.SANS_SERIF, style)
    }

    // Naive word-wrap; returns the new y cursor.
    private fun wrap(c: android.graphics.Canvas, text: String, x: Float, startY: Float, maxX: Float, p: Paint, lineH: Float): Float {
        var y = startY
        val words = text.split(" ")
        val line = StringBuilder()
        for (w in words) {
            val test = if (line.isEmpty()) w else "$line $w"
            if (p.measureText(test) > (maxX - x)) {
                c.drawText(line.toString(), x, y, p)
                y += lineH
                line.clear().append(w)
            } else {
                line.clear().append(test)
            }
        }
        if (line.isNotEmpty()) { c.drawText(line.toString(), x, y, p); y += lineH }
        return y
    }

    private fun fmt(v: Float) = if (v >= 100f) v.roundToInt().toString() else "%.1f".format(v)

    private fun levelWord(l: ParamLevel) = when (l) {
        ParamLevel.Low -> "Low"; ParamLevel.Marginal -> "Fair"
        ParamLevel.Optimal -> "Good"; ParamLevel.High -> "High"; ParamLevel.Unknown -> "-"
    }
}
