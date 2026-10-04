package com.dotasara.phytospex.data.ai

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.util.Base64
import com.dotasara.phytospex.BuildConfig
import com.dotasara.phytospex.data.prefs.SessionManager
import com.dotasara.phytospex.di.InternetClient
import com.dotasara.phytospex.domain.model.Crop
import com.dotasara.phytospex.domain.model.LeafSign
import com.dotasara.phytospex.domain.model.YellowPattern
import com.dotasara.phytospex.domain.model.Recommendation
import com.dotasara.phytospex.domain.model.RecommendationKind
import com.dotasara.phytospex.domain.model.SoilParameter
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.add
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.ByteArrayOutputStream
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.math.min

data class SoilAdvice(
    val summary: String,
    val recommendations: List<Recommendation>,
)

/**
 * AI advice for leaf photos and measured soil values, in the chosen language.
 *
 * **The model is called by the portal, not by this app (F23).** The Gemini key
 * used to be compiled in as `BuildConfig.GEMINI_API_KEY` and sent as a `?key=`
 * URL parameter, so anyone who downloaded the APK could extract it and spend
 * against our quota, untraceably. The key now exists only in the portal's
 * environment; this class posts structured readings to
 * `POST /api/v1/advisory/generate` and gets structured advice back.
 *
 * Prompts are built server-side on purpose — a proxy that forwarded arbitrary
 * text would be a free general-purpose LLM gateway for anyone with an account.
 *
 * Every call stays best-effort: any failure (no portal, signed out, offline,
 * rate limited, unusable answer) returns null and the caller falls back to the
 * on-device rule engine. AI enriches the local analyzer; it is never load-bearing.
 */
@Singleton
class GeminiClient @Inject constructor(
    @ApplicationContext private val context: Context,
    @InternetClient private val client: OkHttpClient,
    private val json: Json,
    private val session: SessionManager,
) {
    private val baseUrl = BuildConfig.PORTAL_BASE_URL

    /** AI needs a portal to call. With none configured, the local analyzer is the whole story. */
    val isConfigured: Boolean get() = baseUrl.isNotBlank()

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

    /**
     * Why AI is or is not available, for screens that offer it.
     *
     * Every failure here already degrades to the on-device engine, which is the
     * right behaviour and the reason this was invisible for so long: a guest
     * tapping "AI camera" got a colour heuristic presented exactly like an AI
     * finding, with nothing anywhere saying otherwise. Silent fallback is good
     * engineering and bad product — the result is honest only if the screen can
     * say which one produced it.
     *
     * NEEDS_ACCOUNT should now be rare — guest sign-in is gone, so a session
     * normally carries a token. It stays because a token can still be absent:
     * a retired guest session from an older install, or one the portal has
     * dropped, and the portal attributes and rate limits AI spend per caller, so
     * there is nothing to send such a request as.
     */
    enum class AiAvailability { READY, NOT_CONFIGURED, OFFLINE, NEEDS_ACCOUNT }

    suspend fun availability(): AiAvailability = when {
        !isConfigured -> AiAvailability.NOT_CONFIGURED
        session.token() == null -> AiAvailability.NEEDS_ACCOUNT
        !isOnline() -> AiAvailability.OFFLINE
        else -> AiAvailability.READY
    }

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

        val body = buildJsonObject {
            put("kind", "soil")
            put("crop", crop.label)
            put("languageTag", languageTag)
            grounding?.takeIf { it.isNotBlank() }?.let { put("grounding", it) }
            putJsonArray("readings") {
                params.forEach { p ->
                    addJsonObject {
                        put("display", p.key.display)
                        put("value", p.value)
                        put("unit", p.unit)
                        put("level", p.level.name.lowercase())
                    }
                }
            }
        }

        val text = post(body) ?: return null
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
    /** The AI's leaf answer: farmer-facing text plus language-independent codes
     *  the diagnosis engine can weigh. */
    data class LeafAi(val findings: List<String>, val signs: Set<LeafSign>, val pattern: YellowPattern)

    suspend fun analyzeLeaf(imagePaths: List<String>, languageTag: String): LeafAi? {
        if (!canUseAi || imagePaths.isEmpty()) return null
        val images = imagePaths.take(3).mapNotNull { imageBase64(it) }
        if (images.isEmpty()) return null

        val body = buildJsonObject {
            put("kind", "leaf")
            put("languageTag", languageTag)
            putJsonArray("images") { images.forEach { add(it) } }
        }

        val text = post(body) ?: return null
        val dto = runCatching { json.decodeFromString(LeafDto.serializer(), text) }.getOrNull() ?: return null
        val findings = dto.findings.filter { it.isNotBlank() }.take(3)
        if (findings.isEmpty()) return null
        return LeafAi(
            findings = findings,
            signs = dto.signs.mapNotNull { leafSignOf(it) }.toSet(),
            pattern = patternOf(dto.affected),
        )
    }

    // Codes are a fixed vocabulary the portal asks the model for (portal/ai.js);
    // anything else is ignored rather than guessed at.
    private fun leafSignOf(code: String): LeafSign? = when (code.trim().lowercase()) {
        "healthy" -> LeafSign.Healthy
        "uniform_yellowing" -> LeafSign.UniformYellowing
        "interveinal_chlorosis" -> LeafSign.InterveinalChlorosis
        "margin_scorch" -> LeafSign.MarginScorch
        "purple_tint" -> LeafSign.PurpleTint
        "spots" -> LeafSign.Spots
        "lesions" -> LeafSign.Lesions
        "necrosis" -> LeafSign.Necrosis
        "wilting" -> LeafSign.Wilting
        "pest_damage" -> LeafSign.PestDamage
        else -> null
    }

    private fun patternOf(code: String?): YellowPattern = when (code?.trim()?.lowercase()) {
        "old" -> YellowPattern.OldLeaves
        "young" -> YellowPattern.YoungLeaves
        "all" -> YellowPattern.AllLeaves
        "none" -> YellowPattern.NoYellowing
        else -> YellowPattern.Unknown
    }

    // --- Low-level call ---
    private suspend fun post(body: JsonObject): String? = withContext(Dispatchers.IO) {
        // The endpoint requires a signed-in caller so AI spend can be attributed
        // and capped. A guest simply gets the on-device advice instead.
        val token = session.token() ?: return@withContext null
        val request = Request.Builder()
            .url(baseUrl.trimEnd('/') + "/api/v1/advisory/generate")
            .header("Authorization", "Bearer $token")
            .post(body.toString().toRequestBody("application/json".toMediaType()))
            .build()

        runCatching {
            client.newCall(request).execute().use { resp ->
                if (resp.isSuccessful) resp.body?.string() else null
            }
        }.getOrNull()
    }

    /**
     * Decode a camera photo small enough to send, WITHOUT first loading it whole.
     *
     * This used to be `BitmapFactory.decodeFile(path)` and then a scale down to
     * 768 — which means the full-resolution frame was allocated in memory purely
     * to be thrown away a line later. A 50 MP photo is 8160x6120, and at
     * ARGB_8888 that is roughly 200 MB for one bitmap. Phones in our market ship
     * 50-200 MP sensors as standard, so this was an OutOfMemoryError waiting for
     * a farmer with a good handset, on the one screen that needs a camera.
     *
     * Two passes instead: `inJustDecodeBounds` reads the header and allocates no
     * pixels, then `inSampleSize` decodes at the smallest power-of-two reduction
     * that still leaves at least [maxDim] to scale down from. The exact resize
     * afterwards is unchanged, so the bytes that reach the model are identical —
     * only the peak memory differs, by two orders of magnitude.
     *
     * LeafAnalyzer already sampled its decode; this path was simply missed.
     */
    private fun imageBase64(path: String): String? {
        val maxDim = 768

        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        runCatching { BitmapFactory.decodeFile(path, bounds) }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null

        val opts = BitmapFactory.Options().apply {
            inSampleSize = sampleSizeFor(bounds.outWidth, bounds.outHeight, maxDim)
        }
        val bmp = runCatching { BitmapFactory.decodeFile(path, opts) }.getOrNull() ?: return null
        val scale = min(1f, maxDim.toFloat() / maxOf(bmp.width, bmp.height))
        val scaled = if (scale < 1f)
            Bitmap.createScaledBitmap(bmp, (bmp.width * scale).toInt(), (bmp.height * scale).toInt(), true)
        else bmp
        val out = ByteArrayOutputStream()
        scaled.compress(Bitmap.CompressFormat.JPEG, 85, out)
        bmp.recycle()
        return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }

    /**
     * Largest power-of-two reduction that still leaves the longer edge at or
     * above [maxDim], so the exact scale afterwards is always downward and never
     * upsamples. BitmapFactory rounds a non-power-of-two down to one anyway, so
     * computing it here is what actually happens rather than a hint.
     */
    private fun sampleSizeFor(width: Int, height: Int, maxDim: Int): Int {
        var sample = 1
        while (maxOf(width, height) / (sample * 2) >= maxDim) sample *= 2
        return sample
    }

    private fun kindOf(s: String) = when (s.lowercase().trim()) {
        "fertilizer", "fertiliser" -> RecommendationKind.Fertilizer
        "amendment" -> RecommendationKind.Amendment
        "irrigation" -> RecommendationKind.Irrigation
        else -> RecommendationKind.Practice
    }

    @Serializable
    private data class AdviceDto(val summary: String = "", val recommendations: List<RecDto> = emptyList())

    @Serializable
    private data class RecDto(val kind: String = "practice", val title: String = "", val dose: String? = null, val reason: String = "")

    @Serializable
    private data class LeafDto(
        val findings: List<String> = emptyList(),
        val signs: List<String> = emptyList(),
        val affected: String? = null,
    )
}
