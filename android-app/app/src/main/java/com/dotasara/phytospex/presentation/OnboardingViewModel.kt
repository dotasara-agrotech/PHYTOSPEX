package com.dotasara.phytospex.presentation

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.dotasara.phytospex.data.prefs.SessionManager
import com.dotasara.phytospex.data.prefs.SettingsRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * Backs the first-run walkthrough. Marks onboarding complete (so it never shows
 * again) and reports where to go next — the same session routing splash uses, so
 * a signed-in user lands on Home and everyone else on Login.
 */
@HiltViewModel
class OnboardingViewModel @Inject constructor(
    private val session: SessionManager,
    private val settings: SettingsRepository,
) : ViewModel() {

    /** Persist "seen", then hand back Login/Home for the caller to navigate to. */
    fun finish(onDone: (StartDestination) -> Unit) {
        viewModelScope.launch {
            settings.setOnboardingComplete(true)
            val next = if (session.session.first().signedIn) StartDestination.Home else StartDestination.Login
            onDone(next)
        }
    }
}
