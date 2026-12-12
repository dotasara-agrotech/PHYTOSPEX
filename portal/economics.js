// Economic optimization (Phase D · item 2).
//
// Upgrades the Phase-B fertilizer calculator from "what to apply" to "what to
// buy FIRST when money is limited". Three capabilities:
//
//   1. A PRICE BOOK — admin-editable ₹/kg for each product, persisted in the
//      store (db settings). The app fetches this so costs reflect current local
//      prices instead of a hard-coded table.
//   2. COST-EFFECTIVENESS RANKING — for a recommended input set, compute cost
//      per acre, nutrient delivered, ₹ per kg nutrient, and an agronomic-benefit
//      weight, then rank so the farmer spends where the return is highest.
//   3. BUDGET OPTIMIZATION — given a ₹/acre budget, greedily select (and scale)
//      inputs by cost-effectiveness so the most valuable corrections are funded
//      first; report what's deferred.
//
// Yield-₹ is inherently uncertain, so we DON'T fabricate precise yield numbers:
// ranking uses transparent relative benefit weights (Liebig's "most-limiting
// first" + known response tiers) and reports a qualitative return tier. Pure,
// deterministic functions over the price book + agronomy corpus.

const db = require("./db");
const K = require("./knowledge/agronomy");
const { normalizeProduct } = require("./advisory");

const PRICES_KEY = "fertilizerPrices"; // db settings key for admin overrides
const round = (x, dp = 1) => (x == null || isNaN(x) ? null : Math.round(x * 10 ** dp) / 10 ** dp);

// Indicative Indian retail prices (₹/kg) + display bag size (kg). Subsidised for
// urea/DAP; the rest are decontrolled/indicative. Admin overrides these per-org
// deployment; treat as a starting point, not a quoted market price.
const DEFAULT_PRICES = {
  urea:              { pricePerKg: 6,  bagKg: 45, label: "Urea" },
  dap:               { pricePerKg: 27, bagKg: 50, label: "DAP" },
  ssp:               { pricePerKg: 8,  bagKg: 50, label: "Single super phosphate" },
  mop:               { pricePerKg: 34, bagKg: 50, label: "Muriate of potash" },
  sop:               { pricePerKg: 60, bagKg: 50, label: "Sulphate of potash" },
  ammonium_sulphate: { pricePerKg: 20, bagKg: 50, label: "Ammonium sulphate" },
  zinc_sulphate:     { pricePerKg: 40, bagKg: 25, label: "Zinc sulphate" },
  borax:             { pricePerKg: 80, bagKg: 25, label: "Borax" },
  gypsum:            { pricePerKg: 5,  bagKg: 50, label: "Gypsum" },
  lime:              { pricePerKg: 6,  bagKg: 50, label: "Agricultural lime" },
  fym:               { pricePerKg: 2,  bagKg: 50, label: "FYM / compost" },
};

// Relative agronomic-benefit weight per product family (0–1) — the ranking prior.
// Macronutrient + pH corrections are foundational; micronutrients are cheap,
// high-response fixes when deficient; organic matter is slow/cumulative.
const BENEFIT_WEIGHT = {
  urea: 1.0, dap: 1.0, ssp: 1.0, mop: 1.0, sop: 1.0, ammonium_sulphate: 1.0,
  lime: 1.0, gypsum: 0.95,
  zinc_sulphate: 0.9, borax: 0.9,
  fym: 0.5,
};
const BENEFIT_BASIS = {
  macro: "Corrects a limiting macronutrient — direct yield driver (Liebig's law of the minimum).",
  ph: "Foundational: unlocks nutrient availability and root health; often the true limiting factor.",
  micro: "Cheap, high-response correction when the micronutrient is deficient.",
  organic: "Builds soil health over seasons — real but slower, cumulative return.",
};
function benefitBasis(product) {
  if (["lime", "gypsum"].includes(product)) return BENEFIT_BASIS.ph;
  if (["zinc_sulphate", "borax"].includes(product)) return BENEFIT_BASIS.micro;
  if (product === "fym") return BENEFIT_BASIS.organic;
  return BENEFIT_BASIS.macro;
}
const returnTier = (w) => (w >= 0.95 ? "High" : w >= 0.85 ? "Medium-High" : w >= 0.6 ? "Medium" : "Building");

// --- price book -------------------------------------------------------------
// Defaults merged with any admin overrides from the store.
function priceBook() {
  const overrides = db.getSetting(PRICES_KEY, {}) || {};
  const merged = {};
  for (const [k, v] of Object.entries(DEFAULT_PRICES)) merged[k] = { ...v, ...(overrides[k] || {}), source: overrides[k] ? "override" : "default" };
  // Allow admins to add products the defaults don't list.
  for (const [k, v] of Object.entries(overrides)) if (!merged[k]) merged[k] = { bagKg: 50, label: k, ...v, source: "override" };
  return merged;
}
function priceOf(product) {
  const p = priceBook()[product];
  return p ? Number(p.pricePerKg) : null;
}
// Persist admin price overrides. patch = { urea:{pricePerKg}, … }. Returns the new book.
function setPrices(patch = {}) {
  const cur = db.getSetting(PRICES_KEY, {}) || {};
  for (const [k, v] of Object.entries(patch)) {
    if (!v || typeof v !== "object") continue;
    const pk = normalizeProduct(k);
    const entry = { ...(cur[pk] || {}) };
    if (v.pricePerKg != null && !isNaN(Number(v.pricePerKg)) && Number(v.pricePerKg) >= 0) entry.pricePerKg = Number(v.pricePerKg);
    if (v.bagKg != null && !isNaN(Number(v.bagKg)) && Number(v.bagKg) > 0) entry.bagKg = Number(v.bagKg);
    if (v.label) entry.label = String(v.label);
    if (Object.keys(entry).length) cur[pk] = entry;
  }
  db.setSetting(PRICES_KEY, cur);
  return priceBook();
}

// --- costing + ranking ------------------------------------------------------
// One recommended input → its economics. dosePerAcre in kg/acre of the product.
function evaluateItem(product, dosePerAcre) {
  const pricePerKg = priceOf(product);
  const book = priceBook()[product];
  const costPerAcre = pricePerKg != null ? round(dosePerAcre * pricePerKg, 0) : null;
  const nutrients = K.PRODUCT_NUTRIENTS[product] || {};
  const nutrientKg = {};
  let totalNutrientKg = 0;
  for (const [nut, frac] of Object.entries(nutrients)) { const kg = dosePerAcre * frac; nutrientKg[nut] = round(kg, 2); totalNutrientKg += kg; }
  const weight = BENEFIT_WEIGHT[product] ?? 0.7;
  return {
    product,
    label: book ? book.label : product,
    dosePerAcre: round(dosePerAcre, 1),
    pricePerKg,
    costPerAcre,
    bags: book && book.bagKg ? round(dosePerAcre / book.bagKg, 2) : null,
    nutrientKg,
    costPerKgNutrient: totalNutrientKg > 0 && costPerAcre != null ? round(costPerAcre / totalNutrientKg, 1) : null,
    benefitWeight: weight,
    returnTier: returnTier(weight),
    benefitBasis: benefitBasis(product),
    // Cost-effectiveness: benefit per ₹ spent per acre. Higher = fund first.
    costEffectiveness: costPerAcre && costPerAcre > 0 ? round((weight / costPerAcre) * 1000, 3) : null,
  };
}

// Rank a recommended input set by cost-effectiveness (fund-first order).
function rankInputs({ items } = {}) {
  const evaluated = (items || [])
    .map((it) => evaluateItem(normalizeProduct(it.product), Number(it.dosePerAcre)))
    .filter((e) => e.dosePerAcre != null && !isNaN(e.dosePerAcre));
  // Unpriceable items sink to the bottom but are still listed.
  evaluated.sort((a, b) => (b.costEffectiveness ?? -1) - (a.costEffectiveness ?? -1));
  evaluated.forEach((e, i) => { e.priority = i + 1; });
  return evaluated;
}

// --- budget optimization ----------------------------------------------------
// Greedy under a ₹/acre cap: fund inputs by cost-effectiveness; if the next
// input doesn't fully fit, include a scaled-down partial dose (fertilizers +
// amendments are divisible). areaAcres scales the totals for display.
function optimizePlan({ crop, items, budgetPerAcre, areaAcres } = {}) {
  const ranked = rankInputs({ items });
  const acres = areaAcres != null && Number(areaAcres) > 0 ? Number(areaAcres) : 1;
  const fullCostPerAcre = ranked.reduce((s, e) => s + (e.costPerAcre || 0), 0);

  let budget = budgetPerAcre != null && Number(budgetPerAcre) >= 0 ? Number(budgetPerAcre) : null;
  const funded = [], deferred = [];
  let spent = 0;

  for (const e of ranked) {
    if (e.costPerAcre == null) { deferred.push({ ...e, reason: "no price" }); continue; }
    if (budget == null) { funded.push({ ...e, fundedDosePerAcre: e.dosePerAcre, fundedCostPerAcre: e.costPerAcre, coverage: 1 }); spent += e.costPerAcre; continue; }
    const remaining = budget - spent;
    if (remaining <= 0) { deferred.push({ ...e, reason: "over budget" }); continue; }
    if (e.costPerAcre <= remaining) {
      funded.push({ ...e, fundedDosePerAcre: e.dosePerAcre, fundedCostPerAcre: e.costPerAcre, coverage: 1 });
      spent += e.costPerAcre;
    } else {
      // Partial: fund as much of this input as the remaining budget allows.
      const frac = remaining / e.costPerAcre;
      funded.push({
        ...e,
        fundedDosePerAcre: round(e.dosePerAcre * frac, 1),
        fundedCostPerAcre: round(remaining, 0),
        coverage: round(frac, 2),
        partial: true,
        note: `Budget covers ~${Math.round(frac * 100)}% of the recommended dose.`,
      });
      spent += remaining;
    }
  }

  return {
    apiVersion: 1,
    crop: crop || null,
    areaAcres: acres,
    budgetPerAcre: budget,
    currency: "INR",
    corpusVersion: K.CORPUS_VERSION,
    fullPlanCostPerAcre: round(fullCostPerAcre, 0),
    fullPlanCostTotal: round(fullCostPerAcre * acres, 0),
    fundedCostPerAcre: round(spent, 0),
    fundedCostTotal: round(spent * acres, 0),
    budgetCoverage: fullCostPerAcre > 0 ? round(spent / fullCostPerAcre, 2) : 1,
    funded: funded.map((e) => ({ ...e, fundedCostTotal: round((e.fundedCostPerAcre || 0) * acres, 0) })),
    deferred,
    note: budget == null
      ? "No budget cap — full recommended plan, ranked by cost-effectiveness (fund top-down if money is tight)."
      : `Funded the most cost-effective corrections within ₹${budget}/acre; deferred items need more budget.`,
    disclaimer: "Prices are indicative and admin-editable; expected return is a relative agronomic priority, not a yield guarantee.",
  };
}

// --- routes -----------------------------------------------------------------
function registerEconomicsRoutes(app, { anyAuth, requireStaff, requireAdmin }) {
  // Current price book (any signed-in user — the app costs plans against it).
  app.get("/api/v1/economics/prices", anyAuth, (_req, res) => {
    res.json({ currency: "INR", prices: priceBook(), note: "Indicative prices; admins can override per deployment." });
  });

  // Admin: update prices. Body: { urea:{pricePerKg, bagKg?}, … }
  app.put("/api/v1/economics/prices", requireStaff, requireAdmin, (req, res) => {
    const patch = req.body && req.body.prices ? req.body.prices : req.body;
    if (!patch || typeof patch !== "object" || Array.isArray(patch))
      return res.status(400).json({ error: "bad_request", message: "Body must be { prices: { product: { pricePerKg } } }." });
    const book = setPrices(patch);
    db.logEvent("prices.updated", `Fertilizer prices updated (${Object.keys(patch).join(", ")})`, req.staff && req.staff.orgId);
    res.json({ currency: "INR", prices: book });
  });

  // Cost-effectiveness ranking + budget optimization for a recommended set.
  // Body: { crop, items:[{product, dosePerAcre}], areaAcres?, budgetPerAcre? }
  app.post("/api/v1/economics/plan", anyAuth, (req, res) => {
    const b = req.body || {};
    if (!Array.isArray(b.items))
      return res.status(400).json({ error: "bad_request", message: "items must be an array of {product, dosePerAcre}." });
    res.json(optimizePlan({ crop: b.crop, items: b.items, areaAcres: b.areaAcres, budgetPerAcre: b.budgetPerAcre }));
  });
}

// Security phase 4 (#24): looked up by crop, product, unit or source id that
// arrive in requests. With Object.prototype behind them, "constructor" or
// "toString" would look like a known entry. No prototype, no inherited keys.
Object.setPrototypeOf(DEFAULT_PRICES, null);
Object.setPrototypeOf(BENEFIT_WEIGHT, null);
Object.setPrototypeOf(BENEFIT_BASIS, null);

module.exports = {
  DEFAULT_PRICES,
  priceBook,
  priceOf,
  setPrices,
  evaluateItem,
  rankInputs,
  optimizePlan,
  registerEconomicsRoutes,
};
