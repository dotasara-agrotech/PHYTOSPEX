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
const { hashPassword, verifyPassword, newToken } = require("../lib/auth");
const guard = require("../lib/ratelimit");
const totp = require("../lib/totp");
const rbac = require("../lib/rbac");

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

/** Full guard: valid session AND second factor cleared. */
function requireAuth(req, res, next) {
  const token = bearer(req);
  const session = token ? db.getSession(token) : null;
  if (!session) return res.status(401).json({ error: "unauthorized", message: "Sign-in required." });

  const account = db.findAccountById(session.accountId);
  if (!account || account.disabledAt) {
    db.clearSession(token);
    return res.status(401).json({ error: "unauthorized", message: "This account is no longer active." });
  }
  if (!session.mfaOk)
    return res.status(401).json({
      error: "mfa_required",
      message: "Two-factor verification is required before this portal can be used.",
      totpEnabled: !!account.totpEnabled,
    });

  req.actor = account;
  req.token = token;
  next();
}

/** Half guard: password verified, MFA not yet — only the enrolment routes use it. */
function requirePartial(req, res, next) {
  const token = bearer(req);
  const session = token ? db.getSession(token) : null;
  if (!session) return res.status(401).json({ error: "unauthorized", message: "Sign-in required." });
  const account = db.findAccountById(session.accountId);
  if (!account || account.disabledAt) return res.status(401).json({ error: "unauthorized" });
  req.actor = account;
  req.token = token;
  req.session = session;
  next();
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
    if (!account || account.disabledAt || !verifyPassword(password || "", account.passwordHash)) {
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
    db.createSession(token, account.id, false); // NOT authenticated yet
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

    res.json({
      secret: totp.formatSecret(secret),
      otpauth: totp.otpauthUri(secret, { account: req.actor.email }),
      message: "Scan this in your authenticator app, then confirm with a code.",
    });
  });

  // Confirm enrolment with a live code; issues recovery codes ONCE.
  app.post("/api/v1/auth/totp/confirm", requirePartial, (req, res) => {
    const pending = req.actor.totpPending ? totp.decryptSecret(req.actor.totpPending) : null;
    if (!pending) return res.status(400).json({ error: "no_pending", message: "Start enrolment first." });

    // verifyTotp returns the matched STEP NUMBER (or null) — not an object.
    const step = totp.verifyTotp(pending, (req.body || {}).code);
    if (step == null) {
      audit.record(req, { action: "auth.totp_enrol_failed", outcome: "denied", subjectId: req.actor.id });
      return res.status(401).json({ error: "bad_code", message: "That code is not valid." });
    }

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
        message: "The TOTP encryption key is unavailable — set HR_TOTP_KEY.",
      });

    // afterStep blocks replay of a code already used in this time window.
    // verifyTotp returns the matched STEP NUMBER (or null); storing it is what
    // makes the replay guard work on the next attempt.
    const step = totp.verifyTotp(secret, (req.body || {}).code, {
      afterStep: req.actor.totpLastStep ?? null,
    });
    if (step == null) {
      audit.record(req, { action: "auth.totp_failed", outcome: "denied", subjectId: req.actor.id });
      return res.status(401).json({ error: "bad_code", message: "That code is not valid or was already used." });
    }

    db.updateAccount(req.actor.id, { totpLastStep: step });
    db.markSessionMfa(req.token);
    audit.record(req, { action: "auth.signed_in", subjectType: "account", subjectId: req.actor.id });
    res.json({ ok: true, account: publicAccount(req.actor) });
  });

  // --- recovery code path ---
  app.post("/api/v1/auth/totp/recovery", requirePartial, (req, res) => {
    const left = totp.consumeRecoveryCode(req.actor.recoveryCodes, (req.body || {}).code);
    if (!left) {
      audit.record(req, { action: "auth.recovery_failed", outcome: "denied", subjectId: req.actor.id });
      return res.status(401).json({ error: "bad_code", message: "That recovery code is not valid." });
    }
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
  app.get("/api/v1/auth/me", requireAuth, (req, res) =>
    res.json({ account: publicAccount(req.actor), permissions: Object.keys(rbac.MATRIX).filter((p) => rbac.can(req.actor, p)) }),
  );

  app.post("/api/v1/auth/logout", requireAuth, (req, res) => {
    audit.record(req, { action: "auth.signed_out", subjectType: "account", subjectId: req.actor.id });
    db.clearSession(req.token);
    res.json({ ok: true });
  });

  app.post("/api/v1/auth/password", requireAuth, (req, res) => {
    const { current, next: nextPw } = req.body || {};
    if (!verifyPassword(current || "", req.actor.passwordHash))
      return res.status(401).json({ error: "bad_credentials", message: "Current password is wrong." });
    if (!nextPw || String(nextPw).length < 12)
      return res.status(400).json({
        error: "weak",
        message: "HR passwords must be at least 12 characters — this system holds personal data.",
      });
    db.updateAccount(req.actor.id, { passwordHash: hashPassword(nextPw), mustChangePassword: false });
    db.clearSessionsFor(req.actor.id);
    db.createSession(req.token, req.actor.id, true); // keep the current session alive
    audit.record(req, { action: "auth.password_changed", subjectType: "account", subjectId: req.actor.id });
    res.json({ ok: true, message: "Password changed. Other sessions were signed out." });
  });
}

module.exports = { register, requireAuth, requirePartial, publicAccount };
