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

## Where the key lives (F23)

**The app never holds the Gemini key.** It used to: `GEMINI_API_KEY` went from
`local.properties` into `BuildConfig` and then into a `?key=` URL parameter,
which meant the key shipped inside every APK, extractable by anyone who
downloaded it, with no way to tell whose usage was whose.

> ⚠ **Rotate the key as part of this move.** A live key (prefix `AQ.Ab8…`) is in
> commit `9bc81d6`, an ancestor of `origin/main` — see the incident note in
> [MEMORY.md](MEMORY.md). F23 stops the app *shipping* a key; it does nothing
> about the one already in history. Issue a new key, put it only in the portal's
> environment, and delete the old one. The `GEMINI_API_KEY` **repository secret
> is now unused** by `android.yml` and should be removed rather than left lying
> around.

The key now exists **only in the portal's environment**:

```bash
# portal environment (Secret Manager in deployment, never in the repo)
GEMINI_API_KEY=...
GEMINI_MODEL=gemini-3-flash-preview   # optional; this is the default
```

The app posts structured readings to `POST /api/v1/advisory/generate` and gets
structured advice back. Consequences worth knowing:

- **The app sends data, never prompts.** Prompts are built in `portal/ai.js`. A
  proxy that forwarded arbitrary text would be a free general-purpose LLM gateway
  for anyone holding a grower token.
- **Sign-in is required.** The endpoint is behind `anyAuth`, so AI spend is
  attributable and rate-limited (60 requests/hour per caller). **Guests get the
  on-device rule engine** — the same path everyone gets offline.
- **No key configured → `503 ai_unavailable`**, and the app falls back locally.
  A build with no `PORTAL_BASE_URL` has no AI at all, by design.
- Usage is logged as an `ai.generate` event with token counts, for cost attribution.
- Model: **`gemini-3-flash-preview`** (multimodal). Requests use
  `responseMimeType: application/json` and `thinkingConfig.thinkingBudget: 0`.
- Leaf images are downscaled to ≤768 px JPEG before upload (max 3 per call).

## Language

AI output language follows the in-app language (`util/LocaleHelper`,
Settings → Language → System / English / हिन्दी). The selected language tag
(`Locale.getDefault().language`) is passed to Gemini, so a Hindi user gets Hindi
summaries, recommendations and leaf findings even though some static UI strings
are still English (full string externalisation is a remaining i18n task).

## Code map
```
app  data/ai/GeminiClient.kt        posts readings to the portal (adviseSoil, analyzeLeaf),
                                    online check, image downscale + encode
app  data/ai/SoilAdvisor.kt         enrich(result, lang) → AI advice or unchanged
app  data/analyzer/LeafAnalyzer.kt  AI vision → colour-heuristic fallback
app  util/LocaleHelper.kt           in-app locale
portal  ai.js                       holds the key, builds the prompts, rate limits,
                                    logs spend — POST /api/v1/advisory/generate
portal  advisory.js                 grounding corpus + dose validation (F10)
```
