package com.dotasara.phytospex.data.internet

import com.dotasara.phytospex.domain.model.FieldContext
import javax.inject.Inject
import javax.inject.Singleton

data class WeatherNow(
    val tempC: Float?,
    val humidity: Int?,
    val precipMm: Float?,
    val code: Int?,
)

data class ForecastDay(
    val date: String,
    val tMinC: Float?,
    val tMaxC: Float?,
    val rainMm: Float?,
)

data class WeatherInfo(val now: WeatherNow, val forecast: List<ForecastDay>)

data class SoilInfo(
    val phH2o: Float?,
    val organicCarbonGkg: Float?,
    val note: String,
)

data class FieldSnapshot(
    val location: LatLon?,
    val weather: WeatherInfo?,
    val soil: SoilInfo?,
) {
    fun toFieldContext(): FieldContext = FieldContext(
        lat = location?.lat,
        lon = location?.lon,
        airTempC = weather?.now?.tempC,
        rainfallMm24h = weather?.now?.precipMm,
        regionalSoilType = null,
    )
}

/**
 * Pulls the internet context a farmer needs alongside a measurement: GPS,
 * current weather + a short forecast, and typical regional topsoil. Every call
 * is best-effort — a failure yields null and the UI degrades gracefully.
 */
@Singleton
class FieldContextRepository @Inject constructor(
    private val location: LocationProvider,
    private val weatherApi: WeatherApi,
    private val soilApi: SoilApi,
) {
    suspend fun currentLocation(): LatLon? = location.current()

    suspend fun load(at: LatLon): FieldSnapshot = FieldSnapshot(
        location = at,
        weather = fetchWeather(at),
        soil = fetchSoil(at),
    )

    private suspend fun fetchWeather(at: LatLon): WeatherInfo? = runCatching {
        val r = weatherApi.forecast(at.lat, at.lon)
        val now = WeatherNow(
            tempC = r.current?.temperature,
            humidity = r.current?.humidity,
            precipMm = r.current?.precipitation,
            code = r.current?.weatherCode,
        )
        val d = r.daily
        val days = d?.time?.indices?.map { i ->
            ForecastDay(
                date = d.time.getOrNull(i) ?: "",
                tMinC = d.tempMin.getOrNull(i),
                tMaxC = d.tempMax.getOrNull(i),
                rainMm = d.precipitation.getOrNull(i),
            )
        }.orEmpty()
        WeatherInfo(now, days)
    }.getOrNull()

    private suspend fun fetchSoil(at: LatLon): SoilInfo? = runCatching {
        val r = soilApi.query(lon = at.lon, lat = at.lat)
        val layers = r.properties?.layers.orEmpty()
        fun layerValue(name: String): Float? {
            val layer = layers.firstOrNull { it.name == name } ?: return null
            val mean = layer.depths.firstOrNull()?.values?.mean ?: return null
            val factor = layer.unit_measure?.d_factor ?: 1f
            return if (factor == 0f) mean else mean / factor
        }
        val ph = layerValue("phh2o")
        val soc = layerValue("soc")
        if (ph == null && soc == null) return@runCatching null
        SoilInfo(
            phH2o = ph,
            organicCarbonGkg = soc,
            note = "Typical topsoil for this area (SoilGrids model) — a reference, " +
                "not a reading of your sample.",
        )
    }.getOrNull()
}
