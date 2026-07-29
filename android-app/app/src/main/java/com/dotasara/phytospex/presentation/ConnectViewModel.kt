package com.dotasara.phytospex.presentation

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.dotasara.phytospex.data.device.DevicePairing
import com.dotasara.phytospex.data.device.DeviceRepository
import com.dotasara.phytospex.data.device.WifiQr
import com.dotasara.phytospex.domain.model.ConnectionState
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

@HiltViewModel
class ConnectViewModel @Inject constructor(
    private val repo: DeviceRepository,
) : ViewModel() {

    val connection: StateFlow<ConnectionState> = repo.connection

    /** One-tap connect: reuses a saved pairing, else the shared/dev fallback. */
    fun connect() {
        viewModelScope.launch { repo.connect() }
    }

    /** Pair + connect to a specific unit using its label SSID + per-device key. */
    fun pairAndConnect(ssid: String, passphrase: String) {
        viewModelScope.launch { repo.connect(DevicePairing(ssid.trim(), passphrase.trim())) }
    }

    /** Parse a scanned/pasted `WIFI:…` QR payload into pairing fields, or null. */
    fun parseQr(raw: String): DevicePairing? = WifiQr.parse(raw)

    /** Called when leaving a failed attempt, to clear the error back to idle. */
    fun reset() {
        if (connection.value is ConnectionState.Failed) repo.disconnect()
    }
}
