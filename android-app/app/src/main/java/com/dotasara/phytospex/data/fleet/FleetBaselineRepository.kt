package com.dotasara.phytospex.data.fleet

import com.dotasara.phytospex.BuildConfig
import com.dotasara.phytospex.data.prefs.SessionManager
import com.dotasara.phytospex.di.InternetClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.floatOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import javax.inject.Inject
import javax.inject.Singleton

/** Fleet-learned regional soil reference ("typical soil near you") — aggregate,
 *  not a measurement of the user's own sample. */
data class FleetBaseline(
    val basis: String,
    val samples: Int,
    val note: String,
    val score: Int?,
    val parameters: List<Param>,
) {
    data class Param(
        val key: String, val unit: String,
        val mean: Float, val p10: Float, val p90: Float, val deficientPct: Int,
    )
}

/**
 * Pulls the regional baseline the portal learned from the fleet
 * (`GET /api/v1/fleet/baseline`). Dormant without a portal URL or a signed-in
 * grower (guests get nothing); best-effort, returns null on any failure so the
 * result screen simply omits the reference card.
 */
@Singleton
class FleetBaselineRepository @Inject constructor(
    @InternetClient private val client: OkHttpClient,
    private val json: Json,
    private val session: SessionManager,
) {
    private val base get() = BuildConfig.PORTAL_BASE_URL.trimEnd('/')
    val portalConfigured: Boolean get() = BuildConfig.PORTAL_BASE_URL.isNotBlank()

    suspend fun forScan(lat: Double?, lon: Double?, crop: String): FleetBaseline? = withContext(Dispatchers.IO) {
        if (!portalConfigured) return@withContext null
        val token = session.token() ?: return@withContext null // needs a signed-in grower
        runCatching {
            val url = "$base/api/v1/fleet/baseline".toHttpUrlOrNull()?.newBuilder() ?: return@runCatching null
            if (lat != null) url.addQueryParameter("lat", lat.toString())
            if (lon != null) url.addQueryParameter("lon", lon.toString())
            if (crop.isNotBlank()) url.addQueryParameter("crop", crop)
            val req = Request.Builder().url(url.build()).header("Authorization", "Bearer $token").get().build()
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@runCatching null
                val o = json.parseToJsonElement(resp.body?.string() ?: "").jsonObject
                if (o["available"]?.jsonPrimitive?.booleanOrNull != true) return@runCatching null
                val params = o["parameters"]?.jsonArray?.mapNotNull { el ->
                    val p = el.jsonObject
                    val key = p["key"]?.jsonPrimitive?.content ?: return@mapNotNull null
                    FleetBaseline.Param(
                        key = key,
                        unit = p["unit"]?.jsonPrimitive?.content ?: "",
                        mean = p["mean"]?.jsonPrimitive?.floatOrNull ?: 0f,
                        p10 = p["p10"]?.jsonPrimitive?.floatOrNull ?: 0f,
                        p90 = p["p90"]?.jsonPrimitive?.floatOrNull ?: 0f,
                        deficientPct = p["deficientPct"]?.jsonPrimitive?.intOrNull ?: 0,
                    )
                } ?: emptyList()
                FleetBaseline(
                    basis = o["basis"]?.jsonPrimitive?.content ?: "region",
                    samples = o["samples"]?.jsonPrimitive?.intOrNull ?: 0,
                    note = o["note"]?.jsonPrimitive?.content ?: "",
                    score = o["score"]?.jsonObject?.get("mean")?.jsonPrimitive?.intOrNull,
                    parameters = params,
                )
            }
        }.getOrNull()
    }
}
