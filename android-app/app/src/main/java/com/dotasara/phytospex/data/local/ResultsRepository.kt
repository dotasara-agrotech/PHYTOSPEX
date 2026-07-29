package com.dotasara.phytospex.data.local

import com.dotasara.phytospex.data.sync.PortalSyncClient
import com.dotasara.phytospex.domain.model.SoilResult
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.serialization.json.Json
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Stores and retrieves diagnoses. The domain [SoilResult] is serialized to JSON
 * for storage; summary columns power the history list cheaply. Saving also
 * queues the result to the portal (a no-op until the portal URL is configured).
 */
@Singleton
class ResultsRepository @Inject constructor(
    private val dao: ResultDao,
    private val json: Json,
    private val portal: PortalSyncClient,
) {
    suspend fun save(result: SoilResult) {
        dao.upsert(toEntity(result))
        portal.enqueue(result)
    }

    fun observeAll(): Flow<List<SoilResult>> =
        dao.observeAll().map { list -> list.mapNotNull { toResult(it) } }

    suspend fun get(id: String): SoilResult? = dao.getById(id)?.let { toResult(it) }

    suspend fun latest(): SoilResult? = dao.latest()?.let { toResult(it) }

    suspend fun delete(id: String) = dao.delete(id)

    private fun toEntity(r: SoilResult) = ResultEntity(
        id = r.id,
        createdAtMs = r.createdAtMs,
        score = r.score,
        headline = r.headline,
        crop = r.crop.name,
        deviceSerial = r.deviceSerial,
        json = json.encodeToString(SoilResult.serializer(), r),
    )

    private fun toResult(e: ResultEntity): SoilResult? =
        runCatching { json.decodeFromString(SoilResult.serializer(), e.json) }.getOrNull()
}
