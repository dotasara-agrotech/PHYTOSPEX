package com.dotasara.phytospex.data.internet

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import retrofit2.http.GET
import retrofit2.http.Query

/**
 * Open-Meteo forecast (free, no API key). Called over the phone's internet
 * connection (the @InternetClient), never the device network.
 */
interface WeatherApi {
    @GET("v1/forecast")
    suspend fun forecast(
        @Query("latitude") lat: Double,
        @Query("longitude") lon: Double,
        @Query("current") current: String = "temperature_2m,relative_humidity_2m,precipitation,weather_code",
        @Query("daily") daily: String = "temperature_2m_max,temperature_2m_min,precipitation_sum",
        @Query("timezone") timezone: String = "auto",
        @Query("forecast_days") days: Int = 4,
    ): OpenMeteoResponse
}

@Serializable
data class OpenMeteoResponse(
    val current: OMCurrent? = null,
    val daily: OMDaily? = null,
)

@Serializable
data class OMCurrent(
    @SerialName("temperature_2m") val temperature: Float? = null,
    @SerialName("relative_humidity_2m") val humidity: Int? = null,
    @SerialName("precipitation") val precipitation: Float? = null,
    @SerialName("weather_code") val weatherCode: Int? = null,
)

@Serializable
data class OMDaily(
    val time: List<String> = emptyList(),
    @SerialName("temperature_2m_max") val tempMax: List<Float> = emptyList(),
    @SerialName("temperature_2m_min") val tempMin: List<Float> = emptyList(),
    @SerialName("precipitation_sum") val precipitation: List<Float> = emptyList(),
)
