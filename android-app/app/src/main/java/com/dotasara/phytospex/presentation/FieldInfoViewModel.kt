package com.dotasara.phytospex.presentation

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.dotasara.phytospex.data.internet.FieldContextRepository
import com.dotasara.phytospex.data.internet.FieldSnapshot
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

data class FieldInfoUiState(
    val loading: Boolean = false,
    val snapshot: FieldSnapshot? = null,
    val error: String? = null,
)

@HiltViewModel
class FieldInfoViewModel @Inject constructor(
    private val repo: FieldContextRepository,
) : ViewModel() {

    private val _ui = MutableStateFlow(FieldInfoUiState())
    val ui: StateFlow<FieldInfoUiState> = _ui.asStateFlow()

    fun load() {
        _ui.value = FieldInfoUiState(loading = true)
        viewModelScope.launch {
            val loc = repo.currentLocation()
            if (loc == null) {
                _ui.value = FieldInfoUiState(error = "Couldn't get your location. Turn on GPS and try again.")
                return@launch
            }
            val snapshot = repo.load(loc)
            _ui.value = FieldInfoUiState(snapshot = snapshot)
        }
    }
}
