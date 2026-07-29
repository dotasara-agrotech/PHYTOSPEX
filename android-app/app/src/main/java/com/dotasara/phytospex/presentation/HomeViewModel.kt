package com.dotasara.phytospex.presentation

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.dotasara.phytospex.R
import com.dotasara.phytospex.data.device.DeviceRepository
import com.dotasara.phytospex.data.local.ResultsRepository
import com.dotasara.phytospex.data.prefs.SessionManager
import com.dotasara.phytospex.domain.model.ConnectionState
import com.dotasara.phytospex.util.StringProvider
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import javax.inject.Inject

/** What the Home dashboard renders. */
data class HomeUiState(
    val greeting: String = "Your field",
    val subtitle: String = "",
    val isGuest: Boolean = true,
    val deviceConnected: Boolean = false,
    val deviceName: String? = null,
    val batteryPercent: Int? = null,
    val hasResults: Boolean = true, // default true ⇒ don't flash the first-scan banner before data loads
)

@HiltViewModel
class HomeViewModel @Inject constructor(
    session: SessionManager,
    repo: DeviceRepository,
    results: ResultsRepository,
    private val strings: StringProvider,
) : ViewModel() {

    val ui: StateFlow<HomeUiState> = combine(
        session.session,
        repo.connection,
        repo.telemetry,
        results.observeAll(),
    ) { s, conn, tel, savedResults ->
        val connected = conn as? ConnectionState.Connected
        HomeUiState(
            greeting = if (!s.isGuest && s.displayName != null) strings.get(R.string.home_greeting_named, s.displayName)
                else strings.get(R.string.home_greeting),
            subtitle = if (s.isGuest) strings.get(R.string.home_guest_session) else (s.identifier ?: ""),
            isGuest = s.isGuest,
            deviceConnected = connected != null,
            deviceName = connected?.info?.serialNumber?.let { "PHYTOSPEX-${it.substringAfterLast('-', it)}" },
            batteryPercent = tel?.battery?.percent,
            hasResults = savedResults.isNotEmpty(),
        )
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), HomeUiState())
}
