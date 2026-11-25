// I02 / B02 — auth for the sales portal.
//
// Password hashing, TOTP and the session state machine come from
// `shared/identity` (B04 foundation) — one implementation across the grower, HR
// and sales portals. What stays local is the STORE: three services, three
// session namespaces, no shared cookie (standing principle 2).
//
// MFA IS MANDATORY here, enforced at the session layer rather than per route:
//
//   password ok            → session { mfaOk: false } — can ONLY enrol/verify
//   TOTP or recovery ok    → session { mfaOk: true }  — everything else
//
// Enforcing it in `requireAuth` means a route added tomorrow is protected by
// default, because it cannot get `req.actor` without passing through here.
//
// This portal moves MONEY, so two further things differ from the grower portal:
//   • login failures are rate-limited per account, and
//   • destructive money operations demand a FRESH factor (step-up, B06) —
//     see requireStepUp.
const crypto = require("node:crypto");
const { get, run, all, staff: staffStore } = require("./db");
const { hashPassword, verifyPassword, newToken } = require("../../shared/identity/password");
const sessionPolicy = require("../../shared/identity/session");

const uid = () => crypto.randomUUID();
const nowIso = () => new Date().toISOString();

// --- brute-force guard (process-local, keyed by email) ---
// Keyed by account, not IP: behind a load balancer X-Forwarded-For is
// client-controlled, so an IP-keyed limiter is trivially evaded.
const MAX_ATTEMPTS = Number(process.env.LOGIN_MAX_ATTEMPTS || 5);
const LOCKOUT_MS = Number(process.env.LOGIN_LOCKOUT_MINUTES || 15) * 60_000;
// A run of failures older than this, with no lock in effect, is forgiven, so a
// couple of typos days apart never add up to a lock.
const WINDOW_MS = Number(process.env.LOGIN_WINDOW_MINUTES || 15) * 60_000;
const attempts = new Map();

// A record is stale once a lock it triggered has been served, or, with no lock,
// once the window since its first failure has passed.
const isStale = (rec, now) => (rec.lockUntil ? rec.lockUntil <= now : now - rec.first > WINDOW_MS);

function loginStatus(email) {
  const e = String(email || "").trim().toLowerCase();
  const rec = attempts.get(e);
  const now = Date.now();
  if (!rec) return { locked: false };
  if (rec.lockUntil > now)
    return { locked: true, retryAfterSec: Math.ceil((rec.lockUntil - now) / 1000) };
  // Only a STALE record is dropped. This used to delete every unlocked record,
  // so the check before each attempt wiped the count and the lock never fired.
  if (isStale(rec, now)) attempts.delete(e);
  return { locked: false };
}

function recordFailure(email) {
  const e = String(email || "").trim().toLowerCase();
  const now = Date.now();
  let rec = attempts.get(e);
  if (!rec || isStale(rec, now)) rec = { fails: 0, lockUntil: 0, first: now };
  rec.fails += 1;
  if (rec.fails >= MAX_ATTEMPTS) rec.lockUntil = Date.now() + LOCKOUT_MS;
  attempts.set(e, rec);
  return { locked: rec.lockUntil > Date.now(), justLocked: rec.fails === MAX_ATTEMPTS };
}

const resetFailures = (email) => attempts.delete(String(email || "").trim().toLowerCase());

// --- session (B08) ---
// The raw bearer token goes to the client and is then forgotten; only its
// SHA-256 is stored, so reading the database yields no usable sessions. The
// hash doubles as the session's public id, which is safe — knowing a hash does
// not let anyone authenticate, and revocation is authenticated and scoped to
// the caller's own sessions.
const LIMITS = sessionPolicy.limitsFromEnv("SALES");

// The only routes reachable while a password change is outstanding: comply,
// check who you are, or leave. Everything else is refused by requireAuth, so a
// route added tomorrow is covered without anyone remembering to guard it.
const PASSWORD_EXEMPT = new Set([
  "/api/v1/staff/password",
  "/api/v1/staff/me",
  "/api/v1/staff/logout",
]);

/** Best-effort client IP, for the session list only. */
const clientIp = (req) => {
  const xff = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  // X-Forwarded-For is client-controlled, so this is DISPLAY data and never an
  // authorisation input — the brute-force guard is keyed by account for the
  // same reason.
  return xff || (req.socket && req.socket.remoteAddress) || null;
};

/** Create a session. mfaOk defaults to FALSE — a password alone never grants access. */
async function createSession(staffId, mfaOk = false, req = null) {
  const token = newToken();
  const at = nowIso();
  await run(
    `INSERT INTO staff_session(token_hash, staff_id, created_at, last_seen_at, mfa_ok, mfa_at, ip, user_agent)
     VALUES(?,?,?,?,?,?,?,?)`,
    sessionPolicy.hashToken(token), staffId, at, at, mfaOk ? 1 : 0, mfaOk ? at : null,
    req ? clientIp(req) : null,
    req ? String(req.headers["user-agent"] || "").slice(0, 200) || null : null,
  );
  return token;
}

const getSession = async (token) =>
  token ? await get("SELECT * FROM staff_session WHERE token_hash = ?", sessionPolicy.hashToken(token)) || null : null;

/** Promote a half-authenticated session once a second factor is presented. */
async function markSessionMfa(token) {
  const at = nowIso();
  await run("UPDATE staff_session SET mfa_ok = 1, mfa_at = ?, last_seen_at = ? WHERE token_hash = ?",
    at, at, sessionPolicy.hashToken(token));
}

/** Keep the idle clock current, but only about once a minute (see shouldTouch). */
async function touchSession(token, session) {
  if (!sessionPolicy.shouldTouch({ lastSeenAt: session.last_seen_at })) return;
  await run("UPDATE staff_session SET last_seen_at = ? WHERE token_hash = ?", nowIso(), sessionPolicy.hashToken(token));
}

const clearSession = async (token) =>
  await run("DELETE FROM staff_session WHERE token_hash = ?", sessionPolicy.hashToken(token));
const clearSessionsFor = async (staffId) => await run("DELETE FROM staff_session WHERE staff_id = ?", staffId);

/** Revoke every OTHER session for this account, keeping the caller signed in. */
const clearOtherSessions = async (staffId, keepToken) =>
  (await run("DELETE FROM staff_session WHERE staff_id = ? AND token_hash != ?",
    staffId, sessionPolicy.hashToken(keepToken))).changes || 0;

const listSessions = async (staffId) =>
  await all("SELECT * FROM staff_session WHERE staff_id = ? ORDER BY created_at DESC", staffId);

const revokeSessionById = async (staffId, tokenHash) =>
  ((await run("DELETE FROM staff_session WHERE staff_id = ? AND token_hash = ?", staffId, String(tokenHash || ""))).changes || 0) > 0;

const bearer = (req) => {
  const h = req.headers.authorization || "";
  return h.startsWith("Bearer ") ? h.slice(7) : null;
};

/** Shared lookup for both guards: resolves the token to a session + staff row. */
async function resolve(req) {
  const token = bearer(req);
  const session = await getSession(token);
  // B04 — the staff row now comes from the SHARED identity store, not this
  // service's SQLite. Sessions stay local, so an HR sign-in mints nothing here.
  const staff = session ? staffStore.byId(session.staff_id) : null;
  return { token, session, staff };
}

/**
 * Full guard: valid session AND second factor cleared.
 * The decision itself lives in shared/identity/session.js so all three portals
 * answer "may this request proceed" the same way.
 */
async function requireAuth(req, res, next) {
  const { fail } = require("./http");
  const { token, session, staff } = await resolve(req);

  const verdict = sessionPolicy.evaluate({
    hasSession: !!session,
    mfaOk: !!(session && session.mfa_ok),
    accountExists: !!staff,
    // `disabled_at` does not exist yet (B19 offboarding adds it). Reading it
    // now means the guard starts honouring it the moment the column lands.
    accountDisabled: !!(staff && staff.disabled_at),
    totpEnabled: !!(staff && staff.totp_enabled),
    expired: session
      ? sessionPolicy.expiryState({ createdAt: session.created_at, lastSeenAt: session.last_seen_at, ...LIMITS })
      : null,
    // B01 — an issued password must be replaced before the portal is usable.
    mustChangePassword: !!(staff && staff.must_change_password),
    exempt: PASSWORD_EXEMPT.has(req.path),
  });

  if (!verdict.ok) {
    // An expired or orphaned session is DELETED, not merely refused — leaving
    // the row behind means the next request re-runs the same check forever.
    if (verdict.revoke && token) await clearSession(token);
    const { ok, status, error, message, ...extra } = verdict;
    return fail(res, status, error, message, extra);
  }

  await touchSession(token, session);
  req.actor = staff;
  req.token = token;
  req.session = session;
  next();
}

/** Half guard: password verified, MFA not yet — ONLY the enrolment routes use it. */
// A password-only session exists for one job: presenting the second factor. It
// used to live as long as a full session, so a stolen password bought an open
// window for code attempts. Now it lapses after a few minutes, as in HR.
const PARTIAL_MAX_MS = Math.max(1, Number(process.env.SALES_PARTIAL_SESSION_MINUTES || 10)) * 60_000;

async function requirePartial(req, res, next) {
  const { fail } = require("./http");
  const { token, session, staff } = await resolve(req);
  if (!session || !staff || staff.disabled_at) return fail(res, 401, "unauthorized", "Sign-in required.");
  if (!session.mfa_ok && Date.now() - Date.parse(session.created_at) > PARTIAL_MAX_MS) {
    await clearSession(token);
    return fail(res, 401, "session_expired", "Too long since your password was entered. Sign in again.", { reason: "partial" });
  }
  req.actor = staff;
  req.token = token;
  req.session = session;
  next();
}

/**
 * B06 — step-up re-authentication.
 *
 * A valid session is not enough to void an invoice or change who has access.
 * Those need a second factor presented within the last few minutes, which is
 * what limits the damage from an unattended, still-logged-in laptop.
 * Chain it AFTER requireAuth.
 */
function requireStepUp(req, res, next) {
  const { fail } = require("./http");
  const state = sessionPolicy.stepUpState({ mfaAt: req.session && req.session.mfa_at });
  if (!state.fresh) {
    const { ok, status, error, message, ...extra } = sessionPolicy.stepUpRequired(state);
    return fail(res, status, error, message, extra);
  }
  next();
}

module.exports = {
  hashPassword, verifyPassword, newToken, uid, nowIso,
  loginStatus, recordFailure, resetFailures, MAX_ATTEMPTS,
  createSession, getSession, markSessionMfa, touchSession,
  clearSession, clearSessionsFor, clearOtherSessions,
  listSessions, revokeSessionById, bearer,
  requireAuth, requirePartial, requireStepUp, PARTIAL_MAX_MS,
  STEP_UP_MAX_AGE_SEC: sessionPolicy.STEP_UP_MAX_AGE_SEC,
  LIMITS,
};
