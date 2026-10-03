package com.dotasara.phytospex.ui.screens.auth

import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.dotasara.phytospex.presentation.ForgotPasswordViewModel
import com.dotasara.phytospex.presentation.ResetStage
import com.dotasara.phytospex.ui.components.PrimaryButton
import com.dotasara.phytospex.ui.components.ScreenScaffold
import com.dotasara.phytospex.ui.components.ThinTextButton
import com.dotasara.phytospex.ui.navigation.AppNavigator
import com.dotasara.phytospex.ui.theme.AppTheme

/**
 * Forgot password: prove the phone, then set a new one.
 *
 * Four states in one screen rather than four destinations, because the proof
 * token lives in the ViewModel and a new destination would be handed a different
 * instance of it — the same reason the sign-up code screen stays inside
 * LoginScreen.
 */
@Composable
fun ForgotPasswordScreen(
    nav: AppNavigator,
    vm: ForgotPasswordViewModel = hiltViewModel(),
) {
    val ui by vm.ui.collectAsStateWithLifecycle()
    var phone by rememberSaveable { mutableStateOf("") }
    var code by rememberSaveable { mutableStateOf("") }
    var password by rememberSaveable { mutableStateOf("") }

    // LocalActivity, not a cast from LocalContext: the context in a Compose
    // tree is not guaranteed to BE the Activity, and lint rejects the cast
    // (ContextCastToActivity) for that reason.
    val activity = LocalActivity.current
    val languageTag = LocalConfiguration.current.locales[0].language

    ScreenScaffold(contentAlignment = Alignment.CenterHorizontally) {
        Spacer(Modifier.height(AppTheme.dimens.xl))
        Text(
            when (ui.stage) {
                ResetStage.Phone -> "Reset your password"
                ResetStage.Code -> "Enter the code"
                ResetStage.NewPassword -> "Choose a new password"
                ResetStage.Done -> "Password changed"
            },
            style = MaterialTheme.typography.displayMedium,
            color = MaterialTheme.colorScheme.onBackground,
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(AppTheme.dimens.sm))
        Text(
            when (ui.stage) {
                ResetStage.Phone -> "Enter the mobile number on your account. We'll text you a code."
                ResetStage.Code -> "We sent a 6-digit code to ${ui.phoneInFlight.orEmpty()}."
                ResetStage.NewPassword -> "Your number is confirmed. Pick a password you'll remember."
                // Says "if" on purpose. The server answers the same whether or
                // not the number has an account, so that an anonymous caller
                // cannot use this screen to find out who is a customer. Claiming
                // success outright here would leak exactly what the server
                // refused to say.
                ResetStage.Done -> "If that number has an account, its password has been changed. Sign in with the new one."
            },
            style = MaterialTheme.typography.bodyMedium,
            color = AppTheme.colors.textMuted,
            textAlign = TextAlign.Center,
        )

        Spacer(Modifier.height(AppTheme.dimens.xl))

        when (ui.stage) {
            ResetStage.Phone -> OutlinedTextField(
                value = phone,
                onValueChange = { phone = it; vm.clearError() },
                label = { Text("Mobile number") },
                singleLine = true, enabled = !ui.busy,
                shape = MaterialTheme.shapes.medium,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
                modifier = Modifier.fillMaxWidth(),
            )

            ResetStage.Code -> OutlinedTextField(
                value = code,
                onValueChange = { code = it.filter(Char::isDigit).take(6); vm.clearError() },
                label = { Text("6-digit code") },
                singleLine = true, enabled = !ui.busy,
                shape = MaterialTheme.shapes.medium,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                modifier = Modifier.fillMaxWidth(),
            )

            ResetStage.NewPassword -> OutlinedTextField(
                value = password,
                onValueChange = { password = it; vm.clearError() },
                label = { Text("New password") },
                singleLine = true, enabled = !ui.busy,
                visualTransformation = PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                shape = MaterialTheme.shapes.medium,
                modifier = Modifier.fillMaxWidth(),
            )

            ResetStage.Done -> Unit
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
            text = when (ui.stage) {
                ResetStage.Phone -> "Send code"
                ResetStage.Code -> "Verify"
                ResetStage.NewPassword -> "Set password"
                ResetStage.Done -> "Back to sign in"
            },
            loading = ui.busy,
            enabled = when (ui.stage) {
                ResetStage.Phone -> phone.isNotBlank()
                ResetStage.Code -> code.length == 6
                ResetStage.NewPassword -> password.length >= 6
                ResetStage.Done -> true
            },
            onClick = {
                when (ui.stage) {
                    ResetStage.Phone -> activity?.let { vm.start(phone, it, languageTag) }
                    ResetStage.Code -> vm.submitCode(code)
                    ResetStage.NewPassword -> vm.setNewPassword(password)
                    ResetStage.Done -> nav.toLogin()
                }
            },
        )

        if (ui.stage != ResetStage.Done) {
            Spacer(Modifier.height(AppTheme.dimens.sm))
            ThinTextButton(
                // One control that always means "undo the last step", rather
                // than a different escape on each stage.
                text = if (ui.stage == ResetStage.Phone) "Back to sign in" else "Start again",
                onClick = { if (ui.stage == ResetStage.Phone) nav.back() else { code = ""; vm.backToPhone() } },
            )
        }
    }
}
