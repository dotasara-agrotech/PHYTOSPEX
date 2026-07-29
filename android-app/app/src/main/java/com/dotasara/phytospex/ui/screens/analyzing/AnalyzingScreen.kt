package com.dotasara.phytospex.ui.screens.analyzing

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.dotasara.phytospex.R
import com.dotasara.phytospex.ui.navigation.AppNavigator
import com.dotasara.phytospex.ui.navigation.Routes
import com.dotasara.phytospex.ui.theme.AppTheme
import kotlinx.coroutines.delay

/**
 * Fuses available inputs (spectrum ± photos ± context) through the SoilAnalyzer.
 * Phase 4/5 runs the real analyzer; here it pauses then advances to the result.
 */
@Composable
fun AnalyzingScreen(nav: AppNavigator) {
    LaunchedEffect(Unit) {
        delay(1600)
        nav.toResult(Routes.LATEST_RESULT)
    }

    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(AppTheme.dimens.lg),
        ) {
            CircularProgressIndicator(
                modifier = Modifier.size(48.dp),
                strokeWidth = 2.dp,
                color = MaterialTheme.colorScheme.primary,
            )
            Text(
                stringResource(R.string.analyzing_title),
                style = MaterialTheme.typography.titleLarge,
                color = MaterialTheme.colorScheme.onBackground,
            )
            Text(
                stringResource(R.string.analyzing_body),
                style = MaterialTheme.typography.bodyMedium,
                color = AppTheme.colors.textMuted,
                textAlign = TextAlign.Center,
            )
        }
    }
}
