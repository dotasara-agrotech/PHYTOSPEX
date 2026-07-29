package com.dotasara.phytospex.data.prefs

import android.content.Context
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import javax.inject.Inject
import javax.inject.Singleton

/** The current user session. [authToken] is the portal bearer token (null for
 *  guests or local-only sessions). */
data class Session(
    val signedIn: Boolean = false,
    val isGuest: Boolean = false,
    val displayName: String? = null,
    val identifier: String? = null,
    val authToken: String? = null,
)

private val Context.sessionStore by preferencesDataStore(name = "phytospex_session")

/**
 * Persists a lightweight session in DataStore. Guest = local-only profile.
 * Real portal authentication (tokens) will replace [signIn] later; the app's
 * surface (guest vs. account) stays the same.
 */
@Singleton
class SessionManager @Inject constructor(
    @ApplicationContext private val context: Context,
) {
    private object Keys {
        val SIGNED_IN = booleanPreferencesKey("signed_in")
        val IS_GUEST = booleanPreferencesKey("is_guest")
        val DISPLAY_NAME = stringPreferencesKey("display_name")
        val IDENTIFIER = stringPreferencesKey("identifier")
        val AUTH_TOKEN = stringPreferencesKey("auth_token")
    }

    val session: Flow<Session> = context.sessionStore.data.map { p ->
        Session(
            signedIn = p[Keys.SIGNED_IN] ?: false,
            isGuest = p[Keys.IS_GUEST] ?: false,
            displayName = p[Keys.DISPLAY_NAME],
            identifier = p[Keys.IDENTIFIER],
            authToken = p[Keys.AUTH_TOKEN],
        )
    }

    /** Current bearer token (null if guest/local). */
    suspend fun token(): String? = context.sessionStore.data.map { it[Keys.AUTH_TOKEN] }.first()

    suspend fun signInAsGuest() {
        context.sessionStore.edit { p ->
            p[Keys.SIGNED_IN] = true
            p[Keys.IS_GUEST] = true
            p.remove(Keys.DISPLAY_NAME)
            p.remove(Keys.IDENTIFIER)
            p.remove(Keys.AUTH_TOKEN)
        }
    }

    /** Sign in with a real account (portal token) or a local-only account (token null). */
    suspend fun signInWithAccount(name: String, email: String, token: String?) {
        context.sessionStore.edit { p ->
            p[Keys.SIGNED_IN] = true
            p[Keys.IS_GUEST] = false
            p[Keys.DISPLAY_NAME] = name.ifBlank { email.substringBefore('@') }.replaceFirstChar { it.uppercase() }
            p[Keys.IDENTIFIER] = email.trim()
            if (token != null) p[Keys.AUTH_TOKEN] = token else p.remove(Keys.AUTH_TOKEN)
        }
    }

    suspend fun signOut() {
        context.sessionStore.edit { it.clear() }
    }
}
