package com.dotasara.phytospex.data.auth

import com.dotasara.phytospex.BuildConfig
import com.dotasara.phytospex.data.prefs.SessionManager
import com.dotasara.phytospex.di.InternetClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import javax.inject.Inject
import javax.inject.Singleton

class AuthException(message: String) : Exception(message)

/**
 * Real account auth against the grower portal (register/login → bearer token
 * stored in [SessionManager]). If `PORTAL_BASE_URL` is unset, falls back to a
 * local-only account so the app still works without a portal. Guest sign-in is
 * handled separately in the ViewModel.
 */
@Singleton
class AuthRepository @Inject constructor(
    @InternetClient private val client: OkHttpClient,
    private val json: Json,
    private val session: SessionManager,
) {
    val portalConfigured: Boolean get() = BuildConfig.PORTAL_BASE_URL.isNotBlank()

    suspend fun login(email: String, password: String): Result<Unit> =
        auth("/api/v1/auth/login", null, email, password, null)

    suspend fun register(name: String, email: String, password: String, consent: Boolean): Result<Unit> =
        auth("/api/v1/auth/register", name, email, password, consent)

    private suspend fun auth(path: String, name: String?, email: String, password: String, consent: Boolean?): Result<Unit> =
        withContext(Dispatchers.IO) {
            if (!portalConfigured) {
                // Local-only account — no server to verify against.
                session.signInWithAccount(name ?: "", email, null)
                return@withContext Result.success(Unit)
            }
            runCatching {
                val payload = buildJsonObject {
                    if (name != null) put("name", name)
                    put("email", email.trim())
                    put("password", password)
                    if (consent != null) put("consent", consent)
                }.toString()
                val request = Request.Builder()
                    .url(BuildConfig.PORTAL_BASE_URL.trimEnd('/') + path)
                    .post(payload.toRequestBody("application/json".toMediaType()))
                    .build()
                client.newCall(request).execute().use { resp ->
                    val text = resp.body?.string() ?: ""
                    if (!resp.isSuccessful) {
                        val msg = runCatching {
                            json.parseToJsonElement(text).jsonObject["message"]?.jsonPrimitive?.content
                        }.getOrNull()
                        throw AuthException(msg ?: "Couldn't sign in. Please try again.")
                    }
                    val root = json.parseToJsonElement(text).jsonObject
                    val token = root["token"]?.jsonPrimitive?.content
                    val serverName = root["user"]?.jsonObject?.get("name")?.jsonPrimitive?.content
                    session.signInWithAccount(serverName ?: name ?: "", email, token)
                }
            }.recoverCatching { e ->
                if (e is AuthException) throw e
                throw AuthException("Couldn't reach the server. Check your connection.")
            }
        }
}
