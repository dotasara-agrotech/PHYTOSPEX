// F23 — server-side AI generation.
//
// The Gemini key used to be compiled into the Android APK (BuildConfig.
// GEMINI_API_KEY, passed as ?key= in the URL). Anyone who downloaded the app
// could extract it and spend against our quota, and there was no way to see who
// was spending what. The key now lives here, in the portal's environment only.
//
// The app does NOT send prompts. It sends structured readings and the portal
// builds the prompt. That is deliberate: a proxy that forwards arbitrary text
// would be a free general-purpose LLM gateway for anyone holding a grower
// token. Constraining the request shape keeps this an *agronomy* endpoint.
//
// With no GEMINI_API_KEY set the endpoint reports 503 ai_unavailable, and the
// app falls back to its on-device rule engine — the same path it uses offline.
const MODEL = () => process.env.GEMINI_MODEL || "gemini-3-flash-preview";
const KEY = () => (process.env.GEMINI_API_KEY || "").trim();

// Per-caller ceiling. AI spend is real money and a compromised or buggy client
// should cost us a bounded amount. In-memory and therefore per-instance, which
// is the right trade for now: it caps the blast radius without adding a store.
const WINDOW_MS = 60 * 60 * 1000;
const MAX_PER_WINDOW = 60;
const hits = new Map(); // callerId -> number[] (timestamps)

function rateLimited(callerId) {
  const now = Date.now();
  // Sweep every caller, not just this one. Filtering only the current caller's
  // list left an entry behind for every account that ever asked once and never
  // came back — a map keyed by user id that only ever grows, in a process meant
  // to run for months. The sweep is over callers, not requests, and each list is
  // capped at MAX_PER_WINDOW, so it stays cheap at any plausible portal size.
  for (const [id, times] of hits) {
    const live = times.filter((t) => now - t < WINDOW_MS);
    if (live.length) hits.set(id, live);
    else hits.delete(id);
  }
  const recent = hits.get(callerId) || [];
  if (recent.length >= MAX_PER_WINDOW) return true;
  recent.push(now);
  hits.set(callerId, recent);
  return false;
}

const LANGUAGES = { hi: "Hindi (Devanagari script)", en: "English" };
const languageName = (tag) => LANGUAGES[String(tag || "en").toLowerCase()] || LANGUAGES.en;

const fmt = (v) => (Math.abs(v) >= 100 ? String(Math.round(v)) : Number(v).toFixed(1));

/** Readings → the one-line summary the prompt quotes. Defensive: the app is not
 *  the only possible caller and a malformed entry must not throw. */
function readingsLine(readings) {
  return (readings || [])
    .filter((r) => r && r.display && Number.isFinite(Number(r.value)))
    .map((r) => `${r.display} ${fmt(Number(r.value))}${r.unit || ""} (${String(r.level || "").toLowerCase()})`)
    .join("; ");
}

function soilPrompt({ readings, cropLabel, languageTag, grounding }) {
  const groundingBlock = grounding && String(grounding).trim()
    ? `\n\n${grounding}\n\nStay within those envelopes. If a reading has no grounding line above, ` +
      "give a practice recommendation rather than a number you cannot source.\n\n"
    : " ";
  return (
    "You are an agronomy assistant for Indian smallholder farmers. Based on these " +
    "soil readings from an optical (light-based) sensor, give practical advice. " +
    `Crop: ${cropLabel}. Readings: ${readingsLine(readings)}.` + groundingBlock +
    'Respond ONLY as JSON: {"summary":"one short line","recommendations":' +
    '[{"kind":"fertilizer|amendment|irrigation|practice","title":"","dose":"","reason":""}]}. ' +
    "Give 2-4 recommendations, most important first, with realistic per-acre doses. " +
    `Write all text in ${languageName(languageTag)}.`
  );
}

// Fixed, language-independent vocabulary the app's diagnosis engine weighs
// (android DiagnosisEngine). Findings are prose for the farmer; signs/affected
// are codes, so a Hindi answer and an English one feed the engine the same way.
const LEAF_SIGNS = [
  "healthy", "uniform_yellowing", "interveinal_chlorosis", "margin_scorch", "purple_tint",
  "spots", "lesions", "necrosis", "wilting", "pest_damage",
];
const LEAF_AFFECTED = ["old", "young", "all", "none", "unknown"];

function leafPrompt({ languageTag }) {
  return (
    "You are a crop-health assistant. These are leaf photos of a farmer's crop. " +
    "Identify likely nutrient deficiency, pest, or disease signs, or confirm the plant looks " +
    "healthy. Respond ONLY as JSON: " +
    '{"findings":["short finding","..."],"signs":["code","..."],"affected":"code"}. ' +
    `Give 1-3 plain findings a farmer can act on. Write the findings in ${languageName(languageTag)}. ` +
    `"signs" lists every visible sign using ONLY these codes: ${LEAF_SIGNS.join(", ")}. ` +
    `"affected" says which leaves show yellowing, using ONLY one of: ${LEAF_AFFECTED.join(", ")} ` +
    '(old = lower/older leaves, young = new top leaves; "unknown" if the photos do not show it).'
  );
}

/** Keep only codes from the fixed vocabulary — never pass model free text on as a code. */
function cleanLeafCodes(parsed) {
  const signs = (parsed && Array.isArray(parsed.signs) ? parsed.signs : [])
    .map((x) => String(x).trim().toLowerCase())
    .filter((x, i, a) => LEAF_SIGNS.includes(x) && a.indexOf(x) === i);
  const a = parsed && String(parsed.affected || "").trim().toLowerCase();
  return { signs, affected: LEAF_AFFECTED.includes(a) ? a : "unknown" };
}

async function callGemini({ parts, maxTokens }) {
  const url =
    "https://generativelanguage.googleapis.com/v1beta/models/" +
    `${MODEL()}:generateContent`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      // Header, not a query parameter: keys in URLs end up in access logs.
      "x-goog-api-key": KEY(),
    },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: {
        temperature: 0.4,
        maxOutputTokens: maxTokens,
        responseMimeType: "application/json",
        thinkingConfig: { thinkingBudget: 0 },
      },
    }),
  });
  if (!res.ok) return { ok: false, status: res.status };
  const body = await res.json().catch(() => null);
  const text = body?.candidates?.[0]?.content?.parts?.[0]?.text;
  return { ok: true, text, usage: body?.usageMetadata || null };
}

const parseJson = (text) => {
  try { return JSON.parse(text); } catch { return null; }
};

function registerAiRoutes(app, { anyAuth, db }) {
  /**
   * POST /api/v1/advisory/generate
   * Body: { kind: "soil" | "leaf", crop?, languageTag?, grounding?,
   *         readings?: [{display, value, unit, level}], images?: [base64 jpeg] }
   *
   * → soil: { summary, recommendations:[{kind,title,dose,reason}] }
   * → leaf: { findings: [string], signs: [code], affected: code }  (codes: LEAF_SIGNS / LEAF_AFFECTED)
   *
   * 503 ai_unavailable when no key is configured — the app then uses its local
   * rule engine, so this degrades rather than fails.
   */
  app.post("/api/v1/advisory/generate", anyAuth, async (req, res) => {
    if (!KEY()) {
      return res.status(503).json({ error: "ai_unavailable", message: "AI is not configured." });
    }
    const callerId = req.userId || (req.staff && req.staff.id) || "anonymous";
    if (rateLimited(callerId)) {
      return res.status(429).json({ error: "rate_limited", message: "Too many AI requests. Try later." });
    }

    const b = req.body || {};
    const kind = String(b.kind || "").trim();
    const languageTag = String(b.languageTag || "en");

    try {
      if (kind === "soil") {
        const readings = Array.isArray(b.readings) ? b.readings : [];
        if (!readings.length) {
          return res.status(400).json({ error: "bad_request", message: "readings must be a non-empty array." });
        }
        const prompt = soilPrompt({
          readings,
          cropLabel: String(b.crop || "General"),
          languageTag,
          grounding: b.grounding,
        });
        const out = await callGemini({ parts: [{ text: prompt }], maxTokens: 900 });
        if (!out.ok) return res.status(502).json({ error: "upstream", message: `AI upstream ${out.status}.` });
        const parsed = parseJson(out.text || "");
        if (!parsed || !parsed.summary) {
          return res.status(502).json({ error: "unusable_response", message: "AI returned nothing usable." });
        }
        logUsage(db, req, "soil", out.usage);
        return res.json({
          summary: String(parsed.summary),
          recommendations: Array.isArray(parsed.recommendations) ? parsed.recommendations : [],
        });
      }

      if (kind === "leaf") {
        const images = (Array.isArray(b.images) ? b.images : []).slice(0, 3).filter((s) => typeof s === "string" && s.length);
        if (!images.length) {
          return res.status(400).json({ error: "bad_request", message: "images must be a non-empty array." });
        }
        const parts = [{ text: leafPrompt({ languageTag }) }].concat(
          images.map((data) => ({ inline_data: { mime_type: "image/jpeg", data } })),
        );
        const out = await callGemini({ parts, maxTokens: 500 });
        if (!out.ok) return res.status(502).json({ error: "upstream", message: `AI upstream ${out.status}.` });
        const parsed = parseJson(out.text || "");
        const findings = (parsed && Array.isArray(parsed.findings) ? parsed.findings : [])
          .filter((f) => typeof f === "string" && f.trim())
          .slice(0, 3);
        if (!findings.length) {
          return res.status(502).json({ error: "unusable_response", message: "AI returned nothing usable." });
        }
        logUsage(db, req, "leaf", out.usage);
        return res.json({ findings, ...cleanLeafCodes(parsed) });
      }

      return res.status(400).json({ error: "bad_request", message: 'kind must be "soil" or "leaf".' });
    } catch (e) {
      // Never leak upstream detail to the app; it only needs "fall back locally".
      return res.status(502).json({ error: "upstream", message: "AI request failed." });
    }
  });
}

/** Cost attribution: who spent how many tokens on what. */
function logUsage(db, req, kind, usage) {
  if (!db || typeof db.logEvent !== "function") return;
  const orgId = req.staff ? req.staff.orgId || null
    : (req.userId && db.findUserById && (db.findUserById(req.userId) || {}).orgId) || null;
  db.logEvent("ai.generate", `AI ${kind} advice generated`, orgId, {
    kind,
    userId: req.userId || null,
    promptTokens: usage?.promptTokenCount ?? null,
    outputTokens: usage?.candidatesTokenCount ?? null,
    totalTokens: usage?.totalTokenCount ?? null,
    model: MODEL(),
  });
}

module.exports = { registerAiRoutes, _internals: { soilPrompt, leafPrompt, cleanLeafCodes, readingsLine, rateLimited, MAX_PER_WINDOW } };
