package com.dotasara.phytospex.presentation

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.dotasara.phytospex.data.ai.GeminiClient
import com.dotasara.phytospex.data.ai.SoilAdvisor
import com.dotasara.phytospex.data.analyzer.CaptureSession
import com.dotasara.phytospex.data.analyzer.LeafAnalyzer
import com.dotasara.phytospex.data.local.ResultsRepository
import com.dotasara.phytospex.domain.analyzer.SoilAnalyzer
import com.dotasara.phytospex.domain.model.AnalysisInput
import com.dotasara.phytospex.domain.model.PlantPhoto
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class CameraUiState(
    val photos: List<String> = emptyList(),
    val hasSpectrum: Boolean = false,
    val combine: Boolean = false,
    val analyzing: Boolean = false,
    val resultId: String? = null,
    // Null until resolved. The screen says which engine will read the photo, so
    // a guest is not shown a colour heuristic dressed up as an AI finding.
    val ai: GeminiClient.AiAvailability? = null,
)

/**
 * AI camera: collect leaf photos, run the leaf-colour check, and produce a
 * result — standalone (photos only) or combined with the last soil scan.
 */
@HiltViewModel
class CameraViewModel @Inject constructor(
    private val leaf: LeafAnalyzer,
    private val gemini: GeminiClient,
    private val analyzer: SoilAnalyzer,
    private val advisor: SoilAdvisor,
    private val results: ResultsRepository,
    private val session: CaptureSession,
) : ViewModel() {

    private val _ui = MutableStateFlow(
        CameraUiState(
            hasSpectrum = session.lastSpectrum != null,
            combine = session.lastSpectrum != null,
        ),
    )
    val ui: StateFlow<CameraUiState> = _ui.asStateFlow()

    init {
        viewModelScope.launch { _ui.update { it.copy(ai = gemini.availability()) } }
    }

    fun addPhoto(path: String) = _ui.update { it.copy(photos = it.photos + path) }
    fun removePhoto(path: String) = _ui.update { it.copy(photos = it.photos - path) }
    fun setCombine(value: Boolean) = _ui.update { it.copy(combine = value) }

    fun analyze() {
        val state = _ui.value
        if (state.photos.isEmpty() || state.analyzing) return
        _ui.update { it.copy(analyzing = true) }
        viewModelScope.launch {
            val lang = java.util.Locale.getDefault().language
            val findings = leaf.analyze(state.photos, lang) // Gemini online, colour heuristic offline
            val useSpectrum = state.combine && session.lastSpectrum != null
            val input = AnalysisInput(
                spectrum = if (useSpectrum) session.lastSpectrum else null,
                photos = state.photos.map { PlantPhoto(uri = it, capturedAtMs = System.currentTimeMillis()) },
                crop = session.lastCrop,
            )
            val base = analyzer.analyze(input).copy(
                leafFindings = findings,
                deviceSerial = if (useSpectrum) session.lastDeviceSerial else null,
                plot = if (useSpectrum) session.lastPlot else null,
            )
            // Enrich soil advice when combined + online; keeps leaf findings.
            val result = if (useSpectrum) advisor.enrich(base, lang).copy(leafFindings = findings) else base
            results.save(result)
            _ui.update { it.copy(analyzing = false, resultId = result.id) }
        }
    }
}
