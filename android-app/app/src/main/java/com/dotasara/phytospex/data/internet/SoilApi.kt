package com.dotasara.phytospex.data.internet

import kotlinx.serialization.Serializable
import retrofit2.http.GET
import retrofit2.http.Query

/**
 * ISRIC SoilGrids v2.0 — global modelled soil properties (free). Used only as
 * *reference* context for the farmer's location (typical regional topsoil),
 * clearly distinct from the device's own measurement. Parsed defensively: any
 * missing field just yields null and the UI falls back gracefully.
 */
interface SoilApi {
    @GET("soilgrids/v2.0/properties/query")
    suspend fun query(
        @Query("lon") lon: Double,
        @Query("lat") lat: Double,
        @Query("property") properties: List<String> = listOf("phh2o", "soc"),
        @Query("depth") depth: String = "0-5cm",
        @Query("value") value: String = "mean",
    ): SoilGridsResponse
}

@Serializable
data class SoilGridsResponse(val properties: SoilProps? = null)

@Serializable
data class SoilProps(val layers: List<SoilLayer> = emptyList())

@Serializable
data class SoilLayer(
    val name: String = "",
    val unit_measure: SoilUnit? = null,
    val depths: List<SoilDepth> = emptyList(),
)

@Serializable
data class SoilUnit(
    val d_factor: Float? = null,
    val mapped_units: String? = null,
    val target_units: String? = null,
)

@Serializable
data class SoilDepth(
    val label: String = "",
    val values: SoilValues? = null,
)

@Serializable
data class SoilValues(val mean: Float? = null)
