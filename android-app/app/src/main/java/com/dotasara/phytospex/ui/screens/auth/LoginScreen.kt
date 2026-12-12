package com.dotasara.phytospex.ui.screens.auth

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Spa
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.dotasara.phytospex.R
import com.dotasara.phytospex.data.auth.PhoneVerifier
import com.dotasara.phytospex.presentation.AuthStage
import com.dotasara.phytospex.presentation.AuthViewModel
import com.dotasara.phytospex.ui.components.PrimaryButton
import com.dotasara.phytospex.ui.components.ScreenScaffold
import com.dotasara.phytospex.ui.components.ThinTextButton
import com.dotasara.phytospex.ui.navigation.AppNavigator
import com.dotasara.phytospex.ui.theme.AppTheme

private const val PRIVACY_SUMMARY =
    "Dotasara Agrotech processes your soil scans and account details to give you soil advice. " +
        "You stay in control: export or delete your data any time from Settings → Privacy & data. " +
        "Aggregate, anonymised soil data may help improve regional recommendations. We never sell your data."

/** Auth entry, co-branded for Dotasara Agrotech. Real login / create-account
 *  against the grower portal (AuthViewModel).
 *
 *  GUEST SIGN-IN IS GONE. It let somebody use the app without an account, which
 *  also meant without a verified phone — and a phone is now what identifies a
 *  grower, what support asks for, and the only thing password reset trusts. A
 *  guest had none of that, so their scans could not be recovered on a new
 *  handset and their account could not be returned to them if they lost it. */
@Composable
fun LoginScreen(
    nav: AppNavigator,
    vm: AuthViewModel = hiltViewModel(),
) {
    var signUp by rememberSaveable { mutableStateOf(false) }
    var name by rememberSaveable { mutableStateOf("") }
    var email by rememberSaveable { mutableStateOf("") }
    var phone by rememberSaveable { mutableStateOf("") }
    var password by rememberSaveable { mutableStateOf("") }
    var otp by rememberSaveable { mutableStateOf("") }
    var consent by rememberSaveable { mutableStateOf(false) }
    var showNotice by rememberSaveable { mutableStateOf(false) }
    val ui by vm.ui.collectAsStateWithLifecycle()
    val busy = ui.busy

    // A phone is required to sign up because it is what password reset trusts.
    // Checked here only for shape; PhoneVerifier.toE164 is the real judge and
    // refuses anything it cannot be certain of.
    // Signing up still needs a real email; signing in accepts either an email or
    // anything that normalises to a number, so the button is not dead for
    // somebody typing the thing they are most likely to remember.
    val identifierOk =
        if (signUp) email.contains("@")
        else email.contains("@") || PhoneVerifier.toE164(email) != null
    val valid = identifierOk && password.length >= 6 &&
        (!signUp || (name.isNotBlank() && consent && PhoneVerifier.toE164(phone) != null))

    // Firebase needs a real Activity for the reCAPTCHA fallback — see PhoneVerifier.
    // LocalActivity, not a cast from LocalContext: the context in a Compose
    // tree is not guaranteed to BE the Activity, and lint rejects the cast
    // (ContextCastToActivity) for that reason.
    val activity = LocalActivity.current
    // Google localises its SMS from this. A farmer reading the app in Hindi
    // should not get the one message in the flow that is only in English.
    val languageTag = LocalConfiguration.current.locales[0].language

    ScreenScaffold(contentAlignment = Alignment.CenterHorizontally) {
        Spacer(Modifier.height(24.dp))

        Row(verticalAlignment = Alignment.CenterVertically) {
            Image(painterResource(R.drawable.ic_dotasara_logo), null, Modifier.size(30.dp))
            Text(
                stringResource(R.string.brand_company),
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onBackground,
                modifier = Modifier.padding(start = AppTheme.dimens.sm),
            )
        }

        Spacer(Modifier.height(28.dp))
        Icon(Icons.Rounded.Spa, null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(48.dp))
        Spacer(Modifier.height(AppTheme.dimens.md))
        Text(
            if (signUp) "Create your account" else stringResource(R.string.login_title),
            style = MaterialTheme.typography.displayMedium,
            color = MaterialTheme.colorScheme.onBackground,
            textAlign = TextAlign.Center,
        )
        Text(
            stringResource(R.string.login_subtitle),
            style = MaterialTheme.typography.bodyMedium,
            color = AppTheme.colors.textMuted,
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(AppTheme.dimens.xl))

        // The code screen replaces the form rather than sitting on another
        // route, because the half-filled registration lives in this ViewModel
        // and a new destination would be given a different instance of it.
        if (ui.stage == AuthStage.Otp) {
            OtpStage(
                phone = ui.phoneInFlight.orEmpty(),
                code = otp,
                onCode = { otp = it.filter(Char::isDigit).take(6); vm.clearError() },
                busy = busy,
                error = ui.error,
                onSubmit = { vm.submitOtp(otp) { nav.toDeviceChoiceReplacingLogin() } },
                onResend = {
                    activity?.let { a -> vm.resendOtp(a, languageTag) { nav.toDeviceChoiceReplacingLogin() } }
                },
                onBack = { otp = ""; vm.backToCredentials() },
            )
            return@ScreenScaffold
        }

        if (signUp) {
            OutlinedTextField(
                value = name, onValueChange = { name = it },
                label = { Text("Your name") }, singleLine = true, enabled = !busy,
                shape = MaterialTheme.shapes.medium, modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(AppTheme.dimens.md))
        }
        OutlinedTextField(
            value = email, onValueChange = { email = it; vm.clearError() },
            // Signing in takes either; registering still asks for both
            // separately, because both are stored and they do different jobs.
            label = { Text(if (signUp) "Email" else "Email or mobile number") },
            singleLine = true, enabled = !busy,
            shape = MaterialTheme.shapes.medium,
            // Not KeyboardType.Email when signing in: that keyboard leads with
            // "@" and ".com" and buries the digits, on a screen where most
            // farmers will type a number.
            keyboardOptions = KeyboardOptions(
                keyboardType = if (signUp) KeyboardType.Email else KeyboardType.Text,
            ),
            modifier = Modifier.fillMaxWidth(),
        )
        if (signUp) {
            Spacer(Modifier.height(AppTheme.dimens.md))
            OutlinedTextField(
                value = phone, onValueChange = { phone = it; vm.clearError() },
                label = { Text("Mobile number") },
                // Said plainly before the SMS arrives, not after: an unexplained
                // code is how a farmer decides an app is suspicious.
                supportingText = { Text("We'll text you a code to confirm it.") },
                singleLine = true, enabled = !busy,
                shape = MaterialTheme.shapes.medium,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
                modifier = Modifier.fillMaxWidth(),
            )
        }
        Spacer(Modifier.height(AppTheme.dimens.md))
        OutlinedTextField(
            value = password, onValueChange = { password = it; vm.clearError() },
            label = { Text("Password") }, singleLine = true, enabled = !busy,
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
            shape = MaterialTheme.shapes.medium, modifier = Modifier.fillMaxWidth(),
        )

        if (signUp) {
            Spacer(Modifier.height(AppTheme.dimens.sm))
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                Checkbox(checked = consent, onCheckedChange = { consent = it }, enabled = !busy)
                Text(
                    "I agree to how my soil data is used (you can export or delete it any time).",
                    style = MaterialTheme.typography.bodyMedium,
                    color = AppTheme.colors.textMuted,
                    modifier = Modifier.weight(1f),
                )
            }
            ThinTextButton(text = "View privacy notice", onClick = { showNotice = true })
        }

        if (showNotice) {
            AlertDialog(
                onDismissRequest = { showNotice = false },
                confirmButton = { TextButton(onClick = { showNotice = false }) { Text("Close") } },
                title = { Text("Privacy notice") },
                text = { Text(PRIVACY_SUMMARY) },
            )
        }

        if (ui.error != null) {
            Spacer(Modifier.height(AppTheme.dimens.sm))
            Text(
                ui.error!!,
                style = MaterialTheme.typography.bodyMedium,
                color = AppTheme.colors.statusBad,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth(),
            )
        }

        Spacer(Modifier.height(AppTheme.dimens.lg))
        PrimaryButton(
            text = if (signUp) "Create account" else stringResource(R.string.login_button),
            loading = busy,
            enabled = valid,
            onClick = {
                // Both sign-in paths land on the device chooser, not Home.
                if (signUp) {
                    activity?.let {
                        vm.startSignUp(name, email, phone, password, consent, it, languageTag) {
                            nav.toDeviceChoiceReplacingLogin()
                        }
                    }
                } else {
                    vm.login(email, password) { nav.toDeviceChoiceReplacingLogin() }
                }
            },
        )

        Spacer(Modifier.height(AppTheme.dimens.sm))
        ThinTextButton(
            text = if (signUp) "Have an account? Log in" else "New here? Create an account",
            onClick = { signUp = !signUp; vm.clearError() },
        )
        if (!signUp) {
            ThinTextButton(text = "Forgot password?", onClick = nav::toForgotPassword)
        }

        Spacer(Modifier.height(AppTheme.dimens.xl))
        Text(
            stringResource(R.string.brand_products),
            style = MaterialTheme.typography.labelSmall,
            color = AppTheme.colors.textMuted,
        )
    }
}

/**
 * The six-digit code screen.
 *
 * It can be skipped entirely: on many Indian handsets Google Play services read
 * the SMS themselves and verification completes without anyone typing, which is
 * why the ViewModel can finish sign-up from the auto-verify callback and this
 * composable may never be shown.
 *
 * The number is echoed back because the commonest failure is not a wrong code —
 * it is a wrong digit in the number, and the only moment that is cheap to notice
 * is while waiting for a message that will never arrive.
 */
@Composable
private fun OtpStage(
    phone: String,
    code: String,
    onCode: (String) -> Unit,
    busy: Boolean,
    error: String?,
    onSubmit: () -> Unit,
    onResend: () -> Unit,
    onBack: () -> Unit,
) {
    Text(
        "Enter the code",
        style = MaterialTheme.typography.displayMedium,
        color = MaterialTheme.colorScheme.onBackground,
        textAlign = TextAlign.Center,
    )
    Spacer(Modifier.height(AppTheme.dimens.sm))
    Text(
        "We sent a 6-digit code to $phone.",
        style = MaterialTheme.typography.bodyMedium,
        color = AppTheme.colors.textMuted,
        textAlign = TextAlign.Center,
    )

    Spacer(Modifier.height(AppTheme.dimens.xl))
    OutlinedTextField(
        value = code,
        onValueChange = onCode,
        label = { Text("6-digit code") },
        singleLine = true,
        enabled = !busy,
        shape = MaterialTheme.shapes.medium,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
        modifier = Modifier.fillMaxWidth(),
    )

    if (error != null) {
        Spacer(Modifier.height(AppTheme.dimens.sm))
        Text(
            error,
            style = MaterialTheme.typography.bodyMedium,
            color = AppTheme.colors.statusBad,
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth(),
        )
    }

    Spacer(Modifier.height(AppTheme.dimens.lg))
    PrimaryButton(
        text = "Verify and create account",
        loading = busy,
        enabled = code.length == 6,
        onClick = onSubmit,
    )
    Spacer(Modifier.height(AppTheme.dimens.sm))
    ThinTextButton(text = "Send the code again", onClick = onResend)
    // Back, not just resend: a mistyped number cannot be fixed by another SMS to
    // the same wrong handset, and that is the likeliest reason to be stuck here.
    ThinTextButton(text = "Change the number", onClick = onBack)
}
