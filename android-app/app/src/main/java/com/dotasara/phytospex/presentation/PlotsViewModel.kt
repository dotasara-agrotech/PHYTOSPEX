package com.dotasara.phytospex.presentation

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.dotasara.phytospex.data.internet.LatLon
import com.dotasara.phytospex.data.internet.LocationProvider
import com.dotasara.phytospex.data.local.PlotsRepository
import com.dotasara.phytospex.domain.model.Crop
import com.dotasara.phytospex.domain.model.Plot
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

@HiltViewModel
class PlotsViewModel @Inject constructor(
    private val plots: PlotsRepository,
    private val location: LocationProvider,
) : ViewModel() {

    val items: StateFlow<List<Plot>> =
        plots.observeAll().stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    fun hasLocationPermission(): Boolean = location.hasPermission()

    /** One-shot GPS fix for the plot being created (null if unavailable). */
    fun captureLocation(onResult: (LatLon?) -> Unit) {
        viewModelScope.launch { onResult(location.current()) }
    }

    fun save(name: String, crop: Crop, lat: Double?, lon: Double?, areaAcres: Float?, note: String?) {
        val n = name.trim()
        if (n.isBlank()) return
        viewModelScope.launch {
            plots.save(
                Plot(
                    name = n, crop = crop, lat = lat, lon = lon,
                    areaAcres = areaAcres, note = note?.trim()?.ifBlank { null },
                ),
            )
        }
    }

    fun delete(id: String) {
        viewModelScope.launch { plots.delete(id) }
    }
}
