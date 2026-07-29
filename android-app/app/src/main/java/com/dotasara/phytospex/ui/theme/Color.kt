package com.dotasara.phytospex.ui.theme

import androidx.compose.material3.lightColorScheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color

/**
 * "Soil & Sage" — the beige palette. Source of truth is docs/ARCHITECTURE.md §3.
 * Warm, earthy, low-glare for outdoor field use.
 */

// --- Raw tokens ---
val Beige = Color(0xFFF3ECE0)          // app background
val BeigeAlt = Color(0xFFEAE0CF)       // scrims, pressed, alt sections
val Cream = Color(0xFFFBF7F0)          // cards / surfaces
val CreamMuted = Color(0xFFF0E8DA)     // inset fields

val Sage = Color(0xFF7C8B6A)           // primary — plant / health-good
val SageDark = Color(0xFF637154)       // pressed / emphasis
val Clay = Color(0xFFC08457)           // secondary — soil / warm accent
val ClayDark = Color(0xFFA96F45)

val WarmCharcoal = Color(0xFF3A342B)   // primary text (not pure black)
val WarmMuted = Color(0xFF8A8172)      // captions, hints
val Hairline = Color(0xFFD9CDB8)       // 1dp outlines / dividers

val StatusGood = Color(0xFF7C8B6A)
val StatusLow = Color(0xFFC9A227)      // mild deficiency / caution
val StatusBad = Color(0xFFB4573B)      // deficient / alert
val InfoBlue = Color(0xFF5E7C8B)       // internet / reference data

// Optional dark ("night field") tokens — used only if system dark forced on.
val NightBg = Color(0xFF211E19)
val NightSurface = Color(0xFF2B2721)
val NightText = Color(0xFFEDE6D9)
val NightMuted = Color(0xFFA79E8E)

/** Material3 scheme (light). Extra semantic colors live in [PhytospexColors]. */
val LightColors = lightColorScheme(
    primary = Sage,
    onPrimary = Cream,
    primaryContainer = Color(0xFFDDE3D0),
    onPrimaryContainer = Color(0xFF2C3320),
    secondary = Clay,
    onSecondary = Cream,
    secondaryContainer = Color(0xFFEEDBC9),
    onSecondaryContainer = Color(0xFF442A17),
    background = Beige,
    onBackground = WarmCharcoal,
    surface = Cream,
    onSurface = WarmCharcoal,
    surfaceVariant = CreamMuted,
    onSurfaceVariant = WarmMuted,
    outline = Hairline,
    outlineVariant = Color(0xFFE4DAC7),
    error = StatusBad,
    onError = Cream,
)

val DarkColors = darkColorScheme(
    primary = Color(0xFF9DAC88),
    onPrimary = Color(0xFF20261A),
    secondary = Color(0xFFD59B71),
    onSecondary = Color(0xFF2C1B0E),
    background = NightBg,
    onBackground = NightText,
    surface = NightSurface,
    onSurface = NightText,
    surfaceVariant = Color(0xFF34302A),
    onSurfaceVariant = NightMuted,
    outline = Color(0xFF4B463D),
    error = Color(0xFFD98A72),
    onError = Color(0xFF2A120B),
)

/** Semantic colors Material3's scheme has no slot for. */
@Immutable
data class PhytospexColors(
    val statusGood: Color,
    val statusLow: Color,
    val statusBad: Color,
    val info: Color,
    val hairline: Color,
    val backgroundAlt: Color,
    val surfaceMuted: Color,
    val textMuted: Color,
)

val LightExtraColors = PhytospexColors(
    statusGood = StatusGood,
    statusLow = StatusLow,
    statusBad = StatusBad,
    info = InfoBlue,
    hairline = Hairline,
    backgroundAlt = BeigeAlt,
    surfaceMuted = CreamMuted,
    textMuted = WarmMuted,
)

val DarkExtraColors = PhytospexColors(
    statusGood = Color(0xFF9DAC88),
    statusLow = Color(0xFFD8B85A),
    statusBad = Color(0xFFD98A72),
    info = Color(0xFF8FA9B6),
    hairline = Color(0xFF4B463D),
    backgroundAlt = Color(0xFF191712),
    surfaceMuted = Color(0xFF34302A),
    textMuted = NightMuted,
)

val LocalPhytospexColors = staticCompositionLocalOf { LightExtraColors }

// --- High-contrast ("sunlight") variant: darker ink, stronger lines ---
val HighContrastColors = lightColorScheme(
    primary = Color(0xFF5C6B45),
    onPrimary = Color(0xFFFFFDF8),
    primaryContainer = Color(0xFFCBD3B6),
    onPrimaryContainer = Color(0xFF20260F),
    secondary = Color(0xFF9A5A2E),
    onSecondary = Color(0xFFFFFDF8),
    background = Beige,
    onBackground = Color(0xFF241F18),
    surface = Color(0xFFFFFDF8),
    onSurface = Color(0xFF241F18),
    surfaceVariant = Color(0xFFEDE4D2),
    onSurfaceVariant = Color(0xFF5A5245),
    outline = Color(0xFFA9997C),
    outlineVariant = Color(0xFFC9BCA1),
    error = Color(0xFF8F3A22),
    onError = Color(0xFFFFFDF8),
)

val HighContrastExtraColors = PhytospexColors(
    statusGood = Color(0xFF556047),
    statusLow = Color(0xFF9A7A16),
    statusBad = Color(0xFF8F3A22),
    info = Color(0xFF3F5A68),
    hairline = Color(0xFFA9997C),
    backgroundAlt = BeigeAlt,
    surfaceMuted = Color(0xFFE6DCC8),
    textMuted = Color(0xFF5A5245),
)
