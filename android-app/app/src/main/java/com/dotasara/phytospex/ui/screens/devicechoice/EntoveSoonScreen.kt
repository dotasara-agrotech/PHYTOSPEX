package com.dotasara.phytospex.ui.screens.devicechoice

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import com.dotasara.phytospex.R
import com.dotasara.phytospex.ui.components.PhytoCard
import com.dotasara.phytospex.ui.components.PrimaryButton
import com.dotasara.phytospex.ui.components.ScreenScaffold
import com.dotasara.phytospex.ui.navigation.AppNavigator
import com.dotasara.phytospex.ui.theme.AppTheme

/**
 * What a farmer holding an ENTOVE sees instead of a pairing flow that does not
 * exist yet.
 *
 * It says what the device does, that it is not pairable yet and why, and offers
 * the one thing that does work. The status sentence matches the website's
 * wording on purpose: field validation, certification in progress, pilots open.
 * Somebody who reads both should not find two different stories.
 *
 * Back returns to the chooser rather than leaving the app — the chooser is
 * deliberately left on the stack under this.
 */
@Composable
fun EntoveSoonScreen(nav: AppNavigator) {
    val dimens = AppTheme.dimens

    ScreenScaffold(title = "ENTOVE", onBack = nav::back) {
        Spacer(Modifier.height(dimens.sm))
        Image(
            painter = painterResource(R.drawable.device_entove),
            contentDescription = stringResource(R.string.device_choice_cd_entove),
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(16f / 10f)
                .clip(RoundedCornerShape(dimens.md)),
            contentScale = ContentScale.Crop,
        )

        Spacer(Modifier.height(dimens.xl))
        Text(stringResource(R.string.entove_soon_title), style = MaterialTheme.typography.headlineSmall)
        Spacer(Modifier.height(dimens.md))
        Text(stringResource(R.string.entove_soon_body), style = MaterialTheme.typography.bodyMedium)

        Spacer(Modifier.height(dimens.lg))
        PhytoCard {
            Column {
                Text(
                    stringResource(R.string.entove_soon_status),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Spacer(Modifier.height(dimens.sm))
                Text(
                    stringResource(R.string.entove_soon_pilot),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }

        Spacer(Modifier.height(dimens.xl))
        PrimaryButton(
            text = stringResource(R.string.entove_soon_use_phytospex),
            onClick = nav::toHomeReplacingDeviceChoice,
        )
        Spacer(Modifier.height(dimens.xl))
    }
}
