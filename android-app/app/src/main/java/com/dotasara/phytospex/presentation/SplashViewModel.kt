package com.dotasara.phytospex.presentation

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.dotasara.phytospex.data.prefs.SessionManager
import com.dotasara.phytospex.data.prefs.SettingsRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import javax.inject.Inject

enum class StartDestination { Onboarding, Login, Home }

/** Decides the post-splash destination: first-run walkthrough, else the saved session. */
@HiltViewModel
class SplashViewModel @Inject constructor(
    private val session: SessionManager,
    private val settings: SettingsRepository,
) : ViewModel() {

    private val _destination = MutableStateFlow<StartDestination?>(null)
    val destination: StateFlow<StartDestination?> = _destination

    fun resolve() {
        viewModelScope.launch {
            _destination.value = when {
                !settings.onboardingComplete.first() -> StartDestination.Onboarding
                session.session.first().signedIn -> StartDestination.Home
                else -> StartDestination.Login
            }
        }
    }
}
