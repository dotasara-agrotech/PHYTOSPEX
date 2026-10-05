package com.dotasara.phytospex.data.analyzer

import android.graphics.BitmapFactory
import com.dotasara.phytospex.R
import com.dotasara.phytospex.data.ai.GeminiClient
import com.dotasara.phytospex.domain.model.LeafEvidence
import com.dotasara.phytospex.domain.model.LeafSign
import com.dotasara.phytospex.domain.model.LeafSource
import com.dotasara.phytospex.domain.model.YellowPattern
import com.dotasara.phytospex.util.StringProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Analyses captured leaf photos into two things: farmer-facing findings, and
 * structured [LeafEvidence] the [DiagnosisEngine] weighs against the soil scan.
 *
 * Online, the AI (via the portal) supplies findings plus sign codes. Offline, a
 * per-pixel colour classifier measures how much of the *leaf* is green, yellow,
 * brown or purple. It used to average the whole frame into one colour, so sky
 * and soil in the background diluted every verdict; now background pixels are
 * skipped. The colour fractions are computed on both paths — they are cheap and
 * give the engine a measured number next to the AI's words. Runs off the main thread.
 */
@Singleton
class LeafAnalyzer @Inject constructor(
    private val gemini: GeminiClient,
    private val strings: StringProvider,
) {
    data class Report(val findings: List<String>, val evidence: LeafEvidence?)

    suspend fun analyze(paths: List<String>, languageTag: String): Report =
        withContext(Dispatchers.Default) {
            if (paths.isEmpty()) return@withContext Report(emptyList(), null)
            val colour = LeafColour.combine(paths.mapNotNull { measure(it) })
            val ai = gemini.analyzeLeaf(paths, languageTag)
            if (ai != null) {
                val evidence = LeafEvidence(
                    photos = paths.size,
                    source = LeafSource.Ai,
                    greenFrac = colour?.green ?: 0f,
                    yellowFrac = colour?.yellow ?: 0f,
                    brownFrac = colour?.brown ?: 0f,
                    signs = ai.signs,
                    pattern = ai.pattern,
                )
                Report(ai.findings, evidence)
            } else {
                // Ask WHY before explaining. The note used to say "connect to the
                // internet" whatever had happened, so a farmer who was simply not
                // signed in went and checked a connection that was already fine.
                offline(paths.size, colour, gemini.availability())
            }
        }

    private suspend fun offline(
        photos: Int,
        c: LeafColour.Fractions?,
        why: GeminiClient.AiAvailability,
    ): Report {
        if (c == null) return Report(listOf(strings.get(R.string.leaf_off_unclear)), null)
        val signs = buildSet {
            if (c.green > 0.75f && c.yellow < 0.1f && c.brown < 0.08f) add(LeafSign.Healthy)
            if (c.purple > 0.08f) add(LeafSign.PurpleTint)
        }
        val out = mutableListOf<String>()
        if (c.yellow > 0.25f) out += strings.get(R.string.leaf_off_yellow, pct(c.yellow))
        if (c.brown > 0.12f) out += strings.get(R.string.leaf_off_brown, pct(c.brown))
        if (LeafSign.PurpleTint in signs) out += strings.get(R.string.leaf_off_purple)
        if (out.isEmpty()) {
            out += strings.get(if (LeafSign.Healthy in signs) R.string.leaf_off_healthy else R.string.leaf_off_pale)
        }
        out += strings.get(
            when (why) {
                // READY means the AI was reachable and the request still came
                // back empty — rate limit, upstream failure, an unusable answer.
                // Telling somebody to connect to the internet there is advice
                // they have already taken.
                GeminiClient.AiAvailability.READY -> R.string.leaf_off_ai_failed
                GeminiClient.AiAvailability.NEEDS_ACCOUNT -> R.string.leaf_off_needs_account
                GeminiClient.AiAvailability.OFFLINE -> R.string.leaf_off_note
                // Nothing a farmer can act on — a build with no portal URL.
                GeminiClient.AiAvailability.NOT_CONFIGURED -> R.string.leaf_off_plain
            },
        )
        val evidence = LeafEvidence(
            photos = photos,
            source = LeafSource.Offline,
            greenFrac = c.green,
            yellowFrac = c.yellow,
            brownFrac = c.brown,
            signs = signs,
            pattern = YellowPattern.Unknown,
        )
        return Report(out, evidence)
    }

    /** Samples a ~60×60 grid of the photo and classifies each pixel. */
    private fun measure(path: String): LeafColour.Fractions? {
        val opts = BitmapFactory.Options().apply { inSampleSize = 4 }
        val bmp = runCatching { BitmapFactory.decodeFile(path, opts) }.getOrNull() ?: return null
        val counter = LeafColour.Counter()
        val stepX = (bmp.width / 60).coerceAtLeast(1)
        val stepY = (bmp.height / 60).coerceAtLeast(1)
        var x = 0
        while (x < bmp.width) {
            var y = 0
            while (y < bmp.height) {
                val px = bmp.getPixel(x, y)
                counter.add(px shr 16 and 0xFF, px shr 8 and 0xFF, px and 0xFF)
                y += stepY
            }
            x += stepX
        }
        bmp.recycle()
        return counter.fractions()
    }

    private fun pct(f: Float) = (f * 100).toInt()
}

/**
 * Pure colour maths for the leaf check, separate so it is unit-testable without
 * Android. Pixels are classed by hue/saturation/value; anything that is not leaf
 * tissue (sky, glare, deep shadow, grey soil) is skipped, so fractions are of
 * the leaf, not of the frame.
 */
object LeafColour {

    enum class Class { Green, Yellow, Brown, Purple, Background }

    data class Fractions(val green: Float, val yellow: Float, val brown: Float, val purple: Float)

    /** Too little leaf in the frame to say anything. */
    private const val MIN_LEAF_SHARE = 0.15f

    fun classify(r: Int, g: Int, b: Int): Class {
        val max = maxOf(r, g, b)
        val min = minOf(r, g, b)
        val v = max / 255f
        if (max == 0) return Class.Background
        val s = (max - min).toFloat() / max
        if (v < 0.15f || s < 0.18f) return Class.Background // shadow, glare, grey
        val d = (max - min).toFloat()
        var h = when (max) {
            r -> 60f * (((g - b) / d) % 6f)
            g -> 60f * ((b - r) / d + 2f)
            else -> 60f * ((r - g) / d + 4f)
        }
        if (h < 0f) h += 360f
        return when {
            h in 70f..170f -> Class.Green
            h in 45f..70f && v > 0.35f -> Class.Yellow
            h in 10f..45f && s > 0.3f && v < 0.7f -> Class.Brown
            h in 270f..345f -> Class.Purple
            else -> Class.Background // sky blue, red flowers, bright soil
        }
    }

    class Counter {
        private val counts = IntArray(Class.entries.size)
        fun add(r: Int, g: Int, b: Int) { counts[classify(r, g, b).ordinal]++ }

        fun fractions(): Fractions? {
            val total = counts.sum()
            val green = counts[Class.Green.ordinal]
            val yellow = counts[Class.Yellow.ordinal]
            val purple = counts[Class.Purple.ordinal]
            // Brown is also the colour of soil. Only count it as dead tissue when
            // living leaf dominates the frame; otherwise it is the background.
            val living = green + yellow + purple
            val brown = if (living >= counts[Class.Brown.ordinal]) counts[Class.Brown.ordinal] else 0
            val leaf = living + brown
            if (total == 0 || leaf.toFloat() / total < MIN_LEAF_SHARE) return null
            return Fractions(green / leaf.toFloat(), yellow / leaf.toFloat(), brown / leaf.toFloat(), purple / leaf.toFloat())
        }
    }

    /** Average over photos (each photo counts equally). */
    fun combine(all: List<Fractions>): Fractions? {
        if (all.isEmpty()) return null
        return Fractions(
            all.map { it.green }.average().toFloat(),
            all.map { it.yellow }.average().toFloat(),
            all.map { it.brown }.average().toFloat(),
            all.map { it.purple }.average().toFloat(),
        )
    }
}
