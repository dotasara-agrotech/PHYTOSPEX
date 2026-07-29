package com.dotasara.phytospex.presentation

import androidx.lifecycle.ViewModel
import com.dotasara.phytospex.data.device.DeviceRepository
import com.dotasara.phytospex.domain.model.ConnectionState
import com.dotasara.phytospex.domain.model.Telemetry
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.StateFlow
import javax.inject.Inject

@HiltViewModel
class DeviceViewModel @Inject constructor(
    private val repo: DeviceRepository,
) : ViewModel() {

    val connection: StateFlow<ConnectionState> = repo.connection
    val telemetry: StateFlow<Telemetry?> = repo.telemetry

    fun disconnect() = repo.disconnect()
}
