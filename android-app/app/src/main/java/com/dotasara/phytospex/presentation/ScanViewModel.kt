package com.dotasara.phytospex.presentation

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.dotasara.phytospex.data.ai.SoilAdvisor
import com.dotasara.phytospex.data.analyzer.CaptureSession
import com.dotasara.phytospex.data.analyzer.SoilResultAssembler
import com.dotasara.phytospex.data.analyzer.SpectrumAggregator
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

/** [Reposition]: between repeated reads, waiting for the grower to move the sensor. */
enum class ScanPhase { Idle, Scanning, Reposition, Analyzing, Done, Error }

data class ScanUiState(
    val phase: ScanPhase = ScanPhase.Idle,
    val crop: Crop = Crop.None,
    val plot: String = "",
    val selectedPlot: Plot? = null,
    val samples: List<ScanSample> = emptyList(),
    val expectedChannels: Int = 8,
    val resultId: String? = null,
    val error: String? = null,
    val readsTarget: Int = SpectrumAggregator.DEFAULT_READS, // reads per scan, chosen before starting
    val readsDone: Int = 0,
    val lastReadRejected: String? = null, // why the last read was dropped, shown on the reposition step
) {
    val canFinishEarly: Boolean get() = readsDone >= SpectrumAggregator.MIN_READS && readsDone < readsTarget
}

/**
 * Runs a soil scan end to end: POST /api/scan, stream the per-wavelength samples
 * live, then analyze the spectrum, save the result, and expose its id.
 *
 * A scan is several reads of the same sample from different spots (default 5).
 * Between reads the grower moves the sensor; [SpectrumAggregator] then combines
 * the reads robustly and grades how well they agreed. Repeating on the same spot
 * would only average electronic noise, which the firmware already does — moving
 * is what averages out stones, roots and air gaps. A read that fails the
 * integrity check is dropped and retaken instead of failing the whole scan.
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
    private val assembler: SoilResultAssembler,
) : ViewModel() {

    private val _ui = MutableStateFlow(ScanUiState())
    val ui: StateFlow<ScanUiState> = _ui.asStateFlow()

    /** Saved fields the grower can tag this scan to (picks up crop + GPS). */
    val savedPlots: StateFlow<List<Plot>> =
        plots.observeAll().stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    private var job: Job? = null
    private val reads = mutableListOf<Spectrum>()

    fun setCrop(crop: Crop) = _ui.update { it.copy(crop = crop, selectedPlot = null) }
    fun setPlot(plot: String) = _ui.update { it.copy(plot = plot, selectedPlot = null) }

    /** Tag this scan to a saved field: adopt its name + crop, and carry its GPS. */
    fun selectPlot(plot: Plot?) = _ui.update {
        if (plot == null) it.copy(selectedPlot = null)
        else it.copy(selectedPlot = plot, plot = plot.name, crop = if (plot.crop != Crop.None) plot.crop else it.crop)
    }

    fun setReadsTarget(n: Int) = _ui.update { it.copy(readsTarget = n.coerceIn(1, 10)) }

    /** Begins a new scan series. */
    fun start() {
        if (_ui.value.phase == ScanPhase.Scanning || _ui.value.phase == ScanPhase.Analyzing) return
        reads.clear()
        _ui.update { it.copy(readsDone = 0, lastReadRejected = null) }
        readOnce()
    }

    /** Takes the next read after the grower has moved the sensor. */
    fun nextRead() {
        if (_ui.value.phase != ScanPhase.Reposition) return
        readOnce()
    }

    /** Stops early with the reads so far (at least [SpectrumAggregator.MIN_READS]). */
    fun finishNow() {
        if (_ui.value.phase != ScanPhase.Reposition || reads.size < SpectrumAggregator.MIN_READS) return
        job = viewModelScope.launch { finish() }
    }

    private fun readOnce() {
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
                is DeviceEvent.ScanResult -> accept(ev.spectrum)
                is DeviceEvent.Fault -> fail(ev.message ?: ev.error)
                else -> fail("The scan timed out. Keep the sensor still and try again.")
            }
        }
    }

    private suspend fun accept(spectrum: Spectrum) {
        // Integrity gate: a device with no working optics returns a blank/flat
        // spectrum. Refuse to turn that into a soil report — show an honest error.
        // On the first read that means the hardware; later, one bad read (lifted
        // sensor, light leak) is dropped and retaken.
        val quality = SpectrumQuality.assess(spectrum)
        if (quality is SpectrumQuality.Verdict.Invalid) {
            if (reads.isEmpty()) {
                fail(
                    quality.reason + " No soil report was created. Clean the sensor window, " +
                        "run calibration again, and open Device health if this keeps happening.",
                )
            } else {
                _ui.update { it.copy(phase = ScanPhase.Reposition, lastReadRejected = quality.reason) }
            }
            return
        }
        reads += spectrum
        _ui.update { it.copy(readsDone = reads.size, lastReadRejected = null) }
        if (reads.size >= _ui.value.readsTarget) finish()
        else _ui.update { it.copy(phase = ScanPhase.Reposition) }
    }

    private suspend fun finish() {
        _ui.update { it.copy(phase = ScanPhase.Analyzing) }
        val combined = SpectrumAggregator.combine(reads.toList())
        val spectrum = combined.spectrum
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
            .analyze(AnalysisInput(spectrum = spectrum, crop = _ui.value.crop, repeatability = combined.repeatability))
            .copy(
                deviceSerial = serial,
                plot = plot,
                lat = fix?.lat ?: selected?.lat,
                lon = fix?.lon ?: selected?.lon,
            )
        // Online: enrich advice with Gemini in the app language. Offline: unchanged.
        // The AI rewrites the advice; re-run the diagnosis so its actions survive.
        val result = assembler.withDiagnosis(advisor.enrich(base, java.util.Locale.getDefault().language))
        results.save(result)
        session.recordScan(spectrum, _ui.value.crop, serial, plot, result.id)
        _ui.update { it.copy(phase = ScanPhase.Done, resultId = result.id) }
    }

    private fun fail(message: String) =
        _ui.update { it.copy(phase = ScanPhase.Error, error = message) }

    fun reset() = _ui.update {
        ScanUiState(crop = it.crop, plot = it.plot, selectedPlot = it.selectedPlot, readsTarget = it.readsTarget)
    }

    override fun onCleared() {
        job?.cancel()
        super.onCleared()
    }
}
