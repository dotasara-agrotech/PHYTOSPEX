// Link a portal login to the employee it belongs to, by work email.
//
// Self check-in, "my leave" and a manager's team scope all need
// account.employeeId, and nothing on the Accounts screen sets it — so an
// account made there could sign in and then do nothing for itself. Both
// sides of the match are set by HR (the login email on the Accounts screen,
// the work email on the employee record), so matching them links nothing HR
// did not already say belongs together.
//
// It links only when the answer is unambiguous: exactly one employee still on
// the books has that work email, and no other login is already linked to them.
// Anything else is left alone and reported, never guessed.
const db = require("./db");

const norm = (s) => String(s || "").trim().toLowerCase();

/** Why this account is or is not linked, without changing anything. */
function match(account) {
  if (!account || account.employeeId) return { status: "linked", employeeId: account && account.employeeId };
  const email = norm(account.email);
  const hits = db.allEmployees().filter((e) => e.status !== "exited" && norm(e.workEmail) === email);
  if (!hits.length) return { status: "no_match" };
  if (hits.length > 1) return { status: "ambiguous", count: hits.length };
  const taken = db.allAccounts().some((a) => a.id !== account.id && a.employeeId === hits[0].id);
  if (taken) return { status: "taken", employeeId: hits[0].id };
  return { status: "match", employee: hits[0] };
}

/**
 * Link `account` if it has an unambiguous match. Returns the account as it now
 * stands (linked or not), so a caller can use it straight away.
 */
function ensureLinked(account, audit, req) {
  const m = match(account);
  if (m.status !== "match") return account;
  const updated = db.updateAccount(account.id, { employeeId: m.employee.id }) || { ...account, employeeId: m.employee.id };
  audit.record(req, {
    action: "account.employee_linked",
    subjectType: "employee",
    subjectId: m.employee.id,
    detail: `${account.email} → ${m.employee.name} (${m.employee.empCode || "no code"}), matched by work email`,
  });
  return updated;
}

module.exports = { match, ensureLinked };
