package com.dotasara.phytospex.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.windowsizeclass.WindowWidthSizeClass
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density

/**
 * Root theme. The app commits to the warm beige *light* look by default; a
 * "night field" dark variant exists in Color.kt and is used only if [dark] is
 * forced on. Design tokens beyond Material3 are exposed via [AppTheme].
 *
 * @param widthClass drives the responsive [Dimens]; pass the activity's
 *        WindowSizeClass width.
 */
@Composable
fun PhytospexTheme(
    widthClass: WindowWidthSizeClass = WindowWidthSizeClass.Compact,
    dark: Boolean = false,
    highContrast: Boolean = false,
    textScale: Float = 1.0f,
    content: @Composable () -> Unit,
) {
    val colorScheme = when {
        dark -> DarkColors
        highContrast -> HighContrastColors
        else -> LightColors
    }
    val extraColors = when {
        dark -> DarkExtraColors
        highContrast -> HighContrastExtraColors
        else -> LightExtraColors
    }
    val dimens = dimensFor(widthClass)
    val baseDensity = LocalDensity.current
    val scaledDensity = Density(baseDensity.density, baseDensity.fontScale * textScale)

    CompositionLocalProvider(
        LocalPhytospexColors provides extraColors,
        LocalDimens provides dimens,
        LocalIsDark provides dark,
        LocalDensity provides scaledDensity,
    ) {
        MaterialTheme(
            colorScheme = colorScheme,
            typography = AppTypography,
            shapes = AppShapes,
            content = content,
        )
    }
}

val LocalIsDark = compositionLocalOf { false }

/** Ergonomic access to the app's design tokens from any composable. */
object AppTheme {
    val colors: PhytospexColors
        @Composable @ReadOnlyComposable get() = LocalPhytospexColors.current
    val dimens: Dimens
        @Composable @ReadOnlyComposable get() = LocalDimens.current
    val isDark: Boolean
        @Composable @ReadOnlyComposable get() = LocalIsDark.current
}
