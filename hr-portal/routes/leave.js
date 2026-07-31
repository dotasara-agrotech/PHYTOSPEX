// J04 — leave management: apply, approve/reject, balances, holiday calendar.
//
// The rule that matters: a manager may decide leave only for their own direct
// reports, and nobody may approve their own request. Both are enforced here,
// server-side, not in the UI.
const db = require("../lib/db");
const rbac = require("../lib/rbac");

const DEFAULT_TYPES = [
  { code: "casual", name: "Casual leave", annualDays: 12 },
  { code: "sick", name: "Sick leave", annualDays: 12 },
  { code: "earned", name: "Earned leave", annualDays: 15 },
  { code: "unpaid", name: "Unpaid leave", annualDays: 0 },
];

/** Seed statutory-ish defaults once. Real entitlements come from the employment
 *  contract and state Shops & Establishments rules — revisit under A10. */
function seedLeaveTypes() {
  if (db.allLeaveTypes().length) return;
  DEFAULT_TYPES.forEach((t) => db.addLeaveType({ id: db.uid(), ...t, createdAt: db.nowIso() }));
}

const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));

/** Inclusive whole-day count. Half-days and holiday-calendar exclusion are a
 *  later refinement — flagged rather than silently approximated. */
function dayCount(from, to) {
  const a = Date.parse(from + "T00:00:00Z");
  const b = Date.parse(to + "T00:00:00Z");
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.floor((b - a) / 86_400_000) + 1;
}

function overlaps(a1, a2, b1, b2) {
  return a1 <= b2 && b1 <= a2;
}

/** Days already taken/pending this calendar year, per leave type. */
function balances(employeeId) {
  const year = new Date().getUTCFullYear();
  const taken = {};
  db.leaveForEmployee(employeeId)
    .filter((r) => ["approved", "pending"].includes(r.status) && String(r.from).startsWith(String(year)))
    .forEach((r) => { taken[r.typeId] = (taken[r.typeId] || 0) + r.days; });

  return db.allLeaveTypes().map((t) => ({
    typeId: t.id,
    code: t.code,
    name: t.name,
    entitlement: t.annualDays,
    used: taken[t.id] || 0,
    remaining: Math.max(0, t.annualDays - (taken[t.id] || 0)),
  }));
}

function register(app, audit, requireAuth) {
  seedLeaveTypes();

  app.get("/api/v1/leave/types", requireAuth, (req, res) => res.json({ types: db.allLeaveTypes() }));

  app.get("/api/v1/leave/balances", requireAuth, rbac.require("leave:read.self"), (req, res) => {
    const employeeId = req.query.employeeId || req.actor.employeeId;
    if (!employeeId) return res.status(400).json({ error: "no_employee", message: "This account is not linked to an employee record." });
    const emp = db.findEmployee(employeeId);
    if (!emp) return res.status(404).json({ error: "not_found" });
    if (!rbac.visibleTo(req.actor, emp)) {
      audit.denied(req, "leave.balances", `Attempted balances for ${emp.empCode}`);
      return res.status(403).json({ error: "forbidden" });
    }
    res.json({ employeeId, balances: balances(employeeId) });
  });

  // --- apply ---
  app.post("/api/v1/leave", requireAuth, rbac.require("leave:apply"), (req, res) => {
    const b = req.body || {};
    const employeeId = req.actor.employeeId;
    if (!employeeId)
      return res.status(400).json({ error: "no_employee", message: "This account is not linked to an employee record." });
    if (!isDate(b.from) || !isDate(b.to))
      return res.status(400).json({ error: "invalid", message: "from and to must be YYYY-MM-DD." });

    const days = dayCount(b.from, b.to);
    if (days < 1) return res.status(400).json({ error: "invalid", message: "to must not be before from." });

    const type = db.allLeaveTypes().find((t) => t.id === b.typeId || t.code === b.typeId);
    if (!type) return res.status(400).json({ error: "invalid", message: "Unknown leave type." });

    const clash = db.leaveForEmployee(employeeId)
      .find((r) => ["pending", "approved"].includes(r.status) && overlaps(b.from, b.to, r.from, r.to));
    if (clash)
      return res.status(409).json({ error: "overlap", message: `Overlaps an existing ${clash.status} request (${clash.from} → ${clash.to}).` });

    const emp = db.findEmployee(employeeId);
    const request = {
      id: db.uid(),
      employeeId,
      typeId: type.id,
      typeCode: type.code,
      from: b.from,
      to: b.to,
      days,
      reason: String(b.reason || "").trim() || null,
      status: "pending",
      approverId: emp && emp.managerId ? emp.managerId : null,
      decidedBy: null,
      decidedAt: null,
      decisionNote: null,
      createdAt: db.nowIso(),
    };
    db.addLeaveRequest(request);
    audit.record(req, {
      action: "leave.applied",
      subjectType: "leave",
      subjectId: request.id,
      detail: `${type.code} ${b.from}→${b.to} (${days}d)`,
    });
    res.status(201).json({ request, balances: balances(employeeId) });
  });

  // --- list ---
  app.get("/api/v1/leave", requireAuth, rbac.require("leave:read.self"), (req, res) => {
    const all = db.allLeaveRequests();
    const byId = Object.fromEntries(db.allEmployees().map((e) => [e.id, e]));
    const visible = all.filter((r) => {
      const emp = byId[r.employeeId];
      return emp && rbac.visibleTo(req.actor, emp);
    });
    const status = req.query.status;
    const rows = status ? visible.filter((r) => r.status === status) : visible;
    res.json({
      requests: rows.map((r) => ({ ...r, employeeName: byId[r.employeeId] ? byId[r.employeeId].name : null })),
      count: rows.length,
    });
  });

  // --- decide ---
  app.post("/api/v1/leave/:id/decision", requireAuth, rbac.require("leave:decide"), (req, res) => {
    const request = db.findLeaveRequest(req.params.id);
    if (!request) return res.status(404).json({ error: "not_found" });
    if (request.status !== "pending")
      return res.status(409).json({ error: "already_decided", message: `This request is already ${request.status}.` });

    const decision = String((req.body || {}).decision || "").toLowerCase();
    if (!["approved", "rejected"].includes(decision))
      return res.status(400).json({ error: "invalid", message: "decision must be 'approved' or 'rejected'." });

    // Nobody approves their own leave — not even an HR admin.
    if (request.employeeId === req.actor.employeeId) {
      audit.denied(req, "leave.self_decision", `Attempted to ${decision} own request ${request.id}`);
      return res.status(403).json({ error: "self_approval", message: "You cannot decide your own leave request." });
    }

    const emp = db.findEmployee(request.employeeId);
    const isTheirManager = emp && emp.managerId && emp.managerId === req.actor.employeeId;
    if (!rbac.can(req.actor, "leave:read.all") && !isTheirManager) {
      audit.denied(req, "leave.decision", `Not the manager for request ${request.id}`);
      return res.status(403).json({ error: "forbidden", message: "You may only decide leave for your direct reports." });
    }

    const updated = db.updateLeaveRequest(request.id, {
      status: decision,
      decidedBy: req.actor.id,
      decidedAt: db.nowIso(),
      decisionNote: String((req.body || {}).note || "").trim() || null,
    });
    audit.record(req, {
      action: `leave.${decision}`,
      subjectType: "leave",
      subjectId: request.id,
      detail: `${emp ? emp.empCode : request.employeeId} ${request.from}→${request.to}`,
    });
    res.json({ request: updated });
  });

  // --- cancel own pending request ---
  app.post("/api/v1/leave/:id/cancel", requireAuth, rbac.require("leave:apply"), (req, res) => {
    const request = db.findLeaveRequest(req.params.id);
    if (!request) return res.status(404).json({ error: "not_found" });
    if (request.employeeId !== req.actor.employeeId)
      return res.status(403).json({ error: "forbidden", message: "You may only cancel your own request." });
    if (request.status !== "pending")
      return res.status(409).json({ error: "already_decided", message: `This request is already ${request.status}.` });

    const updated = db.updateLeaveRequest(request.id, { status: "cancelled", decidedAt: db.nowIso() });
    audit.record(req, { action: "leave.cancelled", subjectType: "leave", subjectId: request.id });
    res.json({ request: updated });
  });
}

module.exports = { register, balances, dayCount, seedLeaveTypes, DEFAULT_TYPES };
