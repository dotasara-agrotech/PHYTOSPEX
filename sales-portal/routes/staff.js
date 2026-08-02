// I02 / B02 — staff sign-in, second factor, and team management.
//
// MFA IS MANDATORY on this portal. It used to be absent, with a comment saying
// it was "blocked on B04 (central identity)" — but the plan has B04 depending
// on B02, not the reverse. That inverted dependency is why the one service
// holding money stayed single-factor the longest. The second factor is enforced
// at the session layer (lib/auth.js), not per route.
//
// Sign-in is two calls, and the token from the first can do nothing but enrol
// or verify:
//
//   POST /staff/login          → token, mfaRequired: true, next: "enrol"|"verify"
//   POST /staff/totp/verify    → same token, now usable
//
// A first sign-in with no factor enrolled is forced into enrolment, so there is
// no path to an invoice with one factor.
const { all, get, run } = require("../lib/db");
const auth = require("../lib/auth");
const totp = require("../lib/totp");
const rbac = require("../lib/rbac");
const audit = require("../lib/audit");
const { json, fail } = require("../lib/http");

const publicStaff = (s) => ({
  id: s.id, name: s.name, email: s.email, role: s.role,
  totpEnabled: !!s.totp_enabled,
  // The UI needs this to show the forced password-change step; without it the
  // client would sign in successfully and then 403 on every panel (B01).
  mustChangePassword: !!s.must_change_password,
});
const clean = (s) => String(s ?? "").trim();

const recoveryHashes = (s) => {
  try { return JSON.parse(s.recovery_json || "[]"); } catch { return []; }
};

function register(router) {
  // ── step 1: password ───────────────────────────────────────────────────
  router.post("/api/v1/staff/login", (req, res) => {
    const { email, password } = req.body || {};
    const gate = auth.loginStatus(email);
    if (gate.locked)
      return fail(res, 429, "locked",
        `Too many failed attempts. Try again in ${Math.ceil(gate.retryAfterSec / 60)} minute(s).`,
        { retryAfterSec: gate.retryAfterSec });

    const staff = email ? get("SELECT * FROM staff WHERE lower(email) = lower(?)", clean(email)) : null;
    if (!staff || !auth.verifyPassword(password || "", staff.password_hash)) {
      const after = auth.recordFailure(email);
      if (after.justLocked)
        audit.record(req, { action: "staff.login_locked", subjectType: "staff", meta: { email: clean(email) } });
      return fail(res, 401, "bad_credentials", "Wrong email or password.");
    }

    auth.resetFailures(email);
    // NOT authenticated yet — mfaOk is false until a factor is presented.
    // `req` is passed so the session list can show a recognisable device.
    const token = auth.createSession(staff.id, false, req);
    audit.record({ ...req, actor: staff }, {
      action: "staff.password_ok", subjectType: "staff", subjectId: staff.id,
      meta: { next: staff.totp_enabled ? "verify" : "enrol" },
    });

    json(res, 200, {
      token,
      mfaRequired: true,
      totpEnabled: !!staff.totp_enabled,
      next: staff.totp_enabled ? "verify" : "enrol",
      staff: publicStaff(staff),
    });
  });

  // ── step 2a: enrol a factor (first sign-in) ────────────────────────────
  router.post("/api/v1/staff/totp/enrol", auth.requirePartial, (req, res) => {
    if (req.actor.totp_enabled)
      return fail(res, 409, "already_enrolled", "Two-factor is already set up.");

    const secret = totp.generateSecret();
    // Pending, not live: an abandoned enrolment must never authenticate.
    run("UPDATE staff SET totp_pending = ? WHERE id = ?",
      JSON.stringify(totp.encryptSecret(secret)), req.actor.id);
    audit.record(req, { action: "staff.totp_enrol_started", subjectType: "staff", subjectId: req.actor.id });

    json(res, 200, {
      secret: totp.formatSecret(secret),
      otpauth: totp.otpauthUri(secret, { account: req.actor.email, issuer: "Dotasara Sales" }),
      message: "Scan this in your authenticator app, then confirm with a code.",
    });
  });

  // Confirm enrolment with a live code; issues recovery codes ONCE (B03).
  router.post("/api/v1/staff/totp/confirm", auth.requirePartial, (req, res) => {
    let pending = null;
    try { pending = req.actor.totp_pending ? totp.decryptSecret(JSON.parse(req.actor.totp_pending)) : null; }
    catch { pending = null; }
    if (!pending) return fail(res, 400, "no_pending", "Start enrolment first.");

    // verifyTotp returns the matched STEP NUMBER (or null), not a boolean.
    const step = totp.verifyTotp(pending, (req.body || {}).code);
    if (step == null) {
      audit.record(req, { action: "staff.totp_enrol_failed", subjectType: "staff", subjectId: req.actor.id });
      return fail(res, 401, "bad_code", "That code is not valid.");
    }

    const codes = totp.generateRecoveryCodes();
    run(
      `UPDATE staff SET totp_secret = ?, totp_pending = NULL, totp_enabled = 1,
                        totp_last_step = ?, recovery_json = ? WHERE id = ?`,
      req.actor.totp_pending, step, JSON.stringify(codes.map(totp.hashRecovery)), req.actor.id,
    );
    auth.markSessionMfa(req.token);
    audit.record(req, { action: "staff.totp_enrolled", subjectType: "staff", subjectId: req.actor.id });

    json(res, 200, {
      ok: true,
      recoveryCodes: codes, // shown once; only hashes are stored
      message: "Save these recovery codes now — they will not be shown again.",
    });
  });

  // ── step 2b: verify (returning user) ───────────────────────────────────
  router.post("/api/v1/staff/totp/verify", auth.requirePartial, (req, res) => {
    if (!req.actor.totp_enabled) return fail(res, 400, "not_enrolled", "Set up two-factor first.");

    let secret = null;
    try { secret = totp.decryptSecret(JSON.parse(req.actor.totp_secret)); } catch { secret = null; }
    if (!secret)
      return fail(res, 500, "totp_key_missing",
        `The TOTP encryption key is unavailable — set ${totp.KEY_ENV}.`);

    // afterStep blocks replay of a code already used. Storing the matched step
    // is what makes the guard work on the NEXT attempt.
    const step = totp.verifyTotp(secret, (req.body || {}).code, {
      afterStep: req.actor.totp_last_step ?? null,
    });
    if (step == null) {
      audit.record(req, { action: "staff.totp_failed", subjectType: "staff", subjectId: req.actor.id });
      return fail(res, 401, "bad_code", "That code is not valid or was already used.");
    }

    run("UPDATE staff SET totp_last_step = ? WHERE id = ?", step, req.actor.id);
    auth.markSessionMfa(req.token);
    audit.record(req, { action: "staff.login", subjectType: "staff", subjectId: req.actor.id });
    json(res, 200, { ok: true, staff: publicStaff(req.actor), permissions: rbac.permissionsFor(req.actor) });
  });

  // ── recovery code path (B03) ───────────────────────────────────────────
  router.post("/api/v1/staff/totp/recovery", auth.requirePartial, (req, res) => {
    const left = totp.consumeRecoveryCode(recoveryHashes(req.actor), (req.body || {}).code);
    if (!left) {
      audit.record(req, { action: "staff.recovery_failed", subjectType: "staff", subjectId: req.actor.id });
      return fail(res, 401, "bad_code", "That recovery code is not valid.");
    }
    run("UPDATE staff SET recovery_json = ? WHERE id = ?", JSON.stringify(left), req.actor.id);
    auth.markSessionMfa(req.token);
    audit.record(req, {
      action: "staff.recovery_used", subjectType: "staff", subjectId: req.actor.id,
      meta: { remaining: left.length },
    });
    json(res, 200, { ok: true, remaining: left.length, message: `${left.length} recovery codes remain.` });
  });

  // ── step-up re-auth (B06) ──────────────────────────────────────────────
  // Refreshes the factor timestamp on an ALREADY authenticated session, so a
  // destructive money operation can demand a code without a full re-login.
  router.post("/api/v1/staff/step-up", auth.requireAuth, (req, res) => {
    let secret = null;
    try { secret = totp.decryptSecret(JSON.parse(req.actor.totp_secret)); } catch { secret = null; }
    if (!secret) return fail(res, 500, "totp_key_missing", `The TOTP encryption key is unavailable — set ${totp.KEY_ENV}.`);

    const step = totp.verifyTotp(secret, (req.body || {}).code, {
      afterStep: req.actor.totp_last_step ?? null,
    });
    if (step == null) {
      audit.record(req, { action: "staff.step_up_failed", subjectType: "staff", subjectId: req.actor.id });
      return fail(res, 401, "bad_code", "That code is not valid or was already used.");
    }
    run("UPDATE staff SET totp_last_step = ? WHERE id = ?", step, req.actor.id);
    auth.markSessionMfa(req.token);
    audit.record(req, { action: "staff.step_up", subjectType: "staff", subjectId: req.actor.id });
    json(res, 200, { ok: true, freshForSec: auth.STEP_UP_MAX_AGE_SEC });
  });

  router.post("/api/v1/staff/logout", auth.requireAuth, (req, res) => {
    auth.clearSession(req.token);
    json(res, 200, { ok: true });
  });

  // ── sessions: device list & revocation (B08) ───────────────────────────
  // Scoped to the caller's own sessions. The token_hash is the id, which is
  // safe to expose: it is not the bearer token and cannot be used to sign in.
  router.get("/api/v1/staff/sessions", auth.requireAuth, (req, res) => {
    const here = require("../../shared/identity/session").hashToken(req.token);
    json(res, 200, {
      sessions: auth.listSessions(req.actor.id).map((s) => ({
        id: s.token_hash,
        current: s.token_hash === here,
        createdAt: s.created_at,
        lastSeenAt: s.last_seen_at,
        mfaOk: !!s.mfa_ok,
        ip: s.ip || null,
        userAgent: s.user_agent || null,
      })),
      idleMinutes: Math.round(auth.LIMITS.idleMs / 60000),
      maxHours: Math.round(auth.LIMITS.absoluteMs / 3600000),
    });
  });

  router.delete("/api/v1/staff/sessions/:id", auth.requireAuth, (req, res) => {
    if (!auth.revokeSessionById(req.actor.id, req.params.id))
      return fail(res, 404, "not_found", "No such session for this account.");
    audit.record(req, { action: "staff.session_revoked", subjectType: "staff", subjectId: req.actor.id });
    json(res, 200, { ok: true });
  });

  // "Sign out everywhere else" — the thing you reach for when a laptop goes
  // missing. Keeps the current session so the person is not locked out mid-fix.
  router.post("/api/v1/staff/sessions/revoke-others", auth.requireAuth, (req, res) => {
    const n = auth.clearOtherSessions(req.actor.id, req.token);
    audit.record(req, {
      action: "staff.sessions_revoked_all", subjectType: "staff", subjectId: req.actor.id,
      meta: { revoked: n },
    });
    json(res, 200, { ok: true, revoked: n, message: `${n} other session(s) signed out.` });
  });

  router.get("/api/v1/staff/me", auth.requireAuth, (req, res) =>
    json(res, 200, { staff: publicStaff(req.actor), permissions: rbac.permissionsFor(req.actor) }));

  router.get("/api/v1/staff", auth.requireAuth, rbac.require("staff:manage"), (req, res) =>
    json(res, 200, { staff: all("SELECT * FROM staff ORDER BY name").map(publicStaff) }));

  // Creating a colleague grants access to money — a fresh factor is required
  // (B06), not just a session that was authenticated hours ago.
  router.post("/api/v1/staff", auth.requireAuth, rbac.require("staff:manage"), auth.requireStepUp, (req, res) => {
    const b = req.body || {};
    const email = clean(b.email).toLowerCase();
    const name = clean(b.name);
    const role = clean(b.role);
    if (!email || !name) return fail(res, 400, "invalid", "name and email are required.");
    if (!rbac.ROLES.includes(role))
      return fail(res, 400, "invalid", `role must be one of ${rbac.ROLES.join(", ")}.`);
    if (get("SELECT id FROM staff WHERE lower(email) = ?", email))
      return fail(res, 409, "duplicate", "That email already has an account.");
    const password = clean(b.password);
    if (password.length < 12)
      return fail(res, 400, "weak", "Password must be at least 12 characters — this portal issues invoices.");

    // totp_enabled defaults to 0, so their first sign-in is forced into
    // enrolment. must_change_password is 1 because YOU chose this password and
    // therefore know it — it is a shared credential until they replace it (B01).
    const s = { id: auth.uid(), name, email, role, password_hash: auth.hashPassword(password), created_at: auth.nowIso() };
    run(`INSERT INTO staff(id, name, email, role, password_hash, created_at, must_change_password)
         VALUES(?,?,?,?,?,?,1)`,
      s.id, s.name, s.email, s.role, s.password_hash, s.created_at);
    audit.record(req, { action: "staff.created", subjectType: "staff", subjectId: s.id, meta: { email, role } });
    json(res, 201, { staff: publicStaff(s) });
  });

  // ── admin MFA reset (B03) ──────────────────────────────────────────────
  // The recovery path of last resort: phone lost AND all ten recovery codes
  // gone. It is deliberately the most guarded route in the service, because it
  // is also the perfect insider attack — reset a colleague's factor, enrol your
  // own authenticator at their next sign-in, and you are them.
  //   • staff:manage (owner only), and
  //   • a FRESH second factor from the admin doing it (B06), and
  //   • every session of the target killed, so a stolen session cannot survive
  //     the reset that was meant to recover from it, and
  //   • audited with both identities named.
  // It does NOT set a new factor — it forces enrolment at the next sign-in, so
  // the admin never holds the target's secret.
  router.post("/api/v1/staff/:id/mfa/reset",
    auth.requireAuth, rbac.require("staff:manage"), auth.requireStepUp, (req, res) => {
      const target = get("SELECT * FROM staff WHERE id = ?", req.params.id);
      if (!target) return fail(res, 404, "not_found", "No such staff member.");
      if (!target.totp_enabled)
        return fail(res, 409, "not_enrolled", "That account has no second factor to reset.");

      run(
        `UPDATE staff SET totp_secret = NULL, totp_pending = NULL, totp_enabled = 0,
                          totp_last_step = NULL, recovery_json = NULL WHERE id = ?`,
        target.id,
      );
      const killed = auth.clearSessionsFor(target.id).changes || 0;
      audit.record(req, {
        action: "staff.mfa_reset", subjectType: "staff", subjectId: target.id,
        meta: { targetEmail: target.email, byEmail: req.actor.email, sessionsRevoked: killed },
      });
      json(res, 200, {
        ok: true,
        message: `${target.email} must enrol a new authenticator at their next sign-in.`,
        sessionsRevoked: killed,
      });
    });

  router.post("/api/v1/staff/password", auth.requireAuth, (req, res) => {
    const { current, next: nextPw } = req.body || {};
    if (!auth.verifyPassword(current || "", req.actor.password_hash))
      return fail(res, 401, "bad_credentials", "Current password is wrong.");
    if (clean(nextPw).length < 12)
      return fail(res, 400, "weak", "Password must be at least 12 characters.");
    run("UPDATE staff SET password_hash = ?, must_change_password = 0 WHERE id = ?",
      auth.hashPassword(nextPw), req.actor.id);
    // Every OTHER session dies; this one is ROTATED onto a new token rather
    // than killed. Killing it too would force an immediate re-login, and since
    // the TOTP code they just used is spent, they would be locked out for up to
    // 30 seconds waiting for the next one — a self-inflicted outage at exactly
    // the moment someone is reacting to a suspected compromise.
    auth.clearSessionsFor(req.actor.id);
    const rotated = auth.createSession(req.actor.id, true, req);
    audit.record(req, { action: "staff.password_changed", subjectType: "staff", subjectId: req.actor.id });
    json(res, 200, {
      ok: true,
      token: rotated,
      message: "Password changed. All other sessions were signed out; use the new token.",
    });
  });

  // --- audit trail ---
  router.get("/api/v1/audit", auth.requireAuth, rbac.require("audit:read"), (req, res) =>
    json(res, 200, { entries: audit.list(Number(req.query.limit || 100)), total: audit.count() }));
}

module.exports = { register, publicStaff };
