// B04 — the shared staff identity store.
//
// Until now each portal owned its own staff table: `staff` in the grower
// portal's JSON file, `accounts` in the HR portal's, a `staff` table in the
// sales portal's SQLite. One person working across HR and sales therefore held
// two accounts, two passwords, and TWO authenticator entries, and enrolled a
// second factor once per portal. That is the thing this file removes: ONE
// account record, ONE password, ONE authenticator entry, used by all three.
//
// What is shared and what is NOT:
//
//   shared   — identity: email, name, password hash, the TOTP secret, the
//              recovery codes, the disabled flag.
//   NOT      — sessions. Each service keeps its own session table and its own
//              cookie/bearer space, so signing in to the grower portal does not
//              hand you a live HR session. This is a shared IDENTITY, not
//              single sign-on; B04's `id.` front door is still a separate job.
//   NOT      — authority. `access` maps a service key to that service's role,
//              and a service can only see accounts that carry its key. An
//              operator with no `hr` entry cannot sign in to HR at all, even
//              though HR reads the same file.
//
// THE SECURITY TRADE, STATED PLAINLY. One authenticator entry means one secret,
// which means ONE encryption key (IDENTITY_MFA_KEY) where there were three
// (MFA_KEY / HR_MFA_KEY / SALES_MFA_KEY). SECURITY_ARCHITECTURE §3 chose three
// keys so that compromising the tier-T2 grower portal could not yield working
// second factors for payroll or invoicing, and that specific property is GONE:
// any process that can read this file and the key can mint codes for every
// portal a person holds. What still limits the blast radius is `access` (no
// entry, no sign-in — so most grower-portal operators remain unable to reach
// HR at all) and per-service sessions. If the three-key separation matters more
// than one-enrolment convenience, this is the file to split back apart.

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const { createSecretBox } = require("./secretbox");

/** Services allowed to appear in `access`. Unknown keys are rejected. */
const SERVICES = ["portal", "hr", "sales"];

const nowIso = () => new Date().toISOString();
const normalEmail = (e) => String(e || "").trim().toLowerCase();

// --- cross-process locking -------------------------------------------------
// Three separate services now read-modify-write ONE file. Without a lock, two
// concurrent enrolments are a lost update: both read, both write, one secret
// silently disappears and that person is locked out with a valid-looking app.
// A lock directory (mkdir is atomic on every platform we deploy to) plus an
// atomic rename on write is enough for three low-traffic services on one host.
// It is NOT enough across hosts — see the note in docs/SECURITY_ARCHITECTURE.
const LOCK_TIMEOUT_MS = 5000;
const LOCK_STALE_MS = 30_000;

/** Sleep without async — the store API is synchronous, like the ones it replaces. */
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function withLock(lockDir, fn) {
  const started = Date.now();
  for (;;) {
    try {
      fs.mkdirSync(lockDir);
      break;
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
      // A process killed mid-write would otherwise wedge every portal forever.
      try {
        const age = Date.now() - fs.statSync(lockDir).mtimeMs;
        if (age > LOCK_STALE_MS) { fs.rmdirSync(lockDir); continue; }
      } catch { /* vanished under us — just retry */ }
      if (Date.now() - started > LOCK_TIMEOUT_MS)
        throw new Error(`identity store is locked (waited ${LOCK_TIMEOUT_MS}ms) — another portal may be wedged mid-write`);
      sleepSync(15);
    }
  }
  try { return fn(); } finally { try { fs.rmdirSync(lockDir); } catch { /* already gone */ } }
}

/**
 * @param file      absolute path to the shared identity JSON file
 * @param service   which portal is asking — scopes every read and write
 * @param keyEnv    env var holding the MFA encryption key
 */
function createIdentityStore({
  file,
  service,
  keyEnv = "IDENTITY_MFA_KEY",
  keyFileEnv = "IDENTITY_MFA_KEY_FILE",
  env = process.env,
} = {}) {
  if (!SERVICES.includes(service))
    throw new Error(`createIdentityStore: unknown service "${service}" (expected one of ${SERVICES.join(", ")})`);

  const LOCK = `${file}.lock`;
  const box = createSecretBox({ keyEnv, keyFileEnv, env });

  function readRaw() {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
      if (!Array.isArray(parsed.accounts)) parsed.accounts = [];
      return parsed;
    } catch (err) {
      if (err.code === "ENOENT") return { version: 1, accounts: [] };
      // A corrupt identity file must NOT be silently replaced with an empty one:
      // that would delete every staff account and re-seed a fresh bootstrap
      // admin, which is an unauthenticated path to a working superadmin.
      throw new Error(`identity store at ${file} is unreadable (${err.message}) — refusing to start with an empty one`);
    }
  }

  function writeRaw(data) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, file); // atomic: a reader sees the old file or the new one
  }

  /** Read, mutate, write — all inside the lock, so no update is lost. */
  function mutate(fn) {
    // The lock is a directory NEXT TO the store file, so its parent has to exist
    // before we can take it. writeRaw creates that parent — but it runs inside
    // the lock, too late. On a fresh deployment the very first write (seeding
    // the bootstrap admin) therefore died with ENOENT before this line existed.
    fs.mkdirSync(path.dirname(file), { recursive: true });
    return withLock(LOCK, () => {
      const data = readRaw();
      const result = fn(data);
      writeRaw(data);
      return result;
    });
  }

  const hasAccess = (acc) => !!(acc && acc.access && acc.access[service]);

  /**
   * Present an account the way the calling service expects to see it: this
   * service's role and scope hoisted to the top level, so a route that used to
   * read `member.role` still can. The other services' grants are not exposed —
   * the HR portal has no business rendering someone's sales role.
   */
  function view(acc) {
    if (!acc) return null;
    const grant = (acc.access && acc.access[service]) || {};
    return {
      ...acc,
      ...grant,                       // role, orgId, employeeId — service-specific
      access: undefined,
      services: Object.keys(acc.access || {}),
      totpEnabled: !!acc.totpEnabled,
      recoveryCodes: acc.recoveryCodes || [],
    };
  }

  /** Split a patch into shared identity fields and this service's grant fields. */
  const GRANT_FIELDS = new Set(["role", "orgId", "employeeId"]);
  function applyPatch(acc, patch) {
    for (const [k, v] of Object.entries(patch)) {
      if (GRANT_FIELDS.has(k)) {
        acc.access[service] = { ...(acc.access[service] || {}), [k]: v };
      } else {
        acc[k] = v;
      }
    }
    acc.updatedAt = nowIso();
  }

  return {
    path: () => file,
    service,
    hasKey: box.hasKey,
    keyEnv: box.keyEnv,
    encryptSecret: box.encrypt,
    decryptSecret: box.decrypt,

    /** Every account this service may see. */
    all() {
      return readRaw().accounts.filter(hasAccess).map(view);
    },

    byEmail(email) {
      const e = normalEmail(email);
      return view(readRaw().accounts.find((a) => normalEmail(a.email) === e && hasAccess(a)) || null);
    },

    byId(id) {
      return view(readRaw().accounts.find((a) => a.id === id && hasAccess(a)) || null);
    },

    /**
     * An account with the same email may already exist because ANOTHER portal
     * created it. Callers use this before creating, so that adding someone to
     * the sales portal grants access to the person who already works in HR
     * rather than failing with "email already exists" against a record the
     * caller cannot see.
     */
    findAnyByEmail(email) {
      const e = normalEmail(email);
      const acc = readRaw().accounts.find((a) => normalEmail(a.email) === e);
      if (!acc) return null;
      return { id: acc.id, email: acc.email, name: acc.name, services: Object.keys(acc.access || {}) };
    },

    /**
     * Create an account, or grant this service's access to one that already
     * exists. The existing password and second factor are KEPT — re-issuing
     * them would defeat the point of a shared identity, and would also let an
     * admin of one portal reset the credentials of another portal's user.
     */
    create(input) {
      // Split by an EXPLICIT list of grant fields, not "everything I did not
      // name": callers legitimately pass identity fields this function does not
      // enumerate (a pre-set totpSecret, recoveryCodes, disabledAt), and filing
      // those under `access` would silently discard a second factor.
      const grant = {};
      const fields = {};
      for (const [k, v] of Object.entries(input)) {
        if (GRANT_FIELDS.has(k)) grant[k] = v; else fields[k] = v;
      }

      return mutate((data) => {
        const e = normalEmail(input.email);
        const existing = data.accounts.find((a) => normalEmail(a.email) === e);
        if (existing) {
          if (existing.access[service]) return { account: view(existing), created: false, granted: false };
          existing.access[service] = grant;
          existing.updatedAt = nowIso();
          return { account: view(existing), created: false, granted: true };
        }
        const acc = {
          // Defaults first, so anything the caller supplied wins.
          id: crypto.randomUUID(),
          name: String(input.email || "").split("@")[0],
          passwordHash: null,
          mustChangePassword: false,
          totpSecret: null, totpPending: null, totpEnabled: false, totpLastStep: null,
          recoveryCodes: [],
          disabledAt: null,
          ...fields,
          email: String(input.email).trim(),
          createdAt: fields.createdAt || nowIso(),
          updatedAt: nowIso(),
          access: { [service]: grant },
        };
        data.accounts.push(acc);
        return { account: view(acc), created: true, granted: true };
      });
    },

    update(id, patch) {
      return mutate((data) => {
        const acc = data.accounts.find((a) => a.id === id);
        if (!acc || !acc.access[service]) return null;
        applyPatch(acc, patch);
        return view(acc);
      });
    },

    /**
     * Remove this service's access. The ACCOUNT survives while another portal
     * still grants it — removing someone from the sales portal must not delete
     * the HR identity of the same person, nor their second factor.
     */
    remove(id) {
      return mutate((data) => {
        const acc = data.accounts.find((a) => a.id === id);
        if (!acc || !acc.access[service]) return false;
        delete acc.access[service];
        if (Object.keys(acc.access).length === 0) {
          data.accounts = data.accounts.filter((a) => a.id !== id);
        } else {
          acc.updatedAt = nowIso();
        }
        return true;
      });
    },

    /** Raw record including every service's grant — for migration and ops only. */
    _rawAccounts: () => readRaw().accounts,
    _mutate: mutate,
  };
}

module.exports = { createIdentityStore, SERVICES };
