// Data layer for the sales portal — Postgres, via a pool.
//
// D01. This was `node:sqlite`, which was right for one machine and wrong for
// Cloud Run: the only durable volume there is a GCS bucket over gcsfuse, and
// SQLite needs POSIX advisory locking and partial-page writes, neither of which
// gcsfuse provides. Pointing SQLite at a bucket does not fail loudly — it
// corrupts. For the ledger that issues legal invoices, that is not a trade.
//
// Money is stored as BIGINT paise everywhere (never floats). Booleans as 0/1,
// as they were, so no route code had to learn a new shape. JSON blobs as TEXT.
//
// Phase 1 made every call site async while the storage was unchanged, so this
// file is nearly the whole diff of the move.

const { Pool, types: pgTypes } = require("pg");
const { AsyncLocalStorage } = require("node:async_hooks");
const path = require("path");

// BIGINT (int8) and NUMERIC arrive from pg as STRINGS, because either can hold
// values a JS number cannot represent exactly. Ours cannot: money is BIGINT
// paise so a total can exceed the ~₹21,474,836 an INTEGER stops at, and 2^53
// paise is about ₹90 trillion — far beyond anything this company will invoice.
//
// Leaving them as strings is the more dangerous option, not the safer one. The
// routes do arithmetic on these columns, so `a + b` silently becomes string
// concatenation and a total comes out as "1000018000". The suite caught it as
// `'0' !== 0`; in production it would have been a wrong number on a tax invoice.
const asNumber = (v) => (v === null ? null : Number(v));
pgTypes.setTypeParser(20, asNumber);     // int8   — *_paise, COUNT(*)
pgTypes.setTypeParser(1700, asNumber);   // numeric — gst_rate_pct, qty

// The identity store is still a JSON file (shared with the other two portals),
// so DATA_DIR outlives SQLite even though the ledger no longer lives there.
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "..", "data");

const DB_URL = process.env.DB_URL || process.env.DATABASE_URL;
if (!DB_URL)
  throw new Error("DB_URL is not set — the sales portal needs a Postgres connection string (D01).");

const pool = new Pool({
  connectionString: DB_URL,
  // One writer. maxScale is 1 on Cloud Run and gapless numbering depends on
  // serialised writes; a big pool would buy nothing and hide contention.
  max: Number(process.env.DB_POOL_MAX || 4),
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
});

// A transaction must run every one of its statements on the SAME connection.
// With a pool that is not automatic: BEGIN on one client and an INSERT on
// another silently lands outside the transaction, so a rollback leaves the
// insert behind. Holding the client in async context means the existing
// helpers pick it up without a single route having to pass it around.
const txClient = new AsyncLocalStorage();
const conn = () => txClient.getStore() || pool;

/**
 * `?` → `$1, $2, …`.
 *
 * Every query in this service was written with SQLite placeholders. Rewriting
 * them by hand across ~100 statements would have been a worse risk than doing
 * it in one place that skips quoted text — a `?` inside a string literal is
 * data, not a parameter.
 */
function toPg(sql) {
  let out = "";
  let n = 0;
  let quote = null;
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i];
    if (quote) {
      out += c;
      if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"') { quote = c; out += c; continue; }
    out += c === "?" ? `$${++n}` : c;
  }
  return out;
}

const query = (sql, params) => conn().query(toPg(sql), params);

/** Host and database only — a connection string carries a password. */
const DB_LABEL = (() => {
  try { const u = new URL(DB_URL); return `${u.host}${u.pathname}`; }
  catch { return "postgres"; }
})();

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
  hw_rev TEXT, hsn_sac TEXT, gst_rate_pct NUMERIC(5,2), price_paise BIGINT,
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
  taxable_paise BIGINT, cgst_paise BIGINT, sgst_paise BIGINT, igst_paise BIGINT,
  round_off_paise BIGINT, total_paise BIGINT, amount_words TEXT,
  status TEXT DEFAULT 'unpaid', reverse_charge INTEGER DEFAULT 0,
  notes TEXT, orig_invoice_id TEXT, created_at TEXT
);
CREATE TABLE IF NOT EXISTS invoice_line (
  id TEXT PRIMARY KEY, invoice_id TEXT, product_id TEXT, description TEXT,
  hsn_sac TEXT, qty NUMERIC(14,3), unit_price_paise BIGINT, discount_paise BIGINT,
  taxable_paise BIGINT, gst_rate_pct NUMERIC(5,2),
  cgst_paise BIGINT, sgst_paise BIGINT, igst_paise BIGINT, serial_ids_json TEXT
);
CREATE TABLE IF NOT EXISTS payment (
  id TEXT PRIMARY KEY, invoice_id TEXT, date TEXT, amount_paise BIGINT,
  mode TEXT, ref_no TEXT, notes TEXT, created_at TEXT
);
CREATE TABLE IF NOT EXISTS audit (
  id TEXT PRIMARY KEY, at TEXT, actor_type TEXT, actor_id TEXT, actor_email TEXT,
  action TEXT, subject_type TEXT, subject_id TEXT, ip TEXT, meta_json TEXT
);
-- I32 — the record that makes a retry safe.
--
-- A dispatch allocates a challan number from a gapless sequence, so a client
-- that sends the same dispatch twice because the first reply never arrived
-- would burn a second number and move stock twice. The key is minted by the
-- CLIENT before it ever reaches the network, which is what lets a queued
-- request survive a dead connection and still be recognised on arrival.
--
-- The state column is reserved before the handler runs, so two copies of one
-- request in flight together cannot both execute — the second sees 'running'
-- and is told to wait rather than being allowed through.
CREATE TABLE IF NOT EXISTS idempotency (
  key TEXT PRIMARY KEY,
  scope TEXT,
  actor_id TEXT,
  request_hash TEXT,
  state TEXT,
  status_code INTEGER,
  response_json TEXT,
  created_at TEXT,
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_idem_created ON idempotency(created_at);
CREATE INDEX IF NOT EXISTS idx_serial_status ON serial_unit(status);
CREATE INDEX IF NOT EXISTS idx_invoice_customer ON invoice(customer_id);
CREATE INDEX IF NOT EXISTS idx_line_invoice ON invoice_line(invoice_id);
CREATE INDEX IF NOT EXISTS idx_payment_invoice ON payment(invoice_id);
`;


// --- migrations ---
// `CREATE TABLE IF NOT EXISTS` does nothing to a table that already exists, so
// a database created before a column was added would silently lack it and the
// service would fail at runtime rather than at boot. Adding columns explicitly
// and idempotently is what makes an existing data/sales.db survive an upgrade.
// Postgres has `ADD COLUMN IF NOT EXISTS`, so the read-then-decide dance that
// PRAGMA table_info forced is gone — and with it the race between the check and
// the ALTER when two instances boot together.
async function addColumns(table, columns) {
  for (const [name, decl] of Object.entries(columns))
    await pool.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${name} ${decl}`);
}

/** Add a CHECK constraint once. Names and expressions are constants in this file, never input. */
async function addCheck(table, name, expr) {
  const exists = await pool.query("SELECT 1 FROM pg_constraint WHERE conname = $1", [name]);
  if (exists.rowCount) return;
  await pool.query(`ALTER TABLE ${table} ADD CONSTRAINT ${name} CHECK (${expr}) NOT VALID`);
}

// B02 — second factor. Secrets are stored encrypted (see lib/totp.js); the
// pending secret is separate from the live one so an abandoned enrolment can
// never authenticate. totp_last_step is the replay guard.
// B04 — the second-factor columns that used to live on `staff` moved with the
// rest of identity into the shared store. The table itself is dropped by
// scripts/ops/migrate-identity.js --purge-old; it is not recreated here,
// because a stale table full of password hashes and TOTP secrets that nothing
// reads is still a set of working credentials sitting in a backup.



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
// The schema is applied on first use rather than at require() time, because
// creating it is now I/O and require() cannot await. Memoising the promise means
// concurrent first requests share one attempt instead of racing each other.
let schemaReady = null;
const ensureSchema = () => (schemaReady ||= (async () => {
  await pool.query(SCHEMA);
  // A stale table of password hashes and TOTP secrets that nothing reads is
  // still a set of working credentials sitting in every backup (B04).
  await pool.query("DROP TABLE IF EXISTS staff_token");
  // I23 — receipts became numbered documents when the receipt PDF landed. A
  // database created before that has payments without the column, and they keep
  // working: the receipt PDF prints them as unnumbered and says so, rather than
  // back-filling numbers that were never issued to anybody.
  await addColumns("payment", { receipt_no: "TEXT" });
  // Phase 3 — the database refuses impossible money rows itself, so a bug in
  // any route cannot write one. NOT VALID: enforced on every new or changed
  // row, without failing the boot over a row written before the rule existed.
  await addCheck("invoice_line", "invoice_line_qty_positive", "qty > 0");
  await addCheck("invoice_line", "invoice_line_unit_nonneg", "unit_price_paise >= 0");
  await addCheck("invoice_line", "invoice_line_discount_nonneg", "discount_paise >= 0");
  await addCheck("payment", "payment_amount_positive", "amount_paise > 0");
  await addCheck("product", "product_price_nonneg", "price_paise >= 0");
})());

// `changes` is kept as the name because ~2 call sites read it and the shape is
// the one the routes already understand; pg calls the same number `rowCount`.
const run = async (sql, ...p) => {
  await ensureSchema();
  const r = await query(sql, p);
  return { changes: r.rowCount };
};
const get = async (sql, ...p) => { await ensureSchema(); return (await query(sql, p)).rows[0]; };
const all = async (sql, ...p) => { await ensureSchema(); return (await query(sql, p)).rows; };

/**
 * A transaction, pinned to ONE pooled connection.
 *
 * Under SQLite this was `BEGIN IMMEDIATE` on the single handle. A pool has no
 * single handle: BEGIN on one client and an INSERT on another puts the insert
 * outside the transaction, so ROLLBACK leaves it behind — a half-issued invoice
 * with a burned number, which is precisely what the gapless-numbering tests
 * exist to catch. The client is held in async context so the helpers above find
 * it without any route having to thread it through.
 */
async function tx(fn) {
  await ensureSchema();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const r = await txClient.run(client, fn);
    await client.query("COMMIT");
    return r;
  } catch (e) {
    try { await client.query("ROLLBACK"); } catch { /* connection already gone */ }
    throw e;
  } finally {
    client.release();
  }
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

// Identity did NOT move to Postgres — it is a JSON file shared with the grower
// and HR portals, so it hangs off DATA_DIR rather than off the ledger's old
// file path. This is the one place where losing `FILE` mattered.
const IDENTITY_FILE = process.env.IDENTITY_STORE_FILE
  || path.join(process.env.IDENTITY_DATA_DIR || DATA_DIR, "identity.json");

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
  // Carried through so a person disabled on the shared Accounts screen is
  // refused here too. It was dropped, so the guard that reads it never fired.
  disabled_at: a.disabledAt || null,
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

// `db` and `FILE` are gone: there is no handle to hand out and no file to name.
// DB_LABEL is host+database only, so the health endpoint can say where it is
// pointed without printing the password in the connection string. `close` exists
// so tests (and a clean shutdown) can drain the pool instead of hanging on it.
const close = () => pool.end();

module.exports = {
  run, get, all, tx, getSetting, setSetting, staff,
  DB_LABEL, IDENTITY_FILE, close, pool, ensureSchema,
};
