package com.dotasara.phytospex.presentation

import android.app.Activity
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.dotasara.phytospex.data.auth.AuthRepository
import com.dotasara.phytospex.data.auth.PhoneVerifier
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

enum class ResetStage { Phone, Code, NewPassword, Done }

data class ResetUiState(
    val busy: Boolean = false,
    val error: String? = null,
    val stage: ResetStage = ResetStage.Phone,
    val phoneInFlight: String? = null,
)

/**
 * Forgot password, by proving the phone.
 *
 * There is no emailed link and no security question. The grower completes Phone
 * Auth and the resulting Firebase ID token is the proof — the same check
 * registration uses, so there is one way to prove a phone in this product rather
 * than two that can drift apart.
 *
 * IT CANNOT TELL YOU WHETHER AN ACCOUNT EXISTS, and does not try. The portal
 * answers the same for a number it has never seen, because anything else turns
 * this into a way to ask "is this farmer a customer?" of any number in the
 * state. The UI says the password was changed if the number has an account,
 * which is true and reveals nothing.
 */
@HiltViewModel
class ForgotPasswordViewModel @Inject constructor(
    private val auth: AuthRepository,
    private val phone: PhoneVerifier,
) : ViewModel() {

    private val _ui = MutableStateFlow(ResetUiState())
    val ui: StateFlow<ResetUiState> = _ui.asStateFlow()

    private var verificationId: String? = null
    private var idToken: String? = null
    private var e164: String? = null

    fun clearError() = _ui.update { it.copy(error = null) }

    fun backToPhone() {
        verificationId = null
        idToken = null
        _ui.update { ResetUiState() }
    }

    fun start(rawPhone: String, activity: Activity, languageTag: String) {
        if (_ui.value.busy) return
        val normalised = PhoneVerifier.toE164(rawPhone)
        if (normalised == null) {
            _ui.update { it.copy(error = "That phone number doesn't look right. Enter a 10-digit mobile number.") }
            return
        }
        e164 = normalised
        _ui.update { it.copy(busy = true, error = null, phoneInFlight = normalised) }

        phone.start(normalised, activity, languageTag) { event ->
            when (event) {
                is PhoneVerifier.Started.AutoVerified -> {
                    idToken = event.idToken
                    _ui.update { it.copy(busy = false, stage = ResetStage.NewPassword) }
                }
                is PhoneVerifier.Started.CodeSent -> {
                    verificationId = event.verificationId
                    _ui.update { it.copy(busy = false, stage = ResetStage.Code) }
                }
                is PhoneVerifier.Started.Failed ->
                    _ui.update { it.copy(busy = false, error = describe(event.failure)) }
            }
        }
    }

    fun submitCode(code: String) {
        val id = verificationId ?: return
        if (_ui.value.busy) return
        _ui.update { it.copy(busy = true, error = null) }
        phone.submitCode(id, code) { token, failure ->
            if (token != null) {
                idToken = token
                _ui.update { it.copy(busy = false, stage = ResetStage.NewPassword) }
            } else {
                _ui.update { it.copy(busy = false, error = describe(failure ?: PhoneVerifier.Failure.WrongCode)) }
            }
        }
    }

    fun setNewPassword(newPassword: String) {
        val token = idToken ?: return
        if (_ui.value.busy) return
        _ui.update { it.copy(busy = true, error = null) }
        viewModelScope.launch {
            val result = auth.resetPassword(token, newPassword)
            _ui.update {
                it.copy(
                    busy = false,
                    error = result.exceptionOrNull()?.message,
                    stage = if (result.isSuccess) ResetStage.Done else it.stage,
                )
            }
        }
    }

    private fun describe(f: PhoneVerifier.Failure): String = when (f) {
        PhoneVerifier.Failure.NotConfigured -> "Phone verification isn't available in this build."
        PhoneVerifier.Failure.BadNumber -> "That phone number doesn't look right. Enter a 10-digit mobile number."
        PhoneVerifier.Failure.WrongCode -> "That code isn't right. Check the message and try again."
        PhoneVerifier.Failure.TooManyAttempts -> "Too many attempts for this number. Wait a while before trying again."
        is PhoneVerifier.Failure.Other -> f.message ?: "Couldn't verify that number. Please try again."
    }
}
