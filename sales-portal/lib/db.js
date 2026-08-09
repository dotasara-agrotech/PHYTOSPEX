// Data layer for the sales portal — a REAL relational DB with transactions
// (needed for money + gapless invoice numbers), using Node's built-in
// `node:sqlite` (zero install, no native build). Access goes through the thin
// helpers here so the schema/queries stay portable to Postgres in production
// (swap DatabaseSync for a pg pool + `$1` placeholders; the SQL is standard).
//
// Money is stored as INTEGER paise everywhere (never floats). Booleans as 0/1.
// JSON blobs as TEXT. Location is configurable so tests use a scratch file.

const { DatabaseSync } = require("node:sqlite");
const path = require("path");
const fs = require("fs");

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "..", "data");
const FILE = process.env.DB_FILE || path.join(DATA_DIR, "sales.db");

fs.mkdirSync(path.dirname(FILE), { recursive: true });
const db = new DatabaseSync(FILE);
db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");

// --- schema (idempotent) ---
const SCHEMA = `
CREATE TABLE IF NOT EXISTS setting (
  key TEXT PRIMARY KEY, value TEXT
);
-- NOTE: there is no staff table. Staff IDENTITY lives in the shared identity
-- store (B04, shared/identity/store.js) so one person has one account and ONE
-- authenticator entry across all three portals. staff_session below stays
-- local: sessions are per-service, so an HR sign-in mints nothing here.
-- A session is only usable once mfa_ok is 1 — see lib/auth.js. Storing the
-- half-authenticated session is what lets us audit "password ok, MFA pending"
-- and lets the enrolment routes work without granting access to anything else.
-- mfa_at records WHEN the factor was presented, for step-up re-auth (B06).
--
-- The PRIMARY KEY is a SHA-256 of the bearer token, never the token itself
-- (B08): reading this file must not yield usable sessions. created_at and
-- last_seen_at drive the absolute and idle timeouts; ip and user_agent exist
-- only so a person can recognise their own devices in the session list.
CREATE TABLE IF NOT EXISTS staff_session (
  token_hash TEXT PRIMARY KEY, staff_id TEXT, created_at TEXT, last_seen_at TEXT,
  mfa_ok INTEGER DEFAULT 0, mfa_at TEXT, ip TEXT, user_agent TEXT
);
CREATE TABLE IF NOT EXISTS product (
  id TEXT PRIMARY KEY, sku TEXT UNIQUE, name TEXT, kind TEXT,
  hw_rev TEXT, hsn_sac TEXT, gst_rate_pct REAL, price_paise INTEGER,
  warranty_months INTEGER, active INTEGER DEFAULT 1, created_at TEXT
);
CREATE TABLE IF NOT EXISTS customer (
  id TEXT PRIMARY KEY, type TEXT, legal_name TEXT, gstin TEXT, state_code TEXT,
  pan TEXT, bill_address TEXT, ship_address TEXT, email TEXT, phone TEXT,
  org_ref TEXT, credit_terms_days INTEGER DEFAULT 0, created_at TEXT
);
CREATE TABLE IF NOT EXISTS serial_unit (
  id TEXT PRIMARY KEY, serial_no TEXT UNIQUE, product_id TEXT,
  hw_rev TEXT, batch_no TEXT, mfg_date TEXT, factory_cal_ref TEXT,
  mac TEXT, ap_ssid TEXT, status TEXT DEFAULT 'in_stock',
  customer_id TEXT, invoice_id TEXT, warranty_start TEXT, warranty_end TEXT,
  location TEXT, notes TEXT, created_at TEXT
);
CREATE TABLE IF NOT EXISTS sequence (
  name TEXT, fy TEXT, value INTEGER, PRIMARY KEY (name, fy)
);
CREATE TABLE IF NOT EXISTS invoice (
  id TEXT PRIMARY KEY, number TEXT UNIQUE, fy TEXT, type TEXT, date TEXT,
  customer_id TEXT, place_of_supply_state TEXT, intra_state INTEGER,
  seller_json TEXT, buyer_json TEXT,
  taxable_paise INTEGER, cgst_paise INTEGER, sgst_paise INTEGER, igst_paise INTEGER,
  round_off_paise INTEGER, total_paise INTEGER, amount_words TEXT,
  status TEXT DEFAULT 'unpaid', reverse_charge INTEGER DEFAULT 0,
  notes TEXT, orig_invoice_id TEXT, created_at TEXT
);
CREATE TABLE IF NOT EXISTS invoice_line (
  id TEXT PRIMARY KEY, invoice_id TEXT, product_id TEXT, description TEXT,
  hsn_sac TEXT, qty REAL, unit_price_paise INTEGER, discount_paise INTEGER,
  taxable_paise INTEGER, gst_rate_pct REAL,
  cgst_paise INTEGER, sgst_paise INTEGER, igst_paise INTEGER, serial_ids_json TEXT
);
CREATE TABLE IF NOT EXISTS payment (
  id TEXT PRIMARY KEY, invoice_id TEXT, date TEXT, amount_paise INTEGER,
  mode TEXT, ref_no TEXT, notes TEXT, created_at TEXT
);
CREATE TABLE IF NOT EXISTS audit (
  id TEXT PRIMARY KEY, at TEXT, actor_type TEXT, actor_id TEXT, actor_email TEXT,
  action TEXT, subject_type TEXT, subject_id TEXT, ip TEXT, meta_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_serial_status ON serial_unit(status);
CREATE INDEX IF NOT EXISTS idx_invoice_customer ON invoice(customer_id);
CREATE INDEX IF NOT EXISTS idx_line_invoice ON invoice_line(invoice_id);
CREATE INDEX IF NOT EXISTS idx_payment_invoice ON payment(invoice_id);
`;
db.exec(SCHEMA);

// --- migrations ---
// `CREATE TABLE IF NOT EXISTS` does nothing to a table that already exists, so
// a database created before a column was added would silently lack it and the
// service would fail at runtime rather than at boot. Adding columns explicitly
// and idempotently is what makes an existing data/sales.db survive an upgrade.
function addColumns(table, columns) {
  const have = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
  for (const [name, decl] of Object.entries(columns))
    if (!have.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${decl}`);
}

// B02 — second factor. Secrets are stored encrypted (see lib/totp.js); the
// pending secret is separate from the live one so an abandoned enrolment can
// never authenticate. totp_last_step is the replay guard.
// B04 — the second-factor columns that used to live on `staff` moved with the
// rest of identity into the shared store. The table itself is dropped by
// scripts/ops/migrate-identity.js --purge-old; it is not recreated here,
// because a stale table full of password hashes and TOTP secrets that nothing
// reads is still a set of working credentials sitting in a backup.

db.exec("DROP TABLE IF EXISTS staff_token");

// --- helpers ---
//
// D01 — these are async even though `node:sqlite` is synchronous underneath.
//
// The README claimed moving to Postgres was "a driver change". The SQL is
// indeed portable — almost nothing here is SQLite-only — but `DatabaseSync` is
// SYNCHRONOUS and every network database driver is not. The cost of the move is
// therefore not the SQL, it is that all ~113 call sites were written as though
// a query returns a value rather than a promise.
//
// Converting the call convention FIRST, while still on SQLite, keeps that
// change honest: nothing about the storage moves, so the existing suite is a
// real check on it. Swapping DatabaseSync for a pg pool afterwards touches this
// file and nothing else. Doing both at once would have meant a rewrite whose
// only proof of correctness was a test run against a database that had also
// just changed.
const run = async (sql, ...p) => db.prepare(sql).run(...p);
const get = async (sql, ...p) => db.prepare(sql).get(...p);
const all = async (sql, ...p) => db.prepare(sql).all(...p);

// Serialized transaction (SQLite serializes writers → gapless numbering is safe).
// `fn` is awaited: under Postgres it will be doing real I/O, and a transaction
// that commits before its body finishes is how you get a half-written invoice.
async function tx(fn) {
  db.exec("BEGIN IMMEDIATE");
  try { const r = await fn(); db.exec("COMMIT"); return r; }
  catch (e) { db.exec("ROLLBACK"); throw e; }
}

// --- settings (typed JSON key/value) ---
async function getSetting(key, fallback = null) {
  const row = await get("SELECT value FROM setting WHERE key = ?", key);
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch { return fallback; }
}
async function setSetting(key, value) {
  await run("INSERT INTO setting(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", key, JSON.stringify(value));
  return value;
}

// --- staff identity (B04) — SHARED with the HR and grower portals ----------
//
// There is no `staff` table any more. Identity — email, password hash, second
// factor, recovery codes — lives in the shared identity store, so one person
// has one account and ONE authenticator entry across all three portals.
// Everything this portal owns (invoices, customers, serials, and its own
// `staff_session` table) stays in SQLite.
//
// The adapter below hands back snake_case ROWS, the same shape the old
// `SELECT * FROM staff` produced, because routes/ and lib/auth.js read
// `actor.totp_enabled`, `actor.password_hash` and friends. Keeping that shape
// is what let this change stay inside the data layer instead of rippling
// through every route.
const { createIdentityStore } = require("../../shared/identity/store");

const IDENTITY_FILE = process.env.IDENTITY_STORE_FILE
  || path.join(process.env.IDENTITY_DATA_DIR || path.dirname(FILE), "identity.json");

const identity = createIdentityStore({ file: IDENTITY_FILE, service: "sales" });

/** Shared identity record → the snake_case row this service's code expects. */
const toRow = (a) => (a ? {
  id: a.id,
  name: a.name,
  email: a.email,
  role: a.role,
  password_hash: a.passwordHash,
  created_at: a.createdAt,
  // Stored as objects; routes JSON.parse these before decrypting, as they did
  // when SQLite held them as TEXT.
  totp_secret: a.totpSecret ? JSON.stringify(a.totpSecret) : null,
  totp_pending: a.totpPending ? JSON.stringify(a.totpPending) : null,
  totp_enabled: a.totpEnabled ? 1 : 0,
  totp_last_step: a.totpLastStep ?? null,
  recovery_json: JSON.stringify(a.recoveryCodes || []),
  must_change_password: a.mustChangePassword ? 1 : 0,
} : null);

/** snake_case patch → shared identity fields. */
const FROM_ROW = {
  name: "name", email: "email", role: "role",
  password_hash: "passwordHash",
  totp_enabled: "totpEnabled",
  totp_last_step: "totpLastStep",
  must_change_password: "mustChangePassword",
};
function toPatch(row) {
  const patch = {};
  for (const [k, v] of Object.entries(row)) {
    if (k === "totp_secret" || k === "totp_pending") {
      const field = k === "totp_secret" ? "totpSecret" : "totpPending";
      patch[field] = typeof v === "string" ? JSON.parse(v) : v;
    } else if (k === "recovery_json") {
      patch.recoveryCodes = typeof v === "string" ? JSON.parse(v) : v;
    } else if (k === "totp_enabled" || k === "must_change_password") {
      patch[FROM_ROW[k]] = !!v;
    } else if (FROM_ROW[k]) {
      patch[FROM_ROW[k]] = v;
    } else {
      patch[k] = v;
    }
  }
  return patch;
}

const staff = {
  path: () => identity.path(),
  /** B07 — the shared bootstrap and cross-portal admin need the raw store. */
  store: identity,
  byEmail: (email) => toRow(identity.byEmail(email)),
  byId: (id) => toRow(identity.byId(id)),
  all: () => identity.all().map(toRow),
  count: () => identity.all().length,
  /** Already has an account in another portal? Then grant, do not duplicate. */
  findAny: (email) => identity.findAnyByEmail(email),
  create(row) {
    const { account } = identity.create(toPatch(row));
    return toRow(account);
  },
  update: (id, row) => toRow(identity.update(id, toPatch(row))),
  remove: (id) => identity.remove(id),
};

module.exports = { db, run, get, all, tx, getSetting, setSetting, FILE, staff, IDENTITY_FILE };
