package com.dotasara.phytospex.domain.model

import kotlinx.serialization.Serializable

/** Crops the app can tailor advice for (affects nutrient targets + notes). */
@Serializable
enum class Crop(val label: String) {
    None("General"),
    Wheat("Wheat"),
    Rice("Rice"),
    Maize("Maize"),
    Cotton("Cotton"),
    Sugarcane("Sugarcane"),
    Vegetables("Vegetables"),
    Pulses("Pulses"),
}

/** Where a measured value sits versus the agronomic target range. */
@Serializable
enum class ParamLevel { Low, Marginal, Optimal, High, Unknown }

/** A single soil property with its value, target level, and confidence band.
 *  Everything is derived from the 8-LED Vis–NIR reflectance — no probes. */
@Serializable
data class SoilParameter(
    val key: ParamKey,
    val value: Float,
    val unit: String,
    val level: ParamLevel,
    val note: String,
    val bandLow: Float? = null,   // confidence band (lower)
    val bandHigh: Float? = null,  // confidence band (upper)
) {
    @Serializable
    enum class ParamKey(val display: String) {
        OrganicCarbon("Organic carbon"),
        Moisture("Moisture"),
        Clay("Clay"),
        OrganicMatter("Organic matter"),
        Cec("CEC"),
        Nitrogen("Nitrogen (N)"),
        Ph("pH"),
        Salinity("Salinity (EC)"),
        Phosphorus("Phosphorus (P)"),
        Potassium("Potassium (K)"),
    }
}

@Serializable
enum class RecommendationKind { Fertilizer, Amendment, Irrigation, Practice }

/** A ranked, plain-language action for the farmer. */
@Serializable
data class Recommendation(
    val kind: RecommendationKind,
    val title: String,
    val dose: String?,
    val reason: String,
    val priority: Int, // lower = more important
    val fromDiagnosis: Boolean = false, // added by the diagnosis engine; replaced on re-diagnosis
)

/** An authority the AI advice was grounded in (ICAR PoP, Soil Health Card, …).
 *  Populated only on the online path, from the portal's advisory corpus, so a
 *  recommendation can be traced to a source instead of "the app said so". */
@Serializable
data class AdvisorySource(
    val id: String,
    val org: String,
    val title: String,
)

/** Optional plant/leaf photo captured for the AI camera path (Phase 5). */
data class PlantPhoto(
    val uri: String,
    val capturedAtMs: Long,
    val lat: Double? = null,
    val lon: Double? = null,
)

/** Everything the analyzer may consume. Soil scan and photos are both optional
 *  and can be combined. */
data class AnalysisInput(
    val spectrum: Spectrum? = null,
    val photos: List<PlantPhoto> = emptyList(),
    val crop: Crop = Crop.None,
    val context: FieldContext? = null,
    val repeatability: Repeatability? = null, // agreement of repeated soil reads
)

/** Reference context from the internet (weather/soil) — used for advice tuning. */
data class FieldContext(
    val lat: Double? = null,
    val lon: Double? = null,
    val airTempC: Float? = null,
    val rainfallMm24h: Float? = null,
    val regionalSoilType: String? = null,
)

/** The finished diagnosis. */
@Serializable
data class SoilResult(
    val id: String,
    val createdAtMs: Long,
    val score: Int,                     // 0..100 overall soil health
    val headline: String,               // one-line verdict
    val parameters: List<SoilParameter>,
    val recommendations: List<Recommendation>,
    val spectrum: Spectrum?,
    val crop: Crop,
    val deviceSerial: String?,
    val leafFindings: List<String> = emptyList(),
    val lat: Double? = null,
    val lon: Double? = null,
    val plot: String? = null,           // optional field/plot label for trends
    val advisorySources: List<AdvisorySource> = emptyList(), // grounding citations (online path only)
    val repeatability: Repeatability? = null,       // agreement of the repeated reads
    val leafEvidence: LeafEvidence? = null,         // structured leaf photo check
    val yellowPattern: YellowPattern = YellowPattern.Unknown, // farmer's answer, if asked
    val diagnosis: DiagnosisReport? = null,         // ranked likely causes
) {
    val hasSoil: Boolean get() = spectrum != null
}
