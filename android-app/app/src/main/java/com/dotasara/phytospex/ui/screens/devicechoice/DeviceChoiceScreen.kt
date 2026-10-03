package com.dotasara.phytospex.ui.screens.devicechoice

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import com.dotasara.phytospex.R
import com.dotasara.phytospex.presentation.DeviceChoiceViewModel
import com.dotasara.phytospex.ui.components.PhytoCard
import com.dotasara.phytospex.ui.components.ScreenScaffold
import com.dotasara.phytospex.ui.navigation.AppNavigator
import com.dotasara.phytospex.ui.theme.AppTheme

/**
 * "Which instrument are you using?", shown once the user is signed in.
 *
 * WHY THIS EXISTS, GIVEN ONE ANSWER WORKS. Choosing PHYTOSPEX goes straight to
 * Home, so this is a question with one real answer today — which is exactly the
 * kind of screen worth justifying. The company now sells two instruments and
 * this app is the companion for one of them. A farmer holding an ENTOVE has no
 * other way to discover that: they would look for a pairing flow that does not
 * exist, find the WiFi picker offering nothing, and conclude the device is
 * broken. One screen turns that into a sentence.
 *
 * It is deliberately NOT remembered. A returning user with a live session is
 * routed splash -> home and never sees it, so it costs a tap only on the
 * sign-in that already cost several. Persisting a choice that changes nothing
 * would be state to migrate later for no behaviour today.
 */
@Composable
fun DeviceChoiceScreen(
    nav: AppNavigator,
    vm: DeviceChoiceViewModel = hiltViewModel(),
) {
    val dimens = AppTheme.dimens

    ScreenScaffold(title = null) {
        Spacer(Modifier.height(dimens.sm))
        Row(verticalAlignment = Alignment.CenterVertically) {
            Image(painterResource(R.drawable.ic_dotasara_logo), null, Modifier.size(30.dp))
            Spacer(Modifier.width(dimens.sm))
            Text(
                stringResource(R.string.brand_company),
                style = MaterialTheme.typography.labelLarge,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }

        Spacer(Modifier.height(dimens.xl))
        Text(stringResource(R.string.device_choice_title), style = MaterialTheme.typography.headlineMedium)
        Spacer(Modifier.height(dimens.sm))
        Text(
            stringResource(R.string.device_choice_body),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )

        Spacer(Modifier.height(dimens.xl))
        DeviceCard(
            name = "PHYTOSPEX",
            tagline = stringResource(R.string.device_choice_phytospex_tagline),
            photo = R.drawable.device_phytospex,
            photoDescription = stringResource(R.string.device_choice_cd_phytospex),
            badge = null,
            // First run goes through the walkthrough, which is written for this
            // instrument and now only reaches the people who said they own it.
            onClick = {
                vm.onPhytospexChosen(
                    toOnboarding = nav::toOnboardingReplacingDeviceChoice,
                    toHome = nav::toHomeReplacingDeviceChoice,
                )
            },
        )

        Spacer(Modifier.height(dimens.cardGap))
        DeviceCard(
            name = "ENTOVE",
            tagline = stringResource(R.string.device_choice_entove_tagline),
            photo = R.drawable.device_entove,
            photoDescription = stringResource(R.string.device_choice_cd_entove),
            badge = stringResource(R.string.device_choice_soon_badge),
            onClick = nav::toEntoveSoon,
        )

        Spacer(Modifier.height(dimens.xl))
    }
}

/**
 * Both cards are tappable, including the one that cannot be used yet. Greying
 * ENTOVE out would leave a farmer tapping a dead rectangle with no explanation;
 * the badge says it is not ready and the tap says why.
 */
@Composable
private fun DeviceCard(
    name: String,
    tagline: String,
    photo: Int,
    photoDescription: String,
    badge: String?,
    onClick: () -> Unit,
) {
    val dimens = AppTheme.dimens
    PhytoCard(onClick = onClick) {
        Column {
            Image(
                painter = painterResource(photo),
                contentDescription = photoDescription,
                modifier = Modifier
                    .fillMaxWidth()
                    // The two photographs are a 4:3 studio shot and a 16:9 field
                    // shot. Cropping both to one ratio is what stops the pair
                    // reading as a mistake — same decision the website's cards make.
                    .aspectRatio(16f / 10f)
                    .clip(RoundedCornerShape(dimens.md)),
                contentScale = ContentScale.Crop,
            )
            Spacer(Modifier.height(dimens.md))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(name, style = MaterialTheme.typography.titleMedium)
                if (badge != null) {
                    Spacer(Modifier.width(dimens.sm))
                    SoonBadge(badge)
                }
            }
            Spacer(Modifier.height(dimens.xs))
            Text(
                tagline,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
private fun SoonBadge(text: String) {
    val dimens = AppTheme.dimens
    Surface(
        shape = RoundedCornerShape(50),
        color = MaterialTheme.colorScheme.surfaceVariant,
        contentColor = MaterialTheme.colorScheme.onSurfaceVariant,
    ) {
        Text(
            text,
            style = MaterialTheme.typography.labelSmall,
            modifier = Modifier.padding(horizontal = dimens.sm, vertical = dimens.xs),
        )
    }
}
