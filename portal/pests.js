// Disease/pest identification service (Phase D · item 4).
//
// Maps a crop + symptom text (typed, or the app's Gemini leaf-check `findings`)
// to the curated catalog (knowledge/pests.js), returning ranked candidates each
// with a safety-first management plan (cultural/IPM first, then chemical with
// PHI + caution) and citations. This grounds the free-text AI leaf check the
// same way advisory.js grounds soil advice — the identification is a suggestion
// to confirm, never an autonomous spray instruction.
//
// Pure functions over the catalog — deterministic and unit-testable.

const C = require("./knowledge/pests");

const cropKey = (c) => String(c || "").trim().toLowerCase();
const round = (x, dp = 2) => (x == null || isNaN(x) ? null : Math.round(x * 10 ** dp) / 10 ** dp);

// Significant tokens from a symptom phrase (drop tiny stop-ish words).
const STOP = new Set(["the", "and", "with", "for", "are", "was", "has", "have", "on", "in", "of", "to", "a", "an", "is", "at", "by", "or"]);
function tokens(s) {
  return String(s || "").toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !STOP.has(w));
}

function citationsFor(ids) {
  const seen = new Set(), out = [];
  (ids || []).forEach((id) => { if (!seen.has(id) && C.SOURCES[id]) { seen.add(id); out.push(C.SOURCES[id]); } });
  return out;
}

// Build the searchable query text from typed text + AI findings + symptom list.
function queryText({ text, findings, symptoms }) {
  return [text, ...(Array.isArray(findings) ? findings : []), ...(Array.isArray(symptoms) ? symptoms : [])]
    .filter(Boolean).join(" . ").toLowerCase();
}

// Score one entry's SYMPTOM signal against the query (crop bonus is applied
// separately in identify()). Returns { symptomScore, matchedSymptoms }. Only a
// symptom-based signal counts as a real match — a crop match alone does not.
function scoreEntry(entry, qText, qTokens) {
  let symptomScore = 0;
  const matched = [];
  // Phrase hits (strong): the whole symptom phrase appears in the query text.
  for (const sym of entry.symptoms) {
    if (qText.includes(sym.toLowerCase())) { symptomScore += 2; matched.push(sym); continue; }
    // Token overlap (weaker): share ≥1 significant word with the symptom phrase.
    const symToks = tokens(sym);
    const overlap = symToks.filter((t) => qTokens.has(t));
    if (overlap.length) { symptomScore += 0.6 * overlap.length; matched.push(sym); }
  }
  // Name / pathogen mention in the query is a strong signal.
  if (entry.name && qText.includes(entry.name.toLowerCase())) symptomScore += 2.5;
  if (entry.pathogen && qTokens.has(tokens(entry.pathogen)[0])) symptomScore += 1;
  return { symptomScore, matchedSymptoms: [...new Set(matched)] };
}

const publicEntry = (e) => ({
  id: e.id, type: e.type, name: e.name, pathogen: e.pathogen || null,
  crops: e.crops, severity: e.severity,
  favorableConditions: e.favorableConditions,
  cultural: e.cultural, chemical: e.chemical, ipmNote: e.ipmNote,
  citations: citationsFor(e.citationIds),
});

// identify({ crop, text?, findings?[], symptoms?[] }) → ranked candidates.
function identify(query = {}) {
  const crop = cropKey(query.crop);
  const qText = queryText(query);
  const qTokens = new Set(tokens(qText));
  const hasSignal = qTokens.size > 0;

  // Only entries with an actual symptom signal are real matches; the crop match
  // adjusts ranking but can't by itself make something a match.
  let scored = C.ENTRIES
    .map((e) => {
      const { symptomScore, matchedSymptoms } = scoreEntry(e, qText, qTokens);
      const cropBonus = crop ? (e.crops.map(cropKey).includes(crop) ? 1.5 : -0.5) : 0;
      return { entry: e, symptomScore, matchedSymptoms, score: symptomScore + cropBonus };
    })
    .filter((s) => s.symptomScore > 0);

  // No symptom match (or no symptoms given) → fall back to "common problems for this crop".
  let fallback = false;
  if (!scored.length && crop) {
    fallback = true;
    scored = C.ENTRIES.filter((e) => e.crops.map(cropKey).includes(crop)).map((e) => ({ entry: e, score: 0.3, matchedSymptoms: [] }));
  }

  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, 5);
  const maxScore = top.length ? Math.max(...top.map((s) => s.score)) : 1;

  const candidates = top.map((s) => ({
    ...publicEntry(s.entry),
    matchedSymptoms: s.matchedSymptoms,
    // Confidence relative to the best match; capped, and low when it's a fallback.
    confidence: fallback ? 0.15 : round(Math.min(1, s.score / Math.max(maxScore, 4)), 2),
  }));

  return {
    apiVersion: 1,
    source: "phytospex-pest-catalog",
    catalogVersion: C.CATALOG_VERSION,
    crop: query.crop || null,
    query: { text: query.text || null, findings: query.findings || [], symptoms: query.symptoms || [] },
    matched: !fallback && candidates.length > 0,
    fallback,
    candidates,
    citations: citationsFor([...new Set(top.flatMap((s) => s.entry.citationIds || []))]),
    safetyFirst: true,
    disclaimer: C.DISCLAIMER,
    note: !hasSignal
      ? "No symptoms given — showing common problems for the crop; describe symptoms or run the leaf check for a real match."
      : fallback
        ? "No catalog match for those symptoms; showing common problems for the crop to consider."
        : "Suggested matches — confirm the diagnosis before any spray; try IPM/cultural measures first.",
  };
}

function registerPestRoutes(app, { anyAuth }) {
  // Identify from symptoms / AI leaf-check findings (grower or staff).
  app.post("/api/v1/pests/identify", anyAuth, (req, res) => {
    const b = req.body || {};
    if ((b.findings && !Array.isArray(b.findings)) || (b.symptoms && !Array.isArray(b.symptoms)))
      return res.status(400).json({ error: "bad_request", message: "findings/symptoms must be arrays of strings." });
    res.json(identify({ crop: b.crop, text: b.text, findings: b.findings, symptoms: b.symptoms }));
  });

  // Browse the catalog, optionally filtered by crop.
  app.get("/api/v1/pests/catalog", anyAuth, (req, res) => {
    const crop = cropKey(req.query.crop);
    const list = C.ENTRIES.filter((e) => !crop || e.crops.map(cropKey).includes(crop));
    res.json({ catalogVersion: C.CATALOG_VERSION, count: list.length, entries: list.map(publicEntry), disclaimer: C.DISCLAIMER });
  });

  // One entry's detail.
  app.get("/api/v1/pests/:id", anyAuth, (req, res) => {
    const e = C.ENTRIES.find((x) => x.id === req.params.id);
    if (!e) return res.status(404).json({ error: "not_found" });
    res.json({ catalogVersion: C.CATALOG_VERSION, ...publicEntry(e), disclaimer: C.DISCLAIMER });
  });
}

module.exports = { identify, registerPestRoutes, publicEntry };
