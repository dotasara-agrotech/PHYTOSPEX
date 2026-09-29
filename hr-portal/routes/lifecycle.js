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

// J24 — `due` is an offset in days from the anchor date: the joining date for an
// onboarding, the last working day for an offboarding. A checklist that opens
// with every date blank is a checklist nobody sets dates on, so these are the
// defaults and any of them can be changed per item afterwards.
//
// NEGATIVE means "before they arrive". A signed offer after someone's first day
// is not a schedule, it is a problem, and the checklist should say so on day
// one rather than at the end of the week.
const ONBOARDING_ITEMS = [
  { key: "offer_signed", label: "Signed offer letter uploaded to their document vault", access: false, due: -7 },
  { key: "id_verified", label: "PAN and masked Aadhaar verified and uploaded to their document vault", access: false, due: 0 },
  { key: "workspace_account", label: "Workspace account created", access: true, due: 0 },
  { key: "hr_account", label: "HR portal account created + MFA enrolled", access: true, due: 0 },
  { key: "assets_issued", label: "Laptop / phone / demo device issued", access: false, due: 1 },
  { key: "policies_ack", label: "Security, POSH and data-handling policies acknowledged", access: false, due: 7 },
  { key: "payroll_setup", label: "Payroll onboarding (blocked until J05 + A10)", access: false, due: 7 },
];

// Access revocation is due the day they leave, not "soon". Everything that can
// still be used to sign in carries the same date on purpose.
const OFFBOARDING_ITEMS = [
  { key: "hr_account_disabled", label: "HR portal account disabled + sessions revoked", access: true, auto: true, due: 0 },
  { key: "workspace_suspended", label: "Workspace account suspended", access: true, due: 0 },
  { key: "portal_staff_revoked", label: "Grower/sales portal staff account revoked", access: true, due: 0 },
  { key: "cloud_iam_revoked", label: "GCP IAM / deploy access revoked", access: true, due: 0 },
  { key: "secrets_rotated", label: "Shared secrets rotated if they held any", access: true, due: 1 },
  { key: "assets_returned", label: "All assigned assets returned", access: false, due: 3 },
  { key: "final_settlement", label: "Full & final settlement (blocked until J05)", access: false, due: 30 },
];

const DAY = 86_400_000;
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
const today = () => new Date().toISOString().slice(0, 10);
const shift = (iso, days) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

/**
 * @param anchor  the date the offsets count from — joining date, or last day.
 *                Null when the employee has no such date on file, in which case
 *                items open with no due date rather than one invented from today.
 */
const buildItems = (defs, anchor) =>
  defs.map(({ due, ...d }) => ({
    ...d,
    done: false, doneAt: null, doneBy: null,
    // Who is supposed to do this, as an employee id. The old free-text `owner`
    // could only be written at the moment an item was TICKED, which records who
    // did it — something doneBy already covers — and left no way to assign work
    // to anybody in advance. See the assign route below.
    ownerId: null,
    dueBy: anchor && isDate(anchor) ? shift(anchor, due) : null,
  }));

/** Progress and lateness for one workflow, computed rather than stored. */
function summarise(wf, asOf = today()) {
  const total = wf.items.length;
  const done = wf.items.filter((i) => i.done).length;
  const open = wf.items.filter((i) => !i.done);
  const overdue = open.filter((i) => i.dueBy && i.dueBy < asOf);
  const dueToday = open.filter((i) => i.dueBy === asOf);
  const next = open.filter((i) => i.dueBy).sort((a, b) => a.dueBy.localeCompare(b.dueBy))[0] || null;
  return {
    done, total,
    pct: total ? Math.round((done / total) * 100) : 0,
    openItems: open.length,
    overdue: overdue.length,
    dueToday: dueToday.length,
    // The oldest thing still waiting, which is what somebody scanning a list
    // actually wants to see next to a progress bar.
    nextDue: next ? { key: next.key, label: next.label, dueBy: next.dueBy } : null,
    blockingAccess: open.filter((i) => i.access).length,
  };
}

/** Item rows with the owner's name resolved and lateness marked. */
function decorate(wf, asOf = today()) {
  const names = Object.fromEntries(db.allEmployees().map((e) => [e.id, e.name]));
  return {
    ...wf,
    items: wf.items.map((i) => ({
      ...i,
      ownerName: i.ownerId ? names[i.ownerId] || null : null,
      overdue: !i.done && !!i.dueBy && i.dueBy < asOf,
    })),
    ...summarise(wf, asOf),
  };
}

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
        ...decorate(l),
        employeeName: byId[l.employeeId] ? byId[l.employeeId].name : null,
      })),
    });
  });

  // --- what is late, and what lands next (J24) ---
  //
  // The nudge list. Same visibility rule as everything else here, so a manager
  // sees their reports' onboarding and not the whole company's. `mine` narrows
  // it to what the caller is on the hook for, which is the version worth
  // putting on a landing screen.
  app.get("/api/v1/lifecycle/nudges", requireAuth, rbac.require("lifecycle:read"), (req, res) => {
    const within = Math.min(90, Math.max(0, Number(req.query.within || 7)));
    const asOf = today();
    const horizon = shift(asOf, within);
    const byId = Object.fromEntries(db.allEmployees().map((e) => [e.id, e]));
    const mineOnly = req.query.mine === "true";

    const rows = [];
    for (const wf of db.allLifecycle()) {
      if (wf.status !== "open") continue;
      const emp = byId[wf.employeeId];
      if (!emp || !rbac.visibleTo(req.actor, emp)) continue;
      for (const item of wf.items) {
        if (item.done || !item.dueBy || item.dueBy > horizon) continue;
        if (mineOnly && item.ownerId !== req.actor.employeeId) continue;
        rows.push({
          workflowId: wf.id, kind: wf.kind,
          employeeId: emp.id, employeeName: emp.name, employeeCode: emp.empCode,
          key: item.key, label: item.label, dueBy: item.dueBy,
          overdue: item.dueBy < asOf,
          access: !!item.access,
          ownerId: item.ownerId || null,
          ownerName: item.ownerId ? (byId[item.ownerId] || {}).name || null : null,
        });
      }
    }
    // Latest overdue first: the thing that has been waiting longest is the
    // thing somebody should be embarrassed about.
    rows.sort((a, b) => a.dueBy.localeCompare(b.dueBy));
    res.json({
      asOf, within,
      overdue: rows.filter((r) => r.overdue).length,
      upcoming: rows.filter((r) => !r.overdue).length,
      nudges: rows,
    });
  });

  app.get("/api/v1/lifecycle/:id", requireAuth, rbac.require("lifecycle:read"), (req, res) => {
    const wf = db.findLifecycle(req.params.id);
    if (!wf) return res.status(404).json({ error: "not_found" });
    const emp = db.findEmployee(wf.employeeId);
    if (!emp || !rbac.visibleTo(req.actor, emp)) return res.status(403).json({ error: "forbidden" });
    res.json({ workflow: decorate(wf), employee: { id: emp.id, name: emp.name, empCode: emp.empCode, status: emp.status } });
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
      items: buildItems(ONBOARDING_ITEMS, emp.joinedOn || (req.body || {}).joinedOn || null),
      createdAt: db.nowIso(),
      completedAt: null,
    };
    db.addLifecycle(wf);
    db.updateEmployee(emp.id, { status: "onboarding" });
    audit.record(req, { action: "lifecycle.onboard_started", subjectType: "employee", subjectId: emp.id, detail: emp.empCode });
    res.status(201).json({ workflow: decorate(wf) });
  });

  // --- start offboarding: revoke what we control, right now ---
  app.post("/api/v1/lifecycle/offboard", requireAuth, rbac.require("employee:offboard"), (req, res) => {
    const emp = db.findEmployee((req.body || {}).employeeId);
    if (!emp) return res.status(400).json({ error: "invalid", message: "employeeId does not match an employee." });
    if (emp.status === "exited")
      return res.status(409).json({ error: "already_exited", message: "This employee has already exited." });

    // Dated from the last working day, which is the date every access item
    // hangs off. Falls back to today when the exit is immediate.
    const lastDay = (req.body || {}).exitedOn || emp.exitedOn || today();
    const items = buildItems(OFFBOARDING_ITEMS, lastDay);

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

  // --- assign an item, and set when it is due (J24) ---
  //
  // Separate from ticking on purpose. Assignment is a statement about the
  // FUTURE — this is yours, by this date — and the old route could only record
  // an owner at the moment the work was already finished.
  app.patch("/api/v1/lifecycle/:id/items/:key", requireAuth, rbac.require("lifecycle:manage"), (req, res) => {
    const wf = db.findLifecycle(req.params.id);
    if (!wf) return res.status(404).json({ error: "not_found" });
    if (wf.status !== "open") return res.status(409).json({ error: "closed", message: "This workflow is already complete." });
    const item = wf.items.find((i) => i.key === req.params.key);
    if (!item) return res.status(404).json({ error: "no_item" });

    const b = req.body || {};
    const changed = [];

    if ("ownerId" in b) {
      if (b.ownerId === null || b.ownerId === "") { item.ownerId = null; changed.push("owner cleared"); }
      else {
        // An owner is a person in the system, not a typed name. A free-text
        // owner cannot be nudged, cannot be listed on their own screen, and
        // goes stale the moment somebody leaves.
        const owner = db.findEmployee(b.ownerId);
        if (!owner) return res.status(400).json({ error: "invalid", message: "That owner is not an employee on file." });
        if (owner.status === "exited")
          return res.status(400).json({ error: "invalid", message: `${owner.name} has left, so this cannot be assigned to them.` });
        item.ownerId = owner.id;
        changed.push(`owner ${owner.empCode || owner.name}`);
      }
    }

    if ("dueBy" in b) {
      if (b.dueBy === null || b.dueBy === "") { item.dueBy = null; changed.push("due date cleared"); }
      else if (!isDate(b.dueBy)) return res.status(400).json({ error: "invalid", message: "dueBy must be YYYY-MM-DD." });
      else { item.dueBy = b.dueBy; changed.push(`due ${b.dueBy}`); }
    }

    if (!changed.length)
      return res.status(400).json({ error: "invalid", message: "Send ownerId, dueBy, or both." });

    db.updateLifecycle(wf.id, { items: wf.items });
    audit.record(req, {
      action: "lifecycle.item_assigned", subjectType: "lifecycle", subjectId: wf.id,
      fields: [item.key], detail: `${wf.kind}: ${item.label} — ${changed.join(", ")}`,
    });
    res.json({ workflow: decorate(db.findLifecycle(wf.id)) });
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
    // J24 — this used to also set `owner` from the request body, which conflated
    // who was supposed to do the task with who actually did it. doneBy already
    // records the second; assignment is now its own route, done in advance.
    db.updateLifecycle(wf.id, { items: wf.items });

    audit.record(req, {
      action: "lifecycle.item_completed",
      subjectType: "lifecycle",
      subjectId: wf.id,
      fields: [item.key],
      detail: `${wf.kind}: ${item.label}`,
    });
    res.json({ workflow: decorate(db.findLifecycle(wf.id)) });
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
