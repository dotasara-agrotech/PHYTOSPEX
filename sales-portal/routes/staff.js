// I02 — staff sign-in and team management.
//
// MFA is NOT enforced here yet, unlike the HR portal. That is a deliberate,
// documented gap rather than an oversight: B02's TOTP module exists and this
// portal moves money, so it belongs behind the same second factor. It is
// blocked on B04 (central identity), which should own MFA for every staff
// portal instead of three services each growing their own. Until then this
// service MUST sit behind IAP — see the deployment notes in README.
const { all, get, run } = require("../lib/db");
const auth = require("../lib/auth");
const rbac = require("../lib/rbac");
const audit = require("../lib/audit");
const { json, fail } = require("../lib/http");

const publicStaff = (s) => ({ id: s.id, name: s.name, email: s.email, role: s.role });
const clean = (s) => String(s ?? "").trim();

function register(router) {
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
    const token = auth.createSession(staff.id);
    audit.record({ ...req, actor: staff }, { action: "staff.login", subjectType: "staff", subjectId: staff.id });
    json(res, 200, { token, staff: publicStaff(staff), permissions: rbac.permissionsFor(staff) });
  });

  router.post("/api/v1/staff/logout", auth.requireAuth, (req, res) => {
    auth.clearSession(req.token);
    json(res, 200, { ok: true });
  });

  router.get("/api/v1/staff/me", auth.requireAuth, (req, res) =>
    json(res, 200, { staff: publicStaff(req.actor), permissions: rbac.permissionsFor(req.actor) }));

  router.get("/api/v1/staff", auth.requireAuth, rbac.require("staff:manage"), (req, res) =>
    json(res, 200, { staff: all("SELECT * FROM staff ORDER BY name").map(publicStaff) }));

  router.post("/api/v1/staff", auth.requireAuth, rbac.require("staff:manage"), (req, res) => {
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

    const s = { id: auth.uid(), name, email, role, password_hash: auth.hashPassword(password), created_at: auth.nowIso() };
    run("INSERT INTO staff(id, name, email, role, password_hash, created_at) VALUES(?,?,?,?,?,?)",
      s.id, s.name, s.email, s.role, s.password_hash, s.created_at);
    audit.record(req, { action: "staff.created", subjectType: "staff", subjectId: s.id, meta: { email, role } });
    json(res, 201, { staff: publicStaff(s) });
  });

  router.post("/api/v1/staff/password", auth.requireAuth, (req, res) => {
    const { current, next: nextPw } = req.body || {};
    if (!auth.verifyPassword(current || "", req.actor.password_hash))
      return fail(res, 401, "bad_credentials", "Current password is wrong.");
    if (clean(nextPw).length < 12)
      return fail(res, 400, "weak", "Password must be at least 12 characters.");
    run("UPDATE staff SET password_hash = ? WHERE id = ?", auth.hashPassword(nextPw), req.actor.id);
    auth.clearSessionsFor(req.actor.id);
    audit.record(req, { action: "staff.password_changed", subjectType: "staff", subjectId: req.actor.id });
    json(res, 200, { ok: true, message: "Password changed. All sessions were signed out." });
  });

  // --- audit trail ---
  router.get("/api/v1/audit", auth.requireAuth, rbac.require("audit:read"), (req, res) =>
    json(res, 200, { entries: audit.list(Number(req.query.limit || 100)), total: audit.count() }));
}

module.exports = { register, publicStaff };
