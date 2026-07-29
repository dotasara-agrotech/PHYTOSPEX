package com.dotasara.phytospex.ui.navigation

import androidx.navigation.NavHostController
import androidx.navigation.NavOptionsBuilder

/**
 * Thin wrapper over [NavHostController] exposing intent-named navigation calls.
 * Screens depend on this, not on route strings, so flows are easy to read and
 * to change in one place.
 */
class AppNavigator(private val controller: NavHostController) {

    fun back() {
        controller.popBackStack()
    }

    private fun go(route: String, builder: NavOptionsBuilder.() -> Unit = {}) {
        controller.navigate(route) { builder() }
    }

    // --- Auth / shell ---
    fun toOnboardingReplacingSplash() = go(Routes.ONBOARDING) {
        popUpTo(Routes.SPLASH) { inclusive = true }
    }

    /** Leave the first-run walkthrough for the session destination, clearing it from the back stack. */
    fun toLoginReplacingOnboarding() = go(Routes.LOGIN) {
        popUpTo(Routes.ONBOARDING) { inclusive = true }
    }

    fun toHomeReplacingOnboarding() = go(Routes.HOME) {
        popUpTo(Routes.ONBOARDING) { inclusive = true }
        launchSingleTop = true
    }

    fun toLoginReplacingSplash() = go(Routes.LOGIN) {
        popUpTo(Routes.SPLASH) { inclusive = true }
    }

    fun toHomeReplacing() = go(Routes.HOME) {
        popUpTo(Routes.SPLASH) { inclusive = true }
        popUpTo(Routes.LOGIN) { inclusive = true }
        launchSingleTop = true
    }

    fun toHome() = go(Routes.HOME) { launchSingleTop = true }

    // --- Device flow ---
    fun toConnect() = go(Routes.CONNECT)
    fun toDevice() = go(Routes.DEVICE) {
        // When arriving from a successful connect, drop the connect screen.
        popUpTo(Routes.CONNECT) { inclusive = true }
        launchSingleTop = true
    }
    fun toDeviceHealth() = go(Routes.DEVICE_HEALTH)
    fun toCalibrate() = go(Routes.CALIBRATE)
    fun toScan() = go(Routes.SCAN)

    // --- Capture / analysis ---
    fun toCamera() = go(Routes.CAMERA)
    fun toAnalyzing() = go(Routes.ANALYZING)
    fun toResult(resultId: String = Routes.LATEST_RESULT) = go(Routes.result(resultId)) {
        // Drop scan/analyzing but keep Device (if present) under Result.
        popUpTo(Routes.DEVICE) { inclusive = false }
        launchSingleTop = true
    }

    // --- Reference / library ---
    fun toFieldInfo() = go(Routes.FIELD_INFO)
    fun toPlots() = go(Routes.PLOTS)
    fun toHistory() = go(Routes.HISTORY)
    fun toTrends() = go(Routes.TRENDS)
    fun toSettings() = go(Routes.SETTINGS)
    fun toManual() = go(Routes.MANUAL)
    fun toContact() = go(Routes.CONTACT)
}
