// Sign-in for the HR portal. MFA is MANDATORY here — not a per-user setting.
//
// PLATFORM_ROADMAP Phase 0 exit criterion: "no staff portal can be reached
// without MFA". HR is tier T4 (Aadhaar/PAN/bank/salary), so this service
// enforces it at the session layer rather than trusting each route: a session
// exists in two states, and `requireAuth` only accepts the second.
//
//   password ok            → session { mfaOk: false }  — can ONLY enrol/verify TOTP
//   TOTP or recovery ok    → session { mfaOk: true }    — everything else
//
// A first sign-in with no TOTP enrolled is forced into enrolment; there is no
// path that reaches employee data with one factor.
const db = require("../lib/db");
const accountLink = require("../lib/accountLink");
const { hashPassword, verifyPassword, newToken } = require("../lib/auth");
const guard = require("../lib/ratelimit");
const totp = require("../lib/totp");
const rbac = require("../lib/rbac");
const policy = require("../../shared/identity/session");

// HR is tier T4, so it takes the shorter end of the defaults unless the
// operator says otherwise (HR_SESSION_IDLE_MINUTES / HR_SESSION_MAX_HOURS).
const LIMITS = policy.limitsFromEnv("HR");

// A hash nobody's password matches, so an unknown email costs the same scrypt
// work as a real one (see the login route).
const DUMMY_HASH = hashPassword(require("crypto").randomBytes(16).toString("hex"));

// The only routes reachable while a password change is outstanding: comply,
// check who you are, or leave. Everything else is refused by requireAuth.
const PASSWORD_EXEMPT = new Set([
  "/api/v1/auth/password",
  "/api/v1/auth/me",
  "/api/v1/auth/logout",
]);

const publicAccount = (a) => ({
  id: a.id,
  email: a.email,
  name: a.name,
  role: a.role,
  employeeId: a.employeeId || null,
  totpEnabled: !!a.totpEnabled,
  mustChangePassword: !!a.mustChangePassword,
});

const bearer = (req) => {
  const h = req.get("authorization") || "";
  return h.startsWith("Bearer ") ? h.slice(7) : null;
};

/**
 * Full guard: valid session, not expired, AND second factor cleared.
 * The decision lives in shared/identity/session.js so the HR, sales and grower
 * portals answer "may this request proceed" the same way.
 */
function requireAuth(req, res, next) {
  const token = bearer(req);
  const session = token ? db.getSession(token) : null;
  const account = session ? db.findAccountById(session.accountId) : null;

  const verdict = policy.evaluate({
    hasSession: !!session,
    mfaOk: !!(session && session.mfaOk),
    accountExists: !!account,
    accountDisabled: !!(account && account.disabledAt),
    totpEnabled: !!(account && account.totpEnabled),
    expired: session
      ? policy.expiryState({ createdAt: session.createdAt, lastSeenAt: session.lastSeenAt, ...LIMITS })
      : null,
    // B01 — a first-run or admin-issued password must be replaced before the
    // portal is usable. Exempt only what is needed to comply or to leave.
    mustChangePassword: !!(account && account.mustChangePassword),
    exempt: PASSWORD_EXEMPT.has(req.path),
  });

  if (!verdict.ok) {
    // Expired or orphaned sessions are DELETED, not merely refused — leaving
    // the row behind means re-running the same check forever.
    if (verdict.revoke && token) db.clearSession(token);
    const { ok, status, ...body } = verdict;
    return res.status(status).json(body);
  }

  db.touchSession(token, session);
  req.actor = account;
  req.token = token;
  req.session = session;
  next();
}

/**
 * B06 — step-up re-authentication. Chain AFTER requireAuth.
 * A valid session is not enough to reset someone else's second factor: that
 * needs a code presented in the last few minutes, which is what limits the
 * damage from an unattended, still-signed-in laptop.
 */
function requireStepUp(req, res, next) {
  const state = policy.stepUpState({ mfaAt: req.session && req.session.mfaAt });
  if (!state.fresh) {
    const { ok, status, ...body } = policy.stepUpRequired(state);
    return res.status(status).json(body);
  }
  next();
}

// A password-only session exists for one job: presenting the second factor.
// It used to live as long as a full session, so a stolen password bought an
// unlimited window for code attempts. Now it lapses after a few minutes.
const PARTIAL_MAX_MS = Math.max(1, Number(process.env.HR_PARTIAL_SESSION_MINUTES || 10)) * 60_000;

/** Half guard: password verified, MFA not yet — only the enrolment routes use it. */
function requirePartial(req, res, next) {
  const token = bearer(req);
  const session = token ? db.getSession(token) : null;
  if (!session) return res.status(401).json({ error: "unauthorized", message: "Sign-in required." });
  if (!session.mfaOk && Date.now() - Date.parse(session.createdAt) > PARTIAL_MAX_MS) {
    db.clearSession(token);
    return res.status(401).json({
      error: "session_expired",
      message: "Too long since your password was entered. Sign in again.",
      reason: "partial",
    });
  }
  const account = db.findAccountById(session.accountId);
  if (!account || account.disabledAt) return res.status(401).json({ error: "unauthorized" });
  req.actor = account;
  req.token = token;
  req.session = session;
  next();
}

// Second-factor attempts are capped per ACCOUNT, with the same limiter and the
// same limits as passwords. Without it, anyone holding a password could try
// 6-digit codes or recovery codes indefinitely: the lockout only ever covered
// the password step. The "mfa:" prefix keeps these counters apart from the
// email-keyed password counters, so one lockout never clears the other.
const mfaKey = (account) => `mfa:${account.id}`;

/** Refuse before checking a code when the account is locked. Returns true when blocked. */
function mfaLocked(req, res) {
  const gate = guard.status(mfaKey(req.actor));
  if (!gate.locked) return false;
  res.status(429).json({
    error: "locked",
    message: `Too many wrong codes. Try again in ${Math.ceil(gate.retryAfterSec / 60)} minute(s).`,
    retryAfterSec: gate.retryAfterSec,
  });
  return true;
}

/** Count a wrong code. On the attempt that locks, the half session is ended too. */
function mfaFailed(req, audit) {
  const after = guard.recordFailure(mfaKey(req.actor));
  if (after.justLocked) {
    if (req.session && !req.session.mfaOk) db.clearSession(req.token);
    audit.record(req, {
      action: "auth.mfa_locked",
      outcome: "denied",
      subjectType: "account",
      subjectId: req.actor.id,
      detail: `Locked after ${guard.config.MAX_ATTEMPTS} wrong second-factor codes`,
    });
  }
}

function register(app, audit) {
  // --- step 1: password ---
  app.post("/api/v1/auth/login", (req, res) => {
    const { email, password } = req.body || {};

    const gate = guard.status(email);
    if (gate.locked)
      return res.status(429).json({
        error: "locked",
        message: `Too many failed attempts. Try again in ${Math.ceil(gate.retryAfterSec / 60)} minute(s).`,
        retryAfterSec: gate.retryAfterSec,
      });

    const account = email && db.findAccountByEmail(email);
    // Always run the password hash, even for an unknown email. Skipping it made
    // a wrong email answer measurably faster than a wrong password, which
    // tells a stranger which addresses have accounts here.
    const passwordOk = verifyPassword(String(password || ""), account ? account.passwordHash : DUMMY_HASH);
    if (!account || account.disabledAt || !passwordOk) {
      const after = guard.recordFailure(email);
      if (after.justLocked)
        audit.record(req, {
          action: "auth.locked",
          outcome: "denied",
          detail: `Locked after ${guard.config.MAX_ATTEMPTS} failed attempts for ${String(email).trim()}`,
        });
      return res.status(401).json({ error: "bad_credentials", message: "Wrong email or password." });
    }

    guard.reset(email);
    const token = newToken();
    // NOT authenticated yet. Device metadata is recorded so the session list
    // (B08) shows something a person can recognise.
    db.createSession(token, account.id, false, {
      ip: req.ip || null,
      userAgent: String(req.get("user-agent") || "").slice(0, 200) || null,
    });
    audit.record({ ...req, actor: account }, {
      action: "auth.password_ok",
      subjectType: "account",
      subjectId: account.id,
      detail: account.totpEnabled ? "awaiting TOTP" : "awaiting TOTP enrolment",
    });

    res.json({
      token,
      mfaRequired: true,
      totpEnabled: !!account.totpEnabled,
      next: account.totpEnabled ? "verify" : "enrol",
      account: publicAccount(account),
    });
  });

  // --- step 2a: enrol TOTP (first sign-in) ---
  app.post("/api/v1/auth/totp/enrol", requirePartial, (req, res) => {
    if (req.actor.totpEnabled)
      return res.status(409).json({ error: "already_enrolled", message: "Two-factor is already set up." });

    const secret = totp.generateSecret();
    db.updateAccount(req.actor.id, { totpPending: totp.encryptSecret(secret) });
    audit.record(req, { action: "auth.totp_enrol_started", subjectType: "account", subjectId: req.actor.id });

    // Includes a locally-rendered QR code: the secret never leaves this process
    // for a third-party QR service, and nobody has to retype 32 characters.
    res.json(totp.enrolmentPayload(secret, { account: req.actor.email, issuer: "Dotasara HR" }));
  });

  // Confirm enrolment with a live code; issues recovery codes ONCE.
  app.post("/api/v1/auth/totp/confirm", requirePartial, (req, res) => {
    const pending = req.actor.totpPending ? totp.decryptSecret(req.actor.totpPending) : null;
    if (!pending) return res.status(400).json({ error: "no_pending", message: "Start enrolment first." });
    if (mfaLocked(req, res)) return;

    // verifyTotp returns the matched STEP NUMBER (or null) — not an object.
    const step = totp.verifyTotp(pending, (req.body || {}).code);
    if (step == null) {
      audit.record(req, { action: "auth.totp_enrol_failed", outcome: "denied", subjectId: req.actor.id });
      mfaFailed(req, audit);
      return res.status(401).json({ error: "bad_code", message: "That code is not valid." });
    }
    guard.reset(mfaKey(req.actor));

    const codes = totp.generateRecoveryCodes();
    db.updateAccount(req.actor.id, {
      totpSecret: req.actor.totpPending,
      totpPending: null,
      totpEnabled: true,
      totpLastStep: step,
      recoveryCodes: codes.map(totp.hashRecovery),
    });
    db.markSessionMfa(req.token);
    audit.record(req, { action: "auth.totp_enrolled", subjectType: "account", subjectId: req.actor.id });

    res.json({
      ok: true,
      recoveryCodes: codes, // shown once, stored only as hashes
      message: "Save these recovery codes now — they will not be shown again.",
    });
  });

  // --- step 2b: verify TOTP (returning user) ---
  app.post("/api/v1/auth/totp/verify", requirePartial, (req, res) => {
    if (!req.actor.totpEnabled)
      return res.status(400).json({ error: "not_enrolled", message: "Set up two-factor first." });

    const secret = totp.decryptSecret(req.actor.totpSecret);
    if (!secret)
      return res.status(500).json({
        error: "totp_key_missing",
        // Names the variable the code ACTUALLY reads. It said HR_TOTP_KEY,
        // which is read nowhere — an operator following this message would
        // have set the wrong variable and stayed broken.
        message: `The TOTP encryption key is unavailable — set ${totp.KEY_ENV}.`,
      });
    if (mfaLocked(req, res)) return;

    // afterStep blocks replay of a code already used in this time window.
    // verifyTotp returns the matched STEP NUMBER (or null); storing it is what
    // makes the replay guard work on the next attempt.
    const step = totp.verifyTotp(secret, (req.body || {}).code, {
      afterStep: req.actor.totpLastStep ?? null,
    });
    if (step == null) {
      audit.record(req, { action: "auth.totp_failed", outcome: "denied", subjectId: req.actor.id });
      mfaFailed(req, audit);
      return res.status(401).json({ error: "bad_code", message: "That code is not valid or was already used." });
    }

    guard.reset(mfaKey(req.actor));
    db.updateAccount(req.actor.id, { totpLastStep: step });
    db.markSessionMfa(req.token);
    audit.record(req, { action: "auth.signed_in", subjectType: "account", subjectId: req.actor.id });
    res.json({ ok: true, account: publicAccount(req.actor) });
  });

  // --- recovery code path ---
  app.post("/api/v1/auth/totp/recovery", requirePartial, (req, res) => {
    if (mfaLocked(req, res)) return;
    const left = totp.consumeRecoveryCode(req.actor.recoveryCodes, (req.body || {}).code);
    if (!left) {
      audit.record(req, { action: "auth.recovery_failed", outcome: "denied", subjectId: req.actor.id });
      mfaFailed(req, audit);
      return res.status(401).json({ error: "bad_code", message: "That recovery code is not valid." });
    }
    guard.reset(mfaKey(req.actor));
    db.updateAccount(req.actor.id, { recoveryCodes: left });
    db.markSessionMfa(req.token);
    audit.record(req, {
      action: "auth.recovery_used",
      subjectType: "account",
      subjectId: req.actor.id,
      detail: `${left.length} recovery codes remaining`,
    });
    res.json({ ok: true, remaining: left.length });
  });

  // --- session ---
  app.get("/api/v1/auth/me", requireAuth, (req, res) => {
    // Every sign-in lands here first, so this is where an unlinked login finds
    // its employee record (lib/accountLink.js) — before the UI decides whether
    // to show "Check in".
    req.actor = accountLink.ensureLinked(req.actor, audit, req);
    res.json({ account: publicAccount(req.actor), permissions: Object.keys(rbac.MATRIX).filter((p) => rbac.can(req.actor, p)) });
  });

  app.post("/api/v1/auth/logout", requireAuth, (req, res) => {
    audit.record(req, { action: "auth.signed_out", subjectType: "account", subjectId: req.actor.id });
    db.clearSession(req.token);
    res.json({ ok: true });
  });

  // ── sessions: device list & revocation (B08) ───────────────────────────
  // Scoped to the caller's own sessions. The id is the token HASH, which is
  // safe to expose — it is not the bearer token and cannot be used to sign in.
  app.get("/api/v1/auth/sessions", requireAuth, (req, res) => {
    const here = policy.hashToken(req.token);
    res.json({
      sessions: db.listSessions(req.actor.id).map((s) => ({
        id: s.id,
        current: s.id === here,
        createdAt: s.createdAt,
        lastSeenAt: s.lastSeenAt || null,
        mfaOk: !!s.mfaOk,
        ip: s.ip || null,
        userAgent: s.userAgent || null,
      })),
      idleMinutes: Math.round(LIMITS.idleMs / 60000),
      maxHours: Math.round(LIMITS.absoluteMs / 3600000),
    });
  });

  app.delete("/api/v1/auth/sessions/:id", requireAuth, (req, res) => {
    if (!db.revokeSessionById(req.actor.id, req.params.id))
      return res.status(404).json({ error: "not_found", message: "No such session for this account." });
    audit.record(req, { action: "auth.session_revoked", subjectType: "account", subjectId: req.actor.id });
    res.json({ ok: true });
  });

  // "Sign out everywhere else" — what you reach for when a laptop goes missing.
  app.post("/api/v1/auth/sessions/revoke-others", requireAuth, (req, res) => {
    const n = db.clearOtherSessions(req.actor.id, req.token);
    audit.record(req, {
      action: "auth.sessions_revoked_all", subjectType: "account", subjectId: req.actor.id,
      detail: `${n} other session(s) revoked`,
    });
    res.json({ ok: true, revoked: n, message: `${n} other session(s) signed out.` });
  });

  // ── admin MFA reset (B03) ──────────────────────────────────────────────
  // The recovery path of last resort: authenticator lost AND all recovery codes
  // gone. Deliberately the most guarded route here, because it is also the
  // perfect insider attack — reset a colleague's factor, enrol your own
  // authenticator at their next sign-in, and you are them inside the system
  // holding everyone's Aadhaar, PAN and salary.
  //   • admin only (staff:manage), and
  //   • every session of the target killed, so a stolen session cannot survive
  //     the reset meant to recover from it, and
  //   • audited with both identities named.
  // It never sets a new factor — enrolment is forced at the target's next
  // sign-in, so the admin never holds their secret.
  // Refresh the factor timestamp on an already-authenticated session, so a
  // guarded action can demand a code without a full re-login.
  app.post("/api/v1/auth/step-up", requireAuth, (req, res) => {
    const secret = totp.decryptSecret(req.actor.totpSecret);
    if (!secret)
      return res.status(500).json({ error: "totp_key_missing", message: `The TOTP encryption key is unavailable — set ${totp.KEY_ENV}.` });
    if (mfaLocked(req, res)) return;
    const step = totp.verifyTotp(secret, (req.body || {}).code, { afterStep: req.actor.totpLastStep ?? null });
    if (step == null) {
      audit.record(req, { action: "auth.step_up_failed", outcome: "denied", subjectId: req.actor.id });
      mfaFailed(req, audit);
      return res.status(401).json({ error: "bad_code", message: "That code is not valid or was already used." });
    }
    guard.reset(mfaKey(req.actor));
    db.updateAccount(req.actor.id, { totpLastStep: step });
    db.markSessionMfa(req.token);
    audit.record(req, { action: "auth.step_up", subjectType: "account", subjectId: req.actor.id });
    res.json({ ok: true, freshForSec: policy.STEP_UP_MAX_AGE_SEC });
  });

  app.post("/api/v1/auth/accounts/:id/mfa/reset", requireAuth, rbac.require("account:manage"), requireStepUp, (req, res) => {
    const target = db.findAccountById(req.params.id);
    if (!target) return res.status(404).json({ error: "not_found", message: "No such account." });
    if (!target.totpEnabled)
      return res.status(409).json({ error: "not_enrolled", message: "That account has no second factor to reset." });

    db.updateAccount(target.id, {
      totpSecret: null, totpPending: null, totpEnabled: false,
      totpLastStep: null, recoveryCodes: [],
    });
    const killed = db.clearSessionsFor(target.id);
    audit.record(req, {
      action: "auth.mfa_reset", subjectType: "account", subjectId: target.id,
      detail: `${req.actor.email} reset the second factor for ${target.email}; ${killed} session(s) revoked`,
    });
    res.json({
      ok: true,
      sessionsRevoked: killed,
      message: `${target.email} must enrol a new authenticator at their next sign-in.`,
    });
  });

  app.post("/api/v1/auth/password", requireAuth, (req, res) => {
    const { current, next: nextPw } = req.body || {};
    // Wrong current passwords are capped like sign-in attempts. Otherwise an
    // unattended, signed-in laptop is an unlimited password-guessing oracle.
    const pwKey = `pwchange:${req.actor.id}`;
    const gate = guard.status(pwKey);
    if (gate.locked)
      return res.status(429).json({
        error: "locked",
        message: `Too many wrong passwords. Try again in ${Math.ceil(gate.retryAfterSec / 60)} minute(s).`,
        retryAfterSec: gate.retryAfterSec,
      });
    if (!verifyPassword(String(current || ""), req.actor.passwordHash)) {
      const after = guard.recordFailure(pwKey);
      if (after.justLocked)
        audit.record(req, {
          action: "auth.password_change_locked", outcome: "denied",
          subjectType: "account", subjectId: req.actor.id,
          detail: `Locked after ${guard.config.MAX_ATTEMPTS} wrong current passwords`,
        });
      return res.status(401).json({ error: "bad_credentials", message: "Current password is wrong." });
    }
    guard.reset(pwKey);
    if (!nextPw || String(nextPw).length < 12)
      return res.status(400).json({
        error: "weak",
        message: "HR passwords must be at least 12 characters — this system holds personal data.",
      });
    db.updateAccount(req.actor.id, { passwordHash: hashPassword(nextPw), mustChangePassword: false });
    db.clearSessionsFor(req.actor.id);
    // The token is ROTATED, not reused. Re-creating the session under the same
    // bearer token kept a credential alive across a password change — exactly
    // the moment you most want the old one to stop working, since a password
    // change is what someone does when they think they have been compromised.
    const rotated = newToken();
    db.createSession(rotated, req.actor.id, true, {
      ip: req.ip || null,
      userAgent: String(req.get("user-agent") || "").slice(0, 200) || null,
    });
    audit.record(req, { action: "auth.password_changed", subjectType: "account", subjectId: req.actor.id });
    res.json({
      ok: true,
      token: rotated,
      message: "Password changed. All other sessions were signed out; use the new token.",
    });
  });
}

module.exports = { register, requireAuth, requirePartial, requireStepUp, publicAccount };
