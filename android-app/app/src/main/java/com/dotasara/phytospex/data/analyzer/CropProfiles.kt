package com.dotasara.phytospex.data.analyzer

import com.dotasara.phytospex.domain.model.Cause
import com.dotasara.phytospex.domain.model.Crop

/**
 * What changes with the crop. One national threshold table treated rice,
 * chickpea and cotton alike: pH 6.0 was "marginal" for all of them, and an EC
 * that cotton shrugs off was flagged the same as one that ruins beans. These
 * profiles hold the crop-specific limits the assembler, recommender and
 * diagnosis engine read.
 *
 * Values are conservative, widely published agronomy (ICAR packages of practice;
 * Maas–Hoffman salt tolerance classes), expressed on the app's own scales.
 * [Crop.None] reproduces the previous general thresholds exactly.
 */
data class CropProfile(
    val crop: Crop,
    /** pH below [phLow] is Low, below [phOptLow] Marginal, up to [phOptHigh]
     *  Optimal, up to [phHigh] Marginal, above it High. */
    val phLow: Float,
    val phOptLow: Float,
    val phOptHigh: Float,
    val phHigh: Float,
    /** EC (dS/m, app scale) where yield loss starts; Marginal up to 2× this. */
    val ecThreshold: Float,
    /** Legumes fix their own nitrogen — low soil N is much less alarming. */
    val fixesNitrogen: Boolean = false,
    /** Grown flooded (paddy) — affects Fe/Zn behaviour and waterlogging. */
    val flooded: Boolean = false,
    /** Nutrient problems this crop is known to be prone to (raises their prior). */
    val sensitive: Set<Cause> = emptySet(),
    /** Soil moisture (%) below which the crop is stressed. */
    val moistureLow: Float = 8f,
)

object CropProfiles {

    private val general = CropProfile(
        Crop.None, phLow = 5.5f, phOptLow = 6.0f, phOptHigh = 7.5f, phHigh = 8.2f, ecThreshold = 1.0f,
    )

    private val profiles: Map<Crop, CropProfile> = listOf(
        general,
        CropProfile(
            Crop.Rice, phLow = 5.0f, phOptLow = 5.5f, phOptHigh = 7.0f, phHigh = 8.0f, ecThreshold = 1.0f,
            flooded = true, sensitive = setOf(Cause.Zinc, Cause.Iron, Cause.Nitrogen), moistureLow = 20f,
        ),
        CropProfile(
            Crop.Wheat, phLow = 5.5f, phOptLow = 6.0f, phOptHigh = 7.5f, phHigh = 8.5f, ecThreshold = 1.8f,
            sensitive = setOf(Cause.Zinc, Cause.Nitrogen, Cause.Sulphur),
        ),
        CropProfile(
            Crop.Maize, phLow = 5.5f, phOptLow = 5.8f, phOptHigh = 7.5f, phHigh = 8.0f, ecThreshold = 0.8f,
            sensitive = setOf(Cause.Zinc, Cause.Nitrogen, Cause.Phosphorus), moistureLow = 10f,
        ),
        CropProfile(
            Crop.Cotton, phLow = 5.5f, phOptLow = 6.0f, phOptHigh = 8.0f, phHigh = 8.5f, ecThreshold = 2.5f,
            sensitive = setOf(Cause.Boron, Cause.Potassium, Cause.Nitrogen),
        ),
        CropProfile(
            Crop.Sugarcane, phLow = 5.0f, phOptLow = 6.0f, phOptHigh = 7.5f, phHigh = 8.5f, ecThreshold = 0.8f,
            sensitive = setOf(Cause.Iron, Cause.Zinc, Cause.Nitrogen, Cause.Potassium), moistureLow = 12f,
        ),
        CropProfile(
            Crop.Vegetables, phLow = 5.5f, phOptLow = 6.0f, phOptHigh = 7.0f, phHigh = 7.8f, ecThreshold = 0.6f,
            sensitive = setOf(Cause.Boron, Cause.Potassium, Cause.Nitrogen), moistureLow = 12f,
        ),
        CropProfile(
            Crop.Pulses, phLow = 5.5f, phOptLow = 6.0f, phOptHigh = 7.5f, phHigh = 8.2f, ecThreshold = 0.6f,
            fixesNitrogen = true, sensitive = setOf(Cause.Sulphur, Cause.Zinc, Cause.Phosphorus, Cause.Iron),
        ),
    ).associateBy { it.crop }

    fun of(crop: Crop): CropProfile = profiles[crop] ?: general
}
