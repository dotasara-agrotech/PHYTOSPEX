package com.dotasara.phytospex.data.ai

import com.dotasara.phytospex.data.analyzer.DoseGuard
import com.dotasara.phytospex.domain.model.SoilResult
import com.dotasara.phytospex.util.StringProvider
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Enriches a locally-computed [SoilResult] with AI advice. **Uses both**: when
 * online, Gemini rewrites the summary + recommendations in the chosen language;
 * offline it returns the result unchanged, keeping the on-device rule-engine
 * recommendations. The measured parameter values always come from the local
 * analyzer — only the advice layer changes.
 */
@Singleton
class SoilAdvisor @Inject constructor(
    private val gemini: GeminiClient,
    private val strings: StringProvider,
) {
    suspend fun enrich(result: SoilResult, languageTag: String): SoilResult {
        if (!result.hasSoil || result.parameters.isEmpty()) return result
        val advice = gemini.adviseSoil(result.parameters, result.crop, languageTag) ?: return result
        return result.copy(
            headline = advice.summary.ifBlank { result.headline },
            // Safety net: never surface an unsafe/hallucinated AI dose.
            recommendations = DoseGuard.sanitize(advice.recommendations, strings),
        )
    }
}
