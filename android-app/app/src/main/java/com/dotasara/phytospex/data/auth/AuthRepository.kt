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

    /**
     * Sign in with EITHER the email or the mobile number.
     *
     * A number is normalised to E.164 before it is sent, because that is how the
     * portal stores it and the match is exact. The server normalises too — it
     * cannot trust a client to have done so — but doing it here means the
     * failure for a malformed number is "that does not look like a number"
     * rather than "wrong password", which is the wrong thing to tell somebody
     * whose password is fine.
     */
    suspend fun login(identifier: String, password: String): Result<Unit> {
        val typed = identifier.trim()
        val sent = if (typed.contains("@")) typed else PhoneVerifier.toE164(typed) ?: typed
        return auth("/api/v1/auth/login", null, sent, password, null)
    }

    /**
     * Register. [firebaseIdToken] is the proof of phone ownership — the portal
     * verifies it against Google's public keys and takes the number from the
     * token, never from us, so there is nothing here worth lying about.
     */
    suspend fun register(
        name: String,
        email: String,
        password: String,
        consent: Boolean,
        firebaseIdToken: String,
    ): Result<Unit> =
        auth("/api/v1/auth/register", name, email, password, consent, firebaseIdToken)

    /**
     * Replace the password on whatever account owns the proven phone.
     *
     * Returns success even when no account has that number. The portal answers
     * the same either way on purpose — telling an anonymous caller whether a
     * number is a customer would turn this into a way to ask that of any number
     * in the state — and the app must not undo that by reporting the difference.
     */
    suspend fun resetPassword(firebaseIdToken: String, newPassword: String): Result<Unit> =
        withContext(Dispatchers.IO) {
            if (!portalConfigured) return@withContext Result.failure(AuthException("No portal configured."))
            runCatching {
                val payload = buildJsonObject {
                    put("firebaseIdToken", firebaseIdToken)
                    put("newPassword", newPassword)
                }.toString()
                val request = Request.Builder()
                    .url(BuildConfig.PORTAL_BASE_URL.trimEnd('/') + "/api/v1/auth/password/reset")
                    .post(payload.toRequestBody("application/json".toMediaType()))
                    .build()
                client.newCall(request).execute().use { resp ->
                    if (!resp.isSuccessful) {
                        val msg = runCatching {
                            json.parseToJsonElement(resp.body?.string() ?: "").jsonObject["message"]?.jsonPrimitive?.content
                        }.getOrNull()
                        throw AuthException(msg ?: "Couldn't reset the password. Please try again.")
                    }
                }
            }.recoverCatching { e ->
                if (e is AuthException) throw e
                throw AuthException("Couldn't reach the server. Check your connection.")
            }
        }

    private suspend fun auth(
        path: String,
        name: String?,
        email: String,
        password: String,
        consent: Boolean?,
        firebaseIdToken: String? = null,
    ): Result<Unit> =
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
                    if (firebaseIdToken != null) put("firebaseIdToken", firebaseIdToken)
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
