package com.dotasara.phytospex.data.ai

import com.dotasara.phytospex.data.advisory.AdvisoryRepository
import com.dotasara.phytospex.data.analyzer.DoseGuard
import com.dotasara.phytospex.domain.model.AdvisorySource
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
 *
 * The advice is **grounded** (F10): before the model is asked, the portal's
 * source-cited corpus supplies a `promptContext` that constrains it to ICAR /
 * Soil Health Card envelopes; after it answers, the portal validates the doses
 * and clamps any that exceed a sourced maximum. Three layers, narrowing:
 *
 *  1. `ground`  — constrain the model up front (skipped when the portal is off)
 *  2. `clamp`   — cut a dose to the corpus maximum (skipped when offline)
 *  3. [DoseGuard] — local, always runs, catches what the first two couldn't
 *
 * Layer 3 is the one that works with no network, so it stays last and
 * unconditional.
 */
@Singleton
class SoilAdvisor @Inject constructor(
    private val gemini: GeminiClient,
    private val advisory: AdvisoryRepository,
    private val strings: StringProvider,
) {
    suspend fun enrich(result: SoilResult, languageTag: String): SoilResult {
        if (!result.hasSoil || result.parameters.isEmpty()) return result

        val grounding = advisory.ground(result.crop, result.parameters)
        val advice = gemini.adviseSoil(
            params = result.parameters,
            crop = result.crop,
            languageTag = languageTag,
            grounding = grounding?.promptContext,
        ) ?: return result

        val clamped = advisory.clamp(result.crop, advice.recommendations)
        return result.copy(
            headline = advice.summary.ifBlank { result.headline },
            // Safety net: never surface an unsafe/hallucinated AI dose.
            recommendations = DoseGuard.sanitize(clamped, strings),
            advisorySources = grounding?.citations.orEmpty().mapNotNull { c ->
                c.title?.takeIf { it.isNotBlank() }?.let { title ->
                    AdvisorySource(id = c.id, org = c.org.orEmpty(), title = title)
                }
            },
        )
    }
}
