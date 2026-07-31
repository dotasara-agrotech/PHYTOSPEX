// J02 — onboarding / offboarding workflows, and the hook for B19
// (joiner–mover–leaver automation).
//
// The point of this route is that offboarding is not a printed checklist. When
// an employee is marked as leaving, this service does the part it actually
// controls, immediately and atomically:
//   - disables their HR portal account
//   - revokes every live session for it
//   - records the revocation in the audit chain
//
// Everything it does NOT control — Google Workspace, the grower portal's staff
// account, GCP IAM, the sales portal — becomes an explicit, owner-assigned
// checklist item that must be ticked. B19 proper automates those; until it
// exists the gap is visible and auditable instead of forgotten. An offboarding
// cannot be completed while any access item is still open.
const db = require("../lib/db");
const rbac = require("../lib/rbac");

const ONBOARDING_ITEMS = [
  { key: "offer_signed", label: "Signed offer letter on file", access: false },
  { key: "id_verified", label: "Identity documents verified (sighted, not stored — see J08)", access: false },
  { key: "workspace_account", label: "Workspace account created", access: true },
  { key: "hr_account", label: "HR portal account created + MFA enrolled", access: true },
  { key: "assets_issued", label: "Laptop / phone / demo device issued", access: false },
  { key: "policies_ack", label: "Security, POSH and data-handling policies acknowledged", access: false },
  { key: "payroll_setup", label: "Payroll onboarding (blocked until J05 + A10)", access: false },
];

const OFFBOARDING_ITEMS = [
  { key: "hr_account_disabled", label: "HR portal account disabled + sessions revoked", access: true, auto: true },
  { key: "workspace_suspended", label: "Workspace account suspended", access: true },
  { key: "portal_staff_revoked", label: "Grower/sales portal staff account revoked", access: true },
  { key: "cloud_iam_revoked", label: "GCP IAM / deploy access revoked", access: true },
  { key: "secrets_rotated", label: "Shared secrets rotated if they held any", access: true },
  { key: "assets_returned", label: "All assigned assets returned", access: false },
  { key: "final_settlement", label: "Full & final settlement (blocked until J05)", access: false },
];

const buildItems = (defs) =>
  defs.map((d) => ({ ...d, done: false, doneAt: null, doneBy: null, owner: null }));

function register(app, audit, requireAuth) {
  // --- list ---
  app.get("/api/v1/lifecycle", requireAuth, rbac.require("lifecycle:read"), (req, res) => {
    const byId = Object.fromEntries(db.allEmployees().map((e) => [e.id, e]));
    const rows = db.allLifecycle().filter((l) => {
      const emp = byId[l.employeeId];
      return emp && rbac.visibleTo(req.actor, emp);
    });
    res.json({
      workflows: rows.map((l) => ({
        ...l,
        employeeName: byId[l.employeeId] ? byId[l.employeeId].name : null,
        openItems: l.items.filter((i) => !i.done).length,
      })),
    });
  });

  app.get("/api/v1/lifecycle/:id", requireAuth, rbac.require("lifecycle:read"), (req, res) => {
    const wf = db.findLifecycle(req.params.id);
    if (!wf) return res.status(404).json({ error: "not_found" });
    const emp = db.findEmployee(wf.employeeId);
    if (!emp || !rbac.visibleTo(req.actor, emp)) return res.status(403).json({ error: "forbidden" });
    res.json({ workflow: wf, employee: { id: emp.id, name: emp.name, empCode: emp.empCode, status: emp.status } });
  });

  // --- start onboarding ---
  app.post("/api/v1/lifecycle/onboard", requireAuth, rbac.require("lifecycle:manage"), (req, res) => {
    const emp = db.findEmployee((req.body || {}).employeeId);
    if (!emp) return res.status(400).json({ error: "invalid", message: "employeeId does not match an employee." });
    if (db.lifecycleFor(emp.id).some((l) => l.kind === "onboarding" && l.status === "open"))
      return res.status(409).json({ error: "already_open", message: "An onboarding workflow is already open." });

    const wf = {
      id: db.uid(),
      employeeId: emp.id,
      kind: "onboarding",
      status: "open",
      items: buildItems(ONBOARDING_ITEMS),
      createdAt: db.nowIso(),
      completedAt: null,
    };
    db.addLifecycle(wf);
    db.updateEmployee(emp.id, { status: "onboarding" });
    audit.record(req, { action: "lifecycle.onboard_started", subjectType: "employee", subjectId: emp.id, detail: emp.empCode });
    res.status(201).json({ workflow: wf });
  });

  // --- start offboarding: revoke what we control, right now ---
  app.post("/api/v1/lifecycle/offboard", requireAuth, rbac.require("employee:offboard"), (req, res) => {
    const emp = db.findEmployee((req.body || {}).employeeId);
    if (!emp) return res.status(400).json({ error: "invalid", message: "employeeId does not match an employee." });
    if (emp.status === "exited")
      return res.status(409).json({ error: "already_exited", message: "This employee has already exited." });

    const items = buildItems(OFFBOARDING_ITEMS);

    // B19, the part this service owns: kill the account and every session now.
    const account = db.allAccounts().find((a) => a.employeeId === emp.id);
    let revokedSessions = 0;
    if (account) {
      revokedSessions = db.clearSessionsFor(account.id);
      db.updateAccount(account.id, { disabledAt: db.nowIso() });
      const auto = items.find((i) => i.key === "hr_account_disabled");
      auto.done = true;
      auto.doneAt = db.nowIso();
      auto.doneBy = req.actor.id;
      auto.note = `${revokedSessions} session(s) revoked automatically`;
    }

    const wf = {
      id: db.uid(),
      employeeId: emp.id,
      kind: "offboarding",
      status: "open",
      items,
      lastWorkingDay: String((req.body || {}).lastWorkingDay || "").trim() || null,
      createdAt: db.nowIso(),
      completedAt: null,
    };
    db.addLifecycle(wf);
    db.updateEmployee(emp.id, { status: "exited", exitedOn: wf.lastWorkingDay || db.nowIso().slice(0, 10) });

    audit.record(req, {
      action: "lifecycle.offboard_started",
      subjectType: "employee",
      subjectId: emp.id,
      detail: `${emp.empCode}: account ${account ? "disabled" : "none found"}, ${revokedSessions} session(s) revoked`,
    });

    const outstanding = db.assetsFor(emp.id);
    res.status(201).json({
      workflow: wf,
      revoked: { hrAccount: !!account, sessions: revokedSessions },
      outstandingAssets: outstanding.map((a) => ({ id: a.id, tag: a.tag, kind: a.kind })),
      message: account
        ? "HR access revoked immediately. The remaining access items are manual until B19 automates them."
        : "No HR portal account was linked to this employee. Check the remaining access items manually.",
    });
  });

  // --- tick an item ---
  app.post("/api/v1/lifecycle/:id/items/:key", requireAuth, rbac.require("lifecycle:manage"), (req, res) => {
    const wf = db.findLifecycle(req.params.id);
    if (!wf) return res.status(404).json({ error: "not_found" });
    if (wf.status !== "open") return res.status(409).json({ error: "closed", message: "This workflow is already complete." });

    const item = wf.items.find((i) => i.key === req.params.key);
    if (!item) return res.status(404).json({ error: "no_item" });

    // Returning assets is a fact, not a claim — verify it rather than trust the tick.
    if (item.key === "assets_returned") {
      const still = db.assetsFor(wf.employeeId);
      if (still.length)
        return res.status(409).json({
          error: "assets_outstanding",
          message: `${still.length} asset(s) still assigned. Return them first.`,
          assets: still.map((a) => ({ id: a.id, tag: a.tag })),
        });
    }

    item.done = true;
    item.doneAt = db.nowIso();
    item.doneBy = req.actor.id;
    item.owner = String((req.body || {}).owner || "").trim() || item.owner;
    db.updateLifecycle(wf.id, { items: wf.items });

    audit.record(req, {
      action: "lifecycle.item_completed",
      subjectType: "lifecycle",
      subjectId: wf.id,
      fields: [item.key],
      detail: `${wf.kind}: ${item.label}`,
    });
    res.json({ workflow: db.findLifecycle(wf.id) });
  });

  // --- complete ---
  app.post("/api/v1/lifecycle/:id/complete", requireAuth, rbac.require("lifecycle:manage"), (req, res) => {
    const wf = db.findLifecycle(req.params.id);
    if (!wf) return res.status(404).json({ error: "not_found" });
    if (wf.status !== "open") return res.status(409).json({ error: "closed" });

    // Access items are the ones that leave a hole if skipped, so they gate closure.
    const openAccess = wf.items.filter((i) => i.access && !i.done);
    if (openAccess.length) {
      audit.denied(req, "lifecycle.complete", `${openAccess.length} access item(s) still open on ${wf.id}`);
      return res.status(409).json({
        error: "access_items_open",
        message: "Every access item must be done before this workflow can be closed.",
        open: openAccess.map((i) => ({ key: i.key, label: i.label })),
      });
    }

    const updated = db.updateLifecycle(wf.id, { status: "complete", completedAt: db.nowIso() });
    audit.record(req, { action: `lifecycle.${wf.kind}_completed`, subjectType: "lifecycle", subjectId: wf.id });
    res.json({ workflow: updated });
  });

  app.get("/api/v1/lifecycle/templates/all", requireAuth, rbac.require("lifecycle:read"), (req, res) =>
    res.json({ onboarding: ONBOARDING_ITEMS, offboarding: OFFBOARDING_ITEMS }),
  );
}

module.exports = { register, ONBOARDING_ITEMS, OFFBOARDING_ITEMS };
