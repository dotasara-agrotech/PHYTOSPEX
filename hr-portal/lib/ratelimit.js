// Brute-force guard for auth endpoints — caps failed sign-in attempts so an
// attacker can't try passwords indefinitely.
//
// Keyed by EMAIL (lower-cased), not IP: behind the Cloud Run HTTPS load
// balancer `trust proxy` is on, which makes `req.ip` client-spoofable via
// X-Forwarded-For — so an IP-keyed limiter would be trivially evaded by
// rotating that header. A per-account counter can't be dodged that way. The IP
// is still recorded (best-effort) in the lockout event for forensics.
//
// State is process-local (a Map). That's correct here because the portal runs
// with Cloud Run "Max instances = 1" (single writer), and it deliberately does
// NOT touch the JSON store — db.write() rewrites the whole file, so persisting
// every attempt would be a disk-write amplification / DoS vector. Counters
// resetting on a (rare) restart is an acceptable trade-off.

const MAX_ATTEMPTS = Math.max(1, Number(process.env.LOGIN_MAX_ATTEMPTS || 5));
const LOCKOUT_MS = Math.max(1, Number(process.env.LOGIN_LOCKOUT_MINUTES || 15)) * 60_000;
// A run of failures older than this (with no lockout in effect) is forgiven, so
// a couple of typos days apart never accumulate into a lock.
const WINDOW_MS = Math.max(1, Number(process.env.LOGIN_WINDOW_MINUTES || 15)) * 60_000;
const MAX_ENTRIES = 10_000; // ceiling on tracked emails (guards against memory growth)

const attempts = new Map(); // emailKey -> { fails, first, lockUntil }

const keyOf = (email) => String(email || "").trim().toLowerCase();

function prune(now) {
  for (const [k, e] of attempts) {
    const lockDone = !e.lockUntil || e.lockUntil <= now;
    if (lockDone && now - e.first > WINDOW_MS) attempts.delete(k);
  }
}

// Best-effort client IP for logging only (may be spoofed — never trusted for limiting).
function clientIp(req) {
  return (req && (req.ip || (req.socket && req.socket.remoteAddress))) || "unknown";
}

// A run is "stale" (should be forgotten / start fresh) once any lockout it
// triggered has been fully served, or — with no lock — the attempt window lapsed.
function isStale(e, now) {
  if (e.lockUntil) return e.lockUntil <= now; // lock served → fresh slate
  return now - e.first > WINDOW_MS;            // window lapsed → forgive typos
}

// Is this email currently locked? Call BEFORE checking the password.
function status(email) {
  const now = Date.now();
  const k = keyOf(email);
  const e = attempts.get(k);
  if (!e) return { locked: false, remaining: MAX_ATTEMPTS };
  if (e.lockUntil && e.lockUntil > now)
    return { locked: true, retryAfterSec: Math.ceil((e.lockUntil - now) / 1000), remaining: 0 };
  if (isStale(e, now)) { attempts.delete(k); return { locked: false, remaining: MAX_ATTEMPTS }; }
  return { locked: false, remaining: Math.max(0, MAX_ATTEMPTS - e.fails) };
}

// Record a failed sign-in. Returns the resulting gate state (locked? attempts left?).
function recordFailure(email) {
  const now = Date.now();
  const k = keyOf(email);
  let e = attempts.get(k);
  if (!e || isStale(e, now)) e = { fails: 0, first: now, lockUntil: 0 }; // fresh run
  e.fails += 1;
  if (e.fails >= MAX_ATTEMPTS) e.lockUntil = now + LOCKOUT_MS;
  attempts.set(k, e);
  if (attempts.size > MAX_ENTRIES) prune(now);
  const locked = !!(e.lockUntil && e.lockUntil > now);
  return {
    locked,
    justLocked: locked && e.fails === MAX_ATTEMPTS,
    retryAfterSec: locked ? Math.ceil((e.lockUntil - now) / 1000) : 0,
    remaining: Math.max(0, MAX_ATTEMPTS - e.fails),
  };
}

// Clear all failures for an email (call on a successful sign-in).
function reset(email) {
  attempts.delete(keyOf(email));
}

// Test/ops helper.
function _clearAll() {
  attempts.clear();
}

module.exports = {
  status,
  recordFailure,
  reset,
  clientIp,
  _clearAll,
  config: { MAX_ATTEMPTS, LOCKOUT_MS, WINDOW_MS },
};
