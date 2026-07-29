package com.dotasara.phytospex.data.local

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import kotlinx.coroutines.flow.Flow

@Dao
interface PlotDao {

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(entity: PlotEntity)

    @Query("SELECT * FROM plots ORDER BY createdAtMs DESC")
    fun observeAll(): Flow<List<PlotEntity>>

    @Query("SELECT * FROM plots WHERE id = :id")
    suspend fun getById(id: String): PlotEntity?

    @Query("DELETE FROM plots WHERE id = :id")
    suspend fun delete(id: String)
}
