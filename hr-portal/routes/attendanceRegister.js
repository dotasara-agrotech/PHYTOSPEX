// HR-marked attendance: the daily register.
//
// HR marks each person present, half day, absent, on leave or off, a day at a
// time. This sits beside the self check-in in routes/attendance.js rather than
// replacing it, and is held apart (attendanceMarks) because the two are
// different evidence: a timestamp the person made, and HR's statement of the
// day. Where both exist, HR's mark is the one that counts.
//
// Why this was absent until now, and what stands in for the missing control:
// attendance feeds payroll, and J15 (maker-checker) does not exist. So every
// mark carries who made it and when, every change is audited with the value
// it replaced, and nobody can mark a day that has not happened yet.
//
// The register is pre-filled where the portal already knows the answer — an
// approved leave, a weekly off, a public holiday — but nothing is saved until
// HR saves it. A suggestion is not a record.
const db = require("../lib/db");
const rbac = require("../lib/rbac");
const workdays = require("../lib/workdays");

const STATUSES = {
  present: { label: "Present", code: "P", days: 1 },
  half_day: { label: "Half day", code: "H", days: 0.5 },
  absent: { label: "Absent", code: "A", days: 0 },
  leave: { label: "Leave", code: "L", days: 0 },
  off: { label: "Off / holiday", code: "O", days: 0 },
};

const clean = (s) => String(s ?? "").trim();
const isMonth = (s) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(s || ""));

/** Today in India. The server runs on UTC, and before 05:30 that is still yesterday there. */
const todayIST = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

function calendar() {
  return workdays.normaliseConfig({ weeklyOff: db.getSetting("weeklyOff", null), holidays: db.allHolidays() });
}

/** People on the books on `date`: joined by then (or no date recorded), not yet gone. */
function staffOn(date) {
  return db.allEmployees()
    .filter((e) => e.status !== "exited" || (e.exitedOn && e.exitedOn >= date))
    .filter((e) => !e.joinedOn || e.joinedOn <= date)
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

/** Approved leave covering `date` for each employee, keyed by employee id. */
function leaveOn(date) {
  const out = {};
  for (const r of db.allLeaveRequests()) {
    if (r.status !== "approved" || r.from > date || r.to < date) continue;
    const half = (r.from === date && r.startHalf) || (r.to === date && r.endHalf);
    out[r.employeeId] = { typeCode: r.typeCode, half };
  }
  return out;
}

function lastDayOf(month) {
  const [y, m] = month.split("-").map(Number);
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
}

/** A month's marks as a grid and per-person counts — what payroll will read. */
function monthSheet(month) {
  const from = `${month}-01`;
  const to = lastDayOf(month);
  const dates = workdays.eachDate(from, to);
  const marks = db.marksBetween(from, to);
  const people = db.allEmployees()
    .filter((e) => (!e.joinedOn || e.joinedOn <= to) && (e.status !== "exited" || (e.exitedOn && e.exitedOn >= from)))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const rows = people.map((e) => {
    const mine = Object.fromEntries(marks.filter((m) => m.employeeId === e.id).map((m) => [m.date, m.status]));
    const counts = Object.fromEntries(Object.keys(STATUSES).map((k) => [k, 0]));
    for (const st of Object.values(mine)) counts[st] += 1;
    const presentDays = Object.entries(mine).reduce((s, [, st]) => s + STATUSES[st].days, 0);
    // Only days that have happened, while the person was on the books, can be
    // "not marked" — the rest of this month is not a gap in the register.
    const today = todayIST();
    const unmarked = dates.filter((d) => d <= today && (!e.joinedOn || d >= e.joinedOn)
      && (!e.exitedOn || d <= e.exitedOn) && !mine[d]).length;
    return { employeeId: e.id, name: e.name, empCode: e.empCode, marks: mine, counts, presentDays, unmarked };
  });
  return { month, from, to, dates, rows };
}

/** "18:30" on `date`, in India, as an ISO instant — or null if it is not a time. */
function istInstant(date, hhmm) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(hhmm || ""))) return null;
  return new Date(`${date}T${hhmm}:00+05:30`).toISOString();
}

// Security phase 4 (#27): names reach this sheet from hiring, which starts on a
// public form, and the file is opened in a spreadsheet. A cell starting with
// = + - @ (or a tab or CR) is a formula there, so it is prefixed with ' — the
// same rule routes/careers.js applies to its export. Numbers are left alone, so
// day counts stay numbers. \r is quoted as well as \n.
const csvCell = (v) => {
  if (typeof v === "number") return String(v);
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) || s.startsWith("'") ? `"${s.replace(/"/g, '""')}"` : s;
};

function register(app, audit, requireAuth) {
  // --- one day's register ---
  app.get("/api/v1/attendance/register", requireAuth, rbac.require("attendance:mark.others"), (req, res) => {
    const date = workdays.isDate(req.query.date) ? req.query.date : todayIST();
    const day = workdays.classifyDay(date, calendar());
    const marks = db.marksBetween(date, date);
    const leave = leaveOn(date);
    const self = db.allAttendance().filter((a) => a.date === date);

    const rows = staffOn(date).map((e) => {
      const mark = marks.find((m) => m.employeeId === e.id) || null;
      const check = self.find((a) => a.employeeId === e.id) || null;
      const lv = leave[e.id] || null;
      return {
        employeeId: e.id, name: e.name, empCode: e.empCode, designation: e.designation || null,
        mark: mark && { status: mark.status, note: mark.note, markedByEmail: mark.markedByEmail, markedAt: mark.markedAt },
        // What the portal already knows. Shown as a pre-fill; saved only if HR saves it.
        suggestion: lv ? (lv.half ? "half_day" : "leave") : !day.working ? "off" : check ? "present" : null,
        leave: lv,
        selfCheck: check && { checkIn: check.checkIn, checkOut: check.checkOut },
      };
    });
    res.json({ date, today: todayIST(), day, statuses: STATUSES, rows });
  });

  // --- save a day's marks ---
  app.put("/api/v1/attendance/register", requireAuth, rbac.require("attendance:mark.others"), (req, res) => {
    const b = req.body || {};
    const date = clean(b.date);
    if (!workdays.isDate(date)) return res.status(400).json({ error: "invalid", message: "date must be YYYY-MM-DD." });
    if (date > todayIST())
      return res.status(400).json({ error: "future_date", message: "Attendance cannot be marked for a day that has not happened yet." });
    if (!Array.isArray(b.marks) || !b.marks.length)
      return res.status(400).json({ error: "invalid", message: "Nothing to save." });

    const onBooks = new Set(staffOn(date).map((e) => e.id));
    const problems = [];
    const rows = b.marks.map((m, i) => {
      const status = clean(m && m.status);
      const employeeId = clean(m && m.employeeId);
      if (!STATUSES[status]) problems.push(`Row ${i + 1}: status must be one of ${Object.keys(STATUSES).join(", ")}.`);
      if (!onBooks.has(employeeId)) problems.push(`Row ${i + 1}: that person was not on the books on ${date}.`);
      return { employeeId, status, note: clean(m && m.note).slice(0, 120) || null };
    });
    // All or nothing: half a register saved is a register nobody can trust.
    if (problems.length) return res.status(400).json({ error: "invalid", message: problems[0], problems });

    let changed = 0;
    for (const m of rows) {
      const now = db.nowIso();
      const previous = db.upsertMark({
        id: db.uid(), employeeId: m.employeeId, date, status: m.status, note: m.note,
        markedById: req.actor.id || null, markedByEmail: req.actor.email || null, markedAt: now,
      });
      if (previous && previous.status === m.status && previous.note === m.note) continue;
      changed++;
      audit.record(req, {
        action: previous ? "attendance.mark_changed" : "attendance.marked",
        subjectType: "employee", subjectId: m.employeeId,
        detail: `${date}: ${previous ? `${previous.status} → ` : ""}${m.status}`,
      });
    }
    res.json({ date, saved: rows.length, changed });
  });

  // --- check-ins from earlier days that were never closed ---
  app.get("/api/v1/attendance/missed-check-outs", requireAuth, rbac.require("attendance:mark.others"), (req, res) => {
    const today = todayIST();
    const byId = Object.fromEntries(db.allEmployees().map((e) => [e.id, e]));
    const rows = db.allAttendance()
      .filter((a) => !a.checkOut && a.date < today)
      .sort((a, b) => b.date.localeCompare(a.date))
      .map((a) => ({
        id: a.id, date: a.date, checkIn: a.checkIn,
        employeeId: a.employeeId, name: (byId[a.employeeId] || {}).name || "—", empCode: (byId[a.employeeId] || {}).empCode || null,
      }));
    res.json({ rows });
  });

  // --- HR sets the check-out time somebody forgot ---
  app.patch("/api/v1/attendance/records/:id/check-out", requireAuth, rbac.require("attendance:mark.others"), (req, res) => {
    const rec = db.allAttendance().find((a) => a.id === req.params.id);
    if (!rec) return res.status(404).json({ error: "not_found", message: "No such attendance record." });
    const b = req.body || {};
    const reason = clean(b.reason).slice(0, 200);
    if (reason.length < 3)
      return res.status(400).json({ error: "reason_required", message: "Say why the time is being set, e.g. \"forgot to check out\"." });
    const at = istInstant(rec.date, b.time);
    if (!at) return res.status(400).json({ error: "invalid", message: "time must be HH:MM, 24-hour." });
    if (Date.parse(at) <= Date.parse(rec.checkIn))
      return res.status(400).json({ error: "invalid", message: "The check-out must be after the check-in." });
    if (Date.parse(at) > Date.now())
      return res.status(400).json({ error: "invalid", message: "The check-out cannot be in the future." });

    const before = rec.checkOut;
    const updated = db.updateAttendance(rec.id, {
      checkOut: at, checkOutSetBy: req.actor.email || null, checkOutReason: reason, checkOutSetAt: db.nowIso(),
    });
    audit.record(req, {
      action: "attendance.check_out_corrected",
      subjectType: "employee", subjectId: rec.employeeId,
      detail: `${rec.date}: ${before || "open"} → ${at} — ${reason}`,
    });
    res.json({ record: updated });
  });

  // --- a month, for review and for payroll ---
  app.get("/api/v1/attendance/register/month", requireAuth, rbac.require("attendance:mark.others"), (req, res) => {
    const month = isMonth(req.query.month) ? req.query.month : todayIST().slice(0, 7);
    const sheet = monthSheet(month);
    if (req.query.format !== "csv") return res.json({ ...sheet, statuses: STATUSES });

    const head = ["Employee code", "Name", ...sheet.dates.map((d) => d.slice(8)), "Present days", "Absent", "Leave", "Off", "Unmarked"];
    const lines = [head, ...sheet.rows.map((r) => [
      r.empCode || "", r.name,
      ...sheet.dates.map((d) => (r.marks[d] ? STATUSES[r.marks[d]].code : "")),
      r.presentDays, r.counts.absent, r.counts.leave, r.counts.off, r.unmarked,
    ])].map((row) => row.map(csvCell).join(","));
    audit.record(req, { action: "attendance.month_exported", detail: `${month}, ${sheet.rows.length} employee(s)` });
    res.writeHead(200, {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="attendance-${month}.csv"`,
      "cache-control": "no-store, private",
    });
    res.end("﻿" + lines.join("\r\n") + "\r\n"); // BOM so Excel reads it as UTF-8
  });
}

// Security phase 4 (#24): these tables are indexed by values that arrive in a
// request. With Object.prototype behind them, "constructor", "toString" and
// "__proto__" would all look like valid keys. No prototype, no inherited keys.
Object.setPrototypeOf(STATUSES, null);

module.exports = { register, STATUSES, todayIST, monthSheet, csvCell };
