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

    /**
     * Empty the back stack, so the destination being navigated to becomes the
     * only entry and Back leaves the app.
     *
     * THIS EXISTS BECAUSE popUpTo IS A SETTER, NOT A LIST. Two call sites used
     * to say:
     *
     *     popUpTo(Routes.SPLASH) { inclusive = true }
     *     popUpTo(Routes.LOGIN)  { inclusive = true }
     *
     * reading as "clear both". The second assignment simply replaced the first,
     * so only LOGIN was ever popped — and on the returning-user path, Splash ->
     * Home, there is no Login on the stack, so it matched nothing and SPLASH
     * survived underneath Home. Back from Home then landed on Splash, whose
     * LaunchedEffect re-resolved the session and pushed Home again 700ms later:
     * the gesture looked broken, with a flicker, and no amount of pressing it
     * escaped.
     *
     * SPLASH is the graph's start destination, so popping to it inclusively
     * clears everything above it too. One statement, no ordering to get wrong.
     */
    private fun NavOptionsBuilder.clearBackStack() {
        popUpTo(Routes.SPLASH) { inclusive = true }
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

    /**
     * PHYTOSPEX chosen on first run: the walkthrough, with the chooser dropped
     * behind it. Back from the walkthrough therefore leaves the app rather than
     * re-asking which instrument the farmer owns — they have answered, and the
     * answer is why they are seeing these slides at all.
     */
    fun toOnboardingReplacingDeviceChoice() = go(Routes.ONBOARDING) {
        popUpTo(Routes.DEVICE_CHOICE) { inclusive = true }
        launchSingleTop = true
    }

    fun toLoginReplacingSplash() = go(Routes.LOGIN) {
        popUpTo(Routes.SPLASH) { inclusive = true }
    }

    /**
     * Sign in from inside the app — a guest taking up the offer of an account.
     *
     * Clears the stack rather than layering Login over whatever they were doing,
     * because signing in restarts the session flow (Login -> chooser -> Home) and
     * returning afterwards to a half-finished guest screen would be returning to
     * a different account's context.
     */
    /** Forgot password. Kept ON the stack so Back returns to sign-in. */
    fun toForgotPassword() = go(Routes.FORGOT_PASSWORD) { launchSingleTop = true }

    fun toLogin() = go(Routes.LOGIN) {
        clearBackStack()
        launchSingleTop = true
    }

    /**
     * Sign-in lands on the device chooser, not on Home.
     *
     * The app is PHYTOSPEX's companion and choosing PHYTOSPEX goes straight
     * through, so this looks like a screen that asks a question with one real
     * answer. It is there because the company now sells two instruments and a
     * farmer holding an ENTOVE has no other way to find out that this is not
     * the app for it yet — they would otherwise hunt for a pairing flow that
     * does not exist and conclude the device is broken.
     *
     * Login is popped, so Back from the chooser leaves the app rather than
     * returning to a form the user has already completed.
     */
    fun toDeviceChoiceReplacingLogin() = go(Routes.DEVICE_CHOICE) {
        clearBackStack()
        launchSingleTop = true
    }

    /** PHYTOSPEX chosen: the chooser goes with it, so Back does not re-ask. */
    fun toHomeReplacingDeviceChoice() = go(Routes.HOME) {
        popUpTo(Routes.DEVICE_CHOICE) { inclusive = true }
        launchSingleTop = true
    }

    /** ENTOVE chosen. Kept ON the stack, so Back returns to the chooser. */
    fun toEntoveSoon() = go(Routes.ENTOVE_SOON) { launchSingleTop = true }

    fun toHomeReplacing() = go(Routes.HOME) {
        clearBackStack()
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
