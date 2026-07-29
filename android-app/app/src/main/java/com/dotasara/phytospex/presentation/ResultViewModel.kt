package com.dotasara.phytospex.presentation

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.dotasara.phytospex.data.analyzer.FertilizerCalculator
import com.dotasara.phytospex.data.export.ReportExporter
import com.dotasara.phytospex.data.fleet.FleetBaseline
import com.dotasara.phytospex.data.fleet.FleetBaselineRepository
import com.dotasara.phytospex.data.local.ResultsRepository
import com.dotasara.phytospex.domain.model.CropStage
import com.dotasara.phytospex.domain.model.FertilizerPlan
import com.dotasara.phytospex.domain.model.SoilResult
import com.dotasara.phytospex.ui.navigation.Routes
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.io.File
import javax.inject.Inject

data class ResultUiState(
    val loading: Boolean = true,
    val result: SoilResult? = null,
    val baseline: FleetBaseline? = null,
    val areaAcres: Double = FertilizerCalculator.DEFAULT_AREA_ACRES,
    val plan: FertilizerPlan? = null,
    val stage: CropStage? = null, // farmer-selected crop stage for the calendar card
)

@HiltViewModel
class ResultViewModel @Inject constructor(
    private val results: ResultsRepository,
    private val exporter: ReportExporter,
    private val fleet: FleetBaselineRepository,
) : ViewModel() {

    private val _ui = MutableStateFlow(ResultUiState())
    val ui: StateFlow<ResultUiState> = _ui.asStateFlow()

    private var loaded = false

    fun exportPdf(onReady: (File) -> Unit) {
        val r = _ui.value.result ?: return
        viewModelScope.launch { onReady(exporter.exportPdf(r)) }
    }

    fun exportCsv(onReady: (File) -> Unit) {
        val r = _ui.value.result ?: return
        viewModelScope.launch { onReady(exporter.exportCsv(r)) }
    }

    fun exportSoilHealthCard(onReady: (File) -> Unit) {
        val r = _ui.value.result ?: return
        viewModelScope.launch { onReady(exporter.exportSoilHealthCard(r)) }
    }

    /** Plain-text summary for an SMS intent (no send permission needed). */
    fun smsSummary(): String? = _ui.value.result?.let { exporter.buildSmsSummary(it) }

    fun load(resultId: String) {
        if (loaded) return
        loaded = true
        viewModelScope.launch {
            val r = if (resultId == Routes.LATEST_RESULT) results.latest() else results.get(resultId)
            val area = FertilizerCalculator.DEFAULT_AREA_ACRES
            _ui.value = ResultUiState(
                loading = false,
                result = r,
                areaAcres = area,
                plan = r?.let { FertilizerCalculator.plan(it.recommendations, area) },
            )
            // Best-effort regional reference ("typical soil near you") from the fleet.
            if (r != null && r.hasSoil) {
                fleet.forScan(r.lat, r.lon, r.crop.name)?.let { b -> _ui.update { it.copy(baseline = b) } }
            }
        }
    }

    /** Select (or clear, with null) the crop stage for the calendar advice card. */
    fun setStage(stage: CropStage?) {
        _ui.update { it.copy(stage = stage) }
    }

    /** Recompute the costed fertilizer plan for a farmer-adjusted plot area (acres). */
    fun setArea(acres: Double) {
        val a = acres.coerceIn(0.1, 1000.0)
        _ui.update { s ->
            s.copy(
                areaAcres = a,
                plan = s.result?.let { FertilizerCalculator.plan(it.recommendations, a) },
            )
        }
    }

    fun delete(onDone: () -> Unit) {
        viewModelScope.launch {
            _ui.value.result?.let { results.delete(it.id) }
            onDone()
        }
    }
}
