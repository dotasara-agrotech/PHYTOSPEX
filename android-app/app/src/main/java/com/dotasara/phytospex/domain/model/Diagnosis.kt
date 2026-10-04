package com.dotasara.phytospex.domain.model

import kotlinx.serialization.Serializable

/**
 * How well the repeated reads of one soil scan agreed with each other. A single
 * read can be thrown off by a stone, a root or an air gap under the window; five
 * reads from different spots, compared channel by channel, show whether the
 * sample was read consistently. Feeds the diagnosis confidence and is shown to
 * the farmer, so a poor reading is never presented as a confident one.
 */
@Serializable
data class Repeatability(
    val reads: Int,               // reads that went into the result
    val rejected: Int,            // individual channel values dropped as outliers
    val meanCvPct: Float,         // mean coefficient of variation across channels, %
    val maxCvPct: Float,          // worst channel, %
    val unstableNm: List<Int>,    // channels whose CV exceeded the "good" limit
    val grade: RepeatGrade,
)

@Serializable
enum class RepeatGrade { Good, Fair, Poor }

/** Where the leaf evidence came from. AI signs are richer; offline is colour only. */
@Serializable
enum class LeafSource { Offline, Ai }

/** Visible signs on a leaf, as a fixed vocabulary — language-independent, so a
 *  Hindi AI answer and the offline colour check feed the same engine. */
@Serializable
enum class LeafSign {
    Healthy,
    UniformYellowing,      // whole leaf pale/yellow
    InterveinalChlorosis,  // veins green, tissue between them yellow
    MarginScorch,          // edges/tips brown and dry
    PurpleTint,            // reddish-purple leaves (classic P shortage in cereals)
    Spots,                 // small spots / flecks
    Lesions,               // larger shaped lesions (fungal/bacterial)
    Necrosis,              // dead brown tissue
    Wilting,
    PestDamage,            // holes, chewing, insects, webbing
}

/** Which leaves show the yellowing. The single most useful field question:
 *  mobile nutrients (N, P, K, Mg) show on OLD leaves first; immobile ones
 *  (Fe, Zn, S, B, Ca) on YOUNG leaves first. */
@Serializable
enum class YellowPattern { OldLeaves, YoungLeaves, AllLeaves, NoYellowing, Unknown }

/** Structured result of the leaf photo check. */
@Serializable
data class LeafEvidence(
    val photos: Int,
    val source: LeafSource,
    val greenFrac: Float = 0f,   // share of leaf pixels that are healthy green
    val yellowFrac: Float = 0f,  // share that is chlorotic yellow
    val brownFrac: Float = 0f,   // share that is brown/necrotic
    val signs: Set<LeafSign> = emptySet(),
    val pattern: YellowPattern = YellowPattern.Unknown,
)

/** Possible causes the engine weighs against each other. */
@Serializable
enum class Cause {
    Nitrogen, Phosphorus, Potassium, Sulphur, Zinc, Iron, Boron,
    Salinity, Acidity, Alkalinity, WaterStress, Waterlogging, PestOrDisease,
}

/** One piece of evidence behind a cause — shown to the farmer as "why". */
@Serializable
enum class Evidence {
    SoilNLow, SoilPLow, SoilKLow, SoilOcLow, SoilOcVeryLow, SoilSandy, SoilPhLow, SoilPhHigh,
    SoilPhVeryHigh, SoilEcHigh, SoilMoistureLow, SoilMoistureHigh,
    LeafYellow, LeafGreen, LeafBrown, LeafInterveinal, LeafMarginScorch, LeafPurple,
    LeafSpotsOrLesions, LeafPest, LeafWilting,
    PatternOldLeaves, PatternYoungLeaves, PatternAllLeaves, PatternNone,
    CropSensitive, CropFixesNitrogen, FloodedCrop,
}

@Serializable
data class Diagnosis(
    val cause: Cause,
    val probability: Float,          // 0..1, after all evidence
    val evidence: List<Evidence>,    // supporting evidence, strongest first
)

/** What the engine wants next to separate its top candidates. */
@Serializable
enum class FollowUp {
    LeafPhoto,          // no photo yet and the soil alone can't decide
    YellowPattern,      // 1-tap question: old vs young leaves
    LesionCloseUp,      // a disease is possible — closer photo of a spot
    Rescan,             // reads disagreed too much to trust
}

@Serializable
data class DiagnosisReport(
    val diagnoses: List<Diagnosis>,  // likely causes, most probable first
    val followUp: FollowUp? = null,
    val confident: Boolean = false,  // top cause is clear enough to act on
    val healthy: Boolean = false,    // nothing stands out
)
