package com.dotasara.phytospex.data.local

import androidx.room.Entity
import androidx.room.PrimaryKey

/**
 * A saved diagnosis. Summary columns are indexed for the history list; the full
 * [SoilResult] is kept as JSON in [json] and deserialized on demand.
 */
@Entity(tableName = "results")
data class ResultEntity(
    @PrimaryKey val id: String,
    val createdAtMs: Long,
    val score: Int,
    val headline: String,
    val crop: String,
    val deviceSerial: String?,
    val json: String,
)
