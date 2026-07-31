// J01 — employee master & org chart.
//
// Three things every handler here does, in this order:
//   1. RBAC check (lib/rbac) — can this role do this at all?
//   2. Scope check (visibleTo) — may they see THIS person?
//   3. Audit (lib/audit) — including on reads, because "who opened whose record"
//      is the question a DPDP investigation asks.
// Sensitive fields are masked unless the caller is HR admin or the subject.
// Restricted fields (Aadhaar/PAN/bank/salary) never get this far — pii.js
// rejects them at the boundary. See lib/pii.js for why.
const db = require("../lib/db");
const rbac = require("../lib/rbac");
const pii = require("../lib/pii");

const EMPLOYMENT_TYPES = ["full_time", "part_time", "contract", "intern"];
const STATUSES = ["onboarding", "active", "exited"];

const clean = (s) => String(s ?? "").trim();

/** Shape an employee for the caller: unmasked for self/HR admin, masked otherwise. */
function project(actor, emp) {
  return rbac.canSeeSensitive(actor, emp) ? emp : pii.maskEmployee(emp);
}

function register(app, audit, requireAuth) {
  // --- list / org chart ---
  app.get("/api/v1/employees", requireAuth, rbac.require("employee:read.self"), (req, res) => {
    const visible = rbac.visibleList(req.actor, db.allEmployees());
    audit.record(req, {
      action: "employee.list",
      subjectType: "employee",
      detail: `${visible.length} record(s) returned`,
    });
    res.json({ employees: visible.map((e) => project(req.actor, e)), count: visible.length });
  });

  // Org chart — structure only, no sensitive fields at all, so it is safe for
  // any signed-in employee to see who reports to whom.
  app.get("/api/v1/employees/org-chart", requireAuth, rbac.require("employee:read.self"), (req, res) => {
    const nodes = db.allEmployees()
      .filter((e) => e.status !== "exited")
      .map((e) => ({
        id: e.id,
        name: e.name,
        empCode: e.empCode,
        designation: e.designation,
        department: e.department,
        managerId: e.managerId || null,
      }));
    audit.record(req, { action: "employee.org_chart", detail: `${nodes.length} node(s)` });
    res.json({ nodes, roots: nodes.filter((n) => !n.managerId).map((n) => n.id) });
  });

  // --- one record ---
  app.get("/api/v1/employees/:id", requireAuth, rbac.require("employee:read.self"), (req, res) => {
    const emp = db.findEmployee(req.params.id);
    if (!emp) return res.status(404).json({ error: "not_found" });

    if (!rbac.visibleTo(req.actor, emp)) {
      audit.denied(req, "employee.read", `Attempted to read ${emp.empCode}`);
      return res.status(403).json({ error: "forbidden", message: "You may not view this record." });
    }

    const unmasked = rbac.canSeeSensitive(req.actor, emp);
    audit.record(req, {
      action: "employee.read",
      subjectType: "employee",
      subjectId: emp.id,
      fields: unmasked ? pii.sensitiveFieldsIn(emp) : null,
      detail: unmasked ? "unmasked" : "masked",
    });
    res.json({ employee: project(req.actor, emp), reports: db.directReports(emp.id).map((r) => ({ id: r.id, name: r.name })) });
  });

  // --- create ---
  app.post("/api/v1/employees", requireAuth, rbac.require("employee:create"), pii.rejectRestricted, (req, res) => {
    const b = req.body || {};
    const name = clean(b.name);
    const empCode = clean(b.empCode);
    if (!name || !empCode)
      return res.status(400).json({ error: "invalid", message: "name and empCode are required." });
    if (db.findEmployeeByCode(empCode))
      return res.status(409).json({ error: "duplicate", message: `Employee code ${empCode} already exists.` });
    if (b.employmentType && !EMPLOYMENT_TYPES.includes(b.employmentType))
      return res.status(400).json({ error: "invalid", message: `employmentType must be one of ${EMPLOYMENT_TYPES.join(", ")}.` });
    if (b.managerId && !db.findEmployee(b.managerId))
      return res.status(400).json({ error: "invalid", message: "managerId does not match an employee." });

    const emp = {
      id: db.uid(),
      empCode,
      name,
      workEmail: clean(b.workEmail) || null,
      designation: clean(b.designation) || null,
      department: clean(b.department) || null,
      managerId: b.managerId || null,
      employmentType: b.employmentType || "full_time",
      joinedOn: clean(b.joinedOn) || null,
      exitedOn: null,
      status: "onboarding",
      location: clean(b.location) || null,
      // sensitive, stored but masked in lists
      personalEmail: clean(b.personalEmail) || null,
      phone: clean(b.phone) || null,
      dob: clean(b.dob) || null,
      address: clean(b.address) || null,
      emergencyContact: clean(b.emergencyContact) || null,
      createdAt: db.nowIso(),
      updatedAt: db.nowIso(),
    };
    db.addEmployee(emp);
    audit.record(req, {
      action: "employee.created",
      subjectType: "employee",
      subjectId: emp.id,
      fields: pii.sensitiveFieldsIn(emp),
      detail: `${emp.name} (${emp.empCode})`,
    });
    res.status(201).json({ employee: emp });
  });

  // --- update ---
  app.patch("/api/v1/employees/:id", requireAuth, rbac.require("employee:update"), pii.rejectRestricted, (req, res) => {
    const emp = db.findEmployee(req.params.id);
    if (!emp) return res.status(404).json({ error: "not_found" });

    const b = req.body || {};
    if (b.managerId === emp.id)
      return res.status(400).json({ error: "invalid", message: "An employee cannot manage themselves." });
    if (b.managerId && !db.findEmployee(b.managerId))
      return res.status(400).json({ error: "invalid", message: "managerId does not match an employee." });
    if (b.status && !STATUSES.includes(b.status))
      return res.status(400).json({ error: "invalid", message: `status must be one of ${STATUSES.join(", ")}.` });

    const allowed = [
      "name", "workEmail", "designation", "department", "managerId", "employmentType",
      "joinedOn", "location", "status", "personalEmail", "phone", "dob", "address", "emergencyContact",
    ];
    const patch = {};
    const changed = [];
    for (const k of allowed) {
      if (b[k] !== undefined && b[k] !== emp[k]) {
        patch[k] = typeof b[k] === "string" ? clean(b[k]) : b[k];
        changed.push(k);
      }
    }
    if (!changed.length) return res.json({ employee: project(req.actor, emp), changed: [] });

    const updated = db.updateEmployee(emp.id, patch);
    audit.record(req, {
      action: "employee.updated",
      subjectType: "employee",
      subjectId: emp.id,
      fields: changed,
      detail: `changed: ${changed.join(", ")}`,
    });
    res.json({ employee: updated, changed });
  });

  return { EMPLOYMENT_TYPES, STATUSES };
}

module.exports = { register, EMPLOYMENT_TYPES, STATUSES };
