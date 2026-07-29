package com.dotasara.phytospex.data.analyzer

import android.graphics.BitmapFactory
import com.dotasara.phytospex.data.ai.GeminiClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Analyses captured leaf photos. **Uses both**: when the phone is online, the
 * Gemini vision model gives detailed findings in the chosen language; offline it
 * falls back to a transparent on-device colour heuristic (greenness vs.
 * yellowing vs. paleness). Runs off the main thread.
 */
@Singleton
class LeafAnalyzer @Inject constructor(
    private val gemini: GeminiClient,
) {
    private enum class Health { Healthy, Yellowing, Pale, Unknown }

    suspend fun analyze(paths: List<String>, languageTag: String): List<String> =
        withContext(Dispatchers.Default) {
            if (paths.isEmpty()) return@withContext emptyList()
            // Online: Gemini vision. Offline / failure: local colour heuristic.
            gemini.analyzeLeaf(paths, languageTag) ?: analyzeWithColor(paths)
        }

    // --- Offline colour heuristic ---
    private fun analyzeWithColor(paths: List<String>): List<String> {
        val verdicts = paths.mapNotNull { classifyColor(it) }
        if (verdicts.isEmpty()) return listOf("Couldn't read the photos clearly — retake in good light.")
        val yellow = verdicts.count { it == Health.Yellowing }
        val pale = verdicts.count { it == Health.Pale }
        val healthy = verdicts.count { it == Health.Healthy }
        val out = mutableListOf<String>()
        when {
            yellow >= 1 -> out += "Yellowing seen in $yellow of ${paths.size} photo(s) — possible nitrogen or " +
                "iron deficiency. Check whether older or younger leaves are affected."
            pale > healthy -> out += "Leaves look pale or uneven — possible stress. Combine with a soil scan for the cause."
            else -> out += "Leaves look healthy and green in the photos."
        }
        out += "Offline colour check — connect to the internet for a detailed AI leaf diagnosis."
        return out
    }

    private fun classifyColor(path: String): Health? {
        val opts = BitmapFactory.Options().apply { inSampleSize = 2 }
        val bmp = runCatching { BitmapFactory.decodeFile(path, opts) }.getOrNull() ?: return null
        var r = 0.0; var g = 0.0; var b = 0.0; var n = 0
        val stepX = (bmp.width / 40).coerceAtLeast(1)
        val stepY = (bmp.height / 40).coerceAtLeast(1)
        var x = 0
        while (x < bmp.width) {
            var y = 0
            while (y < bmp.height) {
                val px = bmp.getPixel(x, y)
                r += (px shr 16 and 0xFF); g += (px shr 8 and 0xFF); b += (px and 0xFF); n++
                y += stepY
            }
            x += stepX
        }
        bmp.recycle()
        if (n == 0) return Health.Unknown
        val rm = r / n; val gm = g / n; val bm = b / n
        val greenIndex = (gm - rm) / (gm + rm + 1.0)
        val yellowness = ((rm + gm) / 2.0 - bm) / 255.0
        return when {
            greenIndex > 0.06 -> Health.Healthy
            yellowness > 0.22 && greenIndex < 0.03 -> Health.Yellowing
            else -> Health.Pale
        }
    }
}
