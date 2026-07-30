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
const loginGuard = require("./ratelimit");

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
  return { id: s.id, name: s.name, email: s.email, role: s.role, orgId: s.orgId || null, orgName: org ? org.name : null, createdAt: s.createdAt };
};

// Bootstrap: ensure a superadmin exists (in the HQ org) so the panel is reachable
// on a fresh deploy. Password from STAFF_PASSWORD; if unset, a random one is
// printed ONCE (never hard-code a known default credential).
function seedStaff() {
  if (db.allStaff().length > 0) return;
  const hq = db.hqOrg() || db.ensureTenancy().hq;
  const email = (process.env.STAFF_EMAIL || "admin@dotasara.local").trim();
  const password = process.env.STAFF_PASSWORD || crypto.randomBytes(9).toString("base64url");
  db.addStaff({
    id: crypto.randomUUID(),
    name: process.env.STAFF_NAME || "Administrator",
    email,
    role: "superadmin",
    orgId: hq.id,
    passwordHash: hashPassword(password),
    createdAt: new Date().toISOString(),
  });
  console.log("\n──────────────────────────────────────────────");
  console.log(" PHYTOSPEX portal — seeded superadmin (HQ) account");
  console.log(`   email:    ${email}`);
  if (process.env.STAFF_PASSWORD) {
    console.log("   password: (from STAFF_PASSWORD env)");
  } else {
    console.log(`   password: ${password}`);
    console.log("   ↑ shown once — set STAFF_PASSWORD to pin it, then change it in the panel.");
  }
  console.log("──────────────────────────────────────────────\n");
}

function bearer(req) {
  const h = req.get("authorization") || "";
  return h.startsWith("Bearer ") ? h.slice(7) : null;
}

function requireStaff(req, res, next) {
  const t = bearer(req);
  const id = t ? db.staffIdForToken(t) : null;
  const member = id ? db.findStaffById(id) : null;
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
    db.setStaffToken(token, member.id);
    db.logEvent("staff.login", `${member.name} signed in`, member.orgId);
    res.json({ token, staff: publicStaff(member) });
  });

  app.post("/api/v1/staff/logout", requireStaff, (req, res) => {
    db.clearStaffToken(req.staffToken);
    res.json({ ok: true });
  });

  app.get("/api/v1/staff/me", requireStaff, (req, res) => res.json({ staff: publicStaff(req.staff) }));

  // Change own password (revokes other sessions, keeps this one).
  app.post("/api/v1/staff/password", requireStaff, (req, res) => {
    const { current, next: nextPw } = req.body || {};
    if (!verifyPassword(current || "", req.staff.passwordHash))
      return res.status(401).json({ error: "bad_credentials", message: "Current password is wrong." });
    if (!nextPw || nextPw.length < 8)
      return res.status(400).json({ error: "weak", message: "New password must be 8+ characters." });
    db.updateStaff(req.staff.id, { passwordHash: hashPassword(nextPw) });
    res.json({ ok: true });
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
