// Staff (portal operator) authentication + org multi-tenancy — separate from
// grower accounts. Growers own scans; staff operate the admin panel. Distinct
// token spaces so a grower token can never reach an admin endpoint.
//
// Roles: superadmin (Dotasara HQ — sees/manages all orgs) · admin (manages their
// own org's staff + data) · staff (read-only, own org). Data is scoped to the
// signed-in staff's org in server.js.
const crypto = require("crypto");
const db = require("./db");
const { hashPassword, verifyPassword, newToken } = require("./auth");
const { loadBootstrapPassword } = require("../shared/identity/password");
const loginGuard = require("./ratelimit");
const totp = require("./totp");
const policy = require("../shared/identity/session");

const LIMITS = policy.limitsFromEnv("PORTAL");

// The only routes reachable while a password change is outstanding: comply,
// check who you are, or leave.
const PASSWORD_EXEMPT = new Set([
  "/api/v1/staff/password",
  "/api/v1/staff/me",
  "/api/v1/staff/logout",
]);

// 429 response for a locked-out email (shared by the login route).
function lockedResponse(res, gate) {
  const mins = Math.max(1, Math.ceil(gate.retryAfterSec / 60));
  res.setHeader("Retry-After", String(gate.retryAfterSec));
  return res.status(429).json({
    error: "too_many_attempts",
    message: `Too many failed sign-in attempts. Try again in ${mins} minute${mins === 1 ? "" : "s"}.`,
    retryAfterSec: gate.retryAfterSec,
  });
}

const ROLES = ["superadmin", "admin", "staff"];
const publicStaff = (s) => {
  const org = s.orgId ? db.findOrgById(s.orgId) : null;
  return {
    id: s.id, name: s.name, email: s.email, role: s.role,
    orgId: s.orgId || null, orgName: org ? org.name : null, createdAt: s.createdAt,
    // The UI needs this to show the forced password-change step; without it the
    // panel would sign in successfully and then 403 everywhere (B01).
    mustChangePassword: !!s.mustChangePassword,
  };
};

// Bootstrap: ensure a superadmin exists (in the HQ org) so the panel is reachable
// on a fresh deploy. Password from STAFF_PASSWORD; if unset, a random one is
// printed ONCE (never hard-code a known default credential).
function seedStaff() {
  if (db.allStaff().length > 0) return;
  const hq = db.hqOrg() || db.ensureTenancy().hq;
  const email = (process.env.STAFF_EMAIL || "admin@dotasara.local").trim();
  // B01 — prefers a pre-hashed secret, then a mounted secret file, and only
  // then the legacy plaintext env var (which warns). See shared/identity.
  const boot = loadBootstrapPassword({
    hashEnv: "STAFF_PASSWORD_HASH",
    fileEnv: "STAFF_PASSWORD_FILE",
    plainEnv: "STAFF_PASSWORD",
  });
  db.addStaff({
    id: crypto.randomUUID(),
    name: process.env.STAFF_NAME || "Administrator",
    email,
    role: "superadmin",
    orgId: hq.id,
    passwordHash: boot.hash,
    // Enforced in requireStaff: this credential reaches nothing until replaced.
    mustChangePassword: true,
    createdAt: new Date().toISOString(),
  });
  console.log("\n──────────────────────────────────────────────");
  console.log(" PHYTOSPEX portal — seeded superadmin (HQ) account");
  console.log(`   email:    ${email}`);
  console.log(`   source:   ${boot.source}`);
  if (boot.generated) {
    console.log(`   password: ${boot.plain}`);
    console.log("   ↑ shown once — set STAFF_PASSWORD_HASH to pin it.");
  }
  if (boot.warn) console.log(`   ⚠ ${boot.warn}`);
  console.log("   It must be changed at first sign-in before the panel is usable.");
  console.log("──────────────────────────────────────────────\n");
}

function bearer(req) {
  const h = req.get("authorization") || "";
  return h.startsWith("Bearer ") ? h.slice(7) : null;
}

/**
 * Full guard: valid session, not expired, AND second factor cleared (B02/B08).
 * The decision lives in shared/identity/session.js, so this portal, HR and
 * sales all answer "may this request proceed" the same way.
 */
function requireStaff(req, res, next) {
  const t = bearer(req);
  const session = t ? db.getStaffSession(t) : null;
  const member = session ? db.findStaffById(session.staffId) : null;

  const verdict = policy.evaluate({
    hasSession: !!session,
    mfaOk: !!(session && session.mfaOk),
    accountExists: !!member,
    totpEnabled: !!(member && member.totpEnabled),
    expired: session
      ? policy.expiryState({ createdAt: session.createdAt, lastSeenAt: session.lastSeenAt, ...LIMITS })
      : null,
    // B01 — an issued password must be replaced before the panel is usable.
    mustChangePassword: !!(member && member.mustChangePassword),
    exempt: PASSWORD_EXEMPT.has(req.path),
  });

  if (!verdict.ok) {
    if (verdict.revoke && t) db.clearStaffToken(t);
    const { ok, status, error, message, ...extra } = verdict;
    return res.status(status).json({
      error,
      message: error === "unauthorized" ? "Staff sign-in required." : message,
      ...extra,
    });
  }

  db.touchStaffSession(t, session);
  req.staff = member;
  req.staffToken = t;
  req.staffSession = session;
  next();
}

/** Half guard: password verified, MFA not yet — ONLY the enrolment routes. */
function requirePartialStaff(req, res, next) {
  const t = bearer(req);
  const session = t ? db.getStaffSession(t) : null;
  const member = session ? db.findStaffById(session.staffId) : null;
  if (!member) return res.status(401).json({ error: "unauthorized", message: "Staff sign-in required." });
  req.staff = member;
  req.staffToken = t;
  next();
}

// Org admin OR HQ superadmin.
function requireAdmin(req, res, next) {
  if (req.staff.role !== "admin" && req.staff.role !== "superadmin")
    return res.status(403).json({ error: "forbidden", message: "Admin role required." });
  next();
}

// HQ only (cross-org operations).
function requireSuperadmin(req, res, next) {
  if (req.staff.role !== "superadmin")
    return res.status(403).json({ error: "forbidden", message: "Superadmin (HQ) role required." });
  next();
}

function registerStaffRoutes(app) {
  app.post("/api/v1/staff/login", (req, res) => {
    const { email, password } = req.body || {};

    // Brute-force gate: reject before touching the password if this email is locked.
    const gate = loginGuard.status(email);
    if (gate.locked) return lockedResponse(res, gate);

    const member = email && db.findStaffByEmail(email);
    if (!member || !verifyPassword(password || "", member.passwordHash)) {
      const after = loginGuard.recordFailure(email);
      // Persist an event ONLY when a lockout actually triggers (rare) — never on
      // every attempt, or an attacker would amplify writes to the JSON store.
      if (after.justLocked)
        db.logEvent("staff.login_locked",
          `Sign-in locked after ${loginGuard.config.MAX_ATTEMPTS} failed attempts for ${String(email).trim()} (from ${loginGuard.clientIp(req)})`,
          member ? member.orgId : null);
      if (after.locked) return lockedResponse(res, after);
      const tail = after.remaining <= 2 ? ` ${after.remaining} attempt${after.remaining === 1 ? "" : "s"} left before a temporary lock.` : "";
      return res.status(401).json({ error: "bad_credentials", message: `Wrong email or password.${tail}` });
    }

    loginGuard.reset(email); // clear the failure counter on success
    const token = newToken();
    // NOT authenticated yet: mfaOk is false until a second factor is presented,
    // so this token can only reach the enrol/verify routes below (B02).
    db.createStaffSession(token, member.id, false, {
      ip: loginGuard.clientIp(req),
      userAgent: String(req.get("user-agent") || "").slice(0, 200) || null,
    });
    db.logEvent("staff.password_ok", `${member.name} passed the password step`, member.orgId);
    res.json({
      token,
      mfaRequired: true,
      totpEnabled: !!member.totpEnabled,
      next: member.totpEnabled ? "verify" : "enrol",
      staff: publicStaff(member),
    });
  });

  // --- second factor (B02) ---
  // Growers are deliberately NOT covered by this: they are customers, often on
  // a shared or feature phone, and forcing an authenticator app on a farmer
  // would lock them out of their own soil data. B02 is about STAFF, who hold
  // other people's records.
  app.post("/api/v1/staff/totp/enrol", requirePartialStaff, (req, res) => {
    if (req.staff.totpEnabled)
      return res.status(409).json({ error: "already_enrolled", message: "Two-factor is already set up." });
    const secret = totp.generateSecret();
    // Pending, not live — an abandoned enrolment must never authenticate.
    db.updateStaff(req.staff.id, { totpPending: totp.encryptSecret(secret) });
    // Includes a locally-rendered QR code: the secret never leaves this process
    // for a third-party QR service, and nobody has to retype 32 characters.
    res.json(totp.enrolmentPayload(secret, { account: req.staff.email, issuer: "Dotasara Portal" }));
  });

  app.post("/api/v1/staff/totp/confirm", requirePartialStaff, (req, res) => {
    const pending = req.staff.totpPending ? totp.decryptSecret(req.staff.totpPending) : null;
    if (!pending) return res.status(400).json({ error: "no_pending", message: "Start enrolment first." });
    const step = totp.verifyTotp(pending, (req.body || {}).code);
    if (step == null) return res.status(401).json({ error: "bad_code", message: "That code is not valid." });

    const codes = totp.generateRecoveryCodes();
    db.updateStaff(req.staff.id, {
      totpSecret: req.staff.totpPending, totpPending: null, totpEnabled: true,
      totpLastStep: step, recoveryCodes: codes.map(totp.hashRecovery),
    });
    db.markStaffSessionMfa(req.staffToken);
    db.logEvent("staff.totp_enrolled", `${req.staff.name} enrolled a second factor`, req.staff.orgId);
    res.json({
      ok: true,
      recoveryCodes: codes, // shown once; only hashes are stored
      message: "Save these recovery codes now — they will not be shown again.",
    });
  });

  app.post("/api/v1/staff/totp/verify", requirePartialStaff, (req, res) => {
    if (!req.staff.totpEnabled)
      return res.status(400).json({ error: "not_enrolled", message: "Set up two-factor first." });
    const secret = totp.decryptSecret(req.staff.totpSecret);
    if (!secret)
      return res.status(500).json({
        error: "totp_key_missing",
        message: `The TOTP encryption key is unavailable — set ${totp.KEY_ENV}.`,
      });
    // afterStep blocks replay of a code already used in this window.
    const step = totp.verifyTotp(secret, (req.body || {}).code, { afterStep: req.staff.totpLastStep ?? null });
    if (step == null)
      return res.status(401).json({ error: "bad_code", message: "That code is not valid or was already used." });

    db.updateStaff(req.staff.id, { totpLastStep: step });
    db.markStaffSessionMfa(req.staffToken);
    db.logEvent("staff.login", `${req.staff.name} signed in`, req.staff.orgId);
    res.json({ ok: true, staff: publicStaff(req.staff) });
  });

  app.post("/api/v1/staff/totp/recovery", requirePartialStaff, (req, res) => {
    const left = totp.consumeRecoveryCode(req.staff.recoveryCodes, (req.body || {}).code);
    if (!left) return res.status(401).json({ error: "bad_code", message: "That recovery code is not valid." });
    db.updateStaff(req.staff.id, { recoveryCodes: left });
    db.markStaffSessionMfa(req.staffToken);
    db.logEvent("staff.recovery_used", `${req.staff.name} used a recovery code`, req.staff.orgId);
    res.json({ ok: true, remaining: left.length });
  });

  app.post("/api/v1/staff/logout", requireStaff, (req, res) => {
    db.clearStaffToken(req.staffToken);
    res.json({ ok: true });
  });

  app.get("/api/v1/staff/me", requireStaff, (req, res) => res.json({ staff: publicStaff(req.staff) }));

  // --- sessions: device list & revocation (B08) ---
  app.get("/api/v1/staff/sessions", requireStaff, (req, res) => {
    const here = policy.hashToken(req.staffToken);
    res.json({
      sessions: db.listStaffSessions(req.staff.id).map((s) => ({
        id: s.id, current: s.id === here, createdAt: s.createdAt,
        lastSeenAt: s.lastSeenAt || null, mfaOk: !!s.mfaOk,
        ip: s.ip || null, userAgent: s.userAgent || null,
      })),
      idleMinutes: Math.round(LIMITS.idleMs / 60000),
      maxHours: Math.round(LIMITS.absoluteMs / 3600000),
    });
  });

  app.delete("/api/v1/staff/sessions/:id", requireStaff, (req, res) => {
    if (!db.revokeStaffSessionById(req.staff.id, req.params.id))
      return res.status(404).json({ error: "not_found", message: "No such session for this account." });
    res.json({ ok: true });
  });

  app.post("/api/v1/staff/sessions/revoke-others", requireStaff, (req, res) => {
    const n = db.clearOtherStaffSessions(req.staff.id, req.staffToken);
    db.logEvent("staff.sessions_revoked", `${req.staff.name} signed out ${n} other session(s)`, req.staff.orgId);
    res.json({ ok: true, revoked: n, message: `${n} other session(s) signed out.` });
  });

  // --- admin MFA reset (B03) ---
  // Last-resort recovery when the authenticator AND every recovery code are
  // gone. Admin-only and org-scoped, because resetting a colleague's factor is
  // the cleanest insider attack there is: reset, then enrol your own app at
  // their next sign-in. It never sets a factor — enrolment is forced instead,
  // so the admin never holds their secret — and it kills their sessions, so a
  // stolen session cannot outlive the reset meant to recover from it.
  app.post("/api/v1/staff/:id/mfa/reset", requireStaff, requireAdmin, (req, res) => {
    const target = db.findStaffById(req.params.id);
    if (!target) return res.status(404).json({ error: "not_found", message: "No such staff member." });
    if (req.staff.role !== "superadmin" && target.orgId !== req.staff.orgId)
      return res.status(403).json({ error: "forbidden", message: "That staff member is in another organisation." });
    if (!target.totpEnabled)
      return res.status(409).json({ error: "not_enrolled", message: "That account has no second factor to reset." });

    db.updateStaff(target.id, {
      totpSecret: null, totpPending: null, totpEnabled: false,
      totpLastStep: null, recoveryCodes: [],
    });
    const killed = db.clearStaffSessionsFor(target.id);
    db.logEvent("staff.mfa_reset",
      `${req.staff.name} reset the second factor for ${target.email}; ${killed} session(s) revoked`, target.orgId);
    res.json({
      ok: true, sessionsRevoked: killed,
      message: `${target.email} must enrol a new authenticator at their next sign-in.`,
    });
  });

  // Change own password (revokes other sessions, keeps this one).
  app.post("/api/v1/staff/password", requireStaff, (req, res) => {
    const { current, next: nextPw } = req.body || {};
    if (!verifyPassword(current || "", req.staff.passwordHash))
      return res.status(401).json({ error: "bad_credentials", message: "Current password is wrong." });
    if (!nextPw || nextPw.length < 8)
      return res.status(400).json({ error: "weak", message: "New password must be 8+ characters." });
    db.updateStaff(req.staff.id, { passwordHash: hashPassword(nextPw), mustChangePassword: false });
    // Every OTHER session dies; this one is ROTATED onto a new token rather
    // than killed. Killing it too would force an immediate re-login, and the
    // TOTP code just used is spent — locking the operator out for up to 30
    // seconds at exactly the moment they are reacting to a suspected
    // compromise. Previously this route revoked nothing at all.
    db.clearStaffSessionsFor(req.staff.id);
    const rotated = newToken();
    db.createStaffSession(rotated, req.staff.id, true, {
      ip: loginGuard.clientIp(req),
      userAgent: String(req.get("user-agent") || "").slice(0, 200) || null,
    });
    db.logEvent("staff.password_changed", `${req.staff.name} changed their password`, req.staff.orgId);
    res.json({ ok: true, token: rotated, message: "Password changed. All other sessions were signed out." });
  });

  // --- team management (admin+ , org-scoped) ---
  app.get("/api/v1/staff", requireStaff, requireAdmin, (req, res) => {
    const all = db.allStaff();
    const scoped = req.staff.role === "superadmin" ? all : all.filter((s) => s.orgId === req.staff.orgId);
    res.json(scoped.map(publicStaff));
  });

  app.post("/api/v1/staff", requireStaff, requireAdmin, (req, res) => {
    const { name, email, password, role, orgId } = req.body || {};
    if (!email || !password || password.length < 8)
      return res.status(400).json({ error: "invalid", message: "Email and an 8+ char password are required." });
    if (db.findStaffByEmail(email))
      return res.status(409).json({ error: "exists", message: "A staff member with this email already exists." });

    let targetOrg, targetRole;
    if (req.staff.role === "superadmin") {
      const org = orgId ? db.findOrgById(orgId) : db.findOrgById(req.staff.orgId);
      if (!org) return res.status(400).json({ error: "bad_org", message: "Unknown organization." });
      targetOrg = org.id;
      targetRole = ROLES.includes(role) ? role : "staff";
    } else {
      // Org admins create only within their own org and can't mint superadmins.
      targetOrg = req.staff.orgId;
      targetRole = role === "admin" ? "admin" : "staff";
    }
    const member = db.addStaff({
      id: crypto.randomUUID(),
      name: (name || String(email).split("@")[0]).trim(),
      email: String(email).trim(),
      role: targetRole,
      orgId: targetOrg,
      passwordHash: hashPassword(password),
      // YOU chose this password, so you know it: a shared credential until the
      // holder replaces it (B01).
      mustChangePassword: true,
      createdAt: new Date().toISOString(),
    });
    db.logEvent("staff.created", `${member.name} added as ${member.role}`, member.orgId);
    res.status(201).json({ staff: publicStaff(member) });
  });

  app.delete("/api/v1/staff/:id", requireStaff, requireAdmin, (req, res) => {
    if (req.params.id === req.staff.id)
      return res.status(400).json({ error: "self", message: "You cannot remove your own account." });
    const target = db.findStaffById(req.params.id);
    if (!target) return res.status(404).json({ error: "not_found" });
    if (req.staff.role !== "superadmin" && target.orgId !== req.staff.orgId)
      return res.status(403).json({ error: "forbidden", message: "Cannot manage staff in another organization." });
    // Don't strand an org: keep the last superadmin / last org admin.
    if (target.role === "superadmin") {
      if (db.allStaff().filter((s) => s.role === "superadmin").length <= 1)
        return res.status(400).json({ error: "last_admin", message: "Cannot remove the last superadmin." });
    } else if (target.role === "admin") {
      if (db.allStaff().filter((s) => s.orgId === target.orgId && s.role === "admin").length <= 1)
        return res.status(400).json({ error: "last_admin", message: "Cannot remove the last admin of this organization." });
    }
    db.removeStaff(req.params.id) ? res.json({ ok: true }) : res.status(404).json({ error: "not_found" });
  });

  // --- organizations ---
  app.get("/api/v1/orgs", requireStaff, (req, res) => {
    const users = db.allUsers(), scans = db.allScans(), staffAll = db.allStaff();
    const withCounts = (o) => ({
      id: o.id, name: o.name, slug: o.slug, kind: o.kind, createdAt: o.createdAt,
      growers: users.filter((u) => u.orgId === o.id).length,
      scans: scans.filter((s) => s.orgId === o.id).length,
      staff: staffAll.filter((s) => s.orgId === o.id).length,
    });
    const orgs = db.allOrgs();
    const scoped = req.staff.role === "superadmin" ? orgs : orgs.filter((o) => o.id === req.staff.orgId);
    res.json(scoped.map(withCounts));
  });

  app.post("/api/v1/orgs", requireStaff, requireSuperadmin, (req, res) => {
    const name = ((req.body || {}).name || "").trim();
    if (!name) return res.status(400).json({ error: "invalid", message: "Organization name is required." });
    const slug = db.slugify(name);
    if (!slug) return res.status(400).json({ error: "invalid", message: "Name must contain letters or numbers." });
    if (db.findOrgBySlug(slug)) return res.status(409).json({ error: "exists", message: "An organization with a similar name already exists." });
    const org = db.addOrg({ id: crypto.randomUUID(), name, slug, kind: "tenant", createdAt: new Date().toISOString() });
    db.logEvent("org.created", `Organization "${org.name}" created`, org.id);
    res.status(201).json({ org });
  });
}

module.exports = { seedStaff, requireStaff, requireAdmin, requireSuperadmin, registerStaffRoutes, publicStaff };
