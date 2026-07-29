package com.dotasara.phytospex.util

import android.content.Context
import androidx.annotation.StringRes
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Resolves string resources in the **in-app selected language** from non-UI
 * classes (analyzers, engines) that have no `Context` of their own.
 *
 * Why not just inject `@ApplicationContext`? The app's language is chosen in
 * Settings and applied by wrapping the *Activity* base context ([LocaleHelper]).
 * The application `Context` is never wrapped, so `appContext.getString(...)`
 * would return the *system* locale, not the user's choice. This wraps the app
 * context via [LocaleHelper] on every call, so it always tracks the current
 * Settings → Language selection (English / हिन्दी / System).
 */
interface StringProvider {
    fun get(@StringRes id: Int, vararg args: Any): String
}

@Singleton
class AndroidStringProvider @Inject constructor(
    @ApplicationContext private val context: Context,
) : StringProvider {
    override fun get(@StringRes id: Int, vararg args: Any): String =
        LocaleHelper.wrap(context).getString(id, *args)
}
