// Role-based access control — a working subset of B07 (RBAC model & permission
// matrix), scoped to the HR portal.
//
// B07 proper is a company-wide model served by the central identity service
// (B04), which does not exist. Rather than block Track J on it, this file
// implements the same shape locally: a declared permission matrix, enforced on
// the server, with no route deciding access for itself. When B04 lands, the
// matrix moves; the `can()` / `require()` call sites do not.
//
// Two rules the matrix encodes that matter more than the list itself:
//   1. Least privilege — an employee sees their own record and nothing else.
//   2. Scope is data, not just verbs. "read.team" is meaningless without asking
//      *whose* team, so every scoped check goes through `visibleTo()` below.

const ROLES = ["hr_admin", "hr_manager", "employee"];

/** permission → roles that hold it. Anything not listed is denied. */
const MATRIX = {
  // People
  "employee:read.all": ["hr_admin"],
  "employee:read.team": ["hr_admin", "hr_manager"],
  "employee:read.self": ["hr_admin", "hr_manager", "employee"],
  "employee:read.sensitive": ["hr_admin"], // unmasked personal fields
  "employee:create": ["hr_admin"],
  "employee:update": ["hr_admin"],
  "employee:offboard": ["hr_admin"],

  // Leave
  "leave:apply": ["hr_admin", "hr_manager", "employee"],
  "leave:read.self": ["hr_admin", "hr_manager", "employee"],
  "leave:read.team": ["hr_admin", "hr_manager"],
  "leave:read.all": ["hr_admin"],
  "leave:decide": ["hr_admin", "hr_manager"], // approve / reject own reports
  "leave:config": ["hr_admin"],

  // Attendance
  "attendance:mark.self": ["hr_admin", "hr_manager", "employee"],
  "attendance:read.self": ["hr_admin", "hr_manager", "employee"],
  "attendance:read.team": ["hr_admin", "hr_manager"],
  "attendance:read.all": ["hr_admin"],
  // HR marks the day's register for everybody (routes/attendanceRegister.js).
  // hr_admin only: it is a payroll input, and with no maker-checker yet (J15)
  // the audit trail of every change is what stands in for one.
  "attendance:mark.others": ["hr_admin"],

  // Assets
  "asset:read.self": ["hr_admin", "hr_manager", "employee"],
  "asset:read.all": ["hr_admin"],
  "asset:assign": ["hr_admin"],

  // Joiner / leaver
  "lifecycle:read": ["hr_admin", "hr_manager"],
  "lifecycle:manage": ["hr_admin"],

  // Letters & certificates (J17)
  // Issuing is hr_admin ONLY. A letter on company letterhead binds the company:
  // an offer states a salary, a relieving letter ends an employment, an NOC
  // speaks to a consulate. A manager may see WHAT was issued to their team —
  // that is oversight — but may not issue it.
  "letter:read": ["hr_admin", "hr_manager"],
  "letter:issue": ["hr_admin"],
  // J23 — editing the wording of the letters this company issues. Admin only,
  // and deliberately separate from letter:issue: issuing a letter uses the copy
  // as it stands, changing it changes every letter issued from then on.
  "letter:copy": ["hr_admin"],
  // Email from the HR mailbox to an employee, with or without a letter
  // attached. hr_admin only: a message from hr@ speaks for the company as much
  // as a letter does.
  "mail:send": ["hr_admin"],

  // Encrypted document vault (J08) — Aadhaar, PAN, bank, signed letters.
  // hr_admin only, both ways. Opening a file or a full identifier also needs a
  // fresh authenticator code (step-up) and a reason; see routes/vault.js.
  "vault:read": ["hr_admin"],
  "vault:write": ["hr_admin"],

  // Company notices (J25)
  // Recording one is hr_admin only, on the same footing as letter:issue: the
  // entry is the company's statement of what it announced, under the
  // Director's signature. A manager may read and download the register.
  "notice:read": ["hr_admin", "hr_manager"],
  "notice:record": ["hr_admin"],

  // Recruitment / ATS (J09)
  //
  // An applicant is a data subject who does not work here and cannot see what
  // we hold about them, so the split is tighter than the employee one:
  //   • read, résumé, decisions — hr_manager too, because the manager hiring for
  //     a domain is the person who has to read the CV and run the interview.
  //   • the FORM — hr_admin only. Changing what is asked changes what the
  //     company collects from strangers, which is a data-protection decision
  //     rather than a hiring one.
  //   • bulk EXPORT — hr_admin only, and audited as its own action. One record
  //     opened is screening; the whole table leaving in a spreadsheet is the
  //     event an investigation asks about.
  //   • ERASURE — hr_admin only, and it takes the CV off disk with it.
  "careers:read": ["hr_admin", "hr_manager"],
  "careers:resume": ["hr_admin", "hr_manager"],
  "careers:decide": ["hr_admin", "hr_manager"],
  "careers:form": ["hr_admin"],
  "careers:export": ["hr_admin"],
  "careers:erase": ["hr_admin"],
  // Turning an applicant into an employee. hr_admin only, and deliberately a
  // separate permission from careers:decide — a manager may decide somebody is
  // hired, which is a hiring judgement, but creating the personnel record is
  // the act that puts a real person into the employee master and starts their
  // onboarding. Those are different responsibilities and different blast radii.
  "careers:hire": ["hr_admin"],

  // Oversight
  "audit:read": ["hr_admin"],
  "account:manage": ["hr_admin"],
};

function can(actor, permission) {
  if (!actor || !actor.role) return false;
  const allowed = MATRIX[permission];
  if (!allowed) return false; // unknown permission → deny, never default-allow
  return allowed.includes(actor.role);
}

/** Express guard. Usage: app.get(path, requireAuth, require("employee:read.all"), handler) */
function require_(permission) {
  return function (req, res, next) {
    if (!can(req.actor, permission))
      return res.status(403).json({
        error: "forbidden",
        message: "Your role does not permit this action.",
        need: permission,
        role: req.actor ? req.actor.role : null,
      });
    next();
  };
}

/**
 * Can `actor` see `employee`'s record at all?
 *  - hr_admin: everyone
 *  - hr_manager: themselves + their direct reports
 *  - employee: themselves only
 * Managers are resolved one level deep on purpose — a skip-level manager seeing
 * a whole sub-tree is a policy decision for J01/J10, not a default.
 */
function visibleTo(actor, employee) {
  if (!actor || !employee) return false;
  if (can(actor, "employee:read.all")) return true;
  if (actor.employeeId && actor.employeeId === employee.id) return true;
  if (can(actor, "employee:read.team") && employee.managerId && actor.employeeId)
    return employee.managerId === actor.employeeId;
  return false;
}

/** Filter a list down to what the actor may see. */
function visibleList(actor, employees) {
  return employees.filter((e) => visibleTo(actor, e));
}

/** May the actor see UNMASKED sensitive fields (personal phone, DOB, address)? */
function canSeeSensitive(actor, employee) {
  if (can(actor, "employee:read.sensitive")) return true;
  return !!(actor && actor.employeeId && employee && actor.employeeId === employee.id); // your own data
}

module.exports = { ROLES, MATRIX, can, require: require_, visibleTo, visibleList, canSeeSensitive };
