package com.dotasara.phytospex.data.analyzer

import kotlin.math.max

/**
 * Shared parsing of free-text fertilizer/amendment **doses** into a numeric
 * kg/acre quantity. Extracted from [DoseGuard] so the [FertilizerCalculator]
 * costs the *same* number the safety net validates (single source of truth for
 * "how many kg does this dose text mean").
 *
 * Handles ranges ("40–50"), units (kg/g/quintal/tonne/bag) and an optional
 * per-area suffix (per-hectare normalised to per-acre; blank ⇒ per-acre, the
 * app convention).
 */
object DoseParser {

    /** One quantity found in a dose, normalised to kg/acre (range low..high). */
    data class Match(val kgPerAcreLow: Double, val kgPerAcreHigh: Double) {
        val kgPerAcreMid: Double get() = (kgPerAcreLow + kgPerAcreHigh) / 2.0
    }

    // number (optional range) + unit + optional /area, e.g. "40–50 kg/acre", "5 t/acre".
    private val doseRegex = Regex(
        """(\d+(?:\.\d+)?)\s*(?:[-–—]|to)?\s*(\d+(?:\.\d+)?)?\s*""" +
            """(kg|kgs|g|gram|grams|quintal|quintals|q|t|ton|tons|tonne|tonnes|bag|bags)\b""" +
            """\s*(?:/|per)?\s*(acre|ac|ha|hectare|bigha)?""",
        RegexOption.IGNORE_CASE,
    )

    /** Every quantity in the dose text, in document order. */
    fun matches(dose: String): List<Match> = doseRegex.findAll(dose).mapNotNull { m ->
        val n1 = m.groupValues[1].toDoubleOrNull() ?: return@mapNotNull null
        val n2 = m.groupValues[2].toDoubleOrNull()
        val unit = unitToKg(m.groupValues[3].lowercase())
        val area = areaToAcreFactor(m.groupValues[4].lowercase())
        val lo = min2(n1, n2 ?: n1) * unit * area
        val hi = max(n1, n2 ?: n1) * unit * area
        Match(lo, hi)
    }.toList()

    /** Largest quantity in the dose text (kg/acre); null if none. For [DoseGuard]'s ceiling check. */
    fun maxKgPerAcre(dose: String): Double? =
        matches(dose).maxOfOrNull { it.kgPerAcreHigh }

    /** Midpoint of the first quantity (kg/acre); null if none. For the cost estimate. */
    fun firstKgPerAcreMid(dose: String): Double? =
        matches(dose).firstOrNull()?.kgPerAcreMid

    private fun unitToKg(unit: String): Double = when (unit) {
        "g", "gram", "grams" -> 0.001
        "quintal", "quintals", "q" -> 100.0
        "t", "ton", "tons", "tonne", "tonnes" -> 1000.0
        "bag", "bags" -> 45.0 // a fertilizer bag ≈ 45 kg
        else -> 1.0 // kg
    }

    // Convert a "per <area>" dose to per-acre. Unknown/blank ⇒ assume per-acre (app convention).
    private fun areaToAcreFactor(area: String): Double = when (area) {
        "ha", "hectare" -> 1.0 / 2.47 // 1 ha ≈ 2.47 acre
        else -> 1.0 // acre / ac / bigha(≈) / unspecified
    }

    private fun min2(a: Double, b: Double): Double = if (a < b) a else b
}
