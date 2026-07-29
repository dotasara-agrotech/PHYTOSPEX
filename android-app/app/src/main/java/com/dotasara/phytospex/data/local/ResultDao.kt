package com.dotasara.phytospex.data.local

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import kotlinx.coroutines.flow.Flow

@Dao
interface ResultDao {

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(entity: ResultEntity)

    @Query("SELECT * FROM results ORDER BY createdAtMs DESC")
    fun observeAll(): Flow<List<ResultEntity>>

    @Query("SELECT * FROM results WHERE id = :id")
    suspend fun getById(id: String): ResultEntity?

    @Query("SELECT * FROM results ORDER BY createdAtMs DESC LIMIT 1")
    suspend fun latest(): ResultEntity?

    @Query("DELETE FROM results WHERE id = :id")
    suspend fun delete(id: String)
}
