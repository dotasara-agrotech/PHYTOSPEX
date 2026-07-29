package com.dotasara.phytospex.data.device

import com.dotasara.phytospex.data.device.dto.ScanResultDto
import com.dotasara.phytospex.data.device.dto.TelemetryDto
import com.dotasara.phytospex.domain.model.ScanSample
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.float
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import com.dotasara.phytospex.di.DeviceClient
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Opens the device WebSocket (ws://192.168.4.1/ws) and emits parsed
 * [DeviceEvent]s as a cold [Flow]. Uses the same bound OkHttp client as REST so
 * traffic is routed to the device network. Collect while connected; the socket
 * closes when the flow is cancelled.
 */
@Singleton
class DeviceWebSocket @Inject constructor(
    @DeviceClient private val client: OkHttpClient,
    private val json: Json,
) {
    fun connect(wsUrl: String): Flow<DeviceEvent> = callbackFlow {
        val request = Request.Builder().url(wsUrl).build()

        val listener = object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                trySend(DeviceEvent.SocketOpen)
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                parse(text)?.let { trySend(it) }
            }

            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(1000, null)
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                trySend(DeviceEvent.SocketClosed(reason.ifBlank { "closed" }))
                close()
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                trySend(DeviceEvent.SocketClosed(t.message ?: "socket failure"))
                close()
            }
        }

        val socket = client.newWebSocket(request, listener)
        awaitClose { socket.close(1000, "client closed") }
    }

    /** Parse one server frame; unknown types are ignored (returns null). */
    private fun parse(text: String): DeviceEvent? = runCatching {
        val obj = json.parseToJsonElement(text).jsonObject
        when (obj["type"]?.jsonPrimitive?.content) {
            "telemetry" -> DeviceEvent.TelemetryTick(
                json.decodeFromString(TelemetryDto.serializer(), text).toDomain(),
            )
            "cal.progress" -> DeviceEvent.CalProgress(
                op = obj.str("op"),
                calType = obj.str("calType"),
                pct = obj.intOr("pct", 0),
            )
            "cal.done" -> DeviceEvent.CalDone(
                op = obj.str("op"),
                calType = obj.str("calType"),
                ok = obj["ok"]?.jsonPrimitive?.booleanOrNull ?: false,
            )
            "scan.sample" -> DeviceEvent.ScanProgress(
                op = obj.str("op"),
                sample = ScanSample(
                    index = obj.intOr("index", 0),
                    of = obj.intOr("of", 8),
                    nm = obj.intOr("nm", 0),
                    reflectance = obj["reflectance"]?.jsonPrimitive?.float ?: 0f,
                ),
            )
            "scan.result" -> DeviceEvent.ScanResult(
                op = obj.str("op"),
                spectrum = json.decodeFromString(ScanResultDto.serializer(), text).toDomain(),
            )
            "error" -> DeviceEvent.Fault(
                op = obj["op"]?.jsonPrimitive?.content,
                error = obj.str("error"),
                message = obj["message"]?.jsonPrimitive?.content,
            )
            else -> null
        }
    }.getOrNull()

    private fun JsonObject.str(key: String): String =
        this[key]?.jsonPrimitive?.content ?: ""

    private fun JsonObject.intOr(key: String, default: Int): Int =
        this[key]?.jsonPrimitive?.let { runCatching { it.int }.getOrNull() } ?: default
}
