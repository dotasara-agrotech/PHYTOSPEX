package com.dotasara.phytospex.presentation

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.dotasara.phytospex.data.privacy.PrivacyRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class PrivacyUiState(
    val hasAccount: Boolean = false,
    val notice: PrivacyRepository.Notice? = null,
    val busy: Boolean = false,
    val message: String? = null,
)

/** Backs the Settings "Privacy & data" section: notice, export, erase. */
@HiltViewModel
class PrivacyViewModel @Inject constructor(
    private val privacy: PrivacyRepository,
) : ViewModel() {

    private val _ui = MutableStateFlow(PrivacyUiState())
    val ui: StateFlow<PrivacyUiState> = _ui.asStateFlow()

    init { load() }

    fun load() = viewModelScope.launch {
        _ui.update { it.copy(hasAccount = privacy.hasServerAccount(), notice = privacy.fetchNotice()) }
    }

    fun clearMessage() = _ui.update { it.copy(message = null) }

    /** Export the grower's data; hands the JSON back for the screen to save + share. */
    fun export(onJson: (String) -> Unit) {
        if (_ui.value.busy) return
        _ui.update { it.copy(busy = true, message = null) }
        viewModelScope.launch {
            val r = privacy.exportData()
            _ui.update { it.copy(busy = false, message = r.exceptionOrNull()?.let { e -> e.message ?: "Export failed." }) }
            r.getOrNull()?.let(onJson)
        }
    }

    fun erase(onDone: () -> Unit) {
        if (_ui.value.busy) return
        _ui.update { it.copy(busy = true, message = null) }
        viewModelScope.launch {
            val r = privacy.eraseAccount()
            _ui.update { it.copy(busy = false, message = r.exceptionOrNull()?.message ?: "Couldn't delete the account.") }
            if (r.isSuccess) onDone()
        }
    }
}
