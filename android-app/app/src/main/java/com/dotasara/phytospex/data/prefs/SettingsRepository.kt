package com.dotasara.phytospex.data.prefs

import android.content.Context
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.floatPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import javax.inject.Inject
import javax.inject.Singleton

/** Display preferences for field readability. */
data class DisplayPrefs(
    val highContrast: Boolean = false, // stronger contrast for direct sunlight
    val textScale: Float = 1.0f,       // 1.0 / 1.15 / 1.30
)

private val Context.settingsStore by preferencesDataStore(name = "phytospex_settings")

@Singleton
class SettingsRepository @Inject constructor(
    @ApplicationContext private val context: Context,
) {
    private object Keys {
        val HIGH_CONTRAST = booleanPreferencesKey("high_contrast")
        val TEXT_SCALE = floatPreferencesKey("text_scale")
        val ONBOARDING_DONE = booleanPreferencesKey("onboarding_done")
    }

    val display: Flow<DisplayPrefs> = context.settingsStore.data.map { p ->
        DisplayPrefs(
            highContrast = p[Keys.HIGH_CONTRAST] ?: false,
            textScale = p[Keys.TEXT_SCALE] ?: 1.0f,
        )
    }

    /** True once the first-run walkthrough has been seen. Device-level (survives sign-out). */
    val onboardingComplete: Flow<Boolean> = context.settingsStore.data.map { it[Keys.ONBOARDING_DONE] ?: false }

    suspend fun setHighContrast(value: Boolean) {
        context.settingsStore.edit { it[Keys.HIGH_CONTRAST] = value }
    }

    suspend fun setTextScale(value: Float) {
        context.settingsStore.edit { it[Keys.TEXT_SCALE] = value }
    }

    suspend fun setOnboardingComplete(value: Boolean) {
        context.settingsStore.edit { it[Keys.ONBOARDING_DONE] = value }
    }
}
