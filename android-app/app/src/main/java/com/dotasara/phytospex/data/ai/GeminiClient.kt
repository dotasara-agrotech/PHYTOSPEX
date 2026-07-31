package com.dotasara.phytospex.data.ai

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.util.Base64
import com.dotasara.phytospex.BuildConfig
import com.dotasara.phytospex.di.InternetClient
import dagger.hilt.android.qualifiers.ApplicationContext
import com.dotasara.phytospex.domain.model.Crop
import com.dotasara.phytospex.domain.model.Recommendation
import com.dotasara.phytospex.domain.model.RecommendationKind
import com.dotasara.phytospex.domain.model.SoilParameter
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.ByteArrayOutputStream
import java.io.File
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.math.min

data class SoilAdvice(
    val summary: String,
    val recommendations: List<Recommendation>,
)

/**
 * Talks to the Gemini API (Generative Language) over the internet network. Used
 * for AI leaf-photo analysis and to turn measured soil values into farmer advice
 * in the chosen language. Key + model come from BuildConfig (local.properties).
 * All calls are best-effort: any failure (no key, offline, bad response) returns
 * null and the caller falls back to the local logic.
 */
@Singleton
class GeminiClient @Inject constructor(
    @ApplicationContext private val context: Context,
    @InternetClient private val client: OkHttpClient,
    private val json: Json,
) {
    val isConfigured: Boolean get() = BuildConfig.GEMINI_API_KEY.isNotBlank()

    /** True when the phone has a validated internet connection (the device AP,
     *  which has no internet, is not the default network so this stays correct
     *  while connected to a PHYTOSPEX). */
    fun isOnline(): Boolean {
        val cm = context.getSystemService(ConnectivityManager::class.java) ?: return false
        val caps = cm.getNetworkCapabilities(cm.activeNetwork ?: return false) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
    }

    val canUseAi: Boolean get() = isConfigured && isOnline()

    private val endpoint =
        "https://generativelanguage.googleapis.com/v1beta/models/" +
            "${BuildConfig.GEMINI_MODEL}:generateContent?key=${BuildConfig.GEMINI_API_KEY}"

    // --- Soil advice from measured values ---
    /**
     * @param grounding optional `promptContext` from the portal's advisory corpus
     *   (ICAR / Soil Health Card). When present the model is told to stay inside
     *   those sourced per-acre envelopes instead of inventing doses — see
     *   [com.dotasara.phytospex.data.advisory.AdvisoryRepository].
     */
    suspend fun adviseSoil(
        params: List<SoilParameter>,
        crop: Crop,
        languageTag: String,
        grounding: String? = null,
    ): SoilAdvice? {
        if (!canUseAi || params.isEmpty()) return null
        val readings = params.joinToString("; ") { p ->
            "${p.key.display} ${fmt(p.value)}${p.unit} (${p.level.name.lowercase()})"
        }
        val groundingBlock = grounding?.takeIf { it.isNotBlank() }?.let {
            "\n\n$it\n\nStay within those envelopes. If a reading has no grounding line above, " +
                "give a practice recommendation rather than a number you cannot source.\n\n"
        } ?: " "
        val prompt = "You are an agronomy assistant for Indian smallholder farmers. Based on these " +
            "soil readings from an optical (light-based) sensor, give practical advice. " +
            "Crop: ${crop.label}. Readings: $readings." + groundingBlock +
            "Respond ONLY as JSON: {\"summary\":\"one short line\",\"recommendations\":" +
            "[{\"kind\":\"fertilizer|amendment|irrigation|practice\",\"title\":\"\",\"dose\":\"\",\"reason\":\"\"}]}. " +
            "Give 2-4 recommendations, most important first, with realistic per-acre doses. " +
            "Write all text in ${languageName(languageTag)}."

        val parts = buildJsonArray { addJsonObject { put("text", prompt) } }
        val text = generate(parts, expectJson = true, maxTokens = 900) ?: return null
        return runCatching {
            val dto = json.decodeFromString(AdviceDto.serializer(), text)
            SoilAdvice(
                summary = dto.summary.ifBlank { return null },
                recommendations = dto.recommendations.mapIndexed { i, r ->
                    Recommendation(kindOf(r.kind), r.title, r.dose?.ifBlank { null }, r.reason, i + 1)
                }.filter { it.title.isNotBlank() },
            ).takeIf { it.recommendations.isNotEmpty() }
        }.getOrNull()
    }

    // --- Leaf photo analysis (multimodal) ---
    suspend fun analyzeLeaf(imagePaths: List<String>, languageTag: String): List<String>? {
        if (!canUseAi || imagePaths.isEmpty()) return null
        val images = imagePaths.take(3).mapNotNull { imageBase64(it) }
        if (images.isEmpty()) return null

        val prompt = "You are a crop-health assistant. These are leaf photos of a farmer's crop. " +
            "Identify likely nutrient deficiency, pest, or disease signs, or confirm the plant looks " +
            "healthy. Respond ONLY as JSON: {\"findings\":[\"short finding\",\"...\"]}. " +
            "Give 1-3 plain findings a farmer can act on. Write in ${languageName(languageTag)}."

        val parts = buildJsonArray {
            addJsonObject { put("text", prompt) }
            images.forEach { b64 ->
                addJsonObject {
                    putJsonObject("inline_data") {
                        put("mime_type", "image/jpeg")
                        put("data", b64)
                    }
                }
            }
        }
        val text = generate(parts, expectJson = true, maxTokens = 500) ?: return null
        return runCatching {
            json.decodeFromString(LeafDto.serializer(), text).findings.filter { it.isNotBlank() }.take(3)
        }.getOrNull()?.ifEmpty { null }
    }

    // --- Low-level call ---
    private suspend fun generate(parts: JsonArray, expectJson: Boolean, maxTokens: Int): String? =
        withContext(Dispatchers.IO) {
            val body = buildJsonObject {
                putJsonArray("contents") {
                    addJsonObject { put("parts", parts) }
                }
                putJsonObject("generationConfig") {
                    put("temperature", 0.4)
                    put("maxOutputTokens", maxTokens)
                    if (expectJson) put("responseMimeType", "application/json")
                    putJsonObject("thinkingConfig") { put("thinkingBudget", 0) }
                }
            }.toString()

            val request = Request.Builder()
                .url(endpoint)
                .post(body.toRequestBody("application/json".toMediaType()))
                .build()

            runCatching {
                client.newCall(request).execute().use { resp ->
                    if (!resp.isSuccessful) return@use null
                    val root = json.parseToJsonElement(resp.body?.string() ?: "").jsonObject
                    root["candidates"]?.jsonArray?.firstOrNull()?.jsonObject
                        ?.get("content")?.jsonObject?.get("parts")?.jsonArray?.firstOrNull()?.jsonObject
                        ?.get("text")?.jsonPrimitive?.content
                }
            }.getOrNull()
        }

    private fun imageBase64(path: String): String? {
        val bmp = runCatching { BitmapFactory.decodeFile(path) }.getOrNull() ?: return null
        val maxDim = 768
        val scale = min(1f, maxDim.toFloat() / maxOf(bmp.width, bmp.height))
        val scaled = if (scale < 1f)
            Bitmap.createScaledBitmap(bmp, (bmp.width * scale).toInt(), (bmp.height * scale).toInt(), true)
        else bmp
        val out = ByteArrayOutputStream()
        scaled.compress(Bitmap.CompressFormat.JPEG, 85, out)
        bmp.recycle()
        return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }

    private fun kindOf(s: String) = when (s.lowercase().trim()) {
        "fertilizer", "fertiliser" -> RecommendationKind.Fertilizer
        "amendment" -> RecommendationKind.Amendment
        "irrigation" -> RecommendationKind.Irrigation
        else -> RecommendationKind.Practice
    }

    private fun languageName(tag: String) = when (tag.lowercase()) {
        "hi" -> "Hindi (Devanagari script)"
        else -> "English"
    }

    private fun fmt(v: Float) = if (v >= 100f) v.toInt().toString() else "%.1f".format(v)

    @Serializable
    private data class AdviceDto(val summary: String = "", val recommendations: List<RecDto> = emptyList())

    @Serializable
    private data class RecDto(val kind: String = "practice", val title: String = "", val dose: String? = null, val reason: String = "")

    @Serializable
    private data class LeafDto(val findings: List<String> = emptyList())
}

// Note: File import kept for potential future direct-file use.
private typealias UnusedFile = File
