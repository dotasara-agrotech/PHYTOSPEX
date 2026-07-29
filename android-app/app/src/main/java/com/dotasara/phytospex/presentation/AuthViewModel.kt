package com.dotasara.phytospex.presentation

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.dotasara.phytospex.data.auth.AuthRepository
import com.dotasara.phytospex.data.prefs.SessionManager
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class AuthUiState(
    val busy: Boolean = false,
    val error: String? = null,
)

/**
 * Real account auth (register / login) against the grower portal via
 * [AuthRepository], plus guest entry. Falls back to a local-only account when no
 * portal is configured.
 */
@HiltViewModel
class AuthViewModel @Inject constructor(
    private val session: SessionManager,
    private val auth: AuthRepository,
) : ViewModel() {

    private val _ui = MutableStateFlow(AuthUiState())
    val ui: StateFlow<AuthUiState> = _ui.asStateFlow()

    fun clearError() = _ui.update { it.copy(error = null) }

    fun continueAsGuest(onDone: () -> Unit) = run(onDone) { session.signInAsGuest(); Result.success(Unit) }

    fun login(email: String, password: String, onDone: () -> Unit) =
        run(onDone) { auth.login(email, password) }

    fun register(name: String, email: String, password: String, consent: Boolean, onDone: () -> Unit) =
        run(onDone) { auth.register(name, email, password, consent) }

    private fun run(onDone: () -> Unit, block: suspend () -> Result<Unit>) {
        if (_ui.value.busy) return
        _ui.update { it.copy(busy = true, error = null) }
        viewModelScope.launch {
            val result = block()
            _ui.update { it.copy(busy = false, error = result.exceptionOrNull()?.message) }
            if (result.isSuccess) onDone()
        }
    }
}
