package com.dotasara.phytospex.presentation

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.dotasara.phytospex.data.local.ResultsRepository
import com.dotasara.phytospex.domain.model.SoilResult
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

@HiltViewModel
class HistoryViewModel @Inject constructor(
    private val results: ResultsRepository,
) : ViewModel() {

    val items: StateFlow<List<SoilResult>> = results.observeAll()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    /**
     * Scans still waiting to reach the portal (F21). Surfaced rather than hidden:
     * a farmer who scanned ten plots out of signal deserves to know the work is
     * queued and not lost, and an agent chasing a missing record needs to see
     * that it never left the phone.
     */
    val pendingSync: StateFlow<Int> = results.observePendingSyncCount()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), 0)

    /**
     * Scans the portal refused, or that will not parse. Shown separately: this
     * number does not come down on its own, so presenting it as "waiting" would
     * be a queue that never drains with nothing to explain it.
     */
    val failedSync: StateFlow<Int> = results.observeFailedSyncCount()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), 0)

    /** Manual "try now", for when someone knows they have signal again. */
    fun retrySync() {
        viewModelScope.launch { results.requestSync() }
    }
}
