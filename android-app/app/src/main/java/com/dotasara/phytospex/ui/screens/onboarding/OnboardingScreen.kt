package com.dotasara.phytospex.ui.screens.onboarding

import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.MenuBook
import androidx.compose.material.icons.rounded.Science
import androidx.compose.material.icons.rounded.Sensors
import androidx.compose.material.icons.rounded.Spa
import androidx.compose.material.icons.rounded.Terrain
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import com.dotasara.phytospex.R
import com.dotasara.phytospex.presentation.OnboardingViewModel
import com.dotasara.phytospex.presentation.StartDestination
import com.dotasara.phytospex.ui.components.PrimaryButton
import com.dotasara.phytospex.ui.navigation.AppNavigator
import com.dotasara.phytospex.ui.theme.AppTheme
import kotlinx.coroutines.launch

private data class OnbSlide(@StringRes val title: Int, @StringRes val body: Int, val icon: ImageVector)

private val slides = listOf(
    OnbSlide(R.string.onb_s1_title, R.string.onb_s1_body, Icons.Rounded.Spa),
    OnbSlide(R.string.onb_s2_title, R.string.onb_s2_body, Icons.Rounded.Sensors),
    OnbSlide(R.string.onb_s3_title, R.string.onb_s3_body, Icons.Rounded.Science),
    OnbSlide(R.string.onb_s4_title, R.string.onb_s4_body, Icons.Rounded.Terrain),
    OnbSlide(R.string.onb_s5_title, R.string.onb_s5_body, Icons.Rounded.MenuBook),
)

/** First-run walkthrough: what the device does + the connect → calibrate → scan → results path. */
@Composable
fun OnboardingScreen(
    nav: AppNavigator,
    vm: OnboardingViewModel = hiltViewModel(),
) {
    val pager = rememberPagerState(pageCount = { slides.size })
    val scope = rememberCoroutineScope()

    fun done() = vm.finish { dest ->
        when (dest) {
            StartDestination.Home -> nav.toHomeReplacingOnboarding()
            else -> nav.toLoginReplacingOnboarding()
        }
    }

    Column(
        Modifier
            .fillMaxSize()
            .padding(AppTheme.dimens.lg),
    ) {
        // Skip (hidden on the final slide, where the primary CTA finishes)
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
            if (pager.currentPage < slides.lastIndex) {
                TextButton(onClick = { done() }) {
                    Text(stringResource(R.string.onb_skip), color = AppTheme.colors.textMuted)
                }
            } else {
                Spacer(Modifier.height(AppTheme.dimens.xl))
            }
        }

        HorizontalPager(state = pager, modifier = Modifier.weight(1f)) { page ->
            SlidePage(slides[page])
        }

        // Page dots
        Row(
            Modifier.fillMaxWidth().padding(vertical = AppTheme.dimens.lg),
            horizontalArrangement = Arrangement.Center,
        ) {
            slides.indices.forEach { i ->
                val active = i == pager.currentPage
                Surface(
                    shape = CircleShape,
                    color = if (active) MaterialTheme.colorScheme.primary else AppTheme.colors.surfaceMuted,
                    modifier = Modifier.padding(horizontal = 4.dp).size(if (active) 10.dp else 8.dp),
                ) {}
            }
        }

        val last = pager.currentPage == slides.lastIndex
        PrimaryButton(
            text = stringResource(if (last) R.string.onb_get_started else R.string.onb_next),
            onClick = {
                if (last) done() else scope.launch { pager.animateScrollToPage(pager.currentPage + 1) }
            },
        )
    }
}

@Composable
private fun SlidePage(slide: OnbSlide) {
    Column(
        Modifier.fillMaxSize(),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Surface(
            shape = CircleShape,
            color = MaterialTheme.colorScheme.primary.copy(alpha = 0.12f),
            modifier = Modifier.size(120.dp),
        ) {
            Box(contentAlignment = Alignment.Center) {
                Icon(slide.icon, contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(56.dp))
            }
        }
        Spacer(Modifier.height(AppTheme.dimens.xl))
        Text(
            stringResource(slide.title),
            style = MaterialTheme.typography.headlineSmall,
            color = MaterialTheme.colorScheme.onBackground,
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(AppTheme.dimens.md))
        Text(
            stringResource(slide.body),
            style = MaterialTheme.typography.bodyLarge,
            color = AppTheme.colors.textMuted,
            textAlign = TextAlign.Center,
            modifier = Modifier.padding(horizontal = AppTheme.dimens.sm),
        )
    }
}
