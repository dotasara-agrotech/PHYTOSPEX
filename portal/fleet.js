// Fleet-learning training loop.
//
// Aggregates every synced scan into REGIONAL + CROP baselines so the fleet gets
// smarter as more growers scan: each new scan sharpens the "typical soil here"
// reference the app shows alongside a fresh measurement (API_CONTRACT Part D/G).
//
// The model is rebuilt from the scan store (idempotent, inspectable) rather than
// updated in place — correct and cheap at starter scale; swap for a streaming
// aggregate when the store moves to Postgres. Retraining is triggered on ingest
// (debounced) and optionally on an interval.
const db = require("./db");
const outcomes = require("./outcomes"); // outcome loop (Phase D) — requires db only, no cycle

const GRID_DEG = Number(process.env.FLEET_GRID_DEG || 0.5);     // ~55 km cells at the equator
const MIN_SAMPLES = Number(process.env.FLEET_MIN_SAMPLES || 3); // k-anonymity floor for served baselines
const DEBOUNCE_MS = Number(process.env.FLEET_DEBOUNCE_MS || 1500);
const INTERVAL_MS = Number(process.env.FLEET_TRAIN_INTERVAL_MS || 0); // 0 = no periodic retrain

// --- math helpers ---
const round = (x, dp = 2) => (x == null || isNaN(x) ? null : Math.round(x * 10 ** dp) / 10 ** dp);
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const stdev = (a) => (a.length < 2 ? 0 : Math.sqrt(a.reduce((s, v) => s + (v - mean(a)) ** 2, 0) / (a.length - 1)));
function percentile(sorted, p) {
  if (!sorted.length) return null;
  if (sorted.length === 1) return sorted[0];
  const rank = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(rank), hi = Math.ceil(rank);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (rank - lo);
}

// Same deficiency definition the analytics view uses, kept in one place.
function isDeficient(key, level) {
  return level === "Low" || (key === "Ph" && level === "High") || (key === "Salinity" && level === "High");
}

function cellKey(lat, lon) {
  const c = (v) => Math.floor(v / GRID_DEG) * GRID_DEG;
  return `${round(c(lat), 4)},${round(c(lon), 4)}`;
}
function cellCenter(lat, lon) {
  const c = (v) => Math.floor(v / GRID_DEG) * GRID_DEG + GRID_DEG / 2;
  return { lat: round(c(lat), 4), lon: round(c(lon), 4) };
}

// Aggregate a set of scans → { samples, score, params:{key:{stats}} }.
function statsFor(scans) {
  const byKey = {};
  const scoreVals = [];
  scans.forEach((s) => {
    if (typeof s.score === "number") scoreVals.push(s.score);
    (s.parameters || []).forEach((p) => {
      const val = Number(p.value);
      if (p.value == null || isNaN(val)) return;
      const k = byKey[p.key] || (byKey[p.key] = { values: [], unit: p.unit || "", deficient: 0 });
      k.values.push(val);
      if (p.unit && !k.unit) k.unit = p.unit;
      if (isDeficient(p.key, p.level)) k.deficient++;
    });
  });
  const params = {};
  Object.keys(byKey).forEach((key) => {
    const v = byKey[key].values.slice().sort((a, b) => a - b);
    params[key] = {
      n: v.length,
      unit: byKey[key].unit,
      mean: round(mean(v)),
      median: round(percentile(v, 50)),
      p10: round(percentile(v, 10)),
      p90: round(percentile(v, 90)),
      stdev: round(stdev(v)),
      deficientPct: Math.round((byKey[key].deficient / v.length) * 100),
    };
  });
  const sv = scoreVals.slice().sort((a, b) => a - b);
  return {
    samples: scans.length,
    score: scoreVals.length ? { mean: Math.round(mean(scoreVals)), median: Math.round(percentile(sv, 50)), n: scoreVals.length } : null,
    params,
  };
}

function groupBy(list, keyFn) {
  const m = new Map();
  list.forEach((x) => {
    const k = keyFn(x);
    if (k == null) return;
    (m.get(k) || m.set(k, []).get(k)).push(x);
  });
  return m;
}

// Outcome summary is best-effort — a failure there must never break training.
function safeOutcomeSummary() {
  try { return outcomes.summaryForModel(); } catch (e) { console.error("[fleet] outcome summary failed:", e.message); return null; }
}

// Build the whole model from the scan store.
function trainFleetModel(trigger = "manual") {
  const t0 = Date.now();
  // G10 — a scan a reviewer has EXCLUDED is not training data.
  //
  // Everything that arrives used to be folded in here, which meant a drifting
  // sensor or a probe that never made soil contact quietly became "normal for
  // this region" — and the regional baseline is what the next grower's reading
  // is judged against. Excluding is admin-only for that reason (see the review
  // route), and the count is published in the model so the exclusion is visible
  // rather than a silent narrowing of the data.
  const allScans = db.allScans();
  const scans = allScans.filter((s) => !s.review || s.review.state !== "excluded");
  const excludedScans = allScans.length - scans.length;
  const geo = scans.filter((s) => s.lat != null && s.lon != null);

  // Regions (by geo cell), each with an all-crop baseline + per-crop breakdown.
  const regions = [...groupBy(geo, (s) => cellKey(s.lat, s.lon)).entries()].map(([cell, cellScans]) => {
    const crops = [...groupBy(cellScans, (s) => s.crop || "None").entries()]
      .map(([crop, cs]) => ({ crop, ...statsFor(cs) }))
      .sort((a, b) => b.samples - a.samples);
    const c0 = cellScans[0];
    return { cell, center: cellCenter(c0.lat, c0.lon), ...statsFor(cellScans), crops };
  }).sort((a, b) => b.samples - a.samples);

  // Crop baselines across all regions, and a global baseline.
  const crops = [...groupBy(scans, (s) => s.crop || "None").entries()]
    .map(([crop, cs]) => ({ crop, ...statsFor(cs) }))
    .sort((a, b) => b.samples - a.samples);

  const prev = db.readFleetModel();
  const history = ((prev && prev.history) || []).slice(-19);
  history.push({
    trainedAt: new Date().toISOString(), trigger,
    scanCount: scans.length, geotagged: geo.length, regions: regions.length,
    excludedScans, durationMs: Date.now() - t0,
  });

  const model = {
    version: 1,
    trainedAt: new Date().toISOString(),
    scanCount: scans.length,
    geotaggedCount: geo.length,
    // How many reviewed-out scans this model deliberately does NOT contain.
    // Published so a shrinking sample count has a visible cause (G10).
    excludedScans,
    gridSize: GRID_DEG,
    minSamples: MIN_SAMPLES,
    regions,
    crops,
    global: statsFor(scans),
    outcomes: safeOutcomeSummary(), // grower-reported yield/feedback, folded in
    history,
  };
  db.writeFleetModel(model);
  return model;
}

// Resolve the best baseline for a location + crop, respecting the sample floor.
// Falls back region+crop → region → crop → global; returns null if nothing meets MIN_SAMPLES.
function baselineFor(lat, lon, crop) {
  const model = db.readFleetModel() || trainFleetModel("lazy");
  const min = model.minSamples || MIN_SAMPLES;
  const wrap = (basis, node, extra = {}) => node && node.samples >= min ? finalize(basis, node, model, extra) : null;

  let region = null;
  if (lat != null && lon != null) {
    const key = cellKey(lat, lon);
    region = model.regions.find((r) => r.cell === key) || null;
  }
  if (region && crop) {
    const rc = (region.crops || []).find((c) => c.crop.toLowerCase() === String(crop).toLowerCase());
    const hit = wrap("region+crop", rc, { cell: region.cell, center: region.center, crop: rc && rc.crop });
    if (hit) return hit;
  }
  if (region) {
    const hit = wrap("region", region, { cell: region.cell, center: region.center });
    if (hit) return hit;
  }
  if (crop) {
    const cg = model.crops.find((c) => c.crop.toLowerCase() === String(crop).toLowerCase());
    const hit = wrap("crop", cg, { crop: cg && cg.crop });
    if (hit) return hit;
  }
  return wrap("global", model.global, {});
}

// Shape a baseline node into the app-facing, Part-D-compatible payload.
function finalize(basis, node, model, extra) {
  const params = Object.entries(node.params).map(([key, p]) => ({
    key, unit: p.unit, mean: p.mean, median: p.median, p10: p.p10, p90: p.p90, deficientPct: p.deficientPct, n: p.n,
  }));
  const ph = node.params.Ph, oc = node.params.OrganicCarbon;
  return {
    apiVersion: 1,
    source: "phytospex-fleet",
    basis,
    samples: node.samples,
    trainedAt: model.trainedAt,
    ...extra,
    typicalPh: ph ? [ph.p10, ph.p90] : null,
    typicalOrganicCarbonPct: oc ? [oc.p10, oc.p90] : null,
    score: node.score,
    parameters: params,
    note: `Learned from ${node.samples} PHYTOSPEX ${node.samples === 1 ? "scan" : "scans"} (${basis.replace("+", " + ")}) — a reference, not a measurement of your sample.`,
  };
}

// --- debounced + interval training ---
let timer = null;
function requestTrain(trigger = "ingest") {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { timer = null; try { trainFleetModel(trigger); } catch (e) { console.error("[fleet] train failed:", e.message); } }, DEBOUNCE_MS);
}
function scheduleTraining() {
  try { trainFleetModel("startup"); } catch (e) { console.error("[fleet] startup train failed:", e.message); }
  if (INTERVAL_MS > 0) setInterval(() => requestTrain("interval"), INTERVAL_MS).unref();
}

// ── device rollup (G05) ─────────────────────────────────────────────────────
//
// What the portal knows about a device, derived in ONE place. This existed
// twice: `/api/v1/devices` and `/api/v1/ops` each walked the scan list and built
// their own device map. The two projections had already drifted — ops computed
// active/idle/stale and the owning org, the Fleet screen's own endpoint returned
// neither — so the richer view of the fleet lived on the observability screen
// and the screen actually called "Fleet" showed less than it could.
//
// Everything here is derived from SCANS, because a scan carrying a serial is the
// only evidence the portal has that a device exists. The device's own telemetry
// — battery, calibration state, board temperature — is served by the device over
// its local API (API_CONTRACT Part A) and read by the app; nothing sends it here.
// So no health signal below is inferred from it: `status` is scan-sync recency
// and is named that way on screen. Calling sync recency "device health" would be
// a claim the data cannot support.

const DAY_MS = 86400000;
const TREND_WINDOW_MS = 30 * DAY_MS;
const TREND_MIN_SAMPLES = 3; // per window — a "trend" off two scans is noise
const CADENCE_MIN_SAMPLES = 3;

const msOf = (v) => {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  const t = Date.parse(v);
  return Number.isNaN(t) ? 0 : t;
};

function deviceStatus(lastSeen, now) {
  const ageH = (now - lastSeen) / 3600000;
  return ageH < 24 ? "active" : ageH < 24 * 7 ? "idle" : "stale";
}

// Mean score over the last 30 days against the 30 before it. Returns null unless
// BOTH windows clear TREND_MIN_SAMPLES — a device that scanned twice has no
// trend, and drawing an arrow for it would invent a direction from noise.
function scoreTrend(scans, now) {
  const scored = scans.filter((s) => typeof s.score === "number");
  const recent = scored.filter((s) => now - msOf(s.capturedAt) < TREND_WINDOW_MS);
  const prior = scored.filter((s) => {
    const age = now - msOf(s.capturedAt);
    return age >= TREND_WINDOW_MS && age < 2 * TREND_WINDOW_MS;
  });
  if (recent.length < TREND_MIN_SAMPLES || prior.length < TREND_MIN_SAMPLES) return null;
  const a = mean(recent.map((s) => s.score));
  const b = mean(prior.map((s) => s.score));
  return { delta: Math.round(a - b), recent: Math.round(a), prior: Math.round(b), recentN: recent.length, priorN: prior.length };
}

// Scans per week across the span the device has actually been in service, not
// since the epoch. Null below a week of service or CADENCE_MIN_SAMPLES scans,
// for the same reason `scoreTrend` refuses a short window: two scans a day apart
// divide out to "14 a week", which is a rate the device has never sustained and
// nobody could act on. A short-lived device reports its scan COUNT and its
// status, both of which are facts.
function cadencePerWeek(count, firstSeen, lastSeen) {
  const spanMs = lastSeen - firstSeen;
  if (count < CADENCE_MIN_SAMPLES || spanMs < 7 * DAY_MS) return null;
  return round((count / (spanMs / DAY_MS)) * 7, 1);
}

// The parameter this device sees deficient most often, with the share of its
// scans that showed it. Null when the device has no parameter data at all.
function topDeficiency(scans) {
  const seen = {}, low = {};
  scans.forEach((s) => (s.parameters || []).forEach((p) => {
    seen[p.key] = (seen[p.key] || 0) + 1;
    if (isDeficient(p.key, p.level)) low[p.key] = (low[p.key] || 0) + 1;
  }));
  const keys = Object.keys(low);
  if (!keys.length) return null;
  const key = keys.sort((x, y) => low[y] / seen[y] - low[x] / seen[x])[0];
  return { key, pct: Math.round((low[key] / seen[key]) * 100), n: seen[key] };
}

// Where the device works: the grid cell most of its located scans fall in.
// Reuses the training grid so the label matches the regional baseline a grower
// is shown, rather than inventing a second idea of "region".
function primaryCell(scans) {
  const located = scans.filter((s) => s.lat != null && s.lon != null);
  if (!located.length) return null;
  const counts = new Map();
  located.forEach((s) => {
    const k = cellKey(s.lat, s.lon);
    counts.set(k, (counts.get(k) || 0) + 1);
  });
  const [key, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  const any = located.find((s) => cellKey(s.lat, s.lon) === key);
  return { cell: key, ...cellCenter(any.lat, any.lon), scans: n, located: located.length };
}

/**
 * Group scans by device serial. Returns raw facts only — no org names, no "3d
 * ago" — so the routes decide presentation and this stays testable without a
 * request. Sorted most-recently-seen first, which is the order both callers
 * already wanted.
 */
function deviceRollup(scans, { now = Date.now() } = {}) {
  const m = new Map();
  scans.forEach((s) => {
    if (!s.deviceSerial) return;
    let d = m.get(s.deviceSerial);
    if (!d) {
      // orgId is taken from the first scan seen, which is what /api/v1/ops has
      // always done. A serial that moves between orgs is a transfer the sales
      // portal records (I05); the grower portal has no event for it.
      d = { serial: s.deviceSerial, orgId: s.orgId || null, scans: [], crops: new Set(), firstSeen: Infinity, lastSeen: 0 };
      m.set(s.deviceSerial, d);
    }
    const t = msOf(s.capturedAt);
    d.scans.push(s);
    if (s.crop) d.crops.add(s.crop);
    if (t < d.firstSeen) d.firstSeen = t;
    if (t > d.lastSeen) d.lastSeen = t;
  });

  return [...m.values()]
    .map((d) => {
      const scored = d.scans.filter((s) => typeof s.score === "number").map((s) => s.score);
      return {
        serial: d.serial,
        orgId: d.orgId,
        scans: d.scans.length,
        crops: [...d.crops],
        firstSeen: d.firstSeen === Infinity ? 0 : d.firstSeen,
        lastSeen: d.lastSeen,
        status: deviceStatus(d.lastSeen, now),
        avgScore: scored.length ? Math.round(mean(scored)) : null,
        perWeek: cadencePerWeek(d.scans.length, d.firstSeen === Infinity ? d.lastSeen : d.firstSeen, d.lastSeen),
        trend: scoreTrend(d.scans, now),
        deficiency: topDeficiency(d.scans),
        region: primaryCell(d.scans),
        records: d.scans, // kept for the detail route; routes strip it from lists
      };
    })
    .sort((a, b) => b.lastSeen - a.lastSeen);
}

function registerFleetRoutes(app, { requireStaff, anyAuth }) {
  // App-facing regional reference (grower or staff). Aggregate-only, floored by MIN_SAMPLES.
  app.get("/api/v1/fleet/baseline", anyAuth, (req, res) => {
    const lat = req.query.lat != null ? Number(req.query.lat) : null;
    const lon = req.query.lon != null ? Number(req.query.lon) : null;
    const crop = req.query.crop || null;
    if ((req.query.lat != null && isNaN(lat)) || (req.query.lon != null && isNaN(lon)))
      return res.status(400).json({ error: "bad_request", message: "lat/lon must be numbers." });
    const baseline = baselineFor(lat, lon, crop);
    if (!baseline) {
      const model = db.readFleetModel() || {};
      return res.json({ available: false, reason: "insufficient_samples", minSamples: model.minSamples || MIN_SAMPLES });
    }
    res.json({ available: true, ...baseline });
  });

  // Full learned model (staff only).
  app.get("/api/v1/fleet/model", requireStaff, (_req, res) => {
    res.json(db.readFleetModel() || trainFleetModel("lazy"));
  });

  // Force a retrain (staff only).
  app.post("/api/v1/fleet/retrain", requireStaff, (_req, res) => {
    const m = trainFleetModel("manual");
    res.json({ trainedAt: m.trainedAt, scanCount: m.scanCount, geotaggedCount: m.geotaggedCount, regions: m.regions.length, crops: m.crops.length });
  });
}

module.exports = { trainFleetModel, baselineFor, requestTrain, scheduleTraining, registerFleetRoutes, isDeficient, deviceRollup, deviceStatus, statsFor };
