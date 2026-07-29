package com.dotasara.phytospex.data.device

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.first
import javax.inject.Inject
import javax.inject.Singleton

private val Context.pairingStore by preferencesDataStore(name = "phytospex_pairing")

/** Remembers the last paired device so reconnecting is one tap (the per-device
 *  WPA2 key is stable, so caching it by SSID is safe and avoids re-scanning). */
@Singleton
class DevicePairingStore @Inject constructor(
    @ApplicationContext private val context: Context,
) {
    private object Keys {
        val SSID = stringPreferencesKey("ssid")
        val PASS = stringPreferencesKey("passphrase")
    }

    suspend fun save(pairing: DevicePairing) {
        context.pairingStore.edit { p ->
            p[Keys.SSID] = pairing.ssid
            p[Keys.PASS] = pairing.passphrase
        }
    }

    suspend fun last(): DevicePairing? {
        val prefs = context.pairingStore.data.first()
        val ssid = prefs[Keys.SSID] ?: return null
        return DevicePairing(ssid = ssid, passphrase = prefs[Keys.PASS].orEmpty())
    }

    suspend fun clear() {
        context.pairingStore.edit { it.clear() }
    }
}
