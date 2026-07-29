package com.dotasara.phytospex.data.local

import androidx.room.Entity
import androidx.room.PrimaryKey
import com.dotasara.phytospex.domain.model.Crop
import com.dotasara.phytospex.domain.model.Plot

/** A saved field/plot. Mirrors [Plot]; crop stored as the enum name. */
@Entity(tableName = "plots")
data class PlotEntity(
    @PrimaryKey val id: String,
    val name: String,
    val crop: String,
    val lat: Double?,
    val lon: Double?,
    val areaAcres: Float?,
    val note: String?,
    val createdAtMs: Long,
) {
    fun toDomain() = Plot(
        id = id,
        name = name,
        crop = runCatching { Crop.valueOf(crop) }.getOrDefault(Crop.None),
        lat = lat, lon = lon, areaAcres = areaAcres, note = note, createdAtMs = createdAtMs,
    )

    companion object {
        fun from(p: Plot) = PlotEntity(
            id = p.id, name = p.name, crop = p.crop.name,
            lat = p.lat, lon = p.lon, areaAcres = p.areaAcres, note = p.note, createdAtMs = p.createdAtMs,
        )
    }
}
