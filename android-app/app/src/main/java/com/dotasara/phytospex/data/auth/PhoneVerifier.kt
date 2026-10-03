package com.dotasara.phytospex.data.auth

import android.app.Activity
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseException
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.FirebaseAuthInvalidCredentialsException
import com.google.firebase.auth.FirebaseAuthMissingActivityForRecaptchaException
import com.google.firebase.auth.FirebaseTooManyRequestsException
import com.google.firebase.auth.PhoneAuthCredential
import com.google.firebase.auth.PhoneAuthOptions
import com.google.firebase.auth.PhoneAuthProvider
import dagger.hilt.android.qualifiers.ApplicationContext
import android.content.Context
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Proves a grower holds a phone number, and hands back something the portal will
 * believe.
 *
 * Google sends the SMS. That is the whole reason Firebase is here: delivering
 * transactional SMS in India needs DLT registration with the operators, and
 * Google already has it. What comes back is a signed ID token, which
 * portal/firebase-auth.js verifies against Google's public keys — the app's word
 * for a phone number is never taken on trust.
 *
 * THE TOKEN IS THE PRODUCT, NOT THE FIREBASE SESSION. Signing in to Firebase is
 * a step on the way, not an identity the app keeps: the account that matters is
 * the portal's, and two session concepts would eventually disagree about who is
 * signed in. [verify] signs out of Firebase as soon as it has the token.
 */
@Singleton
class PhoneVerifier @Inject constructor(
    @ApplicationContext private val context: Context,
) {
    /** What went wrong, in terms a farmer can act on. */
    sealed interface Failure {
        /** No google-services.json in this build — see app/build.gradle.kts. */
        data object NotConfigured : Failure
        data object BadNumber : Failure
        data object WrongCode : Failure
        /** Firebase's per-number and per-project SMS ceilings. */
        data object TooManyAttempts : Failure
        data class Other(val message: String?) : Failure
    }

    sealed interface Started {
        /**
         * Google Play services read the SMS itself, or recognised the SIM, and
         * there is no code to type. Common on Indian handsets and the reason the
         * OTP screen must be able to complete without input.
         */
        data class AutoVerified(val idToken: String) : Started
        data class CodeSent(val verificationId: String, val resend: PhoneAuthProvider.ForceResendingToken) : Started
        data class Failed(val failure: Failure) : Started
    }

    /**
     * True when this build can verify at all. The app asks before offering the
     * flow, so a build without google-services.json says so on the form instead
     * of failing at the moment the farmer taps Send.
     */
    val isConfigured: Boolean
        get() = runCatching { FirebaseApp.getInstance(); true }.getOrDefault(false)

    private val auth: FirebaseAuth get() = FirebaseAuth.getInstance()

    /**
     * Request an SMS for [e164] — a number in +91XXXXXXXXXX form.
     *
     * [activity] is required, not optional. Without it Firebase cannot run the
     * reCAPTCHA fallback and throws FirebaseAuthMissingActivityForRecaptcha on
     * exactly the devices that need it most: handsets without Play services,
     * which are not rare in this market.
     */
    fun start(
        e164: String,
        activity: Activity,
        languageTag: String,
        onEvent: (Started) -> Unit,
    ) {
        if (!isConfigured) {
            onEvent(Started.Failed(Failure.NotConfigured))
            return
        }
        // Localises Google's SMS. A farmer reading the app in Hindi should not
        // get the one message in the flow that is only in English.
        auth.setLanguageCode(languageTag)

        val callbacks = object : PhoneAuthProvider.OnVerificationStateChangedCallbacks() {
            override fun onVerificationCompleted(credential: PhoneAuthCredential) {
                exchange(credential) { token ->
                    onEvent(token?.let { Started.AutoVerified(it) } ?: Started.Failed(Failure.Other(null)))
                }
            }

            override fun onVerificationFailed(e: FirebaseException) = onEvent(Started.Failed(classify(e)))

            override fun onCodeSent(verificationId: String, token: PhoneAuthProvider.ForceResendingToken) {
                onEvent(Started.CodeSent(verificationId, token))
            }
        }

        val options = PhoneAuthOptions.newBuilder(auth)
            .setPhoneNumber(e164)
            .setTimeout(60L, TimeUnit.SECONDS)
            .setActivity(activity)
            .setCallbacks(callbacks)
            .build()
        PhoneAuthProvider.verifyPhoneNumber(options)
    }

    /** Typed code -> ID token, or null with [onFailure] told why. */
    fun submitCode(
        verificationId: String,
        code: String,
        onResult: (String?, Failure?) -> Unit,
    ) {
        if (!isConfigured) return onResult(null, Failure.NotConfigured)
        val credential = runCatching { PhoneAuthProvider.getCredential(verificationId, code) }
            .getOrElse { return onResult(null, Failure.WrongCode) }
        exchange(credential) { token ->
            if (token != null) onResult(token, null) else onResult(null, Failure.WrongCode)
        }
    }

    /**
     * Credential -> ID token, then straight back out of Firebase.
     *
     * The sign-out is the point. Firebase has done its job the moment the token
     * exists; leaving a second signed-in identity on the device invites the two
     * to disagree later about who the user is, and the portal's session is the
     * one that decides.
     */
    private fun exchange(credential: PhoneAuthCredential, onToken: (String?) -> Unit) {
        auth.signInWithCredential(credential)
            .addOnSuccessListener { result ->
                result.user?.getIdToken(false)
                    ?.addOnSuccessListener { r ->
                        auth.signOut()
                        onToken(r.token)
                    }
                    ?.addOnFailureListener {
                        auth.signOut()
                        onToken(null)
                    } ?: run { auth.signOut(); onToken(null) }
            }
            .addOnFailureListener {
                auth.signOut()
                onToken(null)
            }
    }

    private fun classify(e: FirebaseException): Failure = when (e) {
        is FirebaseAuthInvalidCredentialsException -> Failure.BadNumber
        is FirebaseTooManyRequestsException -> Failure.TooManyAttempts
        is FirebaseAuthMissingActivityForRecaptchaException -> Failure.Other(e.message)
        else -> Failure.Other(e.message)
    }

    companion object {
        /**
         * Accept what an Indian farmer types and produce what Firebase needs.
         *
         * People type 98765 43210, or 098765..., or +91 98765 43210. Firebase
         * wants E.164 and the portal stores exactly what Firebase returns, so a
         * number normalised two different ways would create two accounts for one
         * person. Normalising in one place is what stops that.
         *
         * Returns null when it cannot be sure, rather than guessing — a wrong
         * country code sends the OTP to a stranger.
         */
        fun toE164(input: String, defaultCountry: String = "+91"): String? {
            val digits = input.filter { it.isDigit() || it == '+' }
            return when {
                digits.startsWith("+") && digits.length in 11..16 -> digits
                digits.length == 10 && digits.first() in '6'..'9' -> "$defaultCountry$digits"
                // A leading 0 is the Indian trunk prefix, not part of the number.
                digits.length == 11 && digits.startsWith("0") -> "$defaultCountry${digits.drop(1)}"
                digits.length == 12 && digits.startsWith("91") -> "+$digits"
                else -> null
            }
        }
    }
}
