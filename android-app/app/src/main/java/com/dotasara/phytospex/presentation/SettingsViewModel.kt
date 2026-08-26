package com.dotasara.phytospex.presentation

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.dotasara.phytospex.data.local.ResultsRepository
import com.dotasara.phytospex.data.prefs.DisplayPrefs
import com.dotasara.phytospex.data.prefs.SessionManager
import com.dotasara.phytospex.data.prefs.SettingsRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

@HiltViewModel
class SettingsViewModel @Inject constructor(
    private val session: SessionManager,
    private val settings: SettingsRepository,
    private val results: ResultsRepository,
) : ViewModel() {

    val display: StateFlow<DisplayPrefs> = settings.display
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), DisplayPrefs())

    fun setHighContrast(value: Boolean) = viewModelScope.launch { settings.setHighContrast(value) }
    fun setTextScale(value: Float) = viewModelScope.launch { settings.setTextScale(value) }

    fun signOut(onDone: () -> Unit) {
        viewModelScope.launch {
            // Stop the outbox before dropping the token: the portal attributes a
            // scan to whoever uploads it, so a queued scan must not finish
            // uploading under the next person to sign in on this handset (F35).
            results.cancelSync()
            session.signOut()
            onDone()
        }
    }
}
