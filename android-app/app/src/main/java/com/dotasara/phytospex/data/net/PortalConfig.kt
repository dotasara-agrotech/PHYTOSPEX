package com.dotasara.phytospex.data.net

import android.util.Log
import com.dotasara.phytospex.BuildConfig

/**
 * One place for the grower-portal endpoint + its transport-security posture.
 *
 * TLS is *enforced by the OS* via `res/xml/network_security_config.xml`, which
 * blocks cleartext to everything except the local dev/SoftAP hosts below — so a
 * production portal must be `https://` or the request is refused. This helper adds
 * developer-facing visibility: it flags a portal URL that is plain `http://` to a
 * non-local host (which would otherwise fail silently as "cleartext not permitted").
 */
object PortalConfig {
    val baseUrl: String get() = BuildConfig.PORTAL_BASE_URL.trimEnd('/')
    val isConfigured: Boolean get() = BuildConfig.PORTAL_BASE_URL.isNotBlank()

    // Mirrors the cleartext allow-list in network_security_config.xml.
    private val localHosts = setOf("10.0.2.2", "localhost", "127.0.0.1", "192.168.4.1")

    /** True when the portal will actually be reachable under the network policy:
     *  https anywhere, or http only to a permitted local host. */
    val isSecure: Boolean
        get() {
            if (!isConfigured) return true
            val u = baseUrl.lowercase()
            if (u.startsWith("https://")) return true
            val host = u.removePrefix("http://").substringBefore('/').substringBefore(':')
            return host in localHosts
        }

    private var warned = false
    /** Log once if the portal is configured as insecure cleartext to a remote host. */
    fun warnIfInsecure(tag: String) {
        if (warned || !isConfigured || isSecure) return
        warned = true
        Log.w(tag, "PORTAL_BASE_URL is plain HTTP to a non-local host — set https:// for production. " +
            "The OS network policy blocks cleartext to it, so sync/auth will fail until it's HTTPS.")
    }
}
