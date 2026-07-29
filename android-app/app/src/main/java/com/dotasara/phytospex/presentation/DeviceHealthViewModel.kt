package com.dotasara.phytospex.presentation

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.dotasara.phytospex.data.device.DeviceRepository
import com.dotasara.phytospex.domain.model.ConnectionState
import com.dotasara.phytospex.domain.model.SelfTestResult
import com.dotasara.phytospex.domain.model.Telemetry
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class SelfTestState(
    val running: Boolean = false,
    val result: SelfTestResult? = null,
    val error: String? = null,
)

@HiltViewModel
class DeviceHealthViewModel @Inject constructor(
    private val repo: DeviceRepository,
) : ViewModel() {

    val connection: StateFlow<ConnectionState> = repo.connection
    val telemetry: StateFlow<Telemetry?> = repo.telemetry

    private val _selfTest = MutableStateFlow(SelfTestState())
    val selfTest: StateFlow<SelfTestState> = _selfTest.asStateFlow()

    fun runSelfTest() {
        if (_selfTest.value.running) return
        _selfTest.update { it.copy(running = true, error = null) }
        viewModelScope.launch {
            val r = runCatching { repo.selfTest() }
            _selfTest.value = if (r.isSuccess) {
                SelfTestState(result = r.getOrNull())
            } else {
                SelfTestState(error = r.exceptionOrNull()?.message ?: "Self-test failed. Try again.")
            }
        }
    }
}
