package com.dotasara.phytospex.data.sync

import com.dotasara.phytospex.BuildConfig
import com.dotasara.phytospex.data.net.PortalConfig
import com.dotasara.phytospex.di.InternetClient
import com.dotasara.phytospex.domain.model.SoilResult
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import javax.inject.Inject
import javax.inject.Singleton

@Serializable
private data class PortalScanPayload(
    val apiVersion: Int = 1,
    /** The app's own id for this scan — the portal's idempotency key. */
    val clientScanId: String,
    val capturedAt: Long,
    val deviceSerial: String?,
    val crop: String,
    val score: Int,
    val result: SoilResult,
)

/** What the caller should do next. Never "silently give up". */
sealed interface SyncOutcome {
    /** The portal has it (or already had it). */
    data object Success : SyncOutcome

    /** No network, server trouble, or an expired session — worth trying again. */
    data class Retryable(val reason: String) : SyncOutcome

    /**
     * The portal will never accept this payload (malformed, too large). Stop
     * retrying, but keep the row: the scan stays on the phone and visible, and
     * the reason is recorded. Data is never discarded to tidy up a queue.
     */
    data class Permanent(val reason: String) : SyncOutcome
}

/**
 * Ships saved results to the grower portal. **Dormant until
 * [BuildConfig].PORTAL_BASE_URL is set** — with no URL it is a pure no-op, so the
 * app is fully functional before the portal exists.
 *
 * This used to be fire-and-forget (`scope.launch { runCatching { post(it) } }`),
 * which quietly dropped every scan taken out of signal. It is now a plain
 * request/response the outbox worker drives; durability lives in the `results`
 * table and retry scheduling in [ScanSyncWorker].
 */
@Singleton
class PortalSyncClient @Inject constructor(
    @InternetClient private val client: OkHttpClient,
    private val json: Json,
    private val session: com.dotasara.phytospex.data.prefs.SessionManager,
) {
    private val baseUrl = BuildConfig.PORTAL_BASE_URL

    init { PortalConfig.warnIfInsecure("PortalSync") } // TLS posture check (see network_security_config.xml)

    val enabled: Boolean get() = baseUrl.isNotBlank()

    suspend fun upload(result: SoilResult): SyncOutcome = withContext(Dispatchers.IO) {
        if (!enabled) return@withContext SyncOutcome.Permanent("portal not configured")

        val payload = PortalScanPayload(
            clientScanId = result.id,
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
            // Retrying is only safe because the portal deduplicates on this. A
            // farmer's backlog uploading over a flaky tower must not turn one
            // scan into six.
            .header("Idempotency-Key", result.id)
            .post(body)
        // Associate the scan with the signed-in grower when we have a token.
        session.token()?.let { builder.header("Authorization", "Bearer $it") }

        try {
            client.newCall(builder.build()).execute().use { resp ->
                when {
                    resp.isSuccessful -> SyncOutcome.Success
                    // The payload itself is the problem; sending it again cannot help.
                    resp.code in setOf(400, 413, 422) -> SyncOutcome.Permanent("rejected (${resp.code})")
                    // 401/403 included on purpose: a re-login fixes those, and a
                    // scan must never be dropped because a token aged out.
                    else -> SyncOutcome.Retryable("server said ${resp.code}")
                }
            }
        } catch (e: IOException) {
            SyncOutcome.Retryable(e.message ?: "network unavailable")
        }
    }
}
