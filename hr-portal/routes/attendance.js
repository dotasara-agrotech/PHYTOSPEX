// J03 — attendance & check-in.
//
// Self-service capture only: an employee marks their own attendance. There is
// deliberately no "mark attendance for someone else" route — that is a payroll
// input, and anything that feeds payroll needs the maker-checker control in J15
// before it exists.
//
// No geolocation is captured. It would be the most invasive field in the system
// for the least benefit at this stage, and DPDP says collect the minimum.
const db = require("../lib/db");
const rbac = require("../lib/rbac");
const accountLink = require("../lib/accountLink");

// The working day in India. Plain UTC put a check-in made before 05:30 IST on
// the previous date, and out of step with HR's register for the same day.
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));

/** Worked minutes for a completed record, else null. */
function minutesWorked(rec) {
  if (!rec.checkIn || !rec.checkOut) return null;
  const a = Date.parse(rec.checkIn);
  const b = Date.parse(rec.checkOut);
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return null;
  return Math.round((b - a) / 60_000);
}

const decorate = (rec) => ({ ...rec, minutesWorked: minutesWorked(rec) });

function register(app, audit, requireAuth) {
  // --- check in ---
  app.post("/api/v1/attendance/check-in", requireAuth, rbac.require("attendance:mark.self"), (req, res) => {
    req.actor = accountLink.ensureLinked(req.actor, audit, req);
    const employeeId = req.actor.employeeId;
    if (!employeeId)
      return res.status(400).json({
        error: "no_employee",
        message: "This login is not linked to an employee record. Ask HR to set your work email on your employee record "
          + "to the email you sign in with.",
      });

    const date = today();
    const open = db.attendanceFor(employeeId, date).find((a) => !a.checkOut);
    if (open)
      return res.status(409).json({ error: "already_open", message: "You are already checked in.", record: decorate(open) });

    const rec = {
      id: db.uid(),
      employeeId,
      date,
      checkIn: db.nowIso(),
      checkOut: null,
      source: "web",
    };
    db.addAttendance(rec);
    audit.record(req, { action: "attendance.check_in", subjectType: "attendance", subjectId: rec.id, detail: date });
    res.status(201).json({ record: decorate(rec) });
  });

  // --- check out ---
  app.post("/api/v1/attendance/check-out", requireAuth, rbac.require("attendance:mark.self"), (req, res) => {
    const employeeId = req.actor.employeeId;
    if (!employeeId) return res.status(400).json({ error: "no_employee" });

    // Today's record only. This used to close the FIRST open record, so a
    // check-out missed yesterday was closed by today's — a thirty-hour shift.
    // A missed one is left open for HR to correct with the real time.
    const open = db.attendanceFor(employeeId, today()).find((a) => !a.checkOut);
    if (!open) {
      const missed = db.attendanceFor(employeeId).find((a) => !a.checkOut);
      return res.status(409).json({
        error: "not_open",
        message: missed
          ? `You are not checked in today. You did not check out on ${missed.date}; HR can correct that.`
          : "You are not checked in.",
      });
    }

    const rec = db.updateAttendance(open.id, { checkOut: db.nowIso() });
    audit.record(req, { action: "attendance.check_out", subjectType: "attendance", subjectId: rec.id, detail: rec.date });
    res.json({ record: decorate(rec) });
  });

  // --- read ---
  app.get("/api/v1/attendance", requireAuth, rbac.require("attendance:read.self"), (req, res) => {
    const employeeId = req.query.employeeId || req.actor.employeeId;
    if (!employeeId) return res.status(400).json({ error: "no_employee" });

    const emp = db.findEmployee(employeeId);
    if (!emp) return res.status(404).json({ error: "not_found" });
    if (!rbac.visibleTo(req.actor, emp)) {
      audit.denied(req, "attendance.read", `Attempted attendance for ${emp.empCode}`);
      return res.status(403).json({ error: "forbidden" });
    }

    const { from, to } = req.query;
    let rows = db.attendanceFor(employeeId);
    if (isDate(from)) rows = rows.filter((r) => r.date >= from);
    if (isDate(to)) rows = rows.filter((r) => r.date <= to);

    const decorated = rows.map(decorate);
    const totalMinutes = decorated.reduce((s, r) => s + (r.minutesWorked || 0), 0);
    res.json({
      employeeId,
      records: decorated,
      summary: {
        days: new Set(rows.map((r) => r.date)).size,
        totalMinutes,
        // "Checked in" means today. An earlier day left open is a missed
        // check-out for HR to correct, not a reason to offer "Check out".
        openRecord: rows.some((r) => !r.checkOut && r.date === today()),
        missedCheckOuts: rows.filter((r) => !r.checkOut && r.date < today()).length,
      },
    });
  });

  // --- today, across the team (managers/HR) ---
  app.get("/api/v1/attendance/today", requireAuth, rbac.require("attendance:read.team"), (req, res) => {
    const date = isDate(req.query.date) ? req.query.date : today();
    // Everyone on the books, as HR's register lists them: somebody still
    // "onboarding" who has started is at work, and was missing from this view.
    const visible = rbac.visibleList(req.actor, db.allEmployees())
      .filter((e) => e.status !== "exited" && (!e.joinedOn || e.joinedOn <= date));
    const all = db.allAttendance().filter((a) => a.date === date);
    // Where HR has marked the register, that is the day's answer.
    const marks = db.marksBetween(date, date);

    const rows = visible.map((e) => {
      const rec = all.find((a) => a.employeeId === e.id) || null;
      const mark = marks.find((m) => m.employeeId === e.id) || null;
      return {
        employeeId: e.id,
        name: e.name,
        empCode: e.empCode,
        status: mark ? mark.status : rec ? (rec.checkOut ? "complete" : "checked_in") : "absent",
        record: rec ? decorate(rec) : null,
      };
    });
    audit.record(req, { action: "attendance.team_view", detail: `${date}, ${rows.length} employee(s)` });
    res.json({ date, rows });
  });
}

module.exports = { register, minutesWorked, today };
