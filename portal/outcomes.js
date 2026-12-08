// Outcome loop (Phase D · item 3).
//
// Closes the learning loop: a grower reports what actually happened on a plot
// (yield, whether they followed the advice, what they applied), and the portal
// aggregates those outcomes so recommendations can improve and the fleet model
// becomes outcome-aware. This is where the product compounds — every reported
// harvest sharpens the advice for the next grower.
//
// What it computes (all k-anonymity-floored so nothing is derived from one plot):
//   • per-crop and per-region YIELD stats,
//   • "did following the advice help?" — mean yield of followers vs non-followers,
//   • the SCORE→YIELD relationship (does a healthier soil score track higher yield?),
//   • per-nutrient RESPONSE — yield of plots that corrected a flagged deficiency
//     vs those that didn't (the coefficient the economic optimizer (item 2) wants).
//
// db-only (no coupling to fleet); fleet.js pulls a compact summary from here to
// embed in its model. Pure aggregation — deterministic and unit-testable.

const db = require("./db");
const { normalizeProduct } = require("./advisory");

const GRID_DEG = Number(process.env.FLEET_GRID_DEG || 0.5);          // match fleet.js cells
const MIN_SAMPLES = Number(process.env.OUTCOME_MIN_SAMPLES || 3);    // floor to report a crop/region
const MIN_GROUP = Number(process.env.OUTCOME_MIN_GROUP || 2);        // PRIVACY floor per comparison arm

// STATISTICAL floor — deliberately separate from, and much higher than, the
// privacy floor above. MIN_GROUP=2 stops a number identifying one farmer; it
// does nothing to stop a number being meaningless. A yield "lift" computed from
// 2 plots vs 2 plots is noise, and this system's whole purpose (O04) is to
// produce evidence the product works — so a claim it cannot support is the most
// damaging thing it could emit.
const MIN_EFFECT_N = Number(process.env.OUTCOME_MIN_EFFECT_N || 12); // per arm, to report any effect

// --- math helpers ---
const round = (x, dp = 1) => (x == null || isNaN(x) ? null : Math.round(x * 10 ** dp) / 10 ** dp);
const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : null);
function percentile(sorted, p) {
  if (!sorted.length) return null;
  if (sorted.length === 1) return sorted[0];
  const rank = (p / 100) * (sorted.length - 1), lo = Math.floor(rank), hi = Math.ceil(rank);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (rank - lo);
}
function pearson(pairs) {
  if (pairs.length < 3) return null;
  const mx = mean(pairs.map((p) => p[0])), my = mean(pairs.map((p) => p[1]));
  let num = 0, dx = 0, dy = 0;
  for (const [x, y] of pairs) { num += (x - mx) * (y - my); dx += (x - mx) ** 2; dy += (y - my) ** 2; }
  return dx === 0 || dy === 0 ? null : round(num / Math.sqrt(dx * dy), 2);
}

// Same deficiency definition as fleet/analytics/advisory (kept local, no coupling).
const isDeficient = (key, level) => level === "Low" || (key === "Ph" && level === "High") || (key === "Salinity" && level === "High");

// --- yield unit normalization → kg/acre ---
const YIELD_FACTORS = {
  "kg/acre": 1, kg: 1, "quintal/acre": 100, "q/acre": 100, quintal: 100, q: 100,
  "tonne/acre": 1000, "t/acre": 1000, "ton/acre": 1000, tonne: 1000, t: 1000,
};
function normalizeYield(value, unit) {
  const v = Number(value);
  if (isNaN(v) || v < 0) return null;
  const u = String(unit || "kg/acre").trim().toLowerCase();
  const f = YIELD_FACTORS[u] != null ? YIELD_FACTORS[u] : 1; // unknown → assume kg/acre
  return round(v * f, 1);
}

const cellKey = (lat, lon) => `${round(Math.floor(lat / GRID_DEG) * GRID_DEG, 4)},${round(Math.floor(lon / GRID_DEG) * GRID_DEG, 4)}`;
const cellCenter = (lat, lon) => ({ lat: round(Math.floor(lat / GRID_DEG) * GRID_DEG + GRID_DEG / 2, 4), lon: round(Math.floor(lon / GRID_DEG) * GRID_DEG + GRID_DEG / 2, 4) });

// Which corpus nutrient each product corrects (for the response analysis).
const PRODUCT_CORRECTS = {
  urea: "Nitrogen", ammonium_sulphate: "Nitrogen",
  dap: "Phosphorus", ssp: "Phosphorus",
  mop: "Potassium", sop: "Potassium",
  fym: "OrganicCarbon", lime: "Ph",
};
function correctedNutrients(inputsApplied) {
  const set = new Set();
  (inputsApplied || []).forEach((it) => { const n = PRODUCT_CORRECTS[normalizeProduct(it.product)]; if (n) set.add(n); });
  return set;
}

const yieldStats = (kgs) => {
  if (!kgs.length) return null;
  const s = kgs.slice().sort((a, b) => a - b);
  return { unit: "kg/acre", n: s.length, mean: round(mean(s)), median: round(percentile(s, 50)), p10: round(percentile(s, 10)), p90: round(percentile(s, 90)) };
};

const variance = (a) => {
  if (a.length < 2) return null;
  const m = mean(a);
  return a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1);
};

// Two-sided 95% t critical values by degrees of freedom. Table to df=30, then
// the normal approximation — standard practice and accurate to ~1%.
const T95 = [12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228,
  2.201, 2.179, 2.160, 2.145, 2.131, 2.120, 2.110, 2.101, 2.093, 2.086,
  2.080, 2.074, 2.069, 2.064, 2.060, 2.056, 2.052, 2.048, 2.045, 2.042];
const tCrit95 = (df) => (df < 1 ? null : df <= 30 ? T95[Math.floor(df) - 1] : 1.96);

/**
 * Compare mean yield of two groups, with an honest interval.
 *
 * Returns a point estimate ONLY when the sample can support one, and always
 * alongside a 95% confidence interval from Welch's t (unequal variances — the
 * two arms have no reason to share one).
 *
 * `reportable` is the flag callers must respect before showing a number to a
 * human. When the interval straddles zero, the honest reading is "no detectable
 * difference", not the point estimate — which will always be non-zero and will
 * always look like a result.
 *
 * ⚠ CAUSALITY: this is observational and self-selected. Growers who follow
 * advice differ from those who don't in ways that also affect yield — they tend
 * to be more engaged, better resourced, farming better land. Even a large,
 * significant delta here is a CORRELATION. Proving the advice caused it needs a
 * randomised or matched design (a proper O04 study). Every consumer of this
 * object must carry that caveat; `interpretation` states it.
 */
function compareGroups(withKgs, withoutKgs) {
  if (withKgs.length < MIN_GROUP || withoutKgs.length < MIN_GROUP) return null; // privacy floor

  const a = mean(withKgs), b = mean(withoutKgs);
  const base = {
    withN: withKgs.length, withoutN: withoutKgs.length,
    withMeanYield: round(a), withoutMeanYield: round(b),
    observational: true,
  };

  // Statistical floor: below this we report the group means but refuse a delta.
  if (withKgs.length < MIN_EFFECT_N || withoutKgs.length < MIN_EFFECT_N) {
    return {
      ...base,
      deltaPct: null,
      reportable: false,
      reason: "insufficient_sample",
      needPerArm: MIN_EFFECT_N,
      interpretation:
        `Too few plots to estimate an effect (have ${withKgs.length} vs ${withoutKgs.length}, ` +
        `need ${MIN_EFFECT_N} each). Group means are shown for transparency only — do not quote a lift.`,
    };
  }

  const va = variance(withKgs), vb = variance(withoutKgs);
  const na = withKgs.length, nb = withoutKgs.length;
  const se = Math.sqrt(va / na + vb / nb);

  // Welch–Satterthwaite degrees of freedom.
  const df = se > 0
    ? (va / na + vb / nb) ** 2 / ((va / na) ** 2 / (na - 1) + (vb / nb) ** 2 / (nb - 1))
    : 0;
  const t = tCrit95(df);
  const diff = a - b;
  const margin = t != null && se > 0 ? t * se : null;

  const ciLoAbs = margin != null ? diff - margin : null;
  const ciHiAbs = margin != null ? diff + margin : null;
  const significant = ciLoAbs != null && (ciLoAbs > 0 || ciHiAbs < 0);

  return {
    ...base,
    deltaPct: b > 0 ? round((diff / b) * 100) : null,
    deltaKgPerAcre: round(diff),
    ci95KgPerAcre: ciLoAbs == null ? null : [round(ciLoAbs), round(ciHiAbs)],
    ci95Pct: ciLoAbs == null || !(b > 0) ? null : [round((ciLoAbs / b) * 100), round((ciHiAbs / b) * 100)],
    dfWelch: round(df),
    significant,
    reportable: significant,
    interpretation: significant
      ? `Followers yielded ${round(diff)} kg/acre more on average (95% CI ${round(ciLoAbs)} to ${round(ciHiAbs)}). ` +
        "Observational and self-selected — this is an association, not proof the advice caused it."
      : "No statistically detectable difference: the 95% confidence interval includes zero. " +
        "Do not report a lift figure from this.",
  };
}

// --- build the outcome model from a list of outcomes (org-scoping done by caller) ---
function buildOutcomeModel(outcomes = [], { minSamples = MIN_SAMPLES } = {}) {
  const valid = outcomes.filter((o) => o && o.yieldKgPerAcre != null);
  const byCrop = new Map(), byCell = new Map();
  valid.forEach((o) => {
    const crop = o.crop || "None";
    (byCrop.get(crop) || byCrop.set(crop, []).get(crop)).push(o);
    if (o.cell) (byCell.get(o.cell) || byCell.set(o.cell, []).get(o.cell)).push(o);
  });

  const crops = [...byCrop.entries()]
    .filter(([, list]) => list.length >= minSamples)
    .map(([crop, list]) => {
      const kgs = list.map((o) => o.yieldKgPerAcre);
      const followed = list.filter((o) => o.followedAdvice === true).map((o) => o.yieldKgPerAcre);
      const notFollowed = list.filter((o) => o.followedAdvice === false).map((o) => o.yieldKgPerAcre);
      const scorePairs = list.filter((o) => typeof o.scanScore === "number").map((o) => [o.scanScore, o.yieldKgPerAcre]);
      return {
        crop, n: list.length,
        yield: yieldStats(kgs),
        adviceEffect: compareGroups(followed, notFollowed),
        scoreYieldCorr: pearson(scorePairs),
      };
    })
    .sort((a, b) => b.n - a.n);

  const regions = [...byCell.entries()]
    .filter(([, list]) => list.length >= minSamples)
    .map(([cell, list]) => {
      const c0 = list.find((o) => o.center) || {};
      return { cell, center: c0.center || null, n: list.length, yield: yieldStats(list.map((o) => o.yieldKgPerAcre)) };
    })
    .sort((a, b) => b.n - a.n);

  // Overall "did following advice help?" across all crops.
  const allFollowed = valid.filter((o) => o.followedAdvice === true).map((o) => o.yieldKgPerAcre);
  const allNot = valid.filter((o) => o.followedAdvice === false).map((o) => o.yieldKgPerAcre);

  // Per-nutrient response: among plots whose scan flagged nutrient X deficient,
  // did those who applied a correcting product out-yield those who didn't?
  const nutrients = ["Nitrogen", "Phosphorus", "Potassium", "OrganicCarbon", "Ph"];
  const deficiencyResponse = nutrients.map((nut) => {
    const flagged = valid.filter((o) => Array.isArray(o.deficiencies) && o.deficiencies.includes(nut));
    const corrected = flagged.filter((o) => correctedNutrients(o.inputsApplied).has(nut)).map((o) => o.yieldKgPerAcre);
    const uncorrected = flagged.filter((o) => !correctedNutrients(o.inputsApplied).has(nut)).map((o) => o.yieldKgPerAcre);
    const cmp = compareGroups(corrected, uncorrected);
    return cmp ? { nutrient: nut, flaggedN: flagged.length, ...cmp } : null;
  }).filter(Boolean);

  return {
    apiVersion: 1,
    generatedAt: new Date().toISOString(),
    minSamples,
    totalOutcomes: valid.length,
    crops,
    regions,
    adviceEffectOverall: compareGroups(allFollowed, allNot),
    deficiencyResponse,
    note: "Aggregated from grower-reported outcomes; groups below the sample floor are withheld.",
  };
}

// Compact per-crop summary for fleet.js to embed in its model.
function summaryForModel() {
  const m = buildOutcomeModel(db.allOutcomes());
  return {
    totalOutcomes: m.totalOutcomes,
    generatedAt: m.generatedAt,
    crops: m.crops.map((c) => ({ crop: c.crop, n: c.n, meanYieldKgPerAcre: c.yield ? c.yield.mean : null, adviceDeltaPct: c.adviceEffect ? c.adviceEffect.deltaPct : null })),
    adviceEffectOverall: m.adviceEffectOverall,
  };
}

const publicOutcome = (o) => ({
  id: o.id, scanId: o.scanId || null, crop: o.crop, plot: o.plot || null,
  yieldValue: o.yieldValue, yieldUnit: o.yieldUnit, yieldKgPerAcre: o.yieldKgPerAcre,
  followedAdvice: o.followedAdvice ?? null, inputsApplied: o.inputsApplied || [],
  rating: o.rating ?? null, note: o.note || null, reportedAt: o.reportedAt, scanScore: o.scanScore ?? null,
});

// --- routes ---
function registerOutcomeRoutes(app, { requireAuth, requireStaff, anyAuth, visibleOutcomes, requestTrain, crypto }) {
  const uuid = () => (crypto || require("crypto")).randomUUID();

  // Grower reports an outcome for a plot (optionally linked to a scan they own).
  app.post("/api/v1/outcomes", requireAuth, (req, res) => {
    const b = req.body || {};
    const yieldKgPerAcre = normalizeYield(b.yieldValue, b.yieldUnit);
    if (yieldKgPerAcre == null)
      return res.status(400).json({ error: "invalid", message: "yieldValue must be a non-negative number (yieldUnit e.g. kg/acre, quintal/acre)." });
    const user = db.findUserById(req.userId);
    const rating = b.rating != null && b.rating >= 1 && b.rating <= 5 ? Math.round(b.rating) : null;
    const inputsApplied = Array.isArray(b.inputsApplied)
      ? b.inputsApplied.filter((x) => x && x.product).map((x) => ({ product: String(x.product), dosePerAcre: x.dosePerAcre != null ? Number(x.dosePerAcre) : null }))
      : [];

    // Snapshot the linked scan's context (only if the scan belongs to this grower),
    // so aggregation stays stable even after DPDP anonymisation of the scan.
    let scanScore = null, cell = null, center = null, deficiencies = [], crop = b.crop || null;
    if (b.scanId) {
      const scan = db.getScan(b.scanId);
      if (scan && scan.userId === req.userId) {
        scanScore = typeof scan.score === "number" ? scan.score : null;
        crop = crop || scan.crop || null;
        if (scan.lat != null && scan.lon != null) { cell = cellKey(scan.lat, scan.lon); center = cellCenter(scan.lat, scan.lon); }
        deficiencies = (scan.parameters || []).filter((p) => isDeficient(p.key, p.level)).map((p) => p.key);
      }
    }

    const outcome = {
      id: uuid(),
      scanId: b.scanId || null,
      userId: req.userId,
      orgId: user ? user.orgId : null,
      crop: crop || "None",
      plot: b.plot ? String(b.plot).slice(0, 120) : null,
      yieldValue: Number(b.yieldValue),
      yieldUnit: b.yieldUnit || "kg/acre",
      yieldKgPerAcre,
      followedAdvice: typeof b.followedAdvice === "boolean" ? b.followedAdvice : null,
      inputsApplied,
      rating,
      note: b.note ? String(b.note).slice(0, 500) : null,
      scanScore, cell, center, deficiencies,
      reportedAt: new Date().toISOString(),
    };
    db.addOutcome(outcome);
    db.logEvent("outcome.reported", `${outcome.crop} outcome reported (${outcome.yieldKgPerAcre} kg/acre)`, outcome.orgId);
    if (typeof requestTrain === "function") requestTrain("outcome"); // fold into the fleet model
    res.status(201).json({ outcome: publicOutcome(outcome) });
  });

  // A grower's own outcomes.
  app.get("/api/v1/outcomes/mine", requireAuth, (req, res) => res.json(db.outcomesForUser(req.userId).map(publicOutcome)));

  // Staff: outcomes in scope + the aggregated outcome model.
  app.get("/api/v1/outcomes", requireStaff, (req, res) => res.json(visibleOutcomes(req).map(publicOutcome)));
  app.get("/api/v1/outcomes/model", requireStaff, (req, res) => res.json(buildOutcomeModel(visibleOutcomes(req))));

  // Grower-facing aggregate motivation for a crop (k-anonymity floored, no PII).
  app.get("/api/v1/outcomes/insights", anyAuth, (req, res) => {
    const crop = String(req.query.crop || "").trim().toLowerCase();
    const model = buildOutcomeModel(db.allOutcomes());
    const c = model.crops.find((x) => x.crop.toLowerCase() === crop);
    if (!c || !c.adviceEffect)
      return res.json({ crop: req.query.crop || null, available: false, reason: "insufficient_outcomes", minSamples: model.minSamples });

    const eff = c.adviceEffect;

    // A lift figure is only shown when the data supports one. Previously this
    // endpoint quoted deltaPct unconditionally — which meant it could tell a
    // farmer "advice lifted yield 23%" off two plots versus two. That is the
    // single most damaging thing an outcome loop can do: it makes an unfounded
    // claim to the person deciding what to spend money on.
    if (!eff.reportable) {
      return res.json({
        crop: c.crop, available: false,
        reason: eff.reason || "not_statistically_detectable",
        sampleSize: c.n,
        note: `We do not yet have enough harvest reports for ${c.crop} to say whether the advice ` +
              `changed yields. ${c.n} plot(s) reported so far — the figure will appear when it means something.`,
      });
    }

    res.json({
      crop: c.crop, available: true, sampleSize: c.n,
      followedAdviceYieldLiftPct: eff.deltaPct,
      confidenceInterval95Pct: eff.ci95Pct,
      followersMeanYieldKgPerAcre: eff.withMeanYield,
      nonFollowersMeanYieldKgPerAcre: eff.withoutMeanYield,
      observational: true,
      note: `Growers who followed the advice for ${c.crop} yielded about ${eff.deltaPct}% more ` +
            `(95% confidence: ${eff.ci95Pct[0]}% to ${eff.ci95Pct[1]}%, from ${c.n} reported plots). ` +
            "This compares growers who chose to follow the advice with those who did not, so it shows " +
            "an association rather than proof the advice caused the difference.",
    });
  });
}

// Security phase 4 (#24): looked up by crop, product, unit or source id that
// arrive in requests. With Object.prototype behind them, "constructor" or
// "toString" would look like a known entry. No prototype, no inherited keys.
Object.setPrototypeOf(YIELD_FACTORS, null);
Object.setPrototypeOf(PRODUCT_CORRECTS, null);

module.exports = { normalizeYield, buildOutcomeModel, summaryForModel, registerOutcomeRoutes, publicOutcome };
