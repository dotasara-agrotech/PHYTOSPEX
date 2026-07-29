package com.dotasara.phytospex.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.dotasara.phytospex.ui.theme.AppTheme

/**
 * Standard themed screen container: beige background, optional thin top bar,
 * and a content column that is centered and width-capped on large screens
 * (responsive). Use [scrollable] = false when the screen manages its own
 * scrolling (e.g. a LazyColumn or camera preview).
 */
@Composable
fun ScreenScaffold(
    modifier: Modifier = Modifier,
    title: String? = null,
    onBack: (() -> Unit)? = null,
    actions: @Composable (() -> Unit)? = null,
    scrollable: Boolean = true,
    bottomBar: @Composable (() -> Unit)? = null,
    contentAlignment: Alignment.Horizontal = Alignment.Start,
    content: ColumnScopeContent,
) {
    val dimens = AppTheme.dimens
    Box(
        modifier = modifier
            .fillMaxSize()
            .windowInsetsPadding(WindowInsets.statusBars),
    ) {
        Column(Modifier.fillMaxSize()) {
            if (title != null || onBack != null || actions != null) {
                PhytoTopBar(title = title, onBack = onBack, actions = actions)
            }

            val inner = @Composable {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .widthIn(max = dimens.contentMaxWidth)
                        .padding(horizontal = dimens.screenPadding),
                    horizontalAlignment = contentAlignment,
                    verticalArrangement = Arrangement.spacedBy(dimens.cardGap),
                    content = content,
                )
            }

            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth(),
                contentAlignment = Alignment.TopCenter,
            ) {
                if (scrollable) {
                    Column(
                        Modifier
                            .fillMaxSize()
                            .verticalScroll(rememberScrollState())
                            .padding(bottom = dimens.xxl),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) { inner() }
                } else {
                    inner()
                }
            }

            if (bottomBar != null) {
                Box(
                    Modifier
                        .fillMaxWidth()
                        .windowInsetsPadding(WindowInsets.navigationBars)
                        .padding(
                            horizontal = dimens.screenPadding,
                            vertical = dimens.md,
                        ),
                    contentAlignment = Alignment.Center,
                ) {
                    Box(Modifier.widthIn(max = dimens.contentMaxWidth).fillMaxWidth()) {
                        bottomBar()
                    }
                }
            }
        }
    }
}

/** A slim, quiet top bar — light-weight title, hairline underline via spacing. */
@Composable
fun PhytoTopBar(
    title: String?,
    onBack: (() -> Unit)? = null,
    actions: @Composable (() -> Unit)? = null,
) {
    val dimens = AppTheme.dimens
    Box(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = dimens.sm, vertical = dimens.sm),
    ) {
        if (onBack != null) {
            IconButton(onClick = onBack, modifier = Modifier.align(Alignment.CenterStart)) {
                Icon(
                    Icons.AutoMirrored.Rounded.ArrowBack,
                    contentDescription = "Back",
                    tint = MaterialTheme.colorScheme.onBackground,
                )
            }
        }
        if (title != null) {
            Text(
                text = title,
                style = MaterialTheme.typography.titleLarge,
                color = MaterialTheme.colorScheme.onBackground,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier
                    .align(Alignment.Center)
                    .padding(horizontal = 56.dp),
            )
        }
        if (actions != null) {
            // Row (not Box) so multiple action buttons sit side by side instead of
            // stacking on top of each other (e.g. Result's read-aloud + share).
            Row(
                modifier = Modifier.align(Alignment.CenterEnd),
                horizontalArrangement = Arrangement.spacedBy(dimens.xs),
                verticalAlignment = Alignment.CenterVertically,
            ) { actions() }
        }
    }
}

/** Alias so screens can write `content: ColumnScopeContent`. */
typealias ColumnScopeContent =
    @Composable androidx.compose.foundation.layout.ColumnScope.() -> Unit
