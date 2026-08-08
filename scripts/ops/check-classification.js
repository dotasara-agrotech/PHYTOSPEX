#!/usr/bin/env node
/**
 * D08 gate — every persisted field must be classified.
 *
 * A classification document that nobody checks becomes wrong within a month.
 * This parses each service's REAL schema and fails when a field is stored that
 * the registry does not know about. Adding a column to the sales portal now
 * breaks CI until somebody decides whether it is personal data.
 *
 * Strength varies by service, honestly:
 *   • sales-portal — SQL DDL is parsed, so drift detection is exact.
 *   • portal / hr-portal — JSON stores have no declared schema, so we check the
 *     top-level collections and the field lists we can see in the code. Weaker;
 *     D01 (Postgres) makes it exact for all three.
 *
 *   node check-classification.js            # report
 *   node check-classification.js --ci       # non-zero exit on any gap
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
const CI = process.argv.includes("--ci");
const reg = JSON.parse(fs.readFileSync(path.join(ROOT, "shared", "data-classification.json"), "utf8"));

const VALID = new Set(Object.keys(reg.classes));
let problems = 0;
const fail = (msg) => { console.log(`  FAIL  ${msg}`); problems++; };
const ok = (msg) => console.log(`  ok    ${msg}`);

// ── 1. the registry itself must be coherent ────────────────────────────────
console.log("\nRegistry integrity");
for (const [svc, s] of Object.entries(reg.services)) {
  for (const [ent, e] of Object.entries(s.entities || {})) {
    for (const [f, cls] of Object.entries(e.fields || {})) {
      if (!VALID.has(cls)) fail(`${svc}.${ent}.${f}: unknown class "${cls}"`);
    }
  }
}
if (!problems) ok(`every field uses a declared class (${[...VALID].join(", ")})`);

// ── 2. sales-portal: parse the SQL DDL — exact ─────────────────────────────
console.log("\nsales-portal (SQL schema parsed — exact)");
{
  const src = fs.readFileSync(path.join(ROOT, "sales-portal", "lib", "db.js"), "utf8");
  const tables = {};
  for (const m of src.matchAll(/CREATE TABLE IF NOT EXISTS (\w+) \(([\s\S]*?)\n\);/g)) {
    const [, name, body] = m;
    tables[name] = body
      .split("\n").join(" ").split(",")
      .map((c) => c.trim().split(/\s+/)[0])
      .filter((c) => c && !/^(PRIMARY|FOREIGN|UNIQUE|CHECK|CONSTRAINT)$/i.test(c) && /^\w+$/.test(c));
  }

  // Columns added by MIGRATION, not by CREATE TABLE. Parsing only the DDL
  // above missed these entirely — B02 added five columns to `staff`,
  // including the TOTP secret itself, and this check reported "all columns
  // classified". A gate that cannot see the most sensitive new fields in a
  // change is worse than no gate, because it reads green.
  for (const m of src.matchAll(/addColumns\(\s*"(\w+)"\s*,\s*\{([\s\S]*?)\}\s*\)/g)) {
    const [, name, body] = m;
    // Strip comments FIRST. `(\w+)\s*:` is naive enough to match inside one —
    // a comment mentioning "lib/auth.js: the account..." produced a phantom
    // column named `js`, which would have had to be classified to go green.
    // A gate that invents fields is only marginally better than one that
    // misses them; both train people to stop reading it.
    const code = body.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    const cols = [...code.matchAll(/(\w+)\s*:/g)].map((x) => x[1]);
    if (!tables[name]) tables[name] = [];
    for (const c of cols) if (!tables[name].includes(c)) tables[name].push(c);
  }
  const declared = reg.services["sales-portal"].entities;
  for (const [t, cols] of Object.entries(tables)) {
    const entry = declared[t];
    if (!entry) { fail(`table "${t}" is not in the registry at all`); continue; }
    const known = entry.fields || {};
    if (known["*"]) { ok(`${t} (wildcard: ${known["*"]})`); continue; }
    const missing = cols.filter((c) => !(c in known));
    if (missing.length) fail(`${t}: unclassified column(s) → ${missing.join(", ")}`);
    else ok(`${t} — all ${cols.length} columns classified`);
  }
  for (const t of Object.keys(declared)) {
    if (!tables[t]) fail(`registry lists table "${t}" which no longer exists in the schema`);
  }
}

// ── 3. JSON-store services: top-level collections ──────────────────────────
for (const [svc, dbPath] of [["portal", "portal/db.js"], ["hr-portal", "hr-portal/lib/db.js"]]) {
  console.log(`\n${svc} (JSON store — collections only; D01 makes this exact)`);
  const src = fs.readFileSync(path.join(ROOT, dbPath), "utf8");
  const m = src.match(/const EMPTY = \{([\s\S]*?)\};/);
  if (!m) { fail(`${svc}: could not locate the EMPTY store shape`); continue; }
  const collections = [...m[1].matchAll(/(\w+)\s*:/g)].map((x) => x[1]);
  const declared = reg.services[svc].entities;
  const missing = collections.filter((c) => !(c in declared));
  if (missing.length) fail(`${svc}: unclassified collection(s) → ${missing.join(", ")}`);
  else ok(`all ${collections.length} collections classified: ${collections.join(", ")}`);
  for (const d of Object.keys(declared)) {
    if (!collections.includes(d)) fail(`registry lists "${svc}.${d}" which is not in the store`);
  }
}

// ── 4. hr-portal's runtime enforcement must agree with the registry ────────
console.log("\nhr-portal runtime enforcement vs registry");
{
  const pii = require(path.join(ROOT, "hr-portal", "lib", "pii.js"));
  const emp = reg.services["hr-portal"].entities.employees.fields;
  let drift = 0;
  for (const [f, cls] of Object.entries(emp)) {
    const runtime = pii.classify(f);                    // restricted | sensitive | internal
    const expected = cls === "credential" ? "internal" : cls;  // pii.js has no credential class
    if (runtime !== expected) {
      fail(`employees.${f}: registry says "${cls}" but pii.js classifies it "${runtime}"`);
      drift++;
    }
  }
  if (!drift) ok(`all ${Object.keys(emp).length} employee fields agree with pii.js`);

  // Anything pii.js calls restricted must be absent from the registry as stored.
  const storedRestricted = [];
  for (const [svc, s] of Object.entries(reg.services))
    for (const [ent, e] of Object.entries(s.entities || {}))
      for (const [f, cls] of Object.entries(e.fields || {}))
        if (cls === "restricted") storedRestricted.push(`${svc}.${ent}.${f}`);
  if (storedRestricted.length) {
    console.log(`  note  ${storedRestricted.length} field(s) classified RESTRICTED and therefore requiring`);
    console.log(`        field-level encryption (J08 + B10), which does not exist yet:`);
    storedRestricted.forEach((f) => console.log(`          • ${f}`));
  }
}

// ── 5. residency (D11) ─────────────────────────────────────────────────────
console.log("\nData residency (D11)");
for (const [svc, s] of Object.entries(reg.services)) {
  if (s.store === "none — static files") { ok(`${svc}: stores nothing`); continue; }
  if (s.residency !== "asia-south1") fail(`${svc}: residency is "${s.residency}", must be asia-south1 for personal data`);
  else ok(`${svc}: asia-south1`);
}

console.log("\n" + "─".repeat(62));
if (problems) {
  console.log(`${problems} classification gap(s).`);
  console.log("Add the field to shared/data-classification.json with a class, or remove it.");
} else {
  console.log("Every persisted field is classified.");
}
process.exit(CI && problems ? 1 : 0);
