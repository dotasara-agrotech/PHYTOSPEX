package com.dotasara.phytospex.data.sync

import com.dotasara.phytospex.BuildConfig
import com.dotasara.phytospex.data.net.PortalConfig
import com.dotasara.phytospex.di.InternetClient
import com.dotasara.phytospex.domain.model.SoilResult
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import javax.inject.Inject
import javax.inject.Singleton

@Serializable
private data class PortalScanPayload(
    val apiVersion: Int = 1,
    val capturedAt: Long,
    val deviceSerial: String?,
    val crop: String,
    val score: Int,
    val result: SoilResult,
)

/**
 * Ships saved results to the grower portal. **Dormant until [BuildConfig].
 * PORTAL_BASE_URL is set** — with no URL it is a pure no-op, so the app is fully
 * functional before the portal exists. Fire-and-forget best effort; a robust
 * WorkManager outbox with retries is a later hardening step.
 */
@Singleton
class PortalSyncClient @Inject constructor(
    @InternetClient private val client: OkHttpClient,
    private val json: Json,
    private val session: com.dotasara.phytospex.data.prefs.SessionManager,
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val baseUrl = BuildConfig.PORTAL_BASE_URL

    init { PortalConfig.warnIfInsecure("PortalSync") } // TLS posture check (see network_security_config.xml)

    val enabled: Boolean get() = baseUrl.isNotBlank()

    fun enqueue(result: SoilResult) {
        if (!enabled) return
        scope.launch { runCatching { post(result) } }
    }

    private suspend fun post(result: SoilResult) {
        val payload = PortalScanPayload(
            capturedAt = result.createdAtMs,
            deviceSerial = result.deviceSerial,
            crop = result.crop.name,
            score = result.score,
            result = result,
        )
        val body = json.encodeToString(PortalScanPayload.serializer(), payload)
            .toRequestBody("application/json".toMediaType())
        val builder = Request.Builder()
            .url(baseUrl.trimEnd('/') + "/api/v1/scans")
            .post(body)
        // Associate the scan with the signed-in grower when we have a token.
        session.token()?.let { builder.header("Authorization", "Bearer $it") }
        client.newCall(builder.build()).execute().use { /* response ignored */ }
    }
}
