#!/usr/bin/env node
// B04 — migrate the three per-portal staff tables into the shared identity store.
//
// Run this ONCE per deployment, with the services stopped, before the first
// boot on the new code. Until it runs, existing staff cannot sign in: their
// accounts are in the old stores, which nothing reads any more.
//
//   IDENTITY_MFA_KEY=<new key> \
//   MFA_KEY=<old grower key> HR_MFA_KEY=<old hr key> SALES_MFA_KEY=<old sales key> \
//   node scripts/ops/migrate-identity.js --write
//
// Without --write it is a DRY RUN and prints exactly what it would do.
//
// WHY THE OLD KEYS ARE NEEDED. Second-factor secrets were encrypted per service
// (MFA_KEY / HR_MFA_KEY / SALES_MFA_KEY). One shared authenticator entry means
// one key, so every secret must be decrypted with its old key and re-sealed
// with IDENTITY_MFA_KEY. This script is the only thing that ever needs all four
// at once — and it needs them exactly once. Afterwards, delete the three old
// keys; leaving them set does nothing but widen what a leaked env can open.
//
// MERGING. Accounts are matched on lowercased email. One person in HR and sales
// under the same address becomes ONE identity with both grants. When they
// differ, the script must pick, and it does so explicitly rather than silently:
//
//   password  — the most recently updated wins; every other is reported.
//   factor    — the first ENROLLED factor found wins, in the order hr, sales,
//               portal. HR first because it is the tier-T4 account most likely
//               to be the one actually in the person's phone.
//
// Anything ambiguous is printed. Read the output before trusting it: a wrong
// merge here means someone signs in with a password they do not expect, or
// finds their authenticator no longer matches.

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..", "..");
const WRITE = process.argv.includes("--write");

const { createSecretBox } = require(path.join(ROOT, "shared/identity/secretbox"));
const { createIdentityStore } = require(path.join(ROOT, "shared/identity/store"));

const IDENTITY_FILE = process.env.IDENTITY_STORE_FILE
  || path.join(ROOT, "shared", "data", "identity.json");

// Old per-service boxes, used ONLY to read what is already there.
const OLD_BOX = {
  portal: createSecretBox({ keyEnv: "MFA_KEY", keyFileEnv: "MFA_KEY_FILE" }),
  hr: createSecretBox({ keyEnv: "HR_MFA_KEY", keyFileEnv: "HR_MFA_KEY_FILE" }),
  sales: createSecretBox({ keyEnv: "SALES_MFA_KEY", keyFileEnv: "SALES_MFA_KEY_FILE" }),
};
const NEW_BOX = createSecretBox({ keyEnv: "IDENTITY_MFA_KEY", keyFileEnv: "IDENTITY_MFA_KEY_FILE" });

const notes = [];
const warn = (m) => { notes.push(m); console.log(`  ⚠ ${m}`); };

// --- collect the old records, normalised ----------------------------------
/** @returns {{service, id, email, name, role, orgId, employeeId, passwordHash, mustChangePassword, totp*, recoveryCodes, updatedAt}[]} */
function readGrower() {
  const file = process.env.STORE_FILE || path.join(ROOT, "portal", "data", "store.json");
  if (!fs.existsSync(file)) return [];
  const d = JSON.parse(fs.readFileSync(file, "utf8"));
  return (d.staff || []).map((s) => ({
    service: "portal", grant: { role: s.role, orgId: s.orgId || null },
    id: s.id, email: s.email, name: s.name,
    passwordHash: s.passwordHash, mustChangePassword: !!s.mustChangePassword,
    totpSecret: s.totpSecret || null, totpEnabled: !!s.totpEnabled,
    totpLastStep: s.totpLastStep ?? null, recoveryCodes: s.recoveryCodes || [],
    disabledAt: s.disabledAt || null,
    createdAt: s.createdAt, updatedAt: s.updatedAt || s.createdAt,
  }));
}

function readHr() {
  const file = process.env.HR_STORE_FILE || path.join(ROOT, "hr-portal", "data", "hr-store.json");
  if (!fs.existsSync(file)) return [];
  const d = JSON.parse(fs.readFileSync(file, "utf8"));
  return (d.accounts || []).map((a) => ({
    service: "hr", grant: { role: a.role, employeeId: a.employeeId || null },
    id: a.id, email: a.email, name: a.name,
    passwordHash: a.passwordHash, mustChangePassword: !!a.mustChangePassword,
    totpSecret: a.totpSecret || null, totpEnabled: !!a.totpEnabled,
    totpLastStep: a.totpLastStep ?? null, recoveryCodes: a.recoveryCodes || [],
    disabledAt: a.disabledAt || null,
    createdAt: a.createdAt, updatedAt: a.updatedAt || a.createdAt,
  }));
}

function readSales() {
  const file = process.env.DB_FILE || path.join(ROOT, "sales-portal", "data", "sales.db");
  if (!fs.existsSync(file)) return [];
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(file, { readOnly: true });
  let rows = [];
  try {
    rows = db.prepare("SELECT * FROM staff").all();
  } catch {
    return []; // already migrated — the table is gone
  } finally { db.close(); }
  const parse = (v) => { try { return v ? JSON.parse(v) : null; } catch { return null; } };
  return rows.map((r) => ({
    service: "sales", grant: { role: r.role },
    id: r.id, email: r.email, name: r.name,
    passwordHash: r.password_hash, mustChangePassword: !!r.must_change_password,
    totpSecret: parse(r.totp_secret), totpEnabled: !!r.totp_enabled,
    totpLastStep: r.totp_last_step ?? null, recoveryCodes: parse(r.recovery_json) || [],
    disabledAt: null,
    createdAt: r.created_at, updatedAt: r.created_at,
  }));
}

// --- merge -----------------------------------------------------------------
// HR first: where two portals disagree about the second factor, the tier-T4
// account is the one most likely to be the entry actually sitting in the phone.
const PRIORITY = ["hr", "sales", "portal"];

function merge(records) {
  const byEmail = new Map();
  for (const r of records) {
    const key = String(r.email || "").trim().toLowerCase();
    if (!key) { warn(`skipping a ${r.service} record with no email (id ${r.id})`); continue; }
    if (!byEmail.has(key)) byEmail.set(key, []);
    byEmail.get(key).push(r);
  }

  const merged = [];
  for (const [email, group] of byEmail) {
    group.sort((a, b) => PRIORITY.indexOf(a.service) - PRIORITY.indexOf(b.service));
    const primary = group[0];

    // Password: most recently updated wins.
    const withPw = group.filter((r) => r.passwordHash);
    withPw.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
    const pw = withPw[0];
    if (withPw.length > 1 && new Set(withPw.map((r) => r.passwordHash)).size > 1)
      warn(`${email}: ${withPw.length} different passwords across ${withPw.map((r) => r.service).join(", ")} — keeping the ${pw.service} one (most recently updated). They sign in with that password everywhere now.`);

    // Second factor: the first ENROLLED one in priority order.
    const enrolled = group.filter((r) => r.totpEnabled && r.totpSecret);
    const factor = enrolled[0] || null;
    if (enrolled.length > 1)
      warn(`${email}: enrolled authenticators in ${enrolled.map((r) => r.service).join(", ")} — keeping ${factor.service}'s. The others stop working; they keep ONE entry in their app.`);

    // Re-seal the surviving secret under the new key.
    let totpSecret = null;
    let totpEnabled = false;
    if (factor) {
      const plain = OLD_BOX[factor.service].decrypt(factor.totpSecret);
      if (!plain) {
        warn(`${email}: could NOT decrypt the ${factor.service} second factor — is ${OLD_BOX[factor.service].keyEnv} set correctly? Leaving them unenrolled; they will be forced to enrol at next sign-in.`);
      } else {
        totpSecret = NEW_BOX.encrypt(plain);
        totpEnabled = true;
      }
    }

    const access = {};
    for (const r of group) access[r.service] = r.grant;

    merged.push({
      id: primary.id,
      email: primary.email,
      name: primary.name || email.split("@")[0],
      passwordHash: pw ? pw.passwordHash : null,
      mustChangePassword: group.some((r) => r.mustChangePassword),
      totpSecret,
      totpPending: null,
      totpEnabled,
      // Deliberately NOT carried over: step numbers came from different clocks
      // and stores. Starting at null costs one usable code and keeps the replay
      // guard honest from the first verification.
      totpLastStep: null,
      recoveryCodes: factor ? factor.recoveryCodes : [],
      disabledAt: group.map((r) => r.disabledAt).find(Boolean) || null,
      createdAt: group.map((r) => r.createdAt).filter(Boolean).sort()[0] || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      access,
      _services: group.map((r) => r.service),
    });
  }
  return merged;
}

// --- purge ------------------------------------------------------------------
/**
 * Delete the credential material left behind in the per-portal stores.
 *
 * This is a SEPARATE step, run after the new store is confirmed working, and it
 * matters more than it looks: until it runs, three files still hold password
 * hashes and second-factor secrets that nothing reads and nobody rotates. Dead
 * credentials in a backup are still credentials.
 */
function purgeOld() {
  console.log("\nPurging credential material from the old per-portal stores\n");

  const growerFile = process.env.STORE_FILE || path.join(ROOT, "portal", "data", "store.json");
  if (fs.existsSync(growerFile)) {
    const d = JSON.parse(fs.readFileSync(growerFile, "utf8"));
    const n = (d.staff || []).length;
    delete d.staff;
    if (WRITE) fs.writeFileSync(growerFile, JSON.stringify(d, null, 2));
    console.log(`  portal/data/store.json     — dropped "staff" (${n} record(s))`);
  }

  const hrFile = process.env.HR_STORE_FILE || path.join(ROOT, "hr-portal", "data", "hr-store.json");
  if (fs.existsSync(hrFile)) {
    const d = JSON.parse(fs.readFileSync(hrFile, "utf8"));
    const n = (d.accounts || []).length;
    delete d.accounts;
    if (WRITE) fs.writeFileSync(hrFile, JSON.stringify(d, null, 2));
    console.log(`  hr-portal/data/hr-store.json — dropped "accounts" (${n} record(s))`);
  }

  const salesFile = process.env.DB_FILE || path.join(ROOT, "sales-portal", "data", "sales.db");
  if (fs.existsSync(salesFile)) {
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(salesFile);
    try {
      const n = db.prepare("SELECT COUNT(*) AS n FROM staff").get().n;
      if (WRITE) db.exec("DROP TABLE staff");
      console.log(`  sales-portal/data/sales.db   — dropped table "staff" (${n} row(s))`);
    } catch {
      console.log(`  sales-portal/data/sales.db   — no "staff" table (already purged)`);
    } finally { db.close(); }
  }

  console.log(WRITE
    ? "\nDone. Sessions were left alone — they are per-service and still valid."
    : "\nDRY RUN — nothing was written. Re-run with --write to apply.");
}

if (process.argv.includes("--purge-old")) { purgeOld(); process.exit(0); }

// --- run -------------------------------------------------------------------
console.log(`\nB04 identity migration — ${WRITE ? "WRITING" : "DRY RUN (pass --write to apply)"}`);
console.log(`target: ${IDENTITY_FILE}\n`);

if (!NEW_BOX.hasKey())
  warn("IDENTITY_MFA_KEY is not set — second factors would be written UNENCRYPTED. Set it before --write.");

const records = [...readHr(), ...readSales(), ...readGrower()];
console.log(`read ${records.length} account(s): ` +
  ["hr", "sales", "portal"].map((s) => `${records.filter((r) => r.service === s).length} ${s}`).join(", "));

const merged = merge(records);
console.log(`\n→ ${merged.length} identities after merging on email\n`);
for (const m of merged) {
  console.log(`  ${m.email.padEnd(34)} ${m._services.join("+").padEnd(18)} ` +
    `factor: ${m.totpEnabled ? "carried over" : "none (must enrol)"}`);
}

if (!WRITE) {
  console.log(`\nDry run only. ${notes.length} thing(s) need your attention above.`);
  console.log("Re-run with --write once the merge decisions look right.");
  process.exit(0);
}

if (fs.existsSync(IDENTITY_FILE)) {
  console.log(`\nRefusing to overwrite an existing ${IDENTITY_FILE}.`);
  console.log("Move it aside if you really mean to re-run the migration.");
  process.exit(1);
}

fs.mkdirSync(path.dirname(IDENTITY_FILE), { recursive: true });
fs.writeFileSync(IDENTITY_FILE, JSON.stringify({
  version: 1,
  accounts: merged.map(({ _services, ...a }) => a),
}, null, 2));

// Verify by reading it back through the real store, as each service will.
for (const service of ["portal", "hr", "sales"]) {
  const store = createIdentityStore({ file: IDENTITY_FILE, service });
  console.log(`  ${service}: ${store.all().length} account(s) visible`);
}

console.log(`\nWritten. Next:`);
console.log(`  1. Point every service at it — IDENTITY_STORE_FILE=${IDENTITY_FILE}`);
console.log(`  2. Remove the old credential fields from the per-portal stores:`);
console.log(`       node scripts/ops/migrate-identity.js --purge-old`);
console.log(`  3. Unset MFA_KEY, HR_MFA_KEY and SALES_MFA_KEY. They open nothing now.`);
