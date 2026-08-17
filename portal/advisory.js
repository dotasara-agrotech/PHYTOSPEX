// Advisory grounding service (Phase D · item 1: RAG grounding).
//
// Turns the curated agronomy corpus (knowledge/agronomy.js) into three things
// the app/AI layer consumes so soil advice is TRUSTWORTHY and DEFENSIBLE:
//
//   1. retrieve()  — a retriever (query → ranked authoritative passages). The
//      interface is deliberately generic so the curated matcher here can later
//      be swapped for a vector/embeddings index over real source PDFs without
//      changing callers.
//   2. ground()    — bundles the retrieved passages + crop nutrient targets +
//      per-nutrient SAFE ENVELOPES + citations + a compact `promptContext`
//      string the app injects into the Gemini prompt to CONSTRAIN generation.
//   3. validateRecommendations() — checks a proposed set of product doses
//      against the source-backed envelopes and flags/clamps anything that
//      exceeds the authoritative safe maximum (a guard against hallucinated or
//      unsafe doses, complementing the app's DoseGuard).
//
// Pure functions over the corpus — deterministic and fully unit-testable.

const K = require("./knowledge/agronomy");

// How far above the crop's recommended nutrient a total may go before it's
// treated as unsafe over-application (hard ceiling). 1.5 = +50%.
const SAFE_MAX_FACTOR = Number(process.env.ADVISORY_SAFE_MAX_FACTOR || 1.5);
// Band around the recommendation considered "on target".
const OK_LO = 0.75, OK_HI = 1.25;

const round = (x, dp = 1) => (x == null || isNaN(x) ? null : Math.round(x * 10 ** dp) / 10 ** dp);
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const cropKey = (c) => String(c || "").trim().toLowerCase();

// Deficiency = same definition the fleet/analytics use, kept consistent.
function isDeficient(key, level) {
  return level === "Low" || (key === "Ph" && level === "High") || (key === "Salinity" && level === "High");
}

// Resolve the citation objects for a list of ids (dedup, preserve order).
function citationsFor(ids) {
  const seen = new Set();
  const out = [];
  (ids || []).forEach((id) => {
    if (seen.has(id) || !K.SOURCES[id]) return;
    seen.add(id);
    out.push(K.SOURCES[id]);
  });
  return out;
}

// --- 1. RETRIEVER ------------------------------------------------------------
// query = { crop, parameters: [{ key, level, value? }] }
// Returns ranked passages: the interpretation rules whose (parameter, level)
// [and optional crop filter] match the scan, most-actionable first.
function retrieve(query = {}) {
  const params = Array.isArray(query.parameters) ? query.parameters : [];
  const crop = cropKey(query.crop);
  const byKeyLevel = new Map(); // "key|level" -> the param (for value lookup)
  params.forEach((p) => { if (p && p.key) byKeyLevel.set(`${p.key}|${p.level}`, p); });

  const hits = [];
  for (const rule of K.INTERPRETATIONS) {
    if (rule.crops && crop && !rule.crops.map(cropKey).includes(crop)) continue;
    // does any scanned parameter match this rule's parameter + one of its levels?
    const matched = params.find((p) => p && p.key === rule.parameter && rule.levels.includes(p.level));
    if (!matched) continue;
    const deficient = isDeficient(matched.key, matched.level);
    hits.push({
      id: rule.id,
      parameter: rule.parameter,
      level: matched.level,
      value: matched.value ?? null,
      finding: rule.finding,
      action: rule.action,
      note: rule.note || null,
      citations: citationsFor(rule.citationIds),
      // score: actionable deficiencies rank above informational matches.
      score: deficient ? 1.0 : 0.6,
    });
  }
  return hits.sort((a, b) => b.score - a.score);
}

// --- 2. GROUNDING ------------------------------------------------------------
// Compact, source-cited grounding for a scan. The app injects `promptContext`
// into the Gemini prompt and uses `doseEnvelopes` / `cropNutrients` to keep the
// generated advice inside authoritative bounds.
function ground(query = {}) {
  const passages = retrieve(query);
  const crop = cropKey(query.crop);
  const cropNut = K.CROP_NUTRIENTS[crop] || null;

  // Per-nutrient / per-amendment safe envelopes drawn from the matched rules.
  const doseEnvelopes = passages
    .filter((p) => p.action && p.action.ratePerAcre)
    .map((p) => ({
      forParameter: p.parameter,
      level: p.level,
      product: p.action.product,
      nutrient: p.action.nutrient,
      ratePerAcre: p.action.ratePerAcre,
      method: p.action.method,
      timing: p.action.timing,
    }));

  const citationIds = new Set();
  passages.forEach((p) => p.citations.forEach((c) => citationIds.add(c.id)));
  if (cropNut) (cropNut.citationIds || []).forEach((id) => citationIds.add(id));

  return {
    apiVersion: 1,
    source: "phytospex-advisory-grounding",
    corpusVersion: K.CORPUS_VERSION,
    crop: query.crop || null,
    cropRecognized: !!cropNut,
    passages,
    doseEnvelopes,
    cropNutrients: cropNut ? { crop, ...cropNut, citations: citationsFor(cropNut.citationIds) } : null,
    citations: [...citationIds].map((id) => K.SOURCES[id]),
    promptContext: buildPromptContext(passages, cropNut, crop),
    disclaimer: K.DISCLAIMER,
  };
}

// The string the app drops into the LLM prompt to constrain it to sources.
function buildPromptContext(passages, cropNut, crop) {
  const lines = ["AUTHORITATIVE GROUNDING — base every recommendation on these and cite the [source]; do not exceed the stated per-acre envelopes:"];
  if (cropNut)
    lines.push(`- [${(cropNut.citationIds || ["ICAR_POP"])[0]}] ${crop} nutrient target ≈ ${cropNut.n}-${cropNut.p}-${cropNut.k} N-P₂O₅-K₂O ${cropNut.unit}. ${cropNut.note}`);
  passages.forEach((p) => {
    const r = p.action && p.action.ratePerAcre;
    const cite = (p.citations[0] && p.citations[0].id) || "ICAR_POP";
    const dose = r ? ` → ${p.action.product} ${r.min}–${r.max} ${r.unit}` : "";
    lines.push(`- [${cite}] ${p.parameter} ${p.level}: ${p.finding}${dose}. ${p.action ? p.action.timing : ""}`.trim());
  });
  if (passages.length === 0 && !cropNut)
    lines.push("- No deficiency matched a corpus rule; give general good-practice advice and say so.");
  lines.push("If a computed dose would fall outside an envelope, clamp it and say why.");
  return lines.join("\n");
}

// --- 3. DOSE VALIDATION ------------------------------------------------------
// Normalise loosely-typed product names from the app/LLM to corpus keys.
const PRODUCT_ALIASES = [
  [/(di.?ammonium|^dap$|\bdap\b)/, "dap"],
  [/(single.?super|^ssp$|\bssp\b)/, "ssp"],
  [/(muriate|^mop$|\bmop\b|potassium chloride)/, "mop"],
  [/(sulphate of potash|^sop$|\bsop\b|potassium sulphate)/, "sop"],
  [/(ammonium sulphate|\bason\b)/, "ammonium_sulphate"],
  [/(zinc)/, "zinc_sulphate"],
  [/(borax|boron)/, "borax"],
  [/(urea)/, "urea"],
  [/(gypsum)/, "gypsum"],
  [/(lime|calcium carbonate)/, "lime"],
  [/(fym|farm.?yard|compost|manure)/, "fym"],
];
function normalizeProduct(name) {
  const s = String(name || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  for (const [re, key] of PRODUCT_ALIASES) if (re.test(s)) return key;
  return s.replace(/\s+/g, "_") || "unknown";
}

// Amendment envelopes keyed by product (from the Class-1 rules), for validating
// non-NPK products (lime/gypsum/fym) that aren't covered by the crop NPK target.
function amendmentEnvelope(product) {
  const rule = K.INTERPRETATIONS.find((r) => r.action && r.action.product === product && r.action.ratePerAcre);
  return rule ? { ...rule.action.ratePerAcre, forParameter: rule.parameter } : null;
}

// items: [{ product, dosePerAcre }]  (dosePerAcre in kg/acre of the product)
function validateRecommendations({ crop, items } = {}) {
  const list = Array.isArray(items) ? items : [];
  const ck = cropKey(crop);
  const cropNut = K.CROP_NUTRIENTS[ck] || null;
  const applied = { N: 0, P2O5: 0, K2O: 0 }; // nutrient kg/acre accumulated from NPK products

  const outItems = list.map((it) => {
    const product = normalizeProduct(it.product);
    const dose = Number(it.dosePerAcre);
    const content = K.PRODUCT_NUTRIENTS[product];
    const base = { input: it.product ?? null, product, dosePerAcre: isNaN(dose) ? null : dose };

    if (isNaN(dose) || dose < 0)
      return { ...base, kind: "invalid", status: "invalid", note: "dosePerAcre must be a non-negative number." };

    // NPK / micronutrient products: convert to nutrient and accumulate.
    if (content) {
      const nutrientsSupplied = {};
      Object.entries(content).forEach(([nut, frac]) => {
        const kg = round(dose * frac, 2);
        nutrientsSupplied[nut] = kg;
        if (applied[nut] != null) applied[nut] += kg;
      });
      return { ...base, kind: "fertilizer", nutrientsSupplied, status: "counted" };
    }

    // Amendments (lime/gypsum/fym…): validate directly against the Class-1 envelope.
    const env = amendmentEnvelope(product);
    if (env) {
      let status = "within", clampedDosePerAcre = null, note = null;
      if (dose > env.max) { status = "above_max"; clampedDosePerAcre = env.max; note = `Exceeds the safe maximum (${env.max} ${env.unit}); clamp to ${env.max}.`; }
      else if (dose < env.min) { status = "below_min"; note = `Below the effective minimum (${env.min} ${env.unit}); may be too little to correct the problem.`; }
      return { ...base, kind: "amendment", envelope: env, status, clampedDosePerAcre, note };
    }

    return { ...base, kind: "unknown", status: "unknown", note: "Product not in the corpus — cannot validate its dose." };
  });

  // Compare accumulated NPK against the crop's authoritative nutrient target.
  const nutrientTotals = {};
  const flags = [];
  if (cropNut) {
    const rec = { N: cropNut.n, P2O5: cropNut.p, K2O: cropNut.k };
    for (const nut of ["N", "P2O5", "K2O"]) {
      const appliedKg = round(applied[nut], 1);
      const recommended = rec[nut];
      const safeMax = round(recommended * SAFE_MAX_FACTOR, 1);
      const ratio = recommended > 0 ? round(appliedKg / recommended, 2) : null;
      let status = "on_target";
      if (appliedKg > safeMax) { status = "excessive"; flags.push(`${nut}: ${appliedKg} kg/acre exceeds the safe maximum ${safeMax} kg/acre (recommended ${recommended}).`); }
      else if (ratio != null && ratio > OK_HI) status = "high";
      else if (ratio != null && ratio < OK_LO) status = "low";
      nutrientTotals[nut] = { appliedKgPerAcre: appliedKg, recommendedKgPerAcre: recommended, safeMaxKgPerAcre: safeMax, ratio, status };
    }
  }
  // Surface amendment over-doses as flags too.
  outItems.forEach((it) => { if (it.status === "above_max") flags.push(`${it.product}: ${it.dosePerAcre} ${it.envelope.unit} exceeds safe maximum ${it.envelope.max}.`); });

  return {
    apiVersion: 1,
    corpusVersion: K.CORPUS_VERSION,
    crop: crop || null,
    cropRecognized: !!cropNut,
    safeMaxFactor: SAFE_MAX_FACTOR,
    items: outItems,
    nutrientTotals,
    flags,
    ok: flags.length === 0,
    citations: cropNut ? citationsFor(cropNut.citationIds) : [],
    disclaimer: K.DISCLAIMER,
  };
}

// --- routes ------------------------------------------------------------------
function registerAdvisoryRoutes(app, { anyAuth, requireStaff }) {
  // Grounding for a scan (grower or staff token). Body: { crop, parameters:[{key,level,value}] }
  app.post("/api/v1/advisory/ground", anyAuth, (req, res) => {
    const b = req.body || {};
    if (b.parameters && !Array.isArray(b.parameters))
      return res.status(400).json({ error: "bad_request", message: "parameters must be an array of {key, level}." });
    res.json(ground({ crop: b.crop, parameters: b.parameters || [] }));
  });

  // Validate/clamp a proposed recommendation set. Body: { crop, items:[{product, dosePerAcre}] }
  app.post("/api/v1/advisory/validate", anyAuth, (req, res) => {
    const b = req.body || {};
    if (!Array.isArray(b.items))
      return res.status(400).json({ error: "bad_request", message: "items must be an array of {product, dosePerAcre}." });
    res.json(validateRecommendations({ crop: b.crop, items: b.items }));
  });

  // Transparency: the citation catalogue + corpus version (any signed-in user).
  app.get("/api/v1/advisory/sources", anyAuth, (_req, res) => {
    res.json({
      corpusVersion: K.CORPUS_VERSION,
      sources: Object.values(K.SOURCES),
      ratings: K.RATINGS,
      cropsCovered: Object.keys(K.CROP_NUTRIENTS),
      disclaimer: K.DISCLAIMER,
    });
  });

  // G14 — re-check one scan's issued advice against the corpus as it stands.
  // Staff only: this is a review tool, and its whole output is a judgement
  // about advice already given to a named grower.
  app.get("/api/v1/advisory/review/:scanId", requireStaff, (req, res) => {
    // Required lazily so this module keeps loading in the tests that exercise
    // the grounding functions without a store behind them.
    const db = require("./db");
    const scan = db.getScan(req.params.scanId);
    if (!scan) return res.status(404).json({ error: "not_found", message: "No such scan." });
    res.json(reviewAdvice(scan));
  });
}

// ---------------------------------------------------------------------------
// G14 — advisory diff & provenance
//
// WHAT CHANGES, AND WHY THAT IS THE INTERESTING QUESTION. Advice is generated on
// the phone at scan time and stored on the scan exactly as the farmer received
// it. The corpus behind it does not stand still: an envelope tightens, a crop's
// nutrient target is revised, a product is added. So advice that was defensible
// in March can sit outside the envelope by August, and nothing in this portal
// could say so.
//
// THE DIFF IS NOT "OLD ADVICE VS NEW ADVICE". Nothing regenerates advice
// server-side, and inventing a second opinion to compare against would fabricate
// the very thing this feature exists to check. It is the advice AS ISSUED,
// re-validated against TODAY'S sources, with the citation that drives each
// verdict named: "we told them 60 kg/acre; under the corpus as it now stands
// that is above the safe maximum, and here is the source that says so."
//
// WHAT IT CANNOT TELL YOU, stated rather than glossed: which corpus version was
// in force when the advice was given. Scans do not record one — they predate the
// idea — so a difference found here means "does not match today", NOT "changed
// since issue". Where a scan does carry a version it is reported and compared.
// Claiming more than that would be the exact failure this phase exists to catch.

/** The verdicts that mean somebody should look at this again. */
const NEEDS_ATTENTION = new Set(["above_max", "below_min", "invalid", "unknown"]);

/**
 * Re-check the advice a scan carries against the corpus as it stands now.
 * Reads `crop`, `recommendations`, `parameters`, and `advisoryCorpusVersion`
 * if the record happens to carry one.
 */
function reviewAdvice(scan = {}) {
  const issued = Array.isArray(scan.recommendations) ? scan.recommendations : [];
  const validation = validateRecommendations({ crop: scan.crop, items: issued });
  const grounding = ground({ crop: scan.crop, parameters: scan.parameters || [] });

  // The envelope's own citations, so a flag can name its source rather than
  // assert a number.
  const sourceFor = (product) => {
    const rule = K.INTERPRETATIONS.find(
      (r) => r.action && normalizeProduct(r.action.product) === product && r.action.ratePerAcre,
    );
    return rule ? citationsFor(rule.citationIds) : [];
  };

  const items = validation.items.map((it, i) => ({
    ...it,
    position: i + 1,
    // The advice as the farmer received it, kept verbatim beside the verdict. A
    // review screen showing only the corrected figure hides what was said.
    asIssued: issued[i] != null ? issued[i] : null,
    needsAttention: NEEDS_ATTENTION.has(it.status),
    citations: it.kind === "amendment" ? sourceFor(it.product) : [],
  }));

  const issuedVersion = scan.advisoryCorpusVersion || null;
  return {
    apiVersion: 1,
    scanId: scan.id || null,
    crop: scan.crop || null,
    corpusVersion: K.CORPUS_VERSION,
    // Null is the honest answer for every scan captured before this existed.
    issuedCorpusVersion: issuedVersion,
    corpusMoved: issuedVersion ? issuedVersion !== K.CORPUS_VERSION : null,
    items,
    nutrientTotals: validation.nutrientTotals,
    flags: validation.flags,
    attention: items.filter((i) => i.needsAttention).length,
    citations: grounding.citations,
    disclaimer: K.DISCLAIMER,
  };
}

module.exports = {
  retrieve,
  ground,
  buildPromptContext,
  normalizeProduct,
  validateRecommendations,
  reviewAdvice,
  registerAdvisoryRoutes,
  _config: { SAFE_MAX_FACTOR, OK_LO, OK_HI, NEEDS_ATTENTION },
};
