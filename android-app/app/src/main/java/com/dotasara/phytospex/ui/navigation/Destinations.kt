package com.dotasara.phytospex.ui.navigation

/**
 * Every navigable destination in the app. Routes are plain strings; a couple
 * take arguments. Keep in sync with [PhytospexNavHost].
 */
object Routes {
    const val SPLASH = "splash"
    const val ONBOARDING = "onboarding"            // first-run walkthrough
    const val LOGIN = "login"
    const val FORGOT_PASSWORD = "forgot_password"
    const val DEVICE_CHOICE = "device_choice"      // which instrument, after sign-in
    const val ENTOVE_SOON = "entove_soon"          // ENTOVE is not pairable yet
    const val HOME = "home"

    const val CONNECT = "connect"                 // WiFi device scan
    const val DEVICE = "device"                   // device detail / telemetry
    const val DEVICE_HEALTH = "device_health"      // health + self-test
    const val CALIBRATE = "calibrate"
    const val SCAN = "scan"                        // soil scan

    const val CAMERA = "camera"                    // AI plant-photo capture
    const val ANALYZING = "analyzing"             // fuse inputs -> result
    const val RESULT = "result/{resultId}"        // arg: resultId
    const val FIELD_INFO = "field_info"            // GPS + weather + soil ref
    const val PLOTS = "plots"                      // manage fields/plots + GPS
    const val HISTORY = "history"
    const val TRENDS = "trends"                    // soil score over time
    const val SETTINGS = "settings"
    const val MANUAL = "manual"                    // how-to / user guide
    const val CONTACT = "contact"                  // Dotasara Agrotech support

    fun result(resultId: String) = "result/$resultId"
    const val ARG_RESULT_ID = "resultId"

    // A sentinel id meaning "the scan we just finished / most recent".
    const val LATEST_RESULT = "latest"
}
