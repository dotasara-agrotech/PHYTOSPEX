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
CREATE TABLE IF NOT EXISTS staff (
  id TEXT PRIMARY KEY, name TEXT, email TEXT UNIQUE, role TEXT,
  password_hash TEXT, created_at TEXT
);
CREATE TABLE IF NOT EXISTS staff_token (
  token TEXT PRIMARY KEY, staff_id TEXT, created_at TEXT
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

// --- helpers ---
const run = (sql, ...p) => db.prepare(sql).run(...p);
const get = (sql, ...p) => db.prepare(sql).get(...p);
const all = (sql, ...p) => db.prepare(sql).all(...p);

// Serialized transaction (SQLite serializes writers → gapless numbering is safe).
function tx(fn) {
  db.exec("BEGIN IMMEDIATE");
  try { const r = fn(); db.exec("COMMIT"); return r; }
  catch (e) { db.exec("ROLLBACK"); throw e; }
}

// --- settings (typed JSON key/value) ---
function getSetting(key, fallback = null) {
  const row = get("SELECT value FROM setting WHERE key = ?", key);
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch { return fallback; }
}
function setSetting(key, value) {
  run("INSERT INTO setting(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", key, JSON.stringify(value));
  return value;
}

module.exports = { db, run, get, all, tx, getSetting, setSetting, FILE };
