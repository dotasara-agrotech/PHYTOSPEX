package com.dotasara.phytospex.ui.navigation

import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.dotasara.phytospex.ui.screens.analyzing.AnalyzingScreen
import com.dotasara.phytospex.ui.screens.auth.ForgotPasswordScreen
import com.dotasara.phytospex.ui.screens.auth.LoginScreen
import com.dotasara.phytospex.ui.screens.calibrate.CalibrateScreen
import com.dotasara.phytospex.ui.screens.camera.CameraScreen
import com.dotasara.phytospex.ui.screens.connect.ConnectScreen
import com.dotasara.phytospex.ui.screens.contact.ContactScreen
import com.dotasara.phytospex.ui.screens.manual.ManualScreen
import com.dotasara.phytospex.ui.screens.device.DeviceScreen
import com.dotasara.phytospex.ui.screens.devicechoice.DeviceChoiceScreen
import com.dotasara.phytospex.ui.screens.devicechoice.EntoveSoonScreen
import com.dotasara.phytospex.ui.screens.fieldinfo.FieldInfoScreen
import com.dotasara.phytospex.ui.screens.health.DeviceHealthScreen
import com.dotasara.phytospex.ui.screens.history.HistoryScreen
import com.dotasara.phytospex.ui.screens.home.HomeScreen
import com.dotasara.phytospex.ui.screens.onboarding.OnboardingScreen
import com.dotasara.phytospex.ui.screens.plots.PlotsScreen
import com.dotasara.phytospex.ui.screens.result.ResultScreen
import com.dotasara.phytospex.ui.screens.scan.ScanScreen
import com.dotasara.phytospex.ui.screens.settings.SettingsScreen
import com.dotasara.phytospex.ui.screens.splash.SplashScreen
import com.dotasara.phytospex.ui.screens.trends.TrendsScreen

/**
 * Central navigation graph. Screens receive a small [AppNavigator] rather than
 * the raw controller so they stay testable and decoupled from route strings.
 */
@Composable
fun PhytospexNavHost(
    navController: NavHostController = rememberNavController(),
) {
    val nav = remember(navController) { AppNavigator(navController) }

    NavHost(
        navController = navController,
        startDestination = Routes.SPLASH,
        enterTransition = { fadeIn(tween(220)) },
        exitTransition = { fadeOut(tween(180)) },
        popEnterTransition = { fadeIn(tween(220)) },
        popExitTransition = { fadeOut(tween(180)) },
    ) {
        appDestinations(nav)
    }
}

private fun NavGraphBuilder.appDestinations(nav: AppNavigator) {
    composable(Routes.SPLASH) { SplashScreen(nav) }
    composable(Routes.ONBOARDING) { OnboardingScreen(nav) }
    composable(Routes.LOGIN) { LoginScreen(nav) }
    composable(Routes.FORGOT_PASSWORD) { ForgotPasswordScreen(nav) }
    composable(Routes.DEVICE_CHOICE) { DeviceChoiceScreen(nav) }
    composable(Routes.ENTOVE_SOON) { EntoveSoonScreen(nav) }
    composable(Routes.HOME) { HomeScreen(nav) }

    composable(Routes.CONNECT) { ConnectScreen(nav) }
    composable(Routes.DEVICE) { DeviceScreen(nav) }
    composable(Routes.DEVICE_HEALTH) { DeviceHealthScreen(nav) }
    composable(Routes.CALIBRATE) { CalibrateScreen(nav) }
    composable(Routes.SCAN) { ScanScreen(nav) }

    composable(Routes.CAMERA) { CameraScreen(nav) }
    composable(Routes.ANALYZING) { AnalyzingScreen(nav) }
    composable(
        route = Routes.RESULT,
        arguments = listOf(navArgument(Routes.ARG_RESULT_ID) { type = NavType.StringType }),
    ) { backStack ->
        val id = backStack.arguments?.getString(Routes.ARG_RESULT_ID) ?: Routes.LATEST_RESULT
        ResultScreen(nav, resultId = id)
    }
    composable(Routes.FIELD_INFO) { FieldInfoScreen(nav) }
    composable(Routes.PLOTS) { PlotsScreen(nav) }
    composable(Routes.HISTORY) { HistoryScreen(nav) }
    composable(Routes.TRENDS) { TrendsScreen(nav) }
    composable(Routes.SETTINGS) { SettingsScreen(nav) }
    composable(Routes.MANUAL) { ManualScreen(nav) }
    composable(Routes.CONTACT) { ContactScreen(nav) }
}
