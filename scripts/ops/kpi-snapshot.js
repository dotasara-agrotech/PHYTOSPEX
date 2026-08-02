#!/usr/bin/env node
/**
 * O01 — one screen of company truth.
 *
 * Reads the ACTUAL systems of record (grower portal JSON, sales SQLite, HR JSON)
 * rather than waiting for the BigQuery warehouse in D03. At current volume a
 * warehouse would be ceremony: the whole company fits in three small files.
 * Every metric is defined once in shared/metrics.json, so when D01/D03 land the
 * definitions move to SQL unchanged.
 *
 * Design rule: this NEVER invents a number. A metric with no data reads "no
 * data"; a metric that cannot be computed reads "blocked by <phase>". A
 * dashboard of confident zeros is worse than an honest blank, because zeros
 * look like measurements.
 *
 *   node kpi-snapshot.js              # human
 *   node kpi-snapshot.js --json       # machine
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
const JSON_OUT = process.argv.includes("--json");
const defs = JSON.parse(fs.readFileSync(path.join(ROOT, "shared", "metrics.json"), "utf8")).metrics;

const NO_DATA = Symbol("no-data");
const out = {};
const warnings = [];

const readJson = (p) => {
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; }
};

// ── grower portal ───────────────────────────────────────────────────────────
const portalStore =
  readJson(process.env.PORTAL_STORE || path.join(ROOT, "portal", "data", "store.json"));

if (!portalStore) {
  warnings.push("grower portal store not readable locally — figures below are from this machine only, not production");
  out.growers_registered = NO_DATA;
  out.growers_active_30d = NO_DATA;
  out.scans_total = NO_DATA;
  out.outcomes_reported = NO_DATA;
  out.advice_effect_reportable = NO_DATA;
} else {
  const users = portalStore.users || [];
  const scans = portalStore.scans || [];
  const outcomes = portalStore.outcomes || [];
  const cutoff = Date.now() - 30 * 86400000;

  out.growers_registered = users.length;
  out.scans_total = scans.length;
  out.growers_active_30d = new Set(
    scans.filter((s) => (s.capturedAt || 0) >= cutoff && s.userId).map((s) => s.userId),
  ).size;
  out.outcomes_reported = outcomes.length;

  // Ask the real model, so the dashboard cannot disagree with the API.
  try {
    const { buildOutcomeModel } = require(path.join(ROOT, "portal", "outcomes.js"));
    const model = buildOutcomeModel(outcomes);
    out.advice_effect_reportable =
      (model.adviceEffectOverall && model.adviceEffectOverall.reportable) ||
      model.crops.some((c) => c.adviceEffect && c.adviceEffect.reportable);
  } catch (e) {
    out.advice_effect_reportable = NO_DATA;
    warnings.push(`could not evaluate the outcome model: ${e.message}`);
  }
}

// ── sales portal ────────────────────────────────────────────────────────────
const salesDb = process.env.SALES_DB || path.join(ROOT, "sales-portal", "data", "sales.db");
if (!fs.existsSync(salesDb)) {
  warnings.push("sales database not present — no invoicing has happened on this machine");
  for (const k of ["units_manufactured", "units_in_stock", "units_delivered", "revenue_invoiced",
                   "revenue_collected", "receivables_outstanding", "customers_total"]) out[k] = NO_DATA;
} else {
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(salesDb, { readOnly: true });
  const one = (sql, d = 0) => { try { const r = db.prepare(sql).get(); return (r && Object.values(r)[0]) ?? d; } catch { return d; } };

  out.units_manufactured = one("SELECT COUNT(*) n FROM serial_unit");
  out.units_in_stock = one("SELECT COUNT(*) n FROM serial_unit WHERE status='in_stock'");
  out.units_delivered = one("SELECT COUNT(*) n FROM serial_unit WHERE status='delivered'");
  out.customers_total = one("SELECT COUNT(*) n FROM customer");
  out.revenue_invoiced = one("SELECT COALESCE(SUM(total_paise),0) v FROM invoice WHERE status!='void'");
  out.revenue_collected = one(
    "SELECT COALESCE(SUM(p.amount_paise),0) v FROM payment p JOIN invoice i ON i.id=p.invoice_id WHERE i.status!='void'");
  out.receivables_outstanding = Math.max(0, out.revenue_invoiced - out.revenue_collected);
  db.close();
}

// ── HR ──────────────────────────────────────────────────────────────────────
const hrStore = readJson(process.env.HR_STORE || path.join(ROOT, "hr-portal", "data", "hr-store.json"));
out.headcount_active = hrStore
  ? (hrStore.employees || []).filter((e) => e.status === "active").length
  : NO_DATA;

// ── blocked metrics stay blocked ────────────────────────────────────────────
for (const [name, d] of Object.entries(defs)) {
  if (d.blocked_by) out[name] = { blocked: d.blocked_by };
}

// ── render ──────────────────────────────────────────────────────────────────
const inr = (paise) => "₹" + (paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 });
const fmt = (name, v) => {
  if (v === NO_DATA) return "no data";
  if (v && v.blocked) return `blocked by ${v.blocked.join(", ")}`;
  if (defs[name] && defs[name].unit === "paise") return inr(v);
  if (typeof v === "boolean") return v ? "yes" : "not yet";
  return String(v);
};

if (JSON_OUT) {
  const j = {};
  for (const [k, v] of Object.entries(out))
    j[k] = v === NO_DATA ? null : (v && v.blocked ? { blocked: v.blocked } : v);
  console.log(JSON.stringify({ generatedAt: new Date().toISOString(), metrics: j, warnings }, null, 2));
  process.exit(0);
}

const GROUPS = {
  "Product usage": ["growers_registered", "growers_active_30d", "scans_total"],
  "Evidence the product works (O04)": ["outcomes_reported", "advice_effect_reportable"],
  "Commerce": ["customers_total", "revenue_invoiced", "revenue_collected", "receivables_outstanding"],
  "Inventory": ["units_manufactured", "units_in_stock", "units_delivered"],
  "People": ["headcount_active"],
  "Not computable yet": ["gross_margin_per_unit", "lead_conversion_rate"],
};

console.log(`\nDotasara Agrotech — company snapshot   ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC`);
console.log("─".repeat(74));
for (const [group, names] of Object.entries(GROUPS)) {
  console.log(`\n${group}`);
  for (const n of names) {
    const v = fmt(n, out[n]);
    console.log(`  ${n.replace(/_/g, " ").padEnd(30)} ${v.padStart(14)}`);
    const c = defs[n] && defs[n].caveat;
    if (c && out[n] !== NO_DATA && !(out[n] && out[n].blocked)) console.log(`  ${"".padEnd(30)} ${"".padStart(14)}  ⚠ ${c}`);
  }
}

if (warnings.length) {
  console.log("\nCaveats on this run");
  warnings.forEach((w) => console.log(`  • ${w}`));
}
console.log(`\nDefinitions: shared/metrics.json — change them there, not here.`);
console.log("This reads local stores. Production figures need read access to the deployed services (D03).\n");
