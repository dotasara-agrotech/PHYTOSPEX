package com.dotasara.phytospex.presentation

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.dotasara.phytospex.data.prefs.SettingsRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * Where choosing PHYTOSPEX goes: the walkthrough on first run, Home after that.
 *
 * The walkthrough used to run before this screen, as the very first thing a new
 * user saw. Every slide of it is about PHYTOSPEX — joining its Wi-Fi, seating
 * the white and dark caps, filling the soil cup — so an ENTOVE owner was taught
 * a product they do not own before anyone had asked which one they have. It is
 * the same mistake the device chooser was built to prevent, one screen earlier.
 *
 * Deciding it here means the tutorial can only appear once the farmer has said
 * it applies to them. ENTOVE goes to its own screen and is never shown it.
 */
@HiltViewModel
class DeviceChoiceViewModel @Inject constructor(
    private val settings: SettingsRepository,
) : ViewModel() {

    /**
     * Resolves asynchronously because the flag lives in DataStore, so the
     * callbacks fire a frame or two after the tap rather than inline. Both land
     * on a `popUpTo` that drops this screen, so a double tap cannot stack two
     * destinations.
     */
    fun onPhytospexChosen(toOnboarding: () -> Unit, toHome: () -> Unit) {
        viewModelScope.launch {
            if (settings.onboardingComplete.first()) toHome() else toOnboarding()
        }
    }
}
