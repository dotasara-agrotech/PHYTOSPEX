package com.dotasara.phytospex.ui.screens.calibrate

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Circle
import androidx.compose.material.icons.rounded.DarkMode
import androidx.compose.material.icons.rounded.ErrorOutline
import androidx.compose.material.icons.rounded.Tune
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.dotasara.phytospex.R
import com.dotasara.phytospex.presentation.CalStep
import com.dotasara.phytospex.presentation.CalibrateViewModel
import com.dotasara.phytospex.ui.components.PhytoCard
import com.dotasara.phytospex.ui.components.PrimaryButton
import com.dotasara.phytospex.ui.components.ScreenScaffold
import com.dotasara.phytospex.ui.components.SecondaryButton
import com.dotasara.phytospex.ui.navigation.AppNavigator
import com.dotasara.phytospex.ui.theme.AppTheme

/** Guided white → dark calibration with live progress. */
@Composable
fun CalibrateScreen(
    nav: AppNavigator,
    vm: CalibrateViewModel = hiltViewModel(),
) {
    val ui by vm.ui.collectAsStateWithLifecycle()

    ScreenScaffold(
        title = stringResource(R.string.cal_title),
        onBack = nav::back,
        bottomBar = {
            when (ui.step) {
                CalStep.Intro -> PrimaryButton(stringResource(R.string.cal_run_white), onClick = vm::runWhite)
                CalStep.WhiteDone -> PrimaryButton(stringResource(R.string.cal_run_dark), onClick = vm::runDark)
                CalStep.Done -> PrimaryButton(stringResource(R.string.action_done), onClick = nav::back)
                CalStep.Error -> PrimaryButton(stringResource(R.string.action_try_again), onClick = vm::retry)
                else -> Unit // running: no button
            }
        },
    ) {
        Spacer(Modifier.height(AppTheme.dimens.xl))
        when (ui.step) {
            CalStep.Intro -> Guide(
                Icons.Rounded.Circle,
                stringResource(R.string.cal_white_title),
                stringResource(R.string.cal_white_body),
            )
            CalStep.RunningWhite -> Progress(stringResource(R.string.cal_measuring_white), ui.pct)
            CalStep.WhiteDone -> Guide(
                Icons.Rounded.DarkMode,
                stringResource(R.string.cal_dark_title),
                stringResource(R.string.cal_dark_body),
            )
            CalStep.RunningDark -> Progress(stringResource(R.string.cal_measuring_dark), ui.pct)
            CalStep.Done -> Guide(
                Icons.Rounded.CheckCircle,
                stringResource(R.string.cal_done_title),
                stringResource(R.string.cal_done_body),
                tint = AppTheme.colors.statusGood,
            )
            CalStep.Error -> Guide(
                Icons.Rounded.ErrorOutline,
                stringResource(R.string.cal_error_title),
                ui.error ?: stringResource(R.string.cal_error_default),
                tint = AppTheme.colors.statusBad,
            )
        }

        Spacer(Modifier.height(AppTheme.dimens.lg))
        StepDots(ui.step)
    }
}

@Composable
private fun Guide(icon: ImageVector, title: String, body: String, tint: androidx.compose.ui.graphics.Color = MaterialTheme.colorScheme.primary) {
    Column(
        Modifier.fillMaxWidth(),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(AppTheme.dimens.md),
    ) {
        Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(64.dp))
        Text(title, style = MaterialTheme.typography.headlineSmall, color = MaterialTheme.colorScheme.onBackground)
        PhytoCard {
            Text(body, style = MaterialTheme.typography.bodyLarge, color = AppTheme.colors.textMuted)
        }
    }
}

@Composable
private fun Progress(label: String, pct: Int) {
    Column(
        Modifier.fillMaxWidth(),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(AppTheme.dimens.lg),
    ) {
        Box(contentAlignment = Alignment.Center) {
            CircularProgressIndicator(
                progress = { if (pct > 0) pct / 100f else 0f },
                modifier = Modifier.size(96.dp),
                strokeWidth = 4.dp,
                color = MaterialTheme.colorScheme.primary,
            )
            Text("$pct%", style = MaterialTheme.typography.titleLarge, color = MaterialTheme.colorScheme.onBackground)
        }
        Text(label, style = MaterialTheme.typography.titleMedium, color = AppTheme.colors.textMuted, textAlign = TextAlign.Center)
    }
}

@Composable
private fun StepDots(step: CalStep) {
    val active = when (step) {
        CalStep.Intro, CalStep.RunningWhite -> 0
        CalStep.WhiteDone, CalStep.RunningDark -> 1
        else -> 2
    }
    Row(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.Center,
    ) {
        repeat(3) { i ->
            val on = i <= active
            Box(
                Modifier
                    .padding(horizontal = 4.dp)
                    .size(8.dp)
                    .clip(CircleShape)
                    .background(if (on) MaterialTheme.colorScheme.primary else AppTheme.colors.hairline),
            )
        }
    }
}
