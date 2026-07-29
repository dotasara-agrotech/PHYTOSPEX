package com.dotasara.phytospex.data.privacy

import com.dotasara.phytospex.BuildConfig
import com.dotasara.phytospex.data.prefs.SessionManager
import com.dotasara.phytospex.di.InternetClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import javax.inject.Inject
import javax.inject.Singleton

/**
 * DPDP data-subject controls against the grower portal: the public privacy notice,
 * data export (portability), consent withdraw/re-grant, and account erasure. Falls
 * back to a bundled notice and stays inert for guest/local-only sessions, so the
 * app works with or without a portal.
 */
@Singleton
class PrivacyRepository @Inject constructor(
    @InternetClient private val client: OkHttpClient,
    private val json: Json,
    private val session: SessionManager,
) {
    data class Notice(
        val policyVersion: String,
        val retentionDays: Int,
        val controller: String,
        val summary: String,
    )

    private val base get() = BuildConfig.PORTAL_BASE_URL.trimEnd('/')
    val portalConfigured: Boolean get() = BuildConfig.PORTAL_BASE_URL.isNotBlank()

    /** True when signed in with a real portal account (a token exists). */
    suspend fun hasServerAccount(): Boolean = portalConfigured && session.token() != null

    private val bundledNotice = Notice(
        policyVersion = "1.0", retentionDays = 0, controller = "Dotasara Agrotech",
        summary = "Your soil scans and account details are processed to give you soil advice. " +
            "You can export or delete your data any time. Aggregate, anonymised soil data may " +
            "help improve regional recommendations.",
    )

    suspend fun fetchNotice(): Notice = withContext(Dispatchers.IO) {
        if (!portalConfigured) return@withContext bundledNotice
        runCatching {
            val req = Request.Builder().url("$base/api/v1/privacy").get().build()
            client.newCall(req).execute().use { resp ->
                val o = json.parseToJsonElement(resp.body?.string() ?: "").jsonObject
                Notice(
                    policyVersion = o["policyVersion"]?.jsonPrimitive?.content ?: bundledNotice.policyVersion,
                    retentionDays = o["retentionDays"]?.jsonPrimitive?.intOrNull ?: 0,
                    controller = o["controller"]?.jsonPrimitive?.content ?: bundledNotice.controller,
                    summary = o["summary"]?.jsonPrimitive?.content ?: bundledNotice.summary,
                )
            }
        }.getOrDefault(bundledNotice)
    }

    /** Full personal-data export (JSON) for portability. */
    suspend fun exportData(): Result<String> = authed("/api/v1/me/export") { it.get() }

    suspend fun setConsent(given: Boolean): Result<Unit> =
        authed("/api/v1/me/consent") {
            it.post(buildJsonObject { put("given", given) }.toString().toRequestBody(JSON_MEDIA))
        }.map { }

    /** Erase the account + anonymise scans, then clear the local session. */
    suspend fun eraseAccount(): Result<Unit> =
        authed("/api/v1/me") { it.delete() }.map { }.onSuccess { session.signOut() }

    private suspend fun authed(path: String, verb: (Request.Builder) -> Request.Builder): Result<String> =
        withContext(Dispatchers.IO) {
            val token = session.token() ?: return@withContext Result.failure(IllegalStateException("No account signed in."))
            runCatching {
                val req = verb(Request.Builder().url(base + path).header("Authorization", "Bearer $token")).build()
                client.newCall(req).execute().use { resp ->
                    val text = resp.body?.string() ?: ""
                    if (!resp.isSuccessful) error("Request failed (${resp.code}).")
                    text
                }
            }
        }

    companion object { private val JSON_MEDIA = "application/json".toMediaType() }
}
