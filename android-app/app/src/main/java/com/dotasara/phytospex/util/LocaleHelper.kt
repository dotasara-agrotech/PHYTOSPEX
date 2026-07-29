package com.dotasara.phytospex.util

import android.content.Context
import android.content.res.Configuration
import java.util.Locale

/**
 * In-app language switching. The selected language is stored in a small
 * SharedPreferences (read synchronously in Activity.attachBaseContext) and
 * applied by wrapping the base context's resources. Empty = follow the system.
 */
object LocaleHelper {
    private const val PREFS = "phytospex_locale"
    private const val KEY = "app_lang"

    const val SYSTEM = ""
    const val ENGLISH = "en"
    const val HINDI = "hi"

    fun getLanguage(context: Context): String =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, SYSTEM) ?: SYSTEM

    fun setLanguage(context: Context, lang: String) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, lang).apply()
    }

    /** Wrap a base context so its resources resolve in the chosen language. */
    fun wrap(context: Context): Context {
        val lang = getLanguage(context)
        if (lang.isBlank()) return context
        val locale = Locale(lang)
        Locale.setDefault(locale)
        val config = Configuration(context.resources.configuration)
        config.setLocale(locale)
        return context.createConfigurationContext(config)
    }
}
