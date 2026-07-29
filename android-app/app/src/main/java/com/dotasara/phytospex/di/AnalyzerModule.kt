package com.dotasara.phytospex.di

import com.dotasara.phytospex.data.analyzer.BaselineSoilAnalyzer
import com.dotasara.phytospex.domain.analyzer.SoilAnalyzer
import com.dotasara.phytospex.util.AndroidStringProvider
import com.dotasara.phytospex.util.StringProvider
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton

/**
 * Binds the local soil analyzer (spectrum → parameters via transfer functions).
 * The AI layer (Gemini) enriches the *advice* on top of these measured values —
 * see GeminiClient / SoilAdvisor — rather than replacing the local math.
 */
@Module
@InstallIn(SingletonComponent::class)
abstract class AnalyzerModule {

    @Binds
    @Singleton
    abstract fun bindSoilAnalyzer(impl: BaselineSoilAnalyzer): SoilAnalyzer

    @Binds
    @Singleton
    abstract fun bindStringProvider(impl: AndroidStringProvider): StringProvider
}
