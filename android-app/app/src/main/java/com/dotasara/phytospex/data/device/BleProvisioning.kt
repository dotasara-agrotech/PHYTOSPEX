package com.dotasara.phytospex.data.device

import org.json.JSONObject

/** Identity read from a PHYTOSPEX BLE provisioning service (plaintext characteristic). */
data class BleIdentity(
    val serial: String,
    val model: String,
    val hwRev: String,
    val fw: String,
    val apSsid: String,
)

/**
 * BLE provisioning contract + payload parsing. The unit advertises a GATT service
 * (name = AP SSID); the app reads the identity JSON (plaintext) and the AP
 * passphrase (over an *encrypted*/bonded link), then joins the device WiFi with
 * the existing [DevicePairing] flow — no QR label or password typing.
 *
 * Only the pure parsing lives here (verifiable); the Android BLE scan/connect/read
 * (BluetoothLeScanner + BluetoothGatt) is the remaining app-side wiring — it feeds
 * these UUIDs and hands the read values to [parseIdentity] + [pairing].
 */
object BleProvisioning {
    const val SERVICE_UUID = "6e40fe00-b5a3-f393-e0a9-e50e24dcca9e"
    const val CHAR_INFO_UUID = "6e40fe01-b5a3-f393-e0a9-e50e24dcca9e"
    const val CHAR_PASS_UUID = "6e40fe02-b5a3-f393-e0a9-e50e24dcca9e"

    /** Parse the identity characteristic JSON. Null if not JSON or missing apSsid. */
    fun parseIdentity(json: String?): BleIdentity? {
        val text = json?.trim().orEmpty()
        if (text.isEmpty()) return null
        val o = runCatching { JSONObject(text) }.getOrNull() ?: return null
        val ssid = o.optString("apSsid").takeIf { it.isNotBlank() } ?: return null
        return BleIdentity(
            serial = o.optString("serial"),
            model = o.optString("model"),
            hwRev = o.optString("hwRev"),
            fw = o.optString("fw"),
            apSsid = ssid,
        )
    }

    /** Join credentials from a parsed identity + the passphrase characteristic value. */
    fun pairing(identity: BleIdentity, passphrase: String?): DevicePairing =
        DevicePairing(ssid = identity.apSsid, passphrase = passphrase.orEmpty())
}
