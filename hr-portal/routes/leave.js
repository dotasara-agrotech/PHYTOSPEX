// J04 — leave management: apply, approve/reject, balances.
// J20 — the holiday calendar, the working week, and leave priced in WORKING
//       days rather than calendar ones.
//
// This header used to list "holiday calendar" among J04's deliverables. There
// was none: no collection, no endpoint, nothing — and leave was costed as a raw
// inclusive span, so a Friday-to-Monday break took four days off somebody's
// entitlement and a week over a national holiday took the holiday too. J20
// built what the line already claimed.
//
// The rule that matters: a manager may decide leave only for their own direct
// reports, and nobody may approve their own request. Both are enforced here,
// server-side, not in the UI. The calendar added in J20 is held to the same
// rule — it is built from rbac.visibleTo, not from a wider query.
const db = require("../lib/db");
const rbac = require("../lib/rbac");
const workdays = require("../lib/workdays");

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

/**
 * Inclusive whole-day count — the J04 rule, kept because it is what every
 * EXISTING leave record was costed with.
 *
 * J20 replaced it for new requests. It is deliberately not applied backwards:
 * a stored `days` is the number that was actually deducted from somebody's
 * entitlement at the time, agreed by their manager, and recomputing history
 * under a new rule would silently hand back days nobody granted and make the
 * audit trail disagree with the balances. Old requests keep their old cost;
 * new ones are counted properly. `daysRule` on each record says which applied.
 */
function dayCount(from, to) {
  const a = Date.parse(from + "T00:00:00Z");
  const b = Date.parse(to + "T00:00:00Z");
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.floor((b - a) / 86_400_000) + 1;
}

/** The working-week config and the holiday list, as the engine wants them. */
function calendarConfig() {
  return workdays.normaliseConfig({
    weeklyOff: db.getSetting("weeklyOff", null),
    holidays: db.allHolidays(),
  });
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

  // --- holiday calendar (J20) ---
  //
  // Readable by everybody: a holiday is a company fact, and an employee
  // planning leave needs to see it. Writable only under `leave:config`, a
  // permission that has existed in the matrix since J04 with nothing using it.
  app.get("/api/v1/holidays", requireAuth, (req, res) => {
    const year = String(req.query.year || "").trim();
    const from = workdays.isDate(req.query.from) ? req.query.from : (year ? `${year}-01-01` : null);
    const to = workdays.isDate(req.query.to) ? req.query.to : (year ? `${year}-12-31` : null);
    const holidays = from && to ? db.holidaysBetween(from, to) : db.allHolidays();
    res.json({ holidays, weeklyOff: calendarConfig().weeklyOff, dayNames: workdays.DAY_NAMES });
  });

  app.post("/api/v1/holidays", requireAuth, rbac.require("leave:config"), (req, res) => {
    const b = req.body || {};
    if (!workdays.isDate(b.date))
      return res.status(400).json({ error: "invalid", message: "date must be YYYY-MM-DD." });
    const name = String(b.name || "").trim();
    if (!name) return res.status(400).json({ error: "invalid", message: "A holiday needs a name." });
    const kind = b.kind === "restricted" ? "restricted" : "public";

    // One holiday per date. A second entry is a duplicate, not a second
    // holiday, and would draw twice in the calendar and read as two days off.
    const clash = db.holidayOn(b.date);
    if (clash)
      return res.status(409).json({ error: "duplicate", message: `${clash.date} is already "${clash.name}".` });

    const holiday = {
      id: db.uid(), date: b.date, name, kind,
      createdAt: db.nowIso(), createdBy: req.actor.id,
    };
    db.addHoliday(holiday);
    audit.record(req, {
      action: "holiday.added", subjectType: "holiday", subjectId: holiday.id,
      detail: `${holiday.date} ${holiday.name} (${kind})`,
    });
    res.status(201).json({ holiday });
  });

  app.delete("/api/v1/holidays/:id", requireAuth, rbac.require("leave:config"), (req, res) => {
    const gone = db.removeHoliday(req.params.id);
    if (!gone) return res.status(404).json({ error: "not_found" });
    // Leave already applied for keeps the cost it was granted at — each request
    // froze its own `excluded` at apply time — so removing a holiday never
    // silently re-bills anybody for a day they already took.
    audit.record(req, {
      action: "holiday.removed", subjectType: "holiday", subjectId: gone.id,
      detail: `${gone.date} ${gone.name}`,
    });
    res.json({ removed: gone });
  });

  // --- the working week ---
  app.get("/api/v1/leave/work-week", requireAuth, (req, res) =>
    res.json({ weeklyOff: calendarConfig().weeklyOff, dayNames: workdays.DAY_NAMES }));

  app.put("/api/v1/leave/work-week", requireAuth, rbac.require("leave:config"), (req, res) => {
    const raw = (req.body || {}).weeklyOff;
    if (!Array.isArray(raw))
      return res.status(400).json({ error: "invalid", message: "weeklyOff must be an array of weekday numbers, 0 = Sunday." });
    const clean = [...new Set(raw.map(Number))];
    if (clean.some((n) => !Number.isInteger(n) || n < 0 || n > 6))
      return res.status(400).json({ error: "invalid", message: "Weekday numbers run 0 (Sunday) to 6 (Saturday)." });
    if (clean.length >= 7)
      return res.status(400).json({ error: "invalid", message: "That marks every day as a weekly off, which would make all leave free." });
    db.setSetting("weeklyOff", clean.sort());
    audit.record(req, {
      action: "leave.work_week_set", subjectType: "setting", subjectId: "weeklyOff",
      detail: clean.map((d) => workdays.DAY_NAMES[d]).join(", ") || "none",
    });
    res.json({ weeklyOff: clean, dayNames: workdays.DAY_NAMES });
  });

  // --- what would this request cost? ---
  //
  // The apply form asks before it submits, so somebody books Friday-to-Monday
  // knowing it is two days and not four. Same engine as the apply route, so the
  // number quoted is the number charged.
  app.get("/api/v1/leave/preview", requireAuth, rbac.require("leave:apply"), (req, res) => {
    const { from, to } = req.query;
    if (!workdays.isDate(from) || !workdays.isDate(to))
      return res.status(400).json({ error: "invalid", message: "from and to must be YYYY-MM-DD." });
    const cost = workdays.leaveCost(from, to, {
      ...calendarConfig(),
      startHalf: req.query.startHalf === "true",
      endHalf: req.query.endHalf === "true",
    });
    res.json({
      days: cost.days,
      working: cost.working,
      weeklyOff: cost.weeklyOff,
      holidays: cost.holidays.map((h) => ({ date: h.date, name: h.name })),
      // Per-date reasons, so the form can grey out the days that cost nothing
      // rather than just quoting a smaller total than the user expected.
      dates: cost.dates,
      error: cost.error,
    });
  });

  // --- team availability (J20) ---
  //
  // Who else is away. Built from the same visibility rule as the leave list, so
  // an employee sees their own row, a manager their reports, and HR everybody —
  // a calendar is not a way around rbac.visibleTo.
  app.get("/api/v1/leave/calendar", requireAuth, rbac.require("leave:read.self"), (req, res) => {
    const from = workdays.isDate(req.query.from) ? req.query.from : null;
    const to = workdays.isDate(req.query.to) ? req.query.to : null;
    if (!from || !to) return res.status(400).json({ error: "invalid", message: "from and to must be YYYY-MM-DD." });
    if (workdays.eachDate(from, to).length > 400)
      return res.status(400).json({ error: "range_too_long", message: "Ask for a year at a time or less." });

    const byId = Object.fromEntries(db.allEmployees().map((e) => [e.id, e]));
    const visible = db.allLeaveRequests().filter((r) => {
      const emp = byId[r.employeeId];
      return emp && rbac.visibleTo(req.actor, emp)
        && ["pending", "approved"].includes(r.status)
        && r.from <= to && r.to >= from;
    });

    // Per-day occupancy, so the UI can mark the days when half the team is out
    // without recomputing overlaps client-side.
    const perDay = {};
    for (const r of visible) {
      for (const d of workdays.eachDate(r.from > from ? r.from : from, r.to < to ? r.to : to)) {
        (perDay[d] = perDay[d] || []).push({
          employeeId: r.employeeId,
          name: byId[r.employeeId] ? byId[r.employeeId].name : null,
          status: r.status,
          typeCode: r.typeCode,
        });
      }
    }

    res.json({
      from, to,
      holidays: db.holidaysBetween(from, to),
      weeklyOff: calendarConfig().weeklyOff,
      dayNames: workdays.DAY_NAMES,
      away: perDay,
      requests: visible.map((r) => ({
        id: r.id, employeeId: r.employeeId,
        employeeName: byId[r.employeeId] ? byId[r.employeeId].name : null,
        from: r.from, to: r.to, days: r.days, status: r.status, typeCode: r.typeCode,
      })),
    });
  });

  // --- apply ---
  app.post("/api/v1/leave", requireAuth, rbac.require("leave:apply"), (req, res) => {
    const b = req.body || {};
    const employeeId = req.actor.employeeId;
    if (!employeeId)
      return res.status(400).json({ error: "no_employee", message: "This account is not linked to an employee record." });
    if (!isDate(b.from) || !isDate(b.to))
      return res.status(400).json({ error: "invalid", message: "from and to must be YYYY-MM-DD." });

    // J20 — weekends and public holidays no longer come out of anybody's
    // entitlement. The engine returns the reasons as well as the number, so the
    // refusal below can say WHICH days were already free.
    const cost = workdays.leaveCost(b.from, b.to, {
      ...calendarConfig(),
      startHalf: !!b.startHalf,
      endHalf: !!b.endHalf,
    });
    if (cost.error) return res.status(400).json({ error: "invalid", message: cost.error });
    const days = cost.days;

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
      // Which counting rule produced `days`. Records written before J20 have no
      // such field, which is exactly how you tell them apart.
      daysRule: "working-days",
      startHalf: !!b.startHalf,
      endHalf: !!b.endHalf,
      // What was excluded and why, frozen at apply time. The holiday calendar
      // can be edited afterwards; what this request cost must not move when it
      // is, any more than an invoice re-prices when the catalogue changes.
      excluded: {
        weeklyOff: cost.weeklyOff,
        holidays: cost.holidays.map((h) => ({ date: h.date, name: h.name })),
      },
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
