package com.dotasara.phytospex.ui.theme

import androidx.compose.material3.windowsizeclass.WindowWidthSizeClass
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/**
 * Responsive spacing + layout metrics. Nothing in the UI hard-codes padding;
 * everything reads from here so the same screens adapt from a 5" phone to a
 * tablet. Values are chosen per [WindowWidthSizeClass].
 */
@Immutable
data class Dimens(
    // Spacing scale
    val xs: Dp = 4.dp,
    val sm: Dp = 8.dp,
    val md: Dp = 12.dp,
    val lg: Dp = 16.dp,
    val xl: Dp = 24.dp,
    val xxl: Dp = 32.dp,
    // Layout
    val screenPadding: Dp = 16.dp,      // outer gutter
    val contentMaxWidth: Dp = 600.dp,   // cap line length on big screens
    val cardPadding: Dp = 16.dp,
    val cardGap: Dp = 12.dp,
    val cornerCard: Dp = 20.dp,
    val touchMin: Dp = 48.dp,           // min touch target
    val buttonHeight: Dp = 56.dp,
    val iconChip: Dp = 44.dp,
    // Whether wide-screen two-pane layouts should be used
    val twoPane: Boolean = false,
    val columns: Int = 1,
)

private val CompactDimens = Dimens(
    screenPadding = 16.dp,
    contentMaxWidth = 560.dp,
    twoPane = false,
    columns = 1,
)

private val MediumDimens = Dimens(
    screenPadding = 24.dp,
    contentMaxWidth = 680.dp,
    cardPadding = 20.dp,
    cardGap = 16.dp,
    buttonHeight = 58.dp,
    twoPane = true,
    columns = 2,
)

private val ExpandedDimens = Dimens(
    screenPadding = 32.dp,
    contentMaxWidth = 900.dp,
    cardPadding = 24.dp,
    cardGap = 20.dp,
    xl = 28.dp,
    xxl = 40.dp,
    buttonHeight = 60.dp,
    twoPane = true,
    columns = 3,
)

fun dimensFor(widthClass: WindowWidthSizeClass): Dimens = when (widthClass) {
    WindowWidthSizeClass.Compact -> CompactDimens
    WindowWidthSizeClass.Medium -> MediumDimens
    WindowWidthSizeClass.Expanded -> ExpandedDimens
    else -> CompactDimens
}

val LocalDimens = staticCompositionLocalOf { CompactDimens }
