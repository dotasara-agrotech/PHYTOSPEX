package com.dotasara.phytospex.data.analyzer

import com.dotasara.phytospex.domain.model.RepeatGrade
import com.dotasara.phytospex.domain.model.Spectrum
import com.dotasara.phytospex.domain.model.SpectrumChannel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SpectrumAggregatorTest {

    private val nms = listOf(405, 470, 530, 590, 660, 740, 850, 940)
    private val base = listOf(0.10f, 0.13f, 0.17f, 0.22f, 0.28f, 0.40f, 0.48f, 0.50f)

    private fun read(scale: Float = 1f, override: Pair<Int, Float>? = null) = Spectrum(
        channels = nms.mapIndexed { i, nm ->
            val r = if (override?.first == nm) override.second else base[i] * scale
            SpectrumChannel(nm, r)
        },
    )

    @Test
    fun `consistent reads grade Good and average to the true curve`() {
        val reads = listOf(1f, 1.01f, 0.99f, 1.005f, 0.995f).map { read(it) }
        val out = SpectrumAggregator.combine(reads)
        assertEquals(RepeatGrade.Good, out.repeatability.grade)
        assertEquals(5, out.repeatability.reads)
        assertEquals(0.28f, out.spectrum.reflectanceAt(660)!!, 0.002f)
    }

    @Test
    fun `one bad read on a channel is rejected instead of dragging the mean`() {
        val reads = listOf(read(), read(1.01f), read(0.99f), read(1.005f), read(override = 660 to 0.60f))
        val out = SpectrumAggregator.combine(reads)
        assertEquals(1, out.repeatability.rejected)
        assertEquals(0.28f, out.spectrum.reflectanceAt(660)!!, 0.005f)
    }

    @Test
    fun `reads that disagree everywhere grade Poor`() {
        val reads = listOf(0.7f, 1.3f, 0.8f, 1.2f, 1.0f).map { read(it) }
        val out = SpectrumAggregator.combine(reads)
        assertEquals(RepeatGrade.Poor, out.repeatability.grade)
        assertTrue(out.repeatability.maxCvPct > 6f)
    }

    @Test
    fun `a single read is accepted but its agreement is unknown`() {
        val out = SpectrumAggregator.combine(listOf(read()))
        assertEquals(RepeatGrade.Fair, out.repeatability.grade)
        assertEquals(base[7], out.spectrum.reflectanceAt(940)!!, 1e-6f)
    }

    @Test
    fun `outlier rejection never discards most of the data`() {
        val v = listOf(0.1f, 0.5f, 0.9f)
        assertEquals(v, SpectrumAggregator.rejectOutliers(v))
    }
}
