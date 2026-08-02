// B02/B06/B08 — the staff session state machine, as pure policy.
//
// A staff session exists in exactly two states, and this module is the only
// place that says which one grants access:
//
//   password ok          → { mfaOk: false }  — may ONLY enrol/verify a factor
//   TOTP or recovery ok  → { mfaOk: true }   — everything else
//
// Enforcing that at the SESSION layer rather than per route is the point: a new
// route added tomorrow is protected by default, because it cannot obtain an
// actor without passing through here. A first sign-in with no factor enrolled
// is pushed into enrolment, so there is no path that reaches money or PII with
// one factor.
//
// Deliberately takes plain booleans rather than an account row: the HR and
// grower portals store camelCase JSON and the sales portal stores snake_case
// SQLite columns, and this policy should not know or care. Each service's
// adapter normalises.
//
// STEP-UP (B06): clearing MFA at sign-in is not enough for operations that
// destroy or move money. `stepUpState` asks a narrower question — was a second
// factor presented RECENTLY — so voiding an invoice can demand a fresh code
// even inside a valid session. That is the control that limits the damage from
// an unattended logged-in laptop.
//
// EXPIRY (B08): sessions used to live forever. `expiryState` gives them an idle
// and an absolute lifetime, and it FAILS CLOSED — a session whose age cannot be
// determined is treated as expired rather than trusted, because the alternative
// is a row with a missing timestamp becoming an immortal credential.

const crypto = require("node:crypto");

/** Seconds a second factor stays "fresh" for step-up purposes. */
const STEP_UP_MAX_AGE_SEC = 300;

/** Session lifetimes. Services may override; these are the defaults. */
const IDLE_MS = 30 * 60 * 1000;          // 30 minutes without a request
const ABSOLUTE_MS = 12 * 60 * 60 * 1000; // 12 hours since sign-in, active or not

/**
 * How stale `lastSeenAt` may get before it is worth another write.
 * Touching the store on EVERY authenticated request costs a write per request
 * (a whole-file rewrite in the JSON-store services) to gain sub-minute
 * precision on a 30-minute timeout. One write a minute buys the same control.
 */
const TOUCH_INTERVAL_MS = 60 * 1000;

/**
 * Session tokens are stored HASHED, never raw (B08).
 *
 * SHA-256 and not scrypt on purpose: a token is 192 bits from a CSPRNG, so
 * there is no guessable preimage to slow an attacker down — a KDF would buy
 * nothing and cost a deliberately-slow hash on every authenticated request.
 * The property being bought is that reading the database yields no usable
 * sessions, and a fast hash gives that in full.
 */
const hashToken = (t) => crypto.createHash("sha256").update(String(t || "")).digest("hex");

const toMs = (t) => {
  if (t == null) return null;
  if (typeof t === "number") return t;
  const ms = Date.parse(t);
  return Number.isNaN(ms) ? null : ms;
};

/**
 * Is this session too old to use?
 * Returns { expired, reason } where reason is "idle" | "absolute" | "unknown".
 */
function expiryState({ createdAt, lastSeenAt, now = Date.now(), idleMs = IDLE_MS, absoluteMs = ABSOLUTE_MS } = {}) {
  const created = toMs(createdAt);
  // Fail closed. A session row with no usable creation time is a bug, and the
  // safe reading of a bug in an auth record is "not valid" — the permissive
  // reading turns one missing timestamp into a credential that never dies.
  if (created == null) return { expired: true, reason: "unknown" };

  if (absoluteMs != null && now - created > absoluteMs) return { expired: true, reason: "absolute" };

  const seen = toMs(lastSeenAt) ?? created;
  if (idleMs != null && now - seen > idleMs) return { expired: true, reason: "idle" };

  return { expired: false, reason: null };
}

/** Worth writing a new lastSeenAt yet? Keeps the idle clock cheap. */
function shouldTouch({ lastSeenAt, now = Date.now(), intervalMs = TOUCH_INTERVAL_MS } = {}) {
  const seen = toMs(lastSeenAt);
  return seen == null || now - seen >= intervalMs;
}

/**
 * Decide whether a request may proceed.
 * All inputs are booleans (or an expiryState result) the caller derives from
 * its own schema. Returns { ok: true } or { ok: false, status, error, ... }.
 */
function evaluate({
  hasSession, mfaOk, accountExists, accountDisabled = false, totpEnabled = false,
  expired = null, mustChangePassword = false, exempt = false,
} = {}) {
  if (!hasSession)
    return { ok: false, status: 401, error: "unauthorized", message: "Sign-in required." };

  // An account deleted or offboarded (B19) mid-session loses it immediately.
  if (!accountExists || accountDisabled)
    return { ok: false, status: 401, error: "unauthorized", message: "This account is no longer active.", revoke: true };

  // Checked BEFORE the MFA state: an expired session must not be offered the
  // "just verify your second factor" path, or the timeout is a formality.
  if (expired && expired.expired)
    return {
      ok: false,
      status: 401,
      error: "session_expired",
      message: expired.reason === "idle"
        ? "Signed out after a period of inactivity. Sign in again."
        : "This session has reached its maximum age. Sign in again.",
      reason: expired.reason,
      revoke: true,
    };

  if (!mfaOk)
    return {
      ok: false,
      status: 401,
      error: "mfa_required",
      message: "Two-factor verification is required before this portal can be used.",
      totpEnabled: !!totpEnabled,
      next: totpEnabled ? "verify" : "enrol",
    };

  // B01 — a bootstrap password is a SHARED credential: it was printed to a
  // deploy log, typed into a config, or handed over by whoever created the
  // account. `mustChangePassword` used to be set on seeded accounts, returned
  // by the API, and enforced NOWHERE — so the first-run password kept working
  // forever. Enforcing it here, at the session layer, means every route is
  // covered except the few the caller marks exempt (changing the password,
  // reading your own identity, signing out).
  if (mustChangePassword && !exempt)
    return {
      ok: false,
      status: 403,
      error: "password_change_required",
      message: "Set your own password before using this portal — the current one was issued to you.",
    };

  return { ok: true };
}

/**
 * How recently was a second factor presented on this session?
 * `mfaAt` may be an ISO string, epoch ms, or null/absent.
 */
function stepUpState({ mfaAt, now = Date.now(), maxAgeSec = STEP_UP_MAX_AGE_SEC } = {}) {
  const at = toMs(mfaAt);
  if (at == null) return { fresh: false, ageSec: null, maxAgeSec };
  const ageSec = Math.floor((now - at) / 1000);
  // A negative age means a clock moved backwards; treat it as fresh rather than
  // locking the operator out, but never as older than zero.
  return { fresh: ageSec <= maxAgeSec, ageSec: Math.max(0, ageSec), maxAgeSec };
}

/** Refusal payload for an operation that needs a fresh factor. */
function stepUpRequired(state) {
  return {
    ok: false,
    status: 403,
    error: "step_up_required",
    message: "Confirm with a current authenticator code before this action.",
    ageSec: state.ageSec,
    maxAgeSec: state.maxAgeSec,
  };
}

/** Read per-service lifetime overrides, e.g. limitsFromEnv("SALES"). */
function limitsFromEnv(prefix, env = process.env) {
  const idle = Number(env[`${prefix}_SESSION_IDLE_MINUTES`]);
  const abs = Number(env[`${prefix}_SESSION_MAX_HOURS`]);
  return {
    idleMs: Number.isFinite(idle) && idle > 0 ? idle * 60_000 : IDLE_MS,
    absoluteMs: Number.isFinite(abs) && abs > 0 ? abs * 3_600_000 : ABSOLUTE_MS,
  };
}

module.exports = {
  evaluate, stepUpState, stepUpRequired,
  expiryState, shouldTouch, hashToken, limitsFromEnv,
  STEP_UP_MAX_AGE_SEC, IDLE_MS, ABSOLUTE_MS, TOUCH_INTERVAL_MS,
};
