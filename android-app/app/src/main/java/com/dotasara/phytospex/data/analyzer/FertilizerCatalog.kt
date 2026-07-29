package com.dotasara.phytospex.data.analyzer

import androidx.annotation.StringRes
import com.dotasara.phytospex.R

/**
 * Static, local product catalog for the [FertilizerCalculator]: standard retail
 * bag sizes and *indicative* ₹/kg prices for the inputs the [RecommendationEngine]
 * suggests. Prices are approximate Indian retail rates (subsidised MRP where one
 * applies) and deliberately conservative — they exist to give the farmer a
 * ball-park spend, not a quote. Live pricing + ROI is a Phase-D upgrade.
 *
 * Product/nutrient names are **resource ids** so the plan localizes with the app
 * language; the calculator carries the ids and the card resolves them. Keys mirror
 * [DoseGuard]'s product tokens so identification stays consistent.
 */
object FertilizerCatalog {

    data class Product(
        val id: String,
        @StringRes val displayRes: Int,
        @StringRes val nutrientRes: Int, // shown as a small tag
        val keys: List<String>,          // match tokens (lowercase), first hit in list order wins
        val bagKg: Double,               // standard retail bag
        val pricePerKg: Double,          // indicative ₹/kg
        val bulk: Boolean = false,       // sold loose (manure/compost) — show tonnes, no bags
    )

    // Order matters: match() returns the FIRST product whose token appears, so
    // list the primary/branded products before generic amendments.
    val products = listOf(
        Product("urea", R.string.fert_prod_urea, R.string.fert_nut_n, listOf("urea"), bagKg = 45.0, pricePerKg = 6.0),
        Product("dap", R.string.fert_prod_dap, R.string.fert_nut_p, listOf("dap", "diammonium"), bagKg = 50.0, pricePerKg = 27.0),
        Product("ssp", R.string.fert_prod_ssp, R.string.fert_nut_p, listOf("ssp", "single super"), bagKg = 50.0, pricePerKg = 9.0),
        Product("mop", R.string.fert_prod_mop, R.string.fert_nut_k, listOf("mop", "muriate"), bagKg = 50.0, pricePerKg = 34.0),
        Product("sop", R.string.fert_prod_sop, R.string.fert_nut_k, listOf("sop", "sulphate of potash"), bagKg = 50.0, pricePerKg = 40.0),
        Product("zinc", R.string.fert_prod_zinc, R.string.fert_nut_zn, listOf("zinc"), bagKg = 25.0, pricePerKg = 70.0),
        Product("borax", R.string.fert_prod_borax, R.string.fert_nut_b, listOf("borax", "boron"), bagKg = 25.0, pricePerKg = 90.0),
        Product("gypsum", R.string.fert_prod_gypsum, R.string.fert_nut_ca_s, listOf("gypsum"), bagKg = 50.0, pricePerKg = 5.0),
        Product("lime", R.string.fert_prod_lime, R.string.fert_nut_ph, listOf("lime"), bagKg = 50.0, pricePerKg = 8.0),
        Product("fym", R.string.fert_prod_fym, R.string.fert_nut_om,
            listOf("farmyard", "fym", "manure", "compost", "vermicompost"),
            bagKg = 1000.0, pricePerKg = 2.0, bulk = true),
    )

    /** First product whose token appears in [hay] (already lowercased), or null. */
    fun match(hay: String): Product? = products.firstOrNull { p -> p.keys.any { hay.contains(it) } }
}
