# PHYTOSPEX — AI layer (Gemini + offline)

The app **uses both** an online AI and an offline fallback, chosen automatically
by connectivity:

| | Online (internet) | Offline (no internet) |
|--|--|--|
| **Soil advice** | Gemini rewrites the summary + fertilizer/treatment recommendations, in the app language | Local rule engine (`RecommendationEngine`) |
| **Leaf photos** | Gemini vision → deficiency / pest / disease findings, in the app language | On-device colour heuristic (greenness / yellowing / paleness) |
| **Soil values** (pH, N, P, K, …) | **Always local** — measured from the 8-LED Vis–NIR scan by `BaselineSoilAnalyzer`. Gemini only interprets them; it never invents numbers. | same |

The switch is transparent: `GeminiClient.isOnline()` checks the phone's default
network (the device Wi-Fi AP has no internet and isn't the default, so this stays
correct while connected to a PHYTOSPEX). Any failure falls back to offline.

## Configure the key

The Gemini key is a **secret** and lives only in `android-app/local.properties`
(gitignored — never committed):

```properties
GEMINI_API_KEY=your-key-here
GEMINI_MODEL=gemini-3-flash-preview
```

`build.gradle.kts` reads these into `BuildConfig`. An empty key simply disables
the AI layer — the app stays fully functional on the offline path.

- API: Google **Generative Language API** (`generativelanguage.googleapis.com`),
  authenticated with `?key=`.
- Model: **`gemini-3-flash-preview`** (multimodal; verified working on the
  provided key — the 2.x models return 404/"not available to new users").
- Requests use `responseMimeType: application/json` for clean parsing and
  `thinkingConfig.thinkingBudget: 0` to keep free-tier latency + token use low.
- Leaf images are downscaled to ≤768 px JPEG before upload (max 3 per call).

## Language

AI output language follows the in-app language (`util/LocaleHelper`,
Settings → Language → System / English / हिन्दी). The selected language tag
(`Locale.getDefault().language`) is passed to Gemini, so a Hindi user gets Hindi
summaries, recommendations and leaf findings even though some static UI strings
are still English (full string externalisation is a remaining i18n task).

## Code map
```
data/ai/GeminiClient.kt   REST calls (adviseSoil, analyzeLeaf), online check, image encode
data/ai/SoilAdvisor.kt    enrich(result, lang) → Gemini advice or unchanged
data/analyzer/LeafAnalyzer.kt   Gemini vision → colour-heuristic fallback
util/LocaleHelper.kt      in-app locale
```
