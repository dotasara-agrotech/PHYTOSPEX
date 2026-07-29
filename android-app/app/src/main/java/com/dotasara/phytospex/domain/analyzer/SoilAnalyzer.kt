package com.dotasara.phytospex.domain.analyzer

import com.dotasara.phytospex.domain.model.AnalysisInput
import com.dotasara.phytospex.domain.model.SoilResult

/**
 * Turns an [AnalysisInput] (soil spectrum ± plant photos ± field context) into a
 * finished [SoilResult]. The app ships [BaselineSoilAnalyzer] (transparent,
 * offline). When online, the Gemini layer enriches the advice on top of these
 * locally-measured values — no UI change needed.
 */
interface SoilAnalyzer {
    suspend fun analyze(input: AnalysisInput): SoilResult
}
