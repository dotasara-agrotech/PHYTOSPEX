package com.dotasara.phytospex.ui.screens.splash

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.dotasara.phytospex.R
import com.dotasara.phytospex.presentation.SplashViewModel
import com.dotasara.phytospex.presentation.StartDestination
import com.dotasara.phytospex.ui.navigation.AppNavigator
import com.dotasara.phytospex.ui.theme.AppTheme
import kotlinx.coroutines.delay

/**
 * Branded entry screen. Resolves the saved session and routes to Home (signed
 * in) or Login (not), after a short minimum brand display.
 */
@Composable
fun SplashScreen(
    nav: AppNavigator,
    vm: SplashViewModel = hiltViewModel(),
) {
    val destination by vm.destination.collectAsStateWithLifecycle()

    LaunchedEffect(Unit) { vm.resolve() }
    LaunchedEffect(destination) {
        if (destination != null) {
            delay(700) // let the brand breathe
            when (destination) {
                StartDestination.Onboarding -> nav.toOnboardingReplacingSplash()
                StartDestination.Home -> nav.toHomeReplacing()
                StartDestination.Login -> nav.toLoginReplacingSplash()
                null -> Unit
            }
        }
    }

    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(AppTheme.dimens.md),
        ) {
            Icon(
                painter = painterResource(R.drawable.ic_launcher_foreground),
                contentDescription = null,
                tint = MaterialTheme.colorScheme.primary,
                modifier = Modifier.size(96.dp),
            )
            Text(
                text = stringResource(R.string.app_name),
                style = MaterialTheme.typography.displayMedium,
                color = MaterialTheme.colorScheme.onBackground,
            )
            Text(
                text = stringResource(R.string.app_tagline),
                style = MaterialTheme.typography.bodyLarge,
                color = AppTheme.colors.textMuted,
                textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(40.dp))
            Row(
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Image(
                    painter = painterResource(R.drawable.ic_dotasara_logo),
                    contentDescription = null,
                    modifier = Modifier.size(20.dp),
                )
                Text(
                    text = stringResource(R.string.brand_byline),
                    style = MaterialTheme.typography.labelSmall,
                    color = AppTheme.colors.textMuted,
                    modifier = Modifier.padding(start = AppTheme.dimens.sm),
                )
            }
        }
    }
}
