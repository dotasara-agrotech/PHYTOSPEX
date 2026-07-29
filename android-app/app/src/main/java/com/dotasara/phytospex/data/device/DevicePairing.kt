package com.dotasara.phytospex.data.device

/** A specific device's join credentials (from its label / WiFi-join QR). */
data class DevicePairing(val ssid: String, val passphrase: String)

/**
 * Parses the standard WiFi-join QR the firmware prints on the label:
 * `WIFI:T:WPA;S:<ssid>;P:<pass>;;`. Order-independent and tolerant of the usual
 * `\;`, `\:`, `\\`, `\,` escaping. Returns null if it isn't a WIFI payload or has
 * no SSID.
 */
object WifiQr {
    fun parse(raw: String?): DevicePairing? {
        val t = raw?.trim().orEmpty()
        if (!t.startsWith("WIFI:", ignoreCase = true)) return null
        var ssid: String? = null
        var pass: String? = null
        for (field in splitUnescaped(t.substring(5), ';')) {
            if (field.isEmpty()) continue
            val idx = field.indexOf(':')
            if (idx <= 0) continue
            val value = unescape(field.substring(idx + 1))
            when (field.substring(0, idx).uppercase()) {
                "S" -> ssid = value
                "P" -> pass = value
            }
        }
        val s = ssid?.takeIf { it.isNotBlank() } ?: return null
        return DevicePairing(ssid = s, passphrase = pass.orEmpty())
    }

    private fun splitUnescaped(s: String, delim: Char): List<String> {
        val out = mutableListOf<String>()
        val cur = StringBuilder()
        var i = 0
        while (i < s.length) {
            val c = s[i]
            if (c == '\\' && i + 1 < s.length) { cur.append(c).append(s[i + 1]); i += 2; continue }
            if (c == delim) { out.add(cur.toString()); cur.clear() } else cur.append(c)
            i++
        }
        out.add(cur.toString())
        return out
    }

    private fun unescape(s: String): String {
        val sb = StringBuilder()
        var i = 0
        while (i < s.length) {
            val c = s[i]
            if (c == '\\' && i + 1 < s.length) { sb.append(s[i + 1]); i += 2 } else { sb.append(c); i++ }
        }
        return sb.toString()
    }
}
