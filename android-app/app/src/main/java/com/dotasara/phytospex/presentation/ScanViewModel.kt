package com.dotasara.phytospex.presentation

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.dotasara.phytospex.data.ai.SoilAdvisor
import com.dotasara.phytospex.data.analyzer.CaptureSession
import com.dotasara.phytospex.data.analyzer.SpectrumQuality
import com.dotasara.phytospex.data.device.DeviceEvent
import com.dotasara.phytospex.data.device.DeviceRepository
import com.dotasara.phytospex.data.local.PlotsRepository
import com.dotasara.phytospex.data.internet.LocationProvider
import com.dotasara.phytospex.data.local.ResultsRepository
import com.dotasara.phytospex.domain.analyzer.SoilAnalyzer
import com.dotasara.phytospex.domain.model.AnalysisInput
import com.dotasara.phytospex.domain.model.ConnectionState
import com.dotasara.phytospex.domain.model.Crop
import com.dotasara.phytospex.domain.model.Plot
import com.dotasara.phytospex.domain.model.ScanSample
import com.dotasara.phytospex.domain.model.Spectrum
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import javax.inject.Inject

enum class ScanPhase { Idle, Scanning, Analyzing, Done, Error }

data class ScanUiState(
    val phase: ScanPhase = ScanPhase.Idle,
    val crop: Crop = Crop.None,
    val plot: String = "",
    val selectedPlot: Plot? = null,
    val samples: List<ScanSample> = emptyList(),
    val expectedChannels: Int = 8,
    val resultId: String? = null,
    val error: String? = null,
)

/**
 * Runs a soil scan end to end: POST /api/scan, stream the per-wavelength samples
 * live, then analyze the spectrum, save the result, and expose its id.
 */
@HiltViewModel
class ScanViewModel @Inject constructor(
    private val device: DeviceRepository,
    private val analyzer: SoilAnalyzer,
    private val advisor: SoilAdvisor,
    private val results: ResultsRepository,
    private val session: CaptureSession,
    private val plots: PlotsRepository,
    private val location: LocationProvider,
) : ViewModel() {

    private val _ui = MutableStateFlow(ScanUiState())
    val ui: StateFlow<ScanUiState> = _ui.asStateFlow()

    /** Saved fields the grower can tag this scan to (picks up crop + GPS). */
    val savedPlots: StateFlow<List<Plot>> =
        plots.observeAll().stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    private var job: Job? = null

    fun setCrop(crop: Crop) = _ui.update { it.copy(crop = crop, selectedPlot = null) }
    fun setPlot(plot: String) = _ui.update { it.copy(plot = plot, selectedPlot = null) }

    /** Tag this scan to a saved field: adopt its name + crop, and carry its GPS. */
    fun selectPlot(plot: Plot?) = _ui.update {
        if (plot == null) it.copy(selectedPlot = null)
        else it.copy(selectedPlot = plot, plot = plot.name, crop = if (plot.crop != Crop.None) plot.crop else it.crop)
    }

    fun start() {
        if (_ui.value.phase == ScanPhase.Scanning || _ui.value.phase == ScanPhase.Analyzing) return
        _ui.update { it.copy(phase = ScanPhase.Scanning, samples = emptyList(), error = null, resultId = null) }

        job = viewModelScope.launch {
            val terminal = CompletableDeferred<DeviceEvent>()

            // Collect events first so no early samples are missed.
            val collector = launch {
                device.events.collect { ev ->
                    when (ev) {
                        is DeviceEvent.ScanProgress ->
                            _ui.update { it.copy(samples = it.samples + ev.sample, expectedChannels = ev.sample.of) }
                        is DeviceEvent.ScanResult -> terminal.complete(ev)
                        is DeviceEvent.Fault -> terminal.complete(ev)
                        else -> Unit
                    }
                }
            }

            val ack = runCatching { device.scan() }
            if (ack.isFailure || ack.getOrNull()?.accepted != true) {
                collector.cancel()
                fail(ack.exceptionOrNull()?.message ?: "The device couldn't start the scan.")
                return@launch
            }

            val ev = withTimeoutOrNull(45_000) { terminal.await() }
            collector.cancel()
            when (ev) {
                is DeviceEvent.ScanResult -> finish(ev.spectrum)
                is DeviceEvent.Fault -> fail(ev.message ?: ev.error)
                else -> fail("The scan timed out. Keep the sensor still and try again.")
            }
        }
    }

    private suspend fun finish(spectrum: Spectrum) {
        // Integrity gate: a device with no working optics returns a blank/flat
        // spectrum. Refuse to turn that into a soil report — show an honest error.
        val quality = SpectrumQuality.assess(spectrum)
        if (quality is SpectrumQuality.Verdict.Invalid) {
            fail(
                quality.reason + " No soil report was created. Clean the sensor window, " +
                    "run calibration again, and open Device health if this keeps happening.",
            )
            return
        }
        _ui.update { it.copy(phase = ScanPhase.Analyzing) }
        val serial = (device.connection.value as? ConnectionState.Connected)?.info?.serialNumber
        val selected = _ui.value.selectedPlot
        val plot = (selected?.name ?: _ui.value.plot).trim().ifBlank { null }
        // WHERE THE READING WAS TAKEN, not where the plot is recorded.
        //
        // This used to copy the selected plot's coordinates, which made two
        // things quietly wrong. A scan was located only if the grower had picked
        // a plot that happened to carry GPS — so a farmer who never created one
        // produced readings with no position at all, and they fell out of the
        // regional baselines entirely. And when a plot DID have coordinates, the
        // scan claimed the plot's position rather than the sample's, which is the
        // same thing only if the plot is a point.
        //
        // Both matter beyond this screen: these coordinates are what the portal
        // groups into geo cells for the baseline the NEXT grower's reading is
        // judged against, and what the fleet view means by where a device works.
        //
        // The plot stays as the fallback, for a scan taken with location off or
        // under a canopy with no fix — a plot's position is a worse answer than
        // the real one and a much better answer than none.
        val fix = location.current()
        val base = analyzer
            .analyze(AnalysisInput(spectrum = spectrum, crop = _ui.value.crop))
            .copy(
                deviceSerial = serial,
                plot = plot,
                lat = fix?.lat ?: selected?.lat,
                lon = fix?.lon ?: selected?.lon,
            )
        // Online: enrich advice with Gemini in the app language. Offline: unchanged.
        val result = advisor.enrich(base, java.util.Locale.getDefault().language)
        results.save(result)
        session.recordScan(spectrum, _ui.value.crop, serial, plot)
        _ui.update { it.copy(phase = ScanPhase.Done, resultId = result.id) }
    }

    private fun fail(message: String) =
        _ui.update { it.copy(phase = ScanPhase.Error, error = message) }

    fun reset() = _ui.update { ScanUiState(crop = it.crop, plot = it.plot, selectedPlot = it.selectedPlot) }

    override fun onCleared() {
        job?.cancel()
        super.onCleared()
    }
}
