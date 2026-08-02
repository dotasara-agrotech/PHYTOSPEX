// I02 — auth for the sales portal.
//
// Same primitives as the grower and HR portals (scrypt + random tokens, no
// dependencies). Kept local to this service on purpose: three services, three
// session namespaces, no shared cookie. B04 (central identity) replaces all
// three later.
//
// This portal moves MONEY, so two things differ from the grower portal:
//   • login failures are rate-limited per account, and
//   • a token carries the staff role, which lib/rbac.js enforces server-side.
const crypto = require("node:crypto");
const { get, run } = require("./db");

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(":")) return false;
  const [salt, hash] = stored.split(":");
  const test = crypto.scryptSync(password, salt, 64).toString("hex");
  const a = Buffer.from(hash, "hex");
  const b = Buffer.from(test, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const newToken = () => crypto.randomBytes(24).toString("hex");
const uid = () => crypto.randomUUID();
const nowIso = () => new Date().toISOString();

// --- brute-force guard (process-local, keyed by email) ---
// Keyed by account, not IP: behind a load balancer X-Forwarded-For is
// client-controlled, so an IP-keyed limiter is trivially evaded.
const MAX_ATTEMPTS = Number(process.env.LOGIN_MAX_ATTEMPTS || 5);
const LOCKOUT_MS = Number(process.env.LOGIN_LOCKOUT_MINUTES || 15) * 60_000;
const attempts = new Map();

function loginStatus(email) {
  const e = String(email || "").toLowerCase();
  const rec = attempts.get(e);
  if (!rec) return { locked: false };
  if (rec.lockUntil > Date.now())
    return { locked: true, retryAfterSec: Math.ceil((rec.lockUntil - Date.now()) / 1000) };
  attempts.delete(e);
  return { locked: false };
}

function recordFailure(email) {
  const e = String(email || "").toLowerCase();
  const rec = attempts.get(e) || { fails: 0, lockUntil: 0 };
  rec.fails += 1;
  if (rec.fails >= MAX_ATTEMPTS) rec.lockUntil = Date.now() + LOCKOUT_MS;
  attempts.set(e, rec);
  return { locked: rec.lockUntil > Date.now(), justLocked: rec.fails === MAX_ATTEMPTS };
}

const resetFailures = (email) => attempts.delete(String(email || "").toLowerCase());

// --- session ---
function createSession(staffId) {
  const token = newToken();
  run("INSERT INTO staff_token(token, staff_id, created_at) VALUES(?,?,?)", token, staffId, nowIso());
  return token;
}

function staffForToken(token) {
  if (!token) return null;
  const row = get(
    `SELECT s.* FROM staff_token t JOIN staff s ON s.id = t.staff_id WHERE t.token = ?`,
    token,
  );
  return row || null;
}

const clearSession = (token) => run("DELETE FROM staff_token WHERE token = ?", token);
const clearSessionsFor = (staffId) => run("DELETE FROM staff_token WHERE staff_id = ?", staffId);

const bearer = (req) => {
  const h = req.headers.authorization || "";
  return h.startsWith("Bearer ") ? h.slice(7) : null;
};

/** Attach req.actor or 401. */
function requireAuth(req, res, next) {
  const staff = staffForToken(bearer(req));
  if (!staff) {
    const { fail } = require("./http");
    return fail(res, 401, "unauthorized", "Sign-in required.");
  }
  req.actor = staff;
  req.token = bearer(req);
  next();
}

module.exports = {
  hashPassword, verifyPassword, newToken, uid, nowIso,
  loginStatus, recordFailure, resetFailures, MAX_ATTEMPTS,
  createSession, staffForToken, clearSession, clearSessionsFor, bearer, requireAuth,
};
