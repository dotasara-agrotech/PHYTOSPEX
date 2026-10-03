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

/**
 * Decides the post-splash destination from the saved session alone.
 *
 * THE WALKTHROUGH IS NOT DECIDED HERE ANY MORE. It used to be the first thing a
 * new user saw, before they had been asked anything — and every slide of it is
 * about PHYTOSPEX: joining its Wi-Fi, seating the white and dark caps, filling
 * the soil cup. The company sells two instruments, so an ENTOVE owner was being
 * walked through a product they do not have, as their introduction to the app.
 *
 * It now runs after the device chooser, and only for the instrument it
 * describes — see DeviceChoiceViewModel. The chooser earns its place twice over
 * that way: it routes the farmer AND it decides which tutorial is true for them.
 */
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
                session.session.first().signedIn -> StartDestination.Home
                else -> StartDestination.Login
            }
        }
    }
}
