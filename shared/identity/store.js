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
const levels = require("./levels");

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

  // Filesystems that cannot rename. Cloud Run mounts GCS with gcsfuse, and on a
  // bucket without hierarchical namespace there is no rename — so the write
  // below failed on every attempt, identity.json never appeared, and each cold
  // start read an empty store and re-seeded a fresh superadmin with a new random
  // password. Nothing looked broken: the account was in memory, sign-in worked,
  // and only the SECOND interaction revealed there was no account any more.
  //
  // Rename stays the default. It is the only thing that stops a reader seeing a
  // half-written credential file. Where the filesystem refuses it we write in
  // place and say so — once, loudly. A guarantee that has quietly degraded is
  // worse than one that was never claimed.
  const NO_RENAME = new Set(["ENOSYS", "ENOTSUP", "EOPNOTSUPP", "EPERM", "EXDEV", "EINVAL"]);
  let writeInPlace = false;

  function writeRaw(data) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const json = JSON.stringify(data, null, 2);

    if (!writeInPlace) {
      const tmp = `${file}.${process.pid}.tmp`;
      let why = null;
      try {
        fs.writeFileSync(tmp, json);
        fs.renameSync(tmp, file);
        // gcsfuse has also been seen to accept a rename and materialise nothing.
        // Trusting the return value is what let this fail silently, so check.
        if (fs.existsSync(file)) return;
        why = "the rename reported success but the file does not exist";
      } catch (err) {
        if (!NO_RENAME.has(err.code)) throw err;   // a real error is still fatal
        why = err.code;
      }
      try { fs.unlinkSync(tmp); } catch { /* never created, or already moved */ }
      writeInPlace = true;
      console.warn(
        `⚠ identity store: ${file} is on a filesystem without working rename (${why}).\n` +
        "  Writing in place — a concurrent reader can observe a partial file, and the\n" +
        "  lock below cannot be trusted across hosts either. Point IDENTITY_STORE_FILE\n" +
        "  at a volume with POSIX semantics to restore atomic writes.",
      );
    }

    fs.writeFileSync(file, json);
    // Read back once. A write that silently does nothing is exactly the failure
    // this whole comment block exists because of; it must never be quiet twice.
    if (!fs.existsSync(file))
      throw new Error(`identity store at ${file} could not be persisted — the write reported success but nothing was stored`);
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
    // B07 — `level` is the stored authority (superadmin/admin/manager/staff) and
    // `role` is DERIVED from it, so each portal's existing permission matrix
    // keeps working untouched. When a grant carries a level, that level wins:
    // a stale `role` left over from before levels existed must not out-rank it.
    const level = levels.levelFor(service, grant);
    return {
      ...acc,
      ...grant,                       // orgId, employeeId — service-specific
      level,
      role: grant.level ? levels.roleFor(service, level) : (grant.role || levels.roleFor(service, level)),
      access: undefined,
      services: Object.keys(acc.access || {}),
      totpEnabled: !!acc.totpEnabled,
      recoveryCodes: acc.recoveryCodes || [],
    };
  }

  /**
   * Every portal this person holds, with their level in each.
   * The account-management screen needs the WHOLE picture — which is exactly
   * what `view` refuses to show, since it deliberately scopes to one service.
   */
  function portfolio(acc) {
    if (!acc) return null;
    const access = acc.access || {};
    return {
      id: acc.id,
      email: acc.email,
      name: acc.name,
      disabledAt: acc.disabledAt || null,
      totpEnabled: !!acc.totpEnabled,
      mustChangePassword: !!acc.mustChangePassword,
      createdAt: acc.createdAt,
      grants: Object.fromEntries(
        Object.keys(access).map((svc) => [svc, levels.levelFor(svc, access[svc])]),
      ),
    };
  }

  /** Split a patch into shared identity fields and this service's grant fields. */
  const GRANT_FIELDS = new Set(["level", "role", "orgId", "employeeId"]);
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

    // --- cross-portal account administration (B07) -------------------------
    // These deliberately IGNORE the service scoping the rest of this module
    // enforces, because a superadmin managing accounts must see people who hold
    // no grant here at all. THE CALLER MUST AUTHORISE THEM — the store answers
    // "what is true", not "who may ask". Every caller is expected to gate on
    // levels.canManageUsers / canManageLevel first; see hr-portal/routes/accounts.js.

    /** Everyone, with the level they hold in each portal. */
    allPortfolios: () => readRaw().accounts.map(portfolio),

    /** One person's full cross-portal picture, whether or not they are in this service. */
    portfolioOf(id) {
      return portfolio(readRaw().accounts.find((a) => a.id === id) || null);
    },

    /** Grant or change someone's level in ANY portal. */
    setGrant(id, targetService, grantPatch) {
      if (!SERVICES.includes(targetService))
        throw new Error(`setGrant: unknown service "${targetService}"`);
      return mutate((data) => {
        const acc = data.accounts.find((a) => a.id === id);
        if (!acc) return null;
        acc.access[targetService] = { ...(acc.access[targetService] || {}), ...grantPatch };
        acc.updatedAt = nowIso();
        return portfolio(acc);
      });
    },

    /**
     * Remove someone's access to a portal. Deletes the account outright once no
     * portal grants it — otherwise a revoked person lingers as an orphan record
     * that still holds a password hash and a working second factor.
     */
    revokeGrant(id, targetService) {
      return mutate((data) => {
        const acc = data.accounts.find((a) => a.id === id);
        if (!acc || !acc.access[targetService]) return null;
        delete acc.access[targetService];
        const orphaned = Object.keys(acc.access).length === 0;
        if (orphaned) data.accounts = data.accounts.filter((a) => a.id !== id);
        else acc.updatedAt = nowIso();
        return { revoked: true, accountDeleted: orphaned };
      });
    },

    /** Update shared identity fields on any account (name, password, disabled). */
    updateAny(id, patch) {
      return mutate((data) => {
        const acc = data.accounts.find((a) => a.id === id);
        if (!acc) return null;
        for (const [k, v] of Object.entries(patch)) acc[k] = v;
        acc.updatedAt = nowIso();
        return portfolio(acc);
      });
    },

    /** How many accounts hold `level` in `targetService` — for last-superadmin guards. */
    countAtLevel(targetService, level) {
      return readRaw().accounts.filter(
        (a) => a.access && a.access[targetService] && levels.levelFor(targetService, a.access[targetService]) === level,
      ).length;
    },

    /** Raw record including every service's grant — for migration and ops only. */
    _rawAccounts: () => readRaw().accounts,
    _mutate: mutate,
  };
}

module.exports = { createIdentityStore, SERVICES };
