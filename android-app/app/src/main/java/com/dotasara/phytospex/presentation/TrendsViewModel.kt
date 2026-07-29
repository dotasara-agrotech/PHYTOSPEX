package com.dotasara.phytospex.presentation

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.dotasara.phytospex.data.local.ResultsRepository
import com.dotasara.phytospex.domain.model.SoilResult
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import javax.inject.Inject

data class TrendsUiState(
    val plots: List<String> = emptyList(),
    val selectedPlot: String? = null,     // null = all plots
    val filtered: List<SoilResult> = emptyList(), // ascending by time
)

@HiltViewModel
class TrendsViewModel @Inject constructor(
    results: ResultsRepository,
) : ViewModel() {

    private val selectedPlot = MutableStateFlow<String?>(null)

    val ui: StateFlow<TrendsUiState> = combine(results.observeAll(), selectedPlot) { all, sel ->
        val plots = all.mapNotNull { it.plot }.distinct().sorted()
        val filtered = (if (sel == null) all else all.filter { it.plot == sel })
            .sortedBy { it.createdAtMs }
        TrendsUiState(plots = plots, selectedPlot = sel, filtered = filtered)
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), TrendsUiState())

    fun selectPlot(plot: String?) { selectedPlot.value = plot }
}
