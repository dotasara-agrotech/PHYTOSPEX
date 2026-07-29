package com.dotasara.phytospex

import android.content.Context
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.material3.windowsizeclass.ExperimentalMaterial3WindowSizeClassApi
import androidx.compose.material3.windowsizeclass.calculateWindowSizeClass
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.dotasara.phytospex.data.prefs.DisplayPrefs
import com.dotasara.phytospex.data.prefs.SettingsRepository
import com.dotasara.phytospex.ui.navigation.PhytospexNavHost
import com.dotasara.phytospex.ui.theme.PhytospexTheme
import com.dotasara.phytospex.util.LocaleHelper
import dagger.hilt.android.AndroidEntryPoint
import javax.inject.Inject

@AndroidEntryPoint
class MainActivity : ComponentActivity() {

    @Inject lateinit var settings: SettingsRepository

    // Apply the in-app language before resources are resolved.
    override fun attachBaseContext(newBase: Context) {
        super.attachBaseContext(LocaleHelper.wrap(newBase))
    }

    @OptIn(ExperimentalMaterial3WindowSizeClassApi::class)
    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen()
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)

        setContent {
            val windowSizeClass = calculateWindowSizeClass(this)
            val display by settings.display.collectAsStateWithLifecycle(initialValue = DisplayPrefs())
            PhytospexTheme(
                widthClass = windowSizeClass.widthSizeClass,
                highContrast = display.highContrast,
                textScale = display.textScale,
            ) {
                Surface(modifier = Modifier.fillMaxSize()) {
                    PhytospexNavHost()
                }
            }
        }
    }
}
