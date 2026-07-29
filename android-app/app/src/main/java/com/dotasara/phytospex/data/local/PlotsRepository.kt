package com.dotasara.phytospex.data.local

import com.dotasara.phytospex.domain.model.Plot
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import javax.inject.Inject
import javax.inject.Singleton

/** Stores and retrieves the grower's field/plots. */
@Singleton
class PlotsRepository @Inject constructor(private val dao: PlotDao) {
    fun observeAll(): Flow<List<Plot>> = dao.observeAll().map { list -> list.map(PlotEntity::toDomain) }
    suspend fun get(id: String): Plot? = dao.getById(id)?.toDomain()
    suspend fun save(plot: Plot) = dao.upsert(PlotEntity.from(plot))
    suspend fun delete(id: String) = dao.delete(id)
}
