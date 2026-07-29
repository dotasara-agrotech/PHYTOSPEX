package com.dotasara.phytospex.presentation

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.dotasara.phytospex.data.device.DeviceEvent
import com.dotasara.phytospex.data.device.DeviceRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import javax.inject.Inject

enum class CalStep { Intro, RunningWhite, WhiteDone, RunningDark, Done, Error }

data class CalibrateUiState(
    val step: CalStep = CalStep.Intro,
    val pct: Int = 0,
    val error: String? = null,
)

/** Guided white → dark calibration with live WebSocket progress. */
@HiltViewModel
class CalibrateViewModel @Inject constructor(
    private val device: DeviceRepository,
) : ViewModel() {

    private val _ui = MutableStateFlow(CalibrateUiState())
    val ui: StateFlow<CalibrateUiState> = _ui.asStateFlow()

    private var job: Job? = null

    fun runWhite() = runCal("white", CalStep.RunningWhite, CalStep.WhiteDone)
    fun runDark() = runCal("dark", CalStep.RunningDark, CalStep.Done)

    private fun busy() = _ui.value.step == CalStep.RunningWhite || _ui.value.step == CalStep.RunningDark

    private fun runCal(type: String, running: CalStep, done: CalStep) {
        if (busy()) return
        _ui.update { it.copy(step = running, pct = 0, error = null) }

        job = viewModelScope.launch {
            val terminal = CompletableDeferred<DeviceEvent>()
            val collector = launch {
                device.events.collect { ev ->
                    when (ev) {
                        is DeviceEvent.CalProgress ->
                            if (ev.calType == type) _ui.update { it.copy(pct = ev.pct) }
                        is DeviceEvent.CalDone ->
                            if (ev.calType == type) terminal.complete(ev)
                        is DeviceEvent.Fault -> terminal.complete(ev)
                        else -> Unit
                    }
                }
            }

            val ack = runCatching { device.calibrate(type) }
            if (ack.isFailure || ack.getOrNull()?.accepted != true) {
                collector.cancel()
                fail(ack.exceptionOrNull()?.message ?: "The device couldn't start calibration.")
                return@launch
            }

            val ev = withTimeoutOrNull(30_000) { terminal.await() }
            collector.cancel()
            when (ev) {
                is DeviceEvent.CalDone ->
                    if (ev.ok) _ui.update { it.copy(step = done, pct = 100) }
                    else fail("Calibration didn't take. Please retry.")
                is DeviceEvent.Fault -> fail(ev.message ?: ev.error)
                else -> fail("Calibration timed out.")
            }
        }
    }

    private fun fail(message: String) =
        _ui.update { it.copy(step = CalStep.Error, error = message) }

    fun retry() = _ui.update { CalibrateUiState() }

    override fun onCleared() {
        job?.cancel()
        super.onCleared()
    }
}
