package com.dotasara.phytospex.domain.model

import java.util.UUID

/**
 * A named field/plot the grower manages. Carries an optional GPS point (captured
 * when created) + area + default crop, so a scan tagged to a plot inherits its
 * location and groups into per-plot history.
 */
data class Plot(
    val id: String = UUID.randomUUID().toString(),
    val name: String,
    val crop: Crop = Crop.None,
    val lat: Double? = null,
    val lon: Double? = null,
    val areaAcres: Float? = null,
    val note: String? = null,
    val createdAtMs: Long = System.currentTimeMillis(),
) {
    val hasLocation: Boolean get() = lat != null && lon != null
}
