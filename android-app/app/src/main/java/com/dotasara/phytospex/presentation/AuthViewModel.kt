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

/** Which part of sign-up the user is looking at. */
enum class AuthStage { Credentials, Otp }

data class AuthUiState(
    val busy: Boolean = false,
    val error: String? = null,
    val stage: AuthStage = AuthStage.Credentials,
    /** Shown on the OTP screen so the user can see what they typed was right. */
    val phoneInFlight: String? = null,
    /** False when the build has no google-services.json — see PhoneVerifier. */
    val phoneAvailable: Boolean = true,
)

/**
 * Register and sign in against the grower portal.
 *
 * Registration is two steps now and the order matters: the phone is proven
 * BEFORE the account exists. Creating the account first and verifying after
 * would leave unverified accounts behind every time somebody closed the app on
 * the code screen — and those accounts would hold an email and a password while
 * being unable to use password reset, which is the one thing the phone is for.
 */
@HiltViewModel
class AuthViewModel @Inject constructor(
    private val auth: AuthRepository,
    private val phone: PhoneVerifier,
) : ViewModel() {

    private val _ui = MutableStateFlow(AuthUiState(phoneAvailable = phone.isConfigured))
    val ui: StateFlow<AuthUiState> = _ui.asStateFlow()

    /** Everything typed on the form, held until the phone is proven. */
    private var pending: Pending? = null
    private var verificationId: String? = null

    private data class Pending(
        val name: String,
        val email: String,
        val password: String,
        val consent: Boolean,
        val e164: String,
    )

    fun clearError() = _ui.update { it.copy(error = null) }

    /** Back out of the code screen without losing what was typed on the form. */
    fun backToCredentials() {
        verificationId = null
        _ui.update { it.copy(stage = AuthStage.Credentials, error = null, phoneInFlight = null) }
    }

    fun login(email: String, password: String, onDone: () -> Unit) =
        run(onDone) { auth.login(email, password) }

    /**
     * Step one of sign-up: ask Google to text a code.
     *
     * Nothing is sent to our portal here. If the user abandons the flow, no
     * account was created and nothing needs cleaning up.
     */
    fun startSignUp(
        name: String,
        email: String,
        rawPhone: String,
        password: String,
        consent: Boolean,
        activity: Activity,
        languageTag: String,
        onVerified: () -> Unit,
    ) {
        if (_ui.value.busy) return
        val e164 = PhoneVerifier.toE164(rawPhone)
        if (e164 == null) {
            _ui.update { it.copy(error = "That phone number doesn't look right. Enter a 10-digit mobile number.") }
            return
        }
        pending = Pending(name, email, password, consent, e164)
        _ui.update { it.copy(busy = true, error = null, phoneInFlight = e164) }

        phone.start(e164, activity, languageTag) { event ->
            when (event) {
                // Play services read the SMS itself. No code screen at all —
                // common on Indian handsets, and the reason this path exists.
                is PhoneVerifier.Started.AutoVerified -> finishSignUp(event.idToken, onVerified)
                is PhoneVerifier.Started.CodeSent -> {
                    verificationId = event.verificationId
                    _ui.update { it.copy(busy = false, stage = AuthStage.Otp) }
                }
                is PhoneVerifier.Started.Failed ->
                    _ui.update { it.copy(busy = false, error = message(event.failure)) }
            }
        }
    }

    /** Step two: the typed code, then the account. */
    fun submitOtp(code: String, onVerified: () -> Unit) {
        val id = verificationId ?: return
        if (_ui.value.busy) return
        _ui.update { it.copy(busy = true, error = null) }
        phone.submitCode(id, code) { token, failure ->
            if (token != null) finishSignUp(token, onVerified)
            else _ui.update { it.copy(busy = false, error = message(failure ?: PhoneVerifier.Failure.WrongCode)) }
        }
    }

    fun resendOtp(activity: Activity, languageTag: String, onVerified: () -> Unit) {
        val p = pending ?: return
        if (_ui.value.busy) return
        _ui.update { it.copy(busy = true, error = null) }
        phone.start(p.e164, activity, languageTag) { event ->
            when (event) {
                is PhoneVerifier.Started.AutoVerified -> finishSignUp(event.idToken, onVerified)
                is PhoneVerifier.Started.CodeSent -> {
                    verificationId = event.verificationId
                    _ui.update { it.copy(busy = false, error = null) }
                }
                is PhoneVerifier.Started.Failed ->
                    _ui.update { it.copy(busy = false, error = message(event.failure)) }
            }
        }
    }

    private fun finishSignUp(idToken: String, onDone: () -> Unit) {
        val p = pending ?: return
        viewModelScope.launch {
            val result = auth.register(p.name, p.email, p.password, p.consent, idToken)
            _ui.update { it.copy(busy = false, error = result.exceptionOrNull()?.message) }
            if (result.isSuccess) {
                pending = null
                verificationId = null
                onDone()
            }
            // On failure the user stays on the code screen with the portal's own
            // message — "an account already uses this phone number" is the common
            // one, and it is actionable where a generic failure is not.
        }
    }

    private fun message(f: PhoneVerifier.Failure): String = when (f) {
        PhoneVerifier.Failure.NotConfigured ->
            "Phone verification isn't available in this build."
        PhoneVerifier.Failure.BadNumber ->
            "That phone number doesn't look right. Enter a 10-digit mobile number."
        PhoneVerifier.Failure.WrongCode ->
            "That code isn't right. Check the message and try again."
        PhoneVerifier.Failure.TooManyAttempts ->
            "Too many attempts for this number. Wait a while before trying again."
        is PhoneVerifier.Failure.Other ->
            f.message ?: "Couldn't verify that number. Please try again."
    }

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
