package com.dotasara.phytospex.data.advisory

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import retrofit2.http.Body
import retrofit2.http.Header
import retrofit2.http.POST

/**
 * The grower portal's **advisory grounding** surface (API contract Part E-ADV).
 *
 * Two calls wrap the Gemini advice layer so it can't invent agronomy:
 *  - [ground] returns a source-cited `promptContext` block built from the curated
 *    ICAR / Soil Health Card corpus, which we inject into the prompt so the model
 *    reasons *from* authoritative bands instead of its own priors;
 *  - [validate] converts each returned dose to nutrient kg, sums it against the
 *    crop's recommendation and clamps anything past the safe ceiling.
 *
 * Both take a grower **or** staff bearer token. Everything here is best-effort:
 * [AdvisoryRepository] swallows failures so a farmer offline (or on a build with
 * no portal configured) still gets the on-device rule-engine advice.
 */
interface AdvisoryApi {

    @POST("api/v1/advisory/ground")
    suspend fun ground(
        @Header("Authorization") auth: String?,
        @Body body: GroundRequest,
    ): GroundResponse

    @POST("api/v1/advisory/validate")
    suspend fun validate(
        @Header("Authorization") auth: String?,
        @Body body: ValidateRequest,
    ): ValidateResponse
}

// --- ground ---

@Serializable
data class GroundRequest(
    val crop: String?,
    val parameters: List<GroundParam>,
)

/** `key`/`level` are the app's own `ParamKey`/`ParamLevel` enum names — the portal
 *  corpus is keyed on exactly these strings, so no translation layer is needed. */
@Serializable
data class GroundParam(
    val key: String,
    val level: String,
    val value: Float? = null,
)

@Serializable
data class GroundResponse(
    val corpusVersion: String? = null,
    val cropRecognized: Boolean = false,
    val promptContext: String = "",
    val doseEnvelopes: List<DoseEnvelope> = emptyList(),
    val citations: List<Citation> = emptyList(),
    val disclaimer: String? = null,
)

@Serializable
data class DoseEnvelope(
    val forParameter: String? = null,
    val level: String? = null,
    val product: String? = null,
    val nutrient: String? = null,
    val ratePerAcre: RatePerAcre? = null,
    val method: String? = null,
    val timing: String? = null,
)

@Serializable
data class RatePerAcre(
    val min: Double? = null,
    val typical: Double? = null,
    val max: Double? = null,
    val unit: String? = null,
)

/** A source the advice is grounded in — surfaced to the farmer so a recommendation
 *  can be traced back to ICAR / SHC rather than "the app said so" (supports H16). */
@Serializable
data class Citation(
    val id: String = "",
    val org: String? = null,
    val title: String? = null,
    val note: String? = null,
)

// --- validate ---

@Serializable
data class ValidateRequest(
    val crop: String?,
    val items: List<ValidateItem>,
)

@Serializable
data class ValidateItem(
    val product: String,
    val dosePerAcre: Double,
)

@Serializable
data class ValidateResponse(
    val items: List<ValidatedItem> = emptyList(),
    val nutrientTotals: Map<String, NutrientTotal> = emptyMap(),
    val flags: List<String> = emptyList(),
    val ok: Boolean = true,
    val disclaimer: String? = null,
)

/** `status` is one of `counted` · `within` · `above_max` · `unknown` · `invalid`.
 *  [clampedDosePerAcre] is non-null only when the portal capped an amendment. */
@Serializable
data class ValidatedItem(
    val product: String = "",
    val dosePerAcre: Double? = null,
    val kind: String = "unknown",
    val status: String = "unknown",
    val envelope: RatePerAcre? = null,
    @SerialName("clampedDosePerAcre") val clampedDosePerAcre: Double? = null,
    val note: String? = null,
)

@Serializable
data class NutrientTotal(
    val appliedKgPerAcre: Double? = null,
    val recommendedKgPerAcre: Double? = null,
    val safeMaxKgPerAcre: Double? = null,
    val ratio: Double? = null,
    val status: String? = null,
)
