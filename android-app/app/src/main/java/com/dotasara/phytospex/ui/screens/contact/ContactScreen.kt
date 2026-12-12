package com.dotasara.phytospex.ui.screens.contact

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.Toast
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Call
import androidx.compose.material.icons.rounded.Email
import androidx.compose.material.icons.rounded.Language
import androidx.compose.material.icons.rounded.Place
import androidx.compose.material.icons.rounded.Schedule
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.dotasara.phytospex.R
import com.dotasara.phytospex.ui.components.PhytoCard
import com.dotasara.phytospex.ui.components.ScreenScaffold
import com.dotasara.phytospex.ui.components.SectionHeader
import com.dotasara.phytospex.ui.components.ThinDivider
import com.dotasara.phytospex.ui.navigation.AppNavigator
import com.dotasara.phytospex.ui.theme.AppTheme

/**
 * Contact us — Dotasara Agrotech support. Rows open the phone's own email /
 * dialer / browser (the user chooses to send or call). Details live in
 * strings.xml — replace the placeholders with real ones.
 */
@Composable
fun ContactScreen(nav: AppNavigator) {
    val context = LocalContext.current
    val email = stringResource(R.string.contact_email)
    val phone = stringResource(R.string.contact_phone)
    val website = stringResource(R.string.contact_website)
    val address = stringResource(R.string.contact_address)
    val hours = stringResource(R.string.contact_hours)

    ScreenScaffold(title = "Contact us", onBack = nav::back) {
        Spacer(Modifier.height(AppTheme.dimens.sm))
        BrandHeader()

        SectionHeader("Reach us")
        PhytoCard {
            Column {
                ContactRow(Icons.Rounded.Email, "Email", email) {
                    context.launch(Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:$email")))
                }
                ThinDivider()
                // The phone row appears only if there IS a phone. It used to
                // render "+91 00000 00000" — a tappable number that dials
                // nothing, which is worse than no row at all. Put a real number
                // in contact_phone and this comes back with no code change.
                if (phone.isNotBlank()) {
                    ContactRow(Icons.Rounded.Call, "Phone", phone) {
                        context.launch(Intent(Intent.ACTION_DIAL, Uri.parse("tel:${phone.filter { it.isDigit() || it == '+' }}")))
                    }
                    ThinDivider()
                }
                ContactRow(Icons.Rounded.Language, "Website", website) {
                    context.launch(Intent(Intent.ACTION_VIEW, Uri.parse(website)))
                }
            }
        }

        SectionHeader("Details")
        PhytoCard {
            Column {
                ContactRow(Icons.Rounded.Place, "Address", address, onClick = null)
                ThinDivider()
                ContactRow(Icons.Rounded.Schedule, "Support hours", hours, onClick = null)
            }
        }

        Spacer(Modifier.height(AppTheme.dimens.lg))
        Text(
            text = stringResource(R.string.brand_copyright),
            style = MaterialTheme.typography.labelSmall,
            color = AppTheme.colors.textMuted,
            modifier = Modifier.fillMaxWidth(),
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(AppTheme.dimens.xl))
    }
}

@Composable
private fun BrandHeader() {
    Column(
        Modifier.fillMaxWidth(),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Image(
            painter = painterResource(R.drawable.ic_dotasara_logo),
            contentDescription = null,
            modifier = Modifier.size(64.dp),
        )
        Spacer(Modifier.height(AppTheme.dimens.sm))
        Text(
            text = stringResource(R.string.brand_company),
            style = MaterialTheme.typography.headlineSmall,
            color = MaterialTheme.colorScheme.onBackground,
        )
        Text(
            text = "Makers of PHYTOSPEX and ENTOVE",
            style = MaterialTheme.typography.bodyMedium,
            color = AppTheme.colors.textMuted,
        )
    }
}

@Composable
private fun ContactRow(
    icon: ImageVector,
    label: String,
    value: String,
    onClick: (() -> Unit)?,
) {
    val base = Modifier
        .fillMaxWidth()
        .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
        .padding(vertical = AppTheme.dimens.sm)
    Row(
        modifier = base,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Surface(
            shape = CircleShape,
            color = MaterialTheme.colorScheme.primary.copy(alpha = 0.14f),
            modifier = Modifier.size(38.dp),
        ) {
            androidx.compose.foundation.layout.Box(contentAlignment = Alignment.Center) {
                Icon(icon, contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(20.dp))
            }
        }
        Column(Modifier.padding(start = AppTheme.dimens.md)) {
            Text(label, style = MaterialTheme.typography.labelMedium, color = AppTheme.colors.textMuted)
            Text(
                value,
                style = MaterialTheme.typography.bodyLarge,
                color = if (onClick != null) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface,
            )
        }
    }
}

private fun Context.launch(intent: Intent) {
    try {
        startActivity(intent)
    } catch (e: ActivityNotFoundException) {
        Toast.makeText(this, "No app available for this action", Toast.LENGTH_SHORT).show()
    }
}
