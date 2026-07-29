package com.dotasara.phytospex.data.device

import com.dotasara.phytospex.data.device.dto.CalibrateRequest
import com.dotasara.phytospex.data.device.dto.CommandAck
import com.dotasara.phytospex.data.device.dto.InfoDto
import com.dotasara.phytospex.data.device.dto.ScanRequest
import com.dotasara.phytospex.data.device.dto.ScanResultDto
import com.dotasara.phytospex.data.device.dto.SelfTestDto
import com.dotasara.phytospex.data.device.dto.TelemetryDto
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST

/**
 * Device REST API (docs/API_CONTRACT.md, Part B). Served by the ESP32-S3 at
 * http://192.168.4.1. Calls are routed to the device network via the bound
 * OkHttp client (see [NetworkBinder]).
 */
interface DeviceApi {

    @GET("api/info")
    suspend fun getInfo(): InfoDto

    @GET("api/telemetry")
    suspend fun getTelemetry(): TelemetryDto

    @GET("api/scan/last")
    suspend fun getLastScan(): ScanResultDto

    @POST("api/calibrate")
    suspend fun calibrate(@Body body: CalibrateRequest): CommandAck

    @POST("api/scan")
    suspend fun scan(@Body body: ScanRequest): CommandAck

    @POST("api/selftest")
    suspend fun selfTest(): SelfTestDto
}
