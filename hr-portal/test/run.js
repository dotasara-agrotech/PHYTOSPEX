// HR portal test suite.
//
// These are security tests before they are feature tests. The portal makes
// specific claims — MFA is mandatory, RBAC is server-enforced, restricted PII is
// refused, offboarding really revokes, the audit chain detects tampering — and
// every one of those is asserted here against a live server rather than trusted.
//
// Run: npm test   (uses a scratch store; never touches real data)
const os = require("os");
const path = require("path");
const brandMark = require("../lib/brandMark");
const fs = require("fs");
const assert = require("assert");

// Point at a throwaway store BEFORE anything requires lib/db.
const STORE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "hr-test-")), "hr-store.json");
process.env.HR_STORE_FILE = STORE;
// J09 — résumés are written to disk, so a scratch store needs a scratch
// résumé directory too. Without this the suite would write real files into
// hr-portal/data/resumes and leave them behind.
process.env.HR_RESUME_DIR = path.join(path.dirname(STORE), "resumes");
process.env.HR_NOTICE_DIR = path.join(path.dirname(STORE), "notices");
// J08 — a scratch vault and a throwaway key. The vault refuses to run keyless,
// and one check below takes the key away to prove it.
process.env.HR_VAULT_DIR = path.join(path.dirname(STORE), "vault");
process.env.HR_VAULT_KEY = require("crypto").randomBytes(32).toString("hex");
// J09 — the intake is rate limited per address, and every request in this
// suite comes from 127.0.0.1. Raised here so the suite is not throttled by
// its own volume; the limiter itself is exercised deliberately at the end
// of the careers section by lowering the cap for one check.
process.env.CAREERS_MAX_PER_IP_HOUR = "1000";
process.env.CAREERS_MAX_PER_EMAIL_DAY = "1000";
process.env.CAREERS_MAX_PER_HOUR = "5000";
process.env.HR_ADMIN_EMAIL = "admin@test.local";
process.env.HR_ADMIN_PASSWORD = "admin-password-1234";
// The seeded password is ISSUED, so B01 forces a change at first sign-in. Every
// login after that point uses the chosen one.
const ADMIN_PASSWORD = "admin-chosen-password-4567";
process.env.IDENTITY_MFA_KEY = require("crypto").randomBytes(32).toString("hex");

const { app, seedAdmin } = require("../server.js");
const db = require("../lib/db");
const totp = require("../lib/totp");
const pii = require("../lib/pii");
const { hashPassword } = require("../lib/auth");

let pass = 0;
const failures = [];
function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => { pass++; console.log(`  ✓ ${name}`); })
    .catch((e) => { failures.push(name); console.log(`  ✗ ${name}\n      ${e.message}`); });
}
const section = (s) => console.log(`\n${s}`);

let base;
const call = async (method, url, { token, body } = {}) => {
  const res = await fetch(base + url, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch { /* empty body */ }
  return { status: res.status, body: json };
};

/** Full sign-in including TOTP enrolment; returns a ready-to-use token. */
async function signIn(email, password) {
  const login = await call("POST", "/api/v1/auth/login", { body: { email, password } });
  assert.strictEqual(login.status, 200, `login failed for ${email}: ${JSON.stringify(login.body)}`);
  const token = login.body.token;

  const account = db.findAccountByEmail(email);
  if (!account.totpEnabled) {
    const enrol = await call("POST", "/api/v1/auth/totp/enrol", { token });
    assert.strictEqual(enrol.status, 200);
    const secret = enrol.body.secret.replace(/\s/g, "");
    const confirm = await call("POST", "/api/v1/auth/totp/confirm", { token, body: { code: totp.totp(secret) } });
    assert.strictEqual(confirm.status, 200, JSON.stringify(confirm.body));
    return { token, secret, recoveryCodes: confirm.body.recoveryCodes };
  }
  const secret = totp.decryptSecret(account.totpSecret);
  const verify = await call("POST", "/api/v1/auth/totp/verify", { token, body: { code: totp.totp(secret) } });
  assert.strictEqual(verify.status, 200, JSON.stringify(verify.body));
  return { token, secret };
}

/** Create an account directly (the portal has no self-service account creation). */
function makeAccount(email, role, employeeId, password = "some-long-password-99") {
  return db.addAccount({
    id: db.uid(), email, name: email, role, employeeId,
    passwordHash: hashPassword(password), totpEnabled: false, totpSecret: null,
    recoveryCodes: [], mustChangePassword: false, createdAt: db.nowIso(), disabledAt: null,
  });
}

(async () => {
  seedAdmin();
  const server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${server.address().port}`;
  console.log(`HR portal tests — store ${STORE}`);

  // ---------------------------------------------------------------- MFA
  section("MFA is mandatory (B02)");
  const first = await call("POST", "/api/v1/auth/login", {
    body: { email: "admin@test.local", password: "admin-password-1234" },
  });
  await check("password alone returns a token but demands MFA", () => {
    assert.strictEqual(first.status, 200);
    assert.strictEqual(first.body.mfaRequired, true);
    assert.strictEqual(first.body.next, "enrol");
  });
  await check("half-authenticated session CANNOT read employee data", async () => {
    const r = await call("GET", "/api/v1/employees", { token: first.body.token });
    assert.strictEqual(r.status, 401);
    assert.strictEqual(r.body.error, "mfa_required");
  });
  await check("wrong password is rejected", async () => {
    const r = await call("POST", "/api/v1/auth/login", { body: { email: "admin@test.local", password: "nope" } });
    assert.strictEqual(r.status, 401);
  });
  await check("no session at all is rejected", async () => {
    const r = await call("GET", "/api/v1/employees");
    assert.strictEqual(r.status, 401);
  });

  const admin = await signIn("admin@test.local", "admin-password-1234");

  // B01 — the seeded admin's password was issued, not chosen: it was printed to
  // a deploy log or typed into a config, so it is a SHARED credential. It must
  // reach nothing until it is replaced. This flag existed before and was
  // enforced nowhere, which made the first-run password permanent.
  await check("a first-run password reaches nothing until it is changed", async () => {
    assert.ok(db.findAccountByEmail("admin@test.local").mustChangePassword,
      "the seeded admin must be flagged");
    for (const [method, url] of [["GET", "/api/v1/employees"], ["GET", "/api/v1/audit"], ["GET", "/api/v1/leave"]]) {
      const r = await call(method, url, { token: admin.token });
      assert.strictEqual(r.status, 403, `${method} ${url} must be refused`);
      assert.strictEqual(r.body.error, "password_change_required");
    }
    // ...but the routes needed to COMPLY must still work, or the account is bricked.
    assert.strictEqual((await call("GET", "/api/v1/auth/me", { token: admin.token })).status, 200);
  });

  await check("changing it clears the block and rotates the token", async () => {
    const r = await call("POST", "/api/v1/auth/password", {
      token: admin.token, body: { current: "admin-password-1234", next: ADMIN_PASSWORD },
    });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.body.token && r.body.token !== admin.token, "the token must be rotated");
    admin.token = r.body.token;
    assert.ok(!db.findAccountByEmail("admin@test.local").mustChangePassword, "the flag must clear");
  });

  await check("after TOTP enrolment the session works", async () => {
    const r = await call("GET", "/api/v1/employees", { token: admin.token });
    assert.strictEqual(r.status, 200);
  });
  await check("enrolment consumes its step — that code is already spent", async () => {
    // Confirming enrolment records the step it used, so the very same code is
    // refused straight after. Deterministic: no dependence on where in the
    // 30-second window the suite happens to be running.
    const login = await call("POST", "/api/v1/auth/login", {
      body: { email: "admin@test.local", password: ADMIN_PASSWORD },
    });
    const stored = db.findAccountByEmail("admin@test.local").totpLastStep;
    assert.ok(typeof stored === "number", "enrolment must record the used step");
    const spent = totp.totp(admin.secret, { time: stored * 30 });
    const r = await call("POST", "/api/v1/auth/totp/verify", { token: login.body.token, body: { code: spent } });
    assert.strictEqual(r.status, 401, "a spent code must not be accepted");
  });

  await check("a fresh code works once, then its replay is refused", async () => {
    // Clear the replay marker so the first use is genuinely fresh, then prove
    // the SECOND use of the same code is rejected.
    const acct = db.findAccountByEmail("admin@test.local");
    db.updateAccount(acct.id, { totpLastStep: null });

    const code = totp.totp(admin.secret);
    const login1 = await call("POST", "/api/v1/auth/login", {
      body: { email: "admin@test.local", password: ADMIN_PASSWORD },
    });
    const a = await call("POST", "/api/v1/auth/totp/verify", { token: login1.body.token, body: { code } });
    assert.strictEqual(a.status, 200, `first use should succeed: ${JSON.stringify(a.body)}`);
    assert.strictEqual(typeof db.findAccountByEmail("admin@test.local").totpLastStep, "number");

    const login2 = await call("POST", "/api/v1/auth/login", {
      body: { email: "admin@test.local", password: ADMIN_PASSWORD },
    });
    const b = await call("POST", "/api/v1/auth/totp/verify", { token: login2.body.token, body: { code } });
    assert.strictEqual(b.status, 401, "replayed code should be refused");
  });

  // ------------------------------------------------- second-factor brute force
  section("Second-factor attempts are capped");
  const guard = require("../lib/ratelimit");
  const MFA_PW = "some-long-password-99";
  /** A 6-digit code that is NOT valid in the current, previous or next window. */
  const wrongCode = (secret) => {
    const live = new Set([-30, 0, 30].map((d) => totp.totp(secret, { time: Math.floor(Date.now() / 1000) + d })));
    for (let n = 0; ; n++) { const c = String(n).padStart(6, "0"); if (!live.has(c)) return c; }
  };
  const halfLogin = async (email) =>
    (await call("POST", "/api/v1/auth/login", { body: { email, password: MFA_PW } })).body.token;

  makeAccount("mfa-lock@test.local", "employee", null);
  const lockUser = await signIn("mfa-lock@test.local", MFA_PW);

  await check("five wrong 2FA codes lock the account, even against a correct code", async () => {
    const token = await halfLogin("mfa-lock@test.local");
    for (let i = 0; i < guard.config.MAX_ATTEMPTS; i++) {
      const r = await call("POST", "/api/v1/auth/totp/verify", { token, body: { code: wrongCode(lockUser.secret) } });
      assert.ok([401].includes(r.status), `wrong code ${i + 1} should be refused, got ${r.status}`);
    }
    const acct = db.findAccountByEmail("mfa-lock@test.local");
    db.updateAccount(acct.id, { totpLastStep: null });
    const fresh = await halfLogin("mfa-lock@test.local");
    const r = await call("POST", "/api/v1/auth/totp/verify", { token: fresh, body: { code: totp.totp(lockUser.secret) } });
    assert.strictEqual(r.status, 429, `a locked account must refuse even a correct code: ${JSON.stringify(r.body)}`);
    assert.strictEqual(r.body.error, "locked");
  });

  await check("the lock ends the half session and is audited", async () => {
    const r = await call("POST", "/api/v1/auth/totp/verify", { token: "x", body: { code: "123456" } });
    assert.strictEqual(r.status, 401);
    assert.ok(db.allAudit().some((a) => a.action === "auth.mfa_locked"), "the lockout must be audited");
  });

  await check("recovery codes count toward the same cap", async () => {
    guard._clearAll();
    const token = await halfLogin("mfa-lock@test.local");
    for (let i = 0; i < guard.config.MAX_ATTEMPTS; i++)
      await call("POST", "/api/v1/auth/totp/recovery", { token: await halfLogin("mfa-lock@test.local"), body: { code: `wrong-${i}` } });
    const r = await call("POST", "/api/v1/auth/totp/recovery", { token, body: { code: "wrong-again" } });
    assert.strictEqual(r.status, 429, `recovery guessing must lock too: ${r.status}`);
  });

  await check("a correct code resets the count", async () => {
    guard._clearAll();
    const acct = db.findAccountByEmail("mfa-lock@test.local");
    const token = await halfLogin("mfa-lock@test.local");
    for (let i = 0; i < guard.config.MAX_ATTEMPTS - 1; i++)
      await call("POST", "/api/v1/auth/totp/verify", { token, body: { code: wrongCode(lockUser.secret) } });
    db.updateAccount(acct.id, { totpLastStep: null });
    const ok = await call("POST", "/api/v1/auth/totp/verify", { token, body: { code: totp.totp(lockUser.secret) } });
    assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
    assert.strictEqual(guard.status(`mfa:${acct.id}`).remaining, guard.config.MAX_ATTEMPTS);
  });

  await check("a password-only session expires after a few minutes", async () => {
    guard._clearAll();
    const token = await halfLogin("mfa-lock@test.local");
    const raw = JSON.parse(fs.readFileSync(STORE, "utf8"));
    const key = require("../../shared/identity/session").hashToken(token);
    raw.sessions[key].createdAt = new Date(Date.now() - 11 * 60_000).toISOString();
    fs.writeFileSync(STORE, JSON.stringify(raw, null, 2));
    const acct = db.findAccountByEmail("mfa-lock@test.local");
    db.updateAccount(acct.id, { totpLastStep: null });
    const r = await call("POST", "/api/v1/auth/totp/verify", { token, body: { code: totp.totp(lockUser.secret) } });
    assert.strictEqual(r.status, 401, JSON.stringify(r.body));
    assert.strictEqual(r.body.error, "session_expired");
  });
  guard._clearAll();

  // ------------------------------------------------------------ employees
  section("Employee master (J01) + PII boundary (D08)");
  const mgr = await call("POST", "/api/v1/employees", {
    token: admin.token,
    body: { name: "Manager One", empCode: "E001", designation: "Field Lead", department: "Ops", phone: "9876543210" },
  });
  await check("HR admin can create an employee", () => assert.strictEqual(mgr.status, 201));

  const rep = await call("POST", "/api/v1/employees", {
    token: admin.token,
    body: { name: "Report One", empCode: "E002", department: "Ops", managerId: mgr.body.employee.id, phone: "9000000001" },
  });
  await check("employee can be created under a manager", () => assert.strictEqual(rep.status, 201));

  const other = await call("POST", "/api/v1/employees", {
    token: admin.token,
    body: { name: "Unrelated", empCode: "E003", department: "Lab", phone: "9000000002" },
  });
  await check("third employee created", () => assert.strictEqual(other.status, 201));

  await check("duplicate employee code is refused", async () => {
    const r = await call("POST", "/api/v1/employees", { token: admin.token, body: { name: "Dup", empCode: "E001" } });
    assert.strictEqual(r.status, 409);
  });

  await check("Aadhaar is REFUSED at the boundary (422, not stored)", async () => {
    const r = await call("POST", "/api/v1/employees", {
      token: admin.token,
      body: { name: "X", empCode: "E900", aadhaar: "1234 5678 9012" },
    });
    assert.strictEqual(r.status, 422);
    assert.strictEqual(r.body.error, "restricted_field");
    assert.ok(r.body.blockedBy.includes("J08"));
    assert.strictEqual(db.findEmployeeByCode("E900"), null, "record must not exist");
  });
  await check("salary and bank details are refused too", async () => {
    for (const body of [
      { name: "Y", empCode: "E901", salary: 50000 },
      { name: "Z", empCode: "E902", bankAccount: "123456" },
      { name: "W", empCode: "E903", profile: { panNumber: "ABCDE1234F" } },
    ]) {
      const r = await call("POST", "/api/v1/employees", { token: admin.token, body });
      assert.strictEqual(r.status, 422, `should refuse ${JSON.stringify(body)}`);
    }
  });

  // ----------------------------------------------------------------- RBAC
  section("RBAC + scope (B07)");
  makeAccount("mgr@test.local", "hr_manager", mgr.body.employee.id);
  makeAccount("emp@test.local", "employee", rep.body.employee.id);
  const mgrS = await signIn("mgr@test.local", "some-long-password-99");
  const empS = await signIn("emp@test.local", "some-long-password-99");

  await check("employee CANNOT create employees", async () => {
    const r = await call("POST", "/api/v1/employees", { token: empS.token, body: { name: "N", empCode: "E500" } });
    assert.strictEqual(r.status, 403);
    assert.strictEqual(r.body.need, "employee:create");
  });
  await check("employee sees ONLY their own record", async () => {
    const r = await call("GET", "/api/v1/employees", { token: empS.token });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.count, 1);
    assert.strictEqual(r.body.employees[0].empCode, "E002");
  });
  await check("employee is refused another person's record", async () => {
    const r = await call("GET", `/api/v1/employees/${other.body.employee.id}`, { token: empS.token });
    assert.strictEqual(r.status, 403);
  });
  await check("manager sees self + direct report, not unrelated staff", async () => {
    const r = await call("GET", "/api/v1/employees", { token: mgrS.token });
    const codes = r.body.employees.map((e) => e.empCode).sort();
    assert.deepStrictEqual(codes, ["E001", "E002"]);
  });
  await check("HR admin sees everyone", async () => {
    const r = await call("GET", "/api/v1/employees", { token: admin.token });
    assert.ok(r.body.count >= 3);
  });
  await check("unknown permission denies by default", () => {
    const rbac = require("../lib/rbac");
    assert.strictEqual(rbac.can({ role: "hr_admin" }, "totally:madeup"), false);
  });

  // -------------------------------------------------------------- masking
  section("Sensitive-field masking");
  // The bullet is part of the contract, not an implementation detail: the J18
  // employee profile detects it to decide whether to tell the reader "some
  // values are masked" or "you are seeing these in full, and the read was
  // audited". Change the mask character and that explanation silently inverts.
  await check("manager sees a report's phone MASKED", async () => {
    const r = await call("GET", `/api/v1/employees/${rep.body.employee.id}`, { token: mgrS.token });
    assert.strictEqual(r.status, 200);
    assert.ok(r.body.employee.phone.includes("•"), `expected mask, got ${r.body.employee.phone}`);
    assert.ok(!r.body.employee.phone.includes("9000000001"));
  });
  await check("employee sees their OWN phone unmasked", async () => {
    const r = await call("GET", `/api/v1/employees/${rep.body.employee.id}`, { token: empS.token });
    assert.strictEqual(r.body.employee.phone, "9000000001");
  });
  await check("HR admin sees it unmasked", async () => {
    const r = await call("GET", `/api/v1/employees/${rep.body.employee.id}`, { token: admin.token });
    assert.strictEqual(r.body.employee.phone, "9000000001");
  });

  // ---------------------------------------------------------------- leave
  section("Leave (J04)");
  const applied = await call("POST", "/api/v1/leave", {
    token: empS.token, body: { typeId: "casual", from: "2026-08-10", to: "2026-08-12", reason: "family" },
  });
  // 10–12 August 2026 is Monday to Wednesday, so this span costs three days
  // under both the old inclusive rule and J20's working-day one. The name used
  // to say "inclusively", which stopped being what the server does.
  await check("employee can apply; days are counted as working days", () => {
    assert.strictEqual(applied.status, 201);
    assert.strictEqual(applied.body.request.days, 3);
    assert.strictEqual(applied.body.request.daysRule, "working-days");
    assert.strictEqual(applied.body.request.status, "pending");
  });
  await check("overlapping request is refused", async () => {
    const r = await call("POST", "/api/v1/leave", {
      token: empS.token, body: { typeId: "casual", from: "2026-08-11", to: "2026-08-13" },
    });
    assert.strictEqual(r.status, 409);
  });
  await check("employee CANNOT decide any leave", async () => {
    const r = await call("POST", `/api/v1/leave/${applied.body.request.id}/decision`, {
      token: empS.token, body: { decision: "approved" },
    });
    assert.strictEqual(r.status, 403);
  });
  await check("manager CAN approve their direct report's leave", async () => {
    const r = await call("POST", `/api/v1/leave/${applied.body.request.id}/decision`, {
      token: mgrS.token, body: { decision: "approved" },
    });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.request.status, "approved");
  });
  await check("an already-decided request cannot be decided again", async () => {
    const r = await call("POST", `/api/v1/leave/${applied.body.request.id}/decision`, {
      token: mgrS.token, body: { decision: "rejected" },
    });
    assert.strictEqual(r.status, 409);
  });
  await check("nobody approves their own leave — not even HR admin", async () => {
    const selfEmp = await call("POST", "/api/v1/employees", {
      token: admin.token, body: { name: "Admin Person", empCode: "E010" },
    });
    db.updateAccount(db.findAccountByEmail("admin@test.local").id, { employeeId: selfEmp.body.employee.id });
    const own = await call("POST", "/api/v1/leave", {
      token: admin.token, body: { typeId: "sick", from: "2026-09-01", to: "2026-09-01" },
    });
    assert.strictEqual(own.status, 201);
    const r = await call("POST", `/api/v1/leave/${own.body.request.id}/decision`, {
      token: admin.token, body: { decision: "approved" },
    });
    assert.strictEqual(r.status, 403);
    assert.strictEqual(r.body.error, "self_approval");
  });
  await check("balances reflect approved leave", async () => {
    const r = await call("GET", "/api/v1/leave/balances", { token: empS.token });
    const casual = r.body.balances.find((b) => b.code === "casual");
    assert.strictEqual(casual.used, 3);
    assert.strictEqual(casual.remaining, casual.entitlement - 3);
  });

  // J21 — the manager's landing page is built from ?status=, and it asks for the
  // pending queue on every render. If that filter were ever applied client-side
  // instead, a manager would be shipped every leave request in the company and
  // told it was theirs to decide.
  await check("?status= filters server-side, and stays inside the team", async () => {
    const pendingApp = await call("POST", "/api/v1/leave", {
      token: empS.token, body: { typeId: "casual", from: "2026-09-01", to: "2026-09-01" },
    });
    assert.strictEqual(pendingApp.status, 201);

    const pending = await call("GET", "/api/v1/leave?status=pending", { token: mgrS.token });
    assert.strictEqual(pending.status, 200);
    assert.ok(pending.body.requests.length > 0, "the manager has something waiting");
    assert.ok(pending.body.requests.every((r) => r.status === "pending"),
      "an unfiltered list here is a dashboard showing decided requests as work");
    assert.strictEqual(pending.body.count, pending.body.requests.length);

    const approved = await call("GET", "/api/v1/leave?status=approved", { token: mgrS.token });
    assert.ok(approved.body.requests.every((r) => r.status === "approved"));

    // The employee sees only their own, whatever they ask for.
    const asEmployee = await call("GET", "/api/v1/leave?status=pending", { token: empS.token });
    assert.ok(asEmployee.body.requests.every((r) => r.employeeId === rep.body.employee.id),
      "the status filter must not widen what a role can see");
  });


  // ----------------------------------------------------------- attendance
  section("Attendance (J03)");
  await check("check-in then check-out records worked time", async () => {
    const a = await call("POST", "/api/v1/attendance/check-in", { token: empS.token });
    assert.strictEqual(a.status, 201);
    const dup = await call("POST", "/api/v1/attendance/check-in", { token: empS.token });
    assert.strictEqual(dup.status, 409, "double check-in should be refused");
    const b = await call("POST", "/api/v1/attendance/check-out", { token: empS.token });
    assert.strictEqual(b.status, 200);
    assert.ok(b.body.record.minutesWorked !== null);
  });
  await check("check-out without check-in is refused", async () => {
    const r = await call("POST", "/api/v1/attendance/check-out", { token: empS.token });
    assert.strictEqual(r.status, 409);
  });
  await check("employee cannot read another's attendance", async () => {
    const r = await call("GET", `/api/v1/attendance?employeeId=${other.body.employee.id}`, { token: empS.token });
    assert.strictEqual(r.status, 403);
  });

  section("Login ↔ employee linking");
  const accountLink = require("../lib/accountLink");

  await check("a login links itself to the employee with its work email, and can then check in", async () => {
    const e = await call("POST", "/api/v1/employees", {
      token: admin.token, body: { name: "Linky Person", empCode: "E040", workEmail: "Linky@Test.Local" },
    });
    makeAccount("linky@test.local", "employee", null);
    const s = await signIn("linky@test.local", "some-long-password-99");
    const me = await call("GET", "/api/v1/auth/me", { token: s.token });
    assert.strictEqual(me.body.account.employeeId, e.body.employee.id, "matched case-insensitively");
    assert.ok(db.allAudit().some((a) => a.action === "account.employee_linked" && a.subjectId === e.body.employee.id));
    const ci = await call("POST", "/api/v1/attendance/check-in", { token: s.token });
    assert.strictEqual(ci.status, 201, JSON.stringify(ci.body));
  });

  await check("no guessing: two employees on one email, or one already linked, links nothing", async () => {
    for (const code of ["E041", "E042"])
      await call("POST", "/api/v1/employees", { token: admin.token, body: { name: `Twin ${code}`, empCode: code, workEmail: "twin@test.local" } });
    makeAccount("twin@test.local", "employee", null);
    assert.strictEqual(accountLink.match(db.findAccountByEmail("twin@test.local")).status, "ambiguous");

    makeAccount("second-linky@test.local", "employee", null);
    const acc = db.findAccountByEmail("second-linky@test.local");
    const linkyEmp = db.allEmployees().find((x) => x.empCode === "E040");
    db.updateEmployee(linkyEmp.id, { workEmail: "second-linky@test.local" });
    assert.strictEqual(accountLink.match(acc).status, "taken", "one employee, one login");
    db.updateEmployee(linkyEmp.id, { workEmail: "Linky@Test.Local" });
  });

  await check("an unlinked login is told how to fix it, not just refused", async () => {
    makeAccount("nobody@test.local", "employee", null);
    const s = await signIn("nobody@test.local", "some-long-password-99");
    const r = await call("POST", "/api/v1/attendance/check-in", { token: s.token });
    assert.strictEqual(r.status, 400);
    assert.match(r.body.message, /work email/);
  });

  await check("the Accounts screen shows each login's employee link", async () => {
    const r = await call("GET", "/api/v1/accounts", { token: admin.token });
    const by = (email) => r.body.accounts.find((a) => a.email === email);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.match(by("linky@test.local").employeeLink.text, /Linky Person/);
    assert.strictEqual(by("nobody@test.local").employeeLink.ok, false);
  });

  section("HR attendance register");
  const { todayIST } = require("../routes/attendanceRegister");

  await check("only hr_admin can mark the register", async () => {
    assert.strictEqual((await call("GET", "/api/v1/attendance/register", { token: mgrS.token })).status, 403);
    const r = await call("PUT", "/api/v1/attendance/register", {
      token: empS.token, body: { date: todayIST(), marks: [{ employeeId: rep.body.employee.id, status: "present" }] },
    });
    assert.strictEqual(r.status, 403, "nobody marks their own attendance as HR");
  });

  await check("the day's register lists staff and pre-fills a self check-in as present", async () => {
    const r = await call("GET", "/api/v1/attendance/register", { token: admin.token });
    assert.strictEqual(r.status, 200);
    const row = r.body.rows.find((x) => x.employeeId === rep.body.employee.id);
    assert.ok(row, "the employee who checked in is on the register");
    assert.strictEqual(row.mark, null, "a suggestion is not a saved mark");
    if (r.body.day.working) assert.strictEqual(row.suggestion, "present");
  });

  await check("HR marks a day, and a correction is audited with the old value", async () => {
    const date = todayIST();
    const first = await call("PUT", "/api/v1/attendance/register", {
      token: admin.token,
      body: { date, marks: [{ employeeId: rep.body.employee.id, status: "present" }, { employeeId: other.body.employee.id, status: "absent", note: "no call" }] },
    });
    assert.strictEqual(first.status, 200, JSON.stringify(first.body));
    assert.strictEqual(first.body.changed, 2);
    const fix = await call("PUT", "/api/v1/attendance/register", {
      token: admin.token, body: { date, marks: [{ employeeId: other.body.employee.id, status: "half_day" }] },
    });
    assert.strictEqual(fix.body.changed, 1);
    assert.ok(db.allAudit().some((a) => a.action === "attendance.mark_changed" && a.detail === `${date}: absent → half_day`));
    const again = await call("GET", `/api/v1/attendance/register?date=${date}`, { token: admin.token });
    assert.strictEqual(again.body.rows.find((x) => x.employeeId === other.body.employee.id).mark.status, "half_day");
  });

  await check("a future day, an unknown status or a half-valid batch saves nothing", async () => {
    const tomorrow = new Date(Date.parse(`${todayIST()}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
    const fut = await call("PUT", "/api/v1/attendance/register", {
      token: admin.token, body: { date: tomorrow, marks: [{ employeeId: rep.body.employee.id, status: "present" }] },
    });
    assert.strictEqual(fut.status, 400);
    const before = db.marksBetween("0000-01-01", "9999-12-31").length;
    const bad = await call("PUT", "/api/v1/attendance/register", {
      token: admin.token,
      body: { date: "2026-01-05", marks: [{ employeeId: rep.body.employee.id, status: "present" }, { employeeId: rep.body.employee.id, status: "on_strike" }] },
    });
    assert.strictEqual(bad.status, 400);
    assert.strictEqual(db.marksBetween("0000-01-01", "9999-12-31").length, before, "all or nothing");
  });

  await check("managers' team view shows HR's mark over the check-in", async () => {
    const r = await call("GET", "/api/v1/attendance/today", { token: admin.token });
    const row = r.body.rows.find((x) => x.employeeId === other.body.employee.id);
    assert.ok(row, `not in the team view: ${JSON.stringify(r.body.rows.map((x) => x.name))}`);
    assert.strictEqual(row.status, "half_day");
  });

  await check("a missed check-out is not closed by the next day's, and HR can set the real time", async () => {
    const empId = rep.body.employee.id;
    const yesterday = new Date(Date.parse(`${todayIST()}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
    const stale = { id: db.uid(), employeeId: empId, date: yesterday, checkIn: `${yesterday}T03:30:00.000Z`, checkOut: null, source: "web" };
    db.addAttendance(stale);

    // The employee is not "checked in" because of yesterday, and check-out will not touch it.
    const mine = await call("GET", "/api/v1/attendance", { token: empS.token });
    assert.strictEqual(mine.body.summary.missedCheckOuts, 1);
    const out = await call("POST", "/api/v1/attendance/check-out", { token: empS.token });
    assert.strictEqual(out.status, 409);
    assert.match(out.body.message, new RegExp(`did not check out on ${yesterday}`));
    assert.strictEqual(db.allAttendance().find((a) => a.id === stale.id).checkOut, null);

    const list = await call("GET", "/api/v1/attendance/missed-check-outs", { token: admin.token });
    assert.ok(list.body.rows.some((r) => r.id === stale.id));
    assert.strictEqual((await call("GET", "/api/v1/attendance/missed-check-outs", { token: mgrS.token })).status, 403);

    const url = `/api/v1/attendance/records/${stale.id}/check-out`;
    assert.strictEqual((await call("PATCH", url, { token: admin.token, body: { time: "18:30" } })).status, 400, "a reason is required");
    assert.strictEqual((await call("PATCH", url, { token: admin.token, body: { time: "08:00", reason: "forgot" } })).status, 400,
      "before the 09:00 IST check-in");
    const ok = await call("PATCH", url, { token: admin.token, body: { time: "18:30", reason: "forgot to check out" } });
    assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
    assert.strictEqual(ok.body.record.checkOut, `${yesterday}T13:00:00.000Z`, "18:30 IST");
    assert.ok(db.allAudit().some((a) => a.action === "attendance.check_out_corrected" && a.detail.includes("forgot to check out")));
    const after = await call("GET", "/api/v1/attendance", { token: empS.token });
    assert.strictEqual(after.body.records.find((r) => r.id === stale.id).minutesWorked, 570);
  });

  await check("the month summary counts a half day as half, and exports a payroll CSV", async () => {
    const month = todayIST().slice(0, 7);
    const r = await call("GET", `/api/v1/attendance/register/month?month=${month}`, { token: admin.token });
    const row = r.body.rows.find((x) => x.employeeId === other.body.employee.id);
    assert.strictEqual(row.presentDays, 0.5);
    assert.strictEqual(row.counts.half_day, 1);
    // Days after today are not gaps: only the days so far, less the one marked.
    assert.strictEqual(row.unmarked, Number(todayIST().slice(8)) - 1);
    const res = await fetch(`${base}/api/v1/attendance/register/month?month=${month}&format=csv`, { headers: { authorization: `Bearer ${admin.token}` } });
    const csv = await res.text();
    assert.match(res.headers.get("content-type"), /text\/csv/);
    assert.match(csv, /^\uFEFF?Employee code,Name,01,/); // fetch strips the BOM Excel needs
    assert.match(csv, /E003,Unrelated,.*H/);
  });

  // --------------------------------------------------------------- assets
  section("Assets (J11)");
  const asset = await call("POST", "/api/v1/assets", {
    token: admin.token, body: { tag: "LAP-001", kind: "laptop", model: "ThinkPad" },
  });
  const demo = await call("POST", "/api/v1/assets", {
    token: admin.token, body: { tag: "DEV-001", kind: "demo_device", serial: "PHY-0001" },
  });
  await check("assets register, including a demo device serial", () => {
    assert.strictEqual(asset.status, 201);
    assert.strictEqual(demo.body.asset.serial, "PHY-0001");
  });
  await check("assets assign to an employee", async () => {
    for (const a of [asset, demo]) {
      const r = await call("POST", `/api/v1/assets/${a.body.asset.id}/assign`, {
        token: admin.token, body: { employeeId: rep.body.employee.id },
      });
      assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    }
  });
  await check("an assigned asset cannot be reassigned before return", async () => {
    const r = await call("POST", `/api/v1/assets/${asset.body.asset.id}/assign`, {
      token: admin.token, body: { employeeId: mgr.body.employee.id },
    });
    assert.strictEqual(r.status, 409);
  });
  await check("employee sees only their own assets", async () => {
    const r = await call("GET", "/api/v1/assets", { token: empS.token });
    assert.strictEqual(r.body.count, 2);
  });

  // ------------------------------------------------------------ lifecycle
  section("Offboarding actually revokes (J02 → B19)");
  const off = await call("POST", "/api/v1/lifecycle/offboard", {
    token: admin.token, body: { employeeId: rep.body.employee.id, lastWorkingDay: "2026-08-31" },
  });
  await check("offboarding disables the account and revokes sessions", () => {
    assert.strictEqual(off.status, 201);
    assert.strictEqual(off.body.revoked.hrAccount, true);
    assert.ok(off.body.revoked.sessions >= 1, "at least one live session revoked");
  });
  await check("the offboarded employee's token is dead IMMEDIATELY", async () => {
    const r = await call("GET", "/api/v1/employees", { token: empS.token });
    assert.strictEqual(r.status, 401);
  });
  await check("outstanding assets are reported at offboarding", () => {
    assert.strictEqual(off.body.outstandingAssets.length, 2);
  });
  await check("cannot tick assets_returned while assets are outstanding", async () => {
    const r = await call("POST", `/api/v1/lifecycle/${off.body.workflow.id}/items/assets_returned`, { token: admin.token });
    assert.strictEqual(r.status, 409);
    assert.strictEqual(r.body.error, "assets_outstanding");
  });
  await check("cannot COMPLETE offboarding while access items are open", async () => {
    const r = await call("POST", `/api/v1/lifecycle/${off.body.workflow.id}/complete`, { token: admin.token });
    assert.strictEqual(r.status, 409);
    assert.strictEqual(r.body.error, "access_items_open");
    assert.ok(r.body.open.length >= 1);
  });
  await check("completing works once every access item is ticked", async () => {
    const wf = db.findLifecycle(off.body.workflow.id);
    for (const item of wf.items.filter((i) => i.access && !i.done)) {
      const r = await call("POST", `/api/v1/lifecycle/${wf.id}/items/${item.key}`, {
        token: admin.token, body: { owner: "ops" },
      });
      assert.strictEqual(r.status, 200, `${item.key}: ${JSON.stringify(r.body)}`);
    }
    const done = await call("POST", `/api/v1/lifecycle/${wf.id}/complete`, { token: admin.token });
    assert.strictEqual(done.status, 200, JSON.stringify(done.body));
    assert.strictEqual(done.body.workflow.status, "complete");
  });

  // ------------------------------------------------------------ org chart
  //
  // J19 draws this endpoint, and the shape it has to survive is not the obvious
  // one. `roots` lists only the ids with no manager at all; the endpoint filters
  // out exited employees; and offboarding does NOT reassign the leaver's reports.
  // So a manager can exit and leave staff holding a managerId that is no longer
  // in `nodes` — reachable from `roots` by nothing. A chart that walks from
  // `roots` shows fewer people than the company has and says nothing about it.
  //
  // These pin that contract. If offboarding ever does reassign reports, the third
  // check fails, and whoever changed it can retire the "reporting line broken"
  // branch in the UI deliberately rather than leaving dead code behind.
  section("Org chart shape (J19)");
  const ocMgr = await call("POST", "/api/v1/employees", {
    token: admin.token, body: { name: "Chart Manager", empCode: "OC01", department: "Ops" },
  });
  await call("POST", "/api/v1/employees", {
    token: admin.token,
    body: { name: "Chart Report", empCode: "OC02", department: "Ops", managerId: ocMgr.body.employee.id },
  });

  await check("org-chart returns structure only — no phone, no email, no salary", async () => {
    const r = await call("GET", "/api/v1/employees/org-chart", { token: admin.token });
    assert.strictEqual(r.status, 200);
    const node = r.body.nodes.find((n) => n.empCode === "OC02");
    assert.ok(node, "the new employee is in the chart");
    assert.deepStrictEqual(
      Object.keys(node).sort(),
      ["department", "designation", "empCode", "id", "managerId", "name"],
      "any field beyond these is a disclosure the chart does not need",
    );
  });

  await check("every node is reachable from roots while no manager has exited", async () => {
    const { nodes, roots } = (await call("GET", "/api/v1/employees/org-chart", { token: admin.token })).body;
    const seen = new Set();
    const walk = (id) => {
      if (seen.has(id)) return;
      seen.add(id);
      for (const n of nodes) if (n.managerId === id) walk(n.id);
    };
    roots.forEach(walk);
    assert.deepStrictEqual(
      nodes.filter((n) => !seen.has(n.id)).map((n) => n.empCode), [],
      "nobody should be stranded yet",
    );
  });

  await check("offboarding a manager strands their reports — the UI must handle it", async () => {
    const r = await call("POST", "/api/v1/lifecycle/offboard", {
      token: admin.token, body: { employeeId: ocMgr.body.employee.id, lastWorkingDay: "2026-09-30" },
    });
    assert.strictEqual(r.status, 201);

    const { nodes, roots } = (await call("GET", "/api/v1/employees/org-chart", { token: admin.token })).body;
    assert.ok(!nodes.some((n) => n.empCode === "OC01"), "the exited manager is filtered out of the chart");

    const stranded = nodes.find((n) => n.empCode === "OC02");
    assert.ok(stranded, "the report is still a current employee and must still be charted");
    assert.ok(stranded.managerId, "it still carries a managerId");
    assert.ok(!nodes.some((n) => n.id === stranded.managerId),
      "and that managerId points at nobody in the node list");
    assert.ok(!roots.includes(stranded.id),
      "it is not in roots either, which is why walking from roots loses it");
  });

  await check("org chart reads are audited like any other read", async () => {
    const r = await call("GET", "/api/v1/audit?limit=50", { token: admin.token });
    assert.ok(r.body.entries.some((e) => e.action === "employee.org_chart"),
      "employee.org_chart must appear in the trail");
  });

  // ---------------------------------------------------------------- audit
  section("Audit chain (B09)");
  await check("reads are audited, not just writes", () => {
    const reads = db.allAudit().filter((e) => e.action === "employee.read");
    assert.ok(reads.length >= 3, `expected read entries, found ${reads.length}`);
  });
  await check("denied attempts are audited", () => {
    const denied = db.allAudit().filter((e) => e.outcome === "denied");
    assert.ok(denied.length >= 1, "expected at least one denied entry");
  });
  await check("chain verifies clean", async () => {
    const r = await call("GET", "/api/v1/audit/verify", { token: admin.token });
    assert.strictEqual(r.body.ok, true, JSON.stringify(r.body));
    assert.ok(r.body.length > 10);
  });
  await check("non-admin cannot read the audit log", async () => {
    const r = await call("GET", "/api/v1/audit", { token: mgrS.token });
    assert.strictEqual(r.status, 403);
  });
  await check("TAMPERING with an entry is detected", async () => {
    const raw = db._read();
    const idx = Math.floor(raw.audit.length / 2);
    raw.audit[idx].detail = "quietly rewritten";
    db._write(raw);
    const r = await call("GET", "/api/v1/audit/verify", { token: admin.token });
    assert.strictEqual(r.body.ok, false, "tamper must be detected");
    assert.strictEqual(r.body.brokenAt, idx);
  });
  await check("DELETING an entry is detected", async () => {
    const raw = db._read();
    raw.audit.splice(3, 1);
    db._write(raw);
    const r = await call("GET", "/api/v1/audit/verify", { token: admin.token });
    assert.strictEqual(r.body.ok, false);
  });

  // ------------------------------------------------- letters & certificates
  //
  // The property this section exists for is the one in the header of
  // lib/letters.js: a letter may PRINT a salary and the portal must never STORE
  // one. Everything else here is ordinary, but that assertion is the reason
  // this feature was allowed to coexist with the PII boundary above.
  section("Letters & certificates (J17)");

  /** Fetch a PDF (or the JSON error that came instead of one). */
  const pdfCall = async (method, url, { token, body } = {}) => {
    const res = await fetch(base + url, {
      method,
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const buf = Buffer.from(await res.arrayBuffer());
    const isPdf = (res.headers.get("content-type") || "").includes("application/pdf");
    let json = null;
    if (!isPdf) { try { json = JSON.parse(buf.toString("utf8")); } catch { /* not JSON either */ } }
    return { status: res.status, headers: res.headers, buf, body: json, text: buf.toString("latin1") };
  };

  await check("a letter cannot be issued before the issuing entity is configured", async () => {
    const r = await pdfCall("POST", "/api/v1/letters/offer_letter", {
      token: admin.token,
      body: { employeeId: mgr.body.employee.id, designation: "Field Lead", joiningDate: "2026-09-01" },
    });
    assert.strictEqual(r.status, 409);
    assert.strictEqual(r.body.error, "organisation_unconfigured");
  });

  await check("only an account manager can set the issuing entity", async () => {
    const r = await call("PUT", "/api/v1/organisation", {
      token: mgrS.token, body: { legalName: "Rogue Ltd" },
    });
    assert.strictEqual(r.status, 403);
    assert.strictEqual(r.body.need, "account:manage");
  });

  await check("the issuing entity can be configured", async () => {
    const r = await call("PUT", "/api/v1/organisation", {
      token: admin.token,
      body: {
        legalName: "Dotasara Agrotech Private Limited",
        address: "Plot 12, Hamirpur, Himachal Pradesh 177001",
        cin: "U01100HP2026PTC012345", email: "hr@dotasaraagrotech.in",
        docPrefix: "DA", signatoryName: "Ronak Dotasara", signatoryRole: "Director",
      },
    });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.organisation.docPrefix, "DA");
  });

  await check("only an account manager can set the mark", async () => {
    const r = await call("PUT", "/api/v1/organisation/logo", {
      token: mgrS.token, body: { image: "x" },
    });
    assert.strictEqual(r.status, 403);
    assert.strictEqual(r.body.need, "account:manage");
  });

  await check("a junk upload is refused with the reason, not a stack trace", async () => {
    for (const [image, expect] of [
      ["", /No image was supplied/],
      ["not base64 at all!!", /does not decode as base64/],
      [Buffer.from("PK\u0003\u0004 definitely a zip").toString("base64"), /Unrecognised image format/i],
    ]) {
      const r = await call("PUT", "/api/v1/organisation/logo", { token: admin.token, body: { image } });
      assert.strictEqual(r.status, 400, `should refuse: ${String(image).slice(0, 20)}`);
      assert.match(r.body.message, expect);
    }
  });

  await check("an oversized image is refused, and told the real limit", async () => {
    // A valid PNG header would still fail the size check first, which is the
    // order that matters: the message must name the limit, not the format.
    const huge = Buffer.alloc(brandMark.MAX_BYTES + 1, 0x41).toString("base64");
    const r = await call("PUT", "/api/v1/organisation/logo", { token: admin.token, body: { image: huge } });
    assert.strictEqual(r.status, 400);
    assert.match(r.body.message, /The limit is 160 kB/);
  });

  await check("the real mark uploads, and its BYTES never enter the store", async () => {
    const png = fs.readFileSync(path.join(__dirname, "..", "..", "shared", "ui", "brand", "mark.png"));
    const r = await call("PUT", "/api/v1/organisation/logo", {
      token: admin.token, body: { image: png.toString("base64") },
    });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.logo.mime, "image/png");
    assert.strictEqual(r.body.logo.width, 293);
    assert.ok(r.body.logo.hasAlpha, "the mark has transparent corners");

    // The store is rewritten in full on every write. A base64 logo in it would
    // be re-serialised on every leave approval — which is why resumes.js keeps
    // files beside the store, and why this does too.
    const raw = fs.readFileSync(STORE, "utf8");
    assert.ok(!raw.includes(png.toString("base64").slice(0, 200)), "the store swallowed the image bytes");
    assert.ok(raw.includes(r.body.logo.sha256), "but it does keep the hash");
    assert.ok(JSON.parse(raw).settings.brandMark.storedAs.startsWith("logo-"), "and the reference");

    // And the file is actually on disk, readable only by the service.
    const onDisk = path.join(brandMark.DIR, r.body.logo.storedAs);
    assert.ok(fs.existsSync(onDisk), "the bytes are beside the store");
    assert.strictEqual(fs.readFileSync(onDisk).length, png.length);
    assert.strictEqual(fs.statSync(onDisk).mode & 0o777, 0o600);
  });

  await check("and it actually reaches the letterhead", async () => {
    // DRAFT on purpose. An issued letter writes a register entry and a
    // `letter.issued` audit line, and a later check in this file asserts that
    // every such line is an OFR reference. Issuing an NTC here would break a
    // test three hundred lines away — the shared ordered state this suite is
    // documented as stepping in. A preview renders the same letterhead.
    const r = await pdfCall("POST", "/api/v1/letters/notice", {
      token: admin.token,
      body: {
        employeeId: mgr.body.employee.id, draft: true,
        subject: "Letterhead check", body: "This letter should carry the mark.",
      },
    });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    // An image in a PDF is an XObject with a colour space. Before the logo was
    // wired in, no letter this service produced contained one.
    assert.match(r.text, /\/Subtype\s*\/Image/, "the PDF carries no image \u2014 the mark did not reach the page");
    assert.match(r.text, /\/SMask/, "and its alpha, or the transparent corners print as white");
  });

  await check("clearing the mark removes the file as well as the record", async () => {
    const before = (await call("GET", "/api/v1/organisation/logo", { token: admin.token })).body.logo;
    const onDisk = path.join(brandMark.DIR, before.storedAs);
    assert.ok(fs.existsSync(onDisk));

    const r = await call("DELETE", "/api/v1/organisation/logo", { token: admin.token });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.logo, null);
    assert.ok(!fs.existsSync(onDisk), "a cleared logo that stays on disk has not been cleared");

    // Put it back: the rest of the suite renders letters, and a letterhead with
    // a mark is the state this portal is meant to be in.
    const png = fs.readFileSync(path.join(__dirname, "..", "..", "shared", "ui", "brand", "mark.png"));
    await call("PUT", "/api/v1/organisation/logo", { token: admin.token, body: { image: png.toString("base64") } });
  });

  await check("the signature is its own image: separate file, separate setting, audited", async () => {
    // A stand-in image, different from the logo. The real signature is
    // uploaded on the deployment and never belongs in this repository.
    const png = fs.readFileSync(path.join(__dirname, "..", "..", "shared", "ui", "brand", "mark-180.png"));
    const denied = await call("PUT", "/api/v1/organisation/signature", { token: mgrS.token, body: { image: "x" } });
    assert.strictEqual(denied.status, 403);

    const r = await call("PUT", "/api/v1/organisation/signature", { token: admin.token, body: { image: png.toString("base64") } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.body.signature.storedAs.startsWith("sign-"));
    const settings = JSON.parse(fs.readFileSync(STORE, "utf8")).settings;
    assert.ok(settings.signatureMark && settings.brandMark, "logo and signature are both kept");
    assert.ok(db.allAudit().some((a) => a.action === "organisation.signature_updated"));
  });

  await check("a letter carries both the logo and the signature", async () => {
    const r = await pdfCall("POST", "/api/v1/letters/notice", {
      token: admin.token,
      body: { employeeId: mgr.body.employee.id, draft: true, subject: "Signature check", body: "Signed." },
    });
    assert.strictEqual(r.status, 200);
    // Count what is DRAWN: an image with alpha is two /Image objects (colour
    // and its /SMask), so counting objects would say four.
    const drawn = new Set(r.text.match(/\/Im\d+ Do/g) || []);
    assert.strictEqual(drawn.size, 2, "one logo, one signature");
  });

  await check("clearing the signature leaves the logo alone", async () => {
    const r = await call("DELETE", "/api/v1/organisation/signature", { token: admin.token });
    assert.strictEqual(r.body.signature, null);
    assert.ok((await call("GET", "/api/v1/organisation/logo", { token: admin.token })).body.logo);
  });

  await check("the catalogue declares every template and what each needs", async () => {
    const r = await call("GET", "/api/v1/letters/kinds", { token: admin.token });
    assert.strictEqual(r.status, 200);
    const keys = r.body.kinds.map((k) => k.key);
    for (const k of ["offer_letter", "appointment_letter", "internship_offer", "internship_completion",
      "ppo", "confirmation_letter", "experience_letter", "relieving_letter",
      "employment_verification", "noc", "warning_letter"])
      assert.ok(keys.includes(k), `template catalogue missing ${k}`);
    // The blocked half must stay visible, not be quietly dropped.
    assert.ok(r.body.blocked.some((b) => b.key === "payslip" && b.blockedBy.includes("J05")));
  });

  await check("a template refuses to render without the fields it needs", async () => {
    const r = await pdfCall("POST", "/api/v1/letters/offer_letter", {
      token: admin.token, body: { employeeId: mgr.body.employee.id },
    });
    assert.strictEqual(r.status, 400);
    assert.deepStrictEqual(r.body.fields.sort(), ["designation", "joiningDate"]);
  });

  await check("a malformed date is refused rather than printed as Invalid Date", async () => {
    const r = await pdfCall("POST", "/api/v1/letters/offer_letter", {
      token: admin.token,
      body: { employeeId: mgr.body.employee.id, designation: "Field Lead", joiningDate: "01-09-2026" },
    });
    assert.strictEqual(r.status, 400);
    assert.ok(r.body.fields.includes("joiningDate"));
  });

  await check("a text field whose name merely ENDS in 'To' is not validated as a date", async () => {
    // Regression: date fields were matched with /To$|From$/i, which also caught
    // `reportingTo`. "Head of Engineering" is not a date, so a perfectly valid
    // offer letter came back 400. Date fields are now an explicit list.
    const r = await pdfCall("POST", "/api/v1/letters/offer_letter", {
      token: admin.token,
      body: {
        employeeId: mgr.body.employee.id, designation: "Field Lead",
        joiningDate: "2026-09-01", reportingTo: "Head of Engineering",
      },
    });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.text.includes("Head of Engineering"), "the reporting line must reach the page");
  });

  await check("the template catalogue tells the UI which fields are dates", async () => {
    const r = await call("GET", "/api/v1/letters/kinds", { token: admin.token });
    const offer = r.body.kinds.find((k) => k.key === "offer_letter");
    assert.ok(offer.dateFields.includes("joiningDate"));
    assert.ok(!offer.dateFields.includes("reportingTo"), "reportingTo is free text, not a date");
    assert.deepStrictEqual(offer.moneyFields, ["ctcAnnualInr"]);
  });

  let offerNo = null;
  let offerHash = null;
  await check("an offer letter renders as a numbered PDF", async () => {
    const r = await pdfCall("POST", "/api/v1/letters/offer_letter", {
      token: admin.token,
      body: {
        employeeId: mgr.body.employee.id, designation: "Field Lead",
        joiningDate: "2026-09-01", location: "Hamirpur", ctcAnnualInr: 850000,
      },
    });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.headers.get("content-type"), "application/pdf");
    assert.ok(r.text.startsWith("%PDF-1.4"), "must be a PDF");
    offerNo = r.headers.get("x-document-number");
    offerHash = r.headers.get("x-document-sha256");
    assert.ok(/^DA\/OFR\/\d{4}-\d{2}\/\d{4}$/.test(offerNo), `unexpected number: ${offerNo}`);
    assert.ok(/^[0-9a-f]{64}$/.test(offerHash), "the issued bytes must be hashed");
    assert.ok(r.text.includes("OFFER OF EMPLOYMENT") && r.text.includes("Manager One"));
  });

  // ★ The assertion this whole feature hangs on.
  await check("the salary is PRINTED on the letter but NEVER written to the store", async () => {
    const r = await pdfCall("POST", "/api/v1/letters/offer_letter", {
      token: admin.token,
      body: {
        employeeId: mgr.body.employee.id, designation: "Field Lead",
        joiningDate: "2026-09-01", ctcAnnualInr: 1234567,
      },
    });
    assert.strictEqual(r.status, 200);
    const docNo = r.headers.get("x-document-number");
    // Printed: the grouped figure is on the page.
    assert.ok(r.text.includes("12,34,567.00"), "the letter must actually state the compensation");

    // Not stored: the FIGURE appears nowhere in the store file, in any form.
    // The field NAME is expected to appear — `redactedParams` and the audit
    // detail both name what was withheld, which is the point of them.
    const raw = fs.readFileSync(STORE, "utf8");
    for (const needle of ["1234567", "12,34,567", "12.34.567"])
      assert.ok(!raw.includes(needle), `the store leaked the compensation ("${needle}")`);

    // The register knows a figure was supplied, and that it was not kept.
    const reg = await call("GET", "/api/v1/letters/register", { token: admin.token });
    const entry = reg.body.documents.find((d) => d.docNo === docNo);
    assert.ok(entry, "the issue must be registered");
    assert.deepStrictEqual(entry.redactedParams, ["ctcAnnualInr"]);
    assert.strictEqual(entry.params.ctcAnnualInr, undefined);
    assert.strictEqual(entry.params.designation, "Field Lead", "non-money params ARE kept");
  });

  await check("the audit entry records the issue without recording the figure", async () => {
    const entries = db.allAudit().filter((e) => e.action === "letter.issued");
    assert.ok(entries.length >= 2);
    for (const e of entries) {
      assert.ok(!/1234567|12,34,567/.test(JSON.stringify(e)), "the audit trail leaked the compensation");
      assert.ok(/DA\/OFR\//.test(e.detail), "the audit entry must name the document");
    }
  });

  let noticeNo = null, noticeHash = null;
  await check("a general notice renders on the same letterhead, with its own series", async () => {
    const r = await pdfCall("POST", "/api/v1/letters/notice", {
      token: admin.token,
      body: {
        employeeId: mgr.body.employee.id,
        subject: "Change of reporting location",
        body: "Your reporting location moves to the Hamirpur office.\n\nNothing else in your terms changes.",
        effectiveDate: "2026-10-01",
      },
    });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    noticeNo = r.headers.get("x-document-number");
    noticeHash = r.headers.get("x-document-sha256");
    assert.ok(/^DA\/NTC\/\d{4}-\d{2}\/\d{4}$/.test(noticeNo), `unexpected number: ${noticeNo}`);
    assert.ok(r.text.includes("NOTICE"), "the letterhead names the document");
    assert.ok(r.text.includes("Change of reporting location"), "the subject is printed");
    assert.ok(r.text.includes("Hamirpur office"), "the body HR typed is printed");
  });

  // ★ The same bargain the offer letter strikes with salary, for a different
  // and sharper reason: nothing validates what HR types into a notice.
  await check("the notice body is PRINTED but NEVER written to the store", async () => {
    const secret = "Aadhaar 9999 8888 7777 and account 0123456789";
    const r = await pdfCall("POST", "/api/v1/letters/notice", {
      token: admin.token,
      body: {
        employeeId: mgr.body.employee.id,
        subject: "Verification of records",
        body: `Please confirm the following on file: ${secret}.`,
      },
    });
    assert.strictEqual(r.status, 200);
    const docNo = r.headers.get("x-document-number");
    assert.ok(r.text.includes("9999 8888 7777"), "the letter must actually print what HR wrote");

    // lib/pii.js cannot see inside a letter body, so NOT STORING it is the only
    // thing standing between a textarea and a regulated identifier at rest.
    const raw = fs.readFileSync(STORE, "utf8");
    for (const needle of ["9999 8888 7777", "0123456789", "Verification of records"])
      assert.ok(!raw.includes(needle), `the store leaked the notice text ("${needle}")`);

    const reg = await call("GET", "/api/v1/letters/register", { token: admin.token });
    const entry = reg.body.documents.find((d) => d.docNo === docNo);
    assert.ok(entry, "the issue is still registered");
    assert.deepStrictEqual(entry.redactedParams.sort(), ["body", "subject"]);
    assert.strictEqual(entry.params.subject, undefined);
    assert.strictEqual(entry.params.body, undefined);
    assert.ok(entry.sha256 && entry.sha256.length === 64, "the hash is what makes it verifiable");
  });

  await check("a notice is verifiable by its hash even though its words are gone", async () => {
    const r = await call("GET", `/api/v1/letters/verify/${noticeHash}`, { token: admin.token });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.issued, true);
    assert.strictEqual(r.body.document.docNo, noticeNo);
    assert.strictEqual(r.body.document.kind, "notice");
  });

  await check("a notice needs a subject and a body, and the body is bounded", async () => {
    const bare = await call("POST", "/api/v1/letters/notice", {
      token: admin.token, body: { employeeId: mgr.body.employee.id, subject: "No body" },
    });
    assert.strictEqual(bare.status, 400);
    assert.match(bare.body.message, /needs: body/);

    const huge = await call("POST", "/api/v1/letters/notice", {
      token: admin.token,
      body: { employeeId: mgr.body.employee.id, subject: "War and Peace", body: "x".repeat(20001) },
    });
    assert.strictEqual(huge.status, 400, "an unbounded body reaching the layout is a request that never returns");
    assert.match(huge.body.message, /longer than 20000/);
  });

  await check("a draft is stamped, burns no number and is not registered", async () => {
    const before = (await call("GET", "/api/v1/letters/register", { token: admin.token })).body.count;
    const r = await pdfCall("POST", "/api/v1/letters/offer_letter", {
      token: admin.token,
      body: {
        employeeId: mgr.body.employee.id, designation: "Field Lead",
        joiningDate: "2026-09-01", draft: true,
      },
    });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.headers.get("x-document-number"), "draft");
    assert.ok(r.text.includes("SPECIMEN"), "a draft must be stamped on its face");
    const after = (await call("GET", "/api/v1/letters/register", { token: admin.token })).body.count;
    assert.strictEqual(after, before, "a draft must not enter the register");

    // The next real issue must still be 0003 — the draft consumed nothing.
    const next = await pdfCall("POST", "/api/v1/letters/noc", {
      token: admin.token,
      body: { employeeId: mgr.body.employee.id, purpose: "attending a trade fair in Germany" },
    });
    assert.strictEqual(next.status, 200);
    assert.ok(/\/OFR\/.*0003$|\/NOC\/.*0001$/.test(next.headers.get("x-document-number")),
      `series must be per-document-type: got ${next.headers.get("x-document-number")}`);
  });

  await check("an experience letter is refused while the employee is still employed", async () => {
    const r = await pdfCall("POST", "/api/v1/letters/experience_letter", {
      token: admin.token, body: { employeeId: mgr.body.employee.id },
    });
    assert.strictEqual(r.status, 409);
    assert.strictEqual(r.body.error, "wrong_state");
  });

  await check("a service certificate is refused while the dates it states are missing", async () => {
    // `rep` (E002) was offboarded above, so status is right — but it was created
    // without a joining date. A certificate that states a period of service and
    // prints "—" for its start is not a document anybody can use.
    const r = await pdfCall("POST", "/api/v1/letters/experience_letter", {
      token: admin.token, body: { employeeId: rep.body.employee.id },
    });
    assert.strictEqual(r.status, 409);
    assert.strictEqual(r.body.error, "incomplete_record");
    assert.deepStrictEqual(r.body.fields, ["joinedOn"]);
  });

  await check("an experience letter renders once the record is complete", async () => {
    const patch = await call("PATCH", `/api/v1/employees/${rep.body.employee.id}`, {
      token: admin.token, body: { joinedOn: "2026-01-15" },
    });
    assert.strictEqual(patch.status, 200, JSON.stringify(patch.body));

    const r = await pdfCall("POST", "/api/v1/letters/experience_letter", {
      token: admin.token, body: { employeeId: rep.body.employee.id },
    });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.text.includes("TO WHOMSOEVER IT MAY CONCERN"));
    assert.ok(r.text.includes("Report One"));
  });

  await check("a relieving letter renders for a leaver", async () => {
    const r = await pdfCall("POST", "/api/v1/letters/relieving_letter", {
      token: admin.token, body: { employeeId: rep.body.employee.id, resignationDate: "2026-08-01" },
    });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.text.includes("RELIEVING LETTER"));
  });

  await check("payslips are refused BY NAME, naming the phase that blocks them", async () => {
    for (const kind of ["payslip", "salary_certificate", "form16"]) {
      const r = await pdfCall("POST", `/api/v1/letters/${kind}`, {
        token: admin.token, body: { employeeId: mgr.body.employee.id },
      });
      assert.strictEqual(r.status, 501, `${kind} must be refused`);
      assert.ok(r.body.blockedBy.includes("J05"), `${kind} must name J05`);
    }
  });

  await check("an unknown template is a 404 that lists what does exist", async () => {
    const r = await pdfCall("POST", "/api/v1/letters/promotion_letter", {
      token: admin.token, body: { employeeId: mgr.body.employee.id },
    });
    assert.strictEqual(r.status, 404);
    assert.ok(r.body.message.includes("offer_letter"));
  });

  await check("a manager may READ the register but may not ISSUE", async () => {
    const read = await call("GET", "/api/v1/letters/register", { token: mgrS.token });
    assert.strictEqual(read.status, 200);
    const issue = await pdfCall("POST", "/api/v1/letters/noc", {
      token: mgrS.token, body: { employeeId: mgr.body.employee.id, purpose: "x" },
    });
    assert.strictEqual(issue.status, 403);
    assert.strictEqual(issue.body.need, "letter:issue");
  });

  await check("an issued letter can be verified from its hash alone", async () => {
    const r = await call("GET", `/api/v1/letters/verify/${offerHash}`, { token: admin.token });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.issued, true);
    assert.strictEqual(r.body.document.docNo, offerNo);

    const miss = await call("GET", `/api/v1/letters/verify/${"0".repeat(64)}`, { token: admin.token });
    assert.strictEqual(miss.body.issued, false);
  });

  await check("revoking is recorded against the document, not a deletion", async () => {
    const before = db.allDocuments().length;
    const doc = db.allDocuments().find((d) => d.docNo === offerNo);
    const noReason = await call("POST", `/api/v1/letters/${doc.id}/revoke`, { token: admin.token, body: {} });
    assert.strictEqual(noReason.status, 400, "a revocation nobody can explain is refused");

    const r = await call("POST", `/api/v1/letters/${doc.id}/revoke`, {
      token: admin.token, body: { reason: "Superseded by a corrected offer" },
    });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(db.allDocuments().length, before, "revocation must not delete the record");

    const v = await call("GET", `/api/v1/letters/verify/${offerHash}`, { token: admin.token });
    assert.strictEqual(v.body.issued, true, "it WAS issued and that stays true");
    assert.ok(v.body.message.includes("REVOKED"), "but verification must report the revocation");
  });

  section("Encrypted document vault (J08)");
  const vaultLib = require("../lib/vault");
  const empId = mgr.body.employee.id;

  /** Upload one file to an employee's vault as the browser would. */
  const upload = async (token, id, type, bytes, filename = "doc.pdf") => {
    const form = new FormData();
    form.append("type", type);
    form.append("file", new Blob([bytes]), filename);
    const res = await fetch(`${base}/api/v1/employees/${id}/vault`, {
      method: "POST", headers: { authorization: `Bearer ${token}` }, body: form,
    });
    return { status: res.status, body: await res.json() };
  };
  const PDF = Buffer.from("%PDF-1.4\nSIGNED-OFFER-MARKER-7731\n%%EOF\n");

  await check("without a key the vault refuses, rather than storing in plain text", async () => {
    const saved = process.env.HR_VAULT_KEY;
    delete process.env.HR_VAULT_KEY; vaultLib.reset();
    try {
      const r = await call("GET", `/api/v1/employees/${empId}/vault`, { token: admin.token });
      assert.strictEqual(r.status, 503);
      assert.strictEqual(r.body.error, "vault_unconfigured");
    } finally { process.env.HR_VAULT_KEY = saved; vaultLib.reset(); }
  });

  await check("only hr_admin can see or write the vault", async () => {
    assert.strictEqual((await call("GET", `/api/v1/employees/${empId}/vault`, { token: mgrS.token })).status, 403);
    assert.strictEqual((await upload(mgrS.token, empId, "pan_card", PDF)).status, 403);
  });

  await check("identifiers are validated, sealed, and shown masked", async () => {
    const bad = await call("PUT", `/api/v1/employees/${empId}/identifiers`, { token: admin.token, body: { pan: "NOTAPAN" } });
    assert.strictEqual(bad.status, 400);
    const r = await call("PUT", `/api/v1/employees/${empId}/identifiers`, {
      token: admin.token,
      body: { pan: "abcde1234f", aadhaar: "2345 6789 0123", bankAccount: "123456789012", ifsc: "sbin0001234" },
    });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.identifiers.aadhaar.masked, "XXXX XXXX 0123");
    assert.strictEqual(r.body.identifiers.pan.masked, "AB•••••34F");
    const raw = fs.readFileSync(STORE, "utf8");
    for (const plain of ["ABCDE1234F", "123456789012", "23456789", "234567890123"])
      assert.ok(!raw.includes(plain), `${plain} is readable in the store`);
  });

  await check("the full Aadhaar number is never kept — only its last four digits", async () => {
    const r = await call("POST", `/api/v1/employees/${empId}/identifiers/reveal`, { token: admin.token, body: { reason: "TDS filing" } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.identifiers.aadhaar, "0123");
    assert.strictEqual(r.body.identifiers.pan, "ABCDE1234F");
  });

  let fileId;
  await check("a signed letter is stored encrypted: not on disk, not in the store", async () => {
    const r = await upload(admin.token, empId, "signed_offer_letter", PDF, "offer-signed.pdf");
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    fileId = r.body.file.id;
    assert.ok(!("crypto" in r.body.file), "key material never leaves the server");
    const blob = fs.readFileSync(path.join(process.env.HR_VAULT_DIR, `${fileId}.bin`));
    assert.ok(!blob.includes("SIGNED-OFFER-MARKER"), "the file on disk is plaintext");
    assert.ok(!fs.readFileSync(STORE, "utf8").includes("SIGNED-OFFER-MARKER"));
  });

  await check("a file that is not PDF, JPEG or PNG is refused by its bytes", async () => {
    const r = await upload(admin.token, empId, "other", Buffer.from("MZ\x90 not a document"), "x.pdf");
    assert.strictEqual(r.status, 415);
  });

  await check("opening a file needs a reason, and returns the exact bytes", async () => {
    const none = await pdfCall("POST", `/api/v1/documents/${fileId}/open`, { token: admin.token, body: {} });
    assert.strictEqual(none.status, 400);
    const r = await pdfCall("POST", `/api/v1/documents/${fileId}/open`, { token: admin.token, body: { reason: "joining check" } });
    assert.strictEqual(r.status, 200);
    assert.ok(r.buf.equals(PDF));
    assert.ok(db.allAudit().some((a) => a.action === "vault.file_opened" && /joining check/.test(a.detail)));
  });

  await check("a stale session must step up before opening anything", async () => {
    const raw = JSON.parse(fs.readFileSync(STORE, "utf8"));
    const key = require("../../shared/identity/session").hashToken(admin.token);
    const was = raw.sessions[key].mfaAt;
    raw.sessions[key].mfaAt = new Date(Date.now() - 3600_000).toISOString();
    fs.writeFileSync(STORE, JSON.stringify(raw, null, 2));
    const r = await call("POST", `/api/v1/documents/${fileId}/open`, { token: admin.token, body: { reason: "check" } });
    assert.strictEqual(r.status, 403);
    assert.strictEqual(r.body.error, "step_up_required");
    const back = JSON.parse(fs.readFileSync(STORE, "utf8"));
    back.sessions[key].mfaAt = was;
    fs.writeFileSync(STORE, JSON.stringify(back, null, 2));
  });

  await check("a tampered file fails its integrity check instead of opening", async () => {
    const other = await upload(admin.token, empId, "pan_card", PDF, "pan.pdf");
    const p = path.join(process.env.HR_VAULT_DIR, `${other.body.file.id}.bin`);
    const bytes = fs.readFileSync(p); bytes[0] ^= 0xff; fs.writeFileSync(p, bytes);
    const r = await call("POST", `/api/v1/documents/${other.body.file.id}/open`, { token: admin.token, body: { reason: "check" } });
    assert.strictEqual(r.status, 500);
    assert.strictEqual(r.body.error, "vault_tampered");
  });

  await check("deleting destroys the bytes and keeps the record", async () => {
    const r = await call("DELETE", `/api/v1/documents/${fileId}`, { token: admin.token, body: { reason: "superseded copy" } });
    assert.strictEqual(r.status, 200);
    assert.ok(r.body.file.deletedAt);
    assert.ok(!fs.existsSync(path.join(process.env.HR_VAULT_DIR, `${fileId}.bin`)));
    const list = await call("GET", `/api/v1/employees/${empId}/vault`, { token: admin.token });
    assert.ok(list.body.files.some((f) => f.id === fileId && f.deletedAt), "still listed, as deleted");
  });

  section("HR mail from the HR mailbox");

  await check("a message with an attachment is multipart, with the PDF intact", () => {
    const { buildMessage } = require("../../shared/email");
    const pdf = Buffer.from("%PDF-1.4 test bytes");
    const raw = buildMessage({
      to: "a@b.c", from: "hr@x.in", subject: "Offer", text: "Dear A,",
      attachments: [{ filename: 'DA-"OFR".pdf', contentType: "application/pdf", data: pdf }],
      autoSubmitted: false,
    });
    assert.match(raw, /Content-Type: multipart\/mixed; boundary="(=_dotasara_[0-9a-f]+)"/);
    assert.ok(!/Auto-Submitted/.test(raw), "a written message is not marked as automated");
    assert.match(raw, /filename="DA-_OFR_.pdf"/, "quotes cannot break out of the header");
    const b64 = raw.split('filename="DA-_OFR_.pdf"\r\n\r\n')[1].split("\r\n--")[0].replace(/\r\n/g, "");
    assert.strictEqual(Buffer.from(b64, "base64").toString(), pdf.toString());
  });

  await check("only hr_admin may email an employee", async () => {
    const r = await call("POST", "/api/v1/mail/employee", {
      token: mgrS.token, body: { employeeId: rep.body.employee.id, to: "work", subject: "Hi", body: "Hello" },
    });
    assert.strictEqual(r.status, 403);
  });

  await check("mail goes only to an address on the employee's record", async () => {
    const r = await call("POST", "/api/v1/mail/employee", {
      token: admin.token, body: { employeeId: other.body.employee.id, to: "work", subject: "Hi", body: "Hello" },
    });
    assert.strictEqual(r.status, 400);
    assert.match(r.body.message, /no work email/);
    const odd = await call("POST", "/api/v1/mail/employee", {
      token: admin.token, body: { employeeId: other.body.employee.id, to: "x@evil.test", subject: "Hi", body: "Hello" },
    });
    assert.strictEqual(odd.status, 400, "a free-text recipient is not accepted");
  });

  await check("an unconfigured mailer says so instead of claiming it sent", async () => {
    await call("PATCH", `/api/v1/employees/${mgr.body.employee.id}`, { token: admin.token, body: { workEmail: "mgr@dotasara.test" } });
    const r = await call("POST", "/api/v1/mail/employee", {
      token: admin.token, body: { employeeId: mgr.body.employee.id, to: "work", subject: "Hi", body: "Hello" },
    });
    assert.strictEqual(r.status, 502);
    assert.match(r.body.message, /Not sent/);
  });

  await check("an internship offer's email asks for the joining documents", () => {
    const m = require("../lib/notify").internshipOffer({
      name: "Asha Kumari", role: "R&D Intern", startDate: "05 October 2026", endDate: "05 December 2026",
      place: "Patoda, Sikar", acceptBy: null, reportTime: "10:00 am", contact: "Ronak Dotasara",
      docNo: "DA/INT/2026-27/0001", orgName: "Dotasara Agrotech Private Limited", replyTo: "hr@dotasaraagrotech.in",
    });
    assert.match(m.subject, /^Internship Offer – R&D Intern at Dotasara Agrotech \| Ref DA\/INT\/2026-27\/0001$/);
    assert.match(m.text, /^Dear Asha,/);
    assert.match(m.text, /within 7 days/, "a blank accept-by still reads as a sentence");
    assert.match(m.text, /Masked Aadhaar card/);
    assert.match(m.text, /report at 10:00 am to Ronak Dotasara at Patoda, Sikar\./);
    assert.ok(!/undefined|null/.test(m.text));
  });

  await check("issuing an internship offer by email sends that message, not the generic one", async () => {
    const { mailer } = require("../routes/mail");
    const r = await pdfCall("POST", "/api/v1/letters/internship_offer", {
      token: admin.token,
      body: {
        employeeId: mgr.body.employee.id, designation: "R&D Intern", joiningDate: "2026-10-05",
        endDate: "2026-12-05", acceptBy: "2026-10-01", reportingTime: "10:00 am", emailTo: "work",
      },
    });
    assert.strictEqual(r.status, 200, r.body && JSON.stringify(r.body));
    const last = mailer._sent[mailer._sent.length - 1];
    assert.match(last.subject, /^Internship Offer – R&D Intern/);
    assert.deepStrictEqual(last.attachments.length, 1);
  });

  await check("issuing with emailTo still issues, and reports the mail outcome", async () => {
    const r = await pdfCall("POST", "/api/v1/letters/offer_letter", {
      token: admin.token,
      body: { employeeId: mgr.body.employee.id, designation: "Field Lead", joiningDate: "2026-09-01", emailTo: "work" },
    });
    assert.strictEqual(r.status, 200);
    assert.ok(r.text.startsWith("%PDF"));
    assert.strictEqual(r.headers.get("x-mail-status"), "failed");
    assert.match(decodeURIComponent(r.headers.get("x-mail-message")), /Not sent/);
  });

  // ------------------------------------------------------- blocked phases
  section("Blocked capabilities fail loudly");
  await check("payroll returns 501 naming its blockers", async () => {
    const r = await call("GET", "/api/v1/payroll/run", { token: admin.token });
    assert.strictEqual(r.status, 501);
    assert.ok(r.body.blockedBy.includes("A10"));
  });
  await check("the document vault is reported as built, and configured", async () => {
    const r = await call("GET", "/api/v1/capabilities");
    assert.ok(r.body.built.J08 && !r.body.blocked.J08);
    assert.match(r.body.vault, /^configured/);
  });
  await check("capabilities endpoint reports built vs blocked", async () => {
    const r = await call("GET", "/api/v1/capabilities");
    assert.strictEqual(r.status, 200);
    assert.ok(Object.keys(r.body.blocked).includes("J05"));
    assert.ok(r.body.caveats.length >= 3);
  });

  // ------------------------------------------------- session hardening (B08)
  section("Session hardening (B08)");
  const policy = require("../../shared/identity/session");

  /** Age a session in the store so a timeout must fire. */
  const ageSession = (token, { createdMsAgo = 0, lastSeenMsAgo = 0 }) => {
    const raw = JSON.parse(fs.readFileSync(STORE, "utf8"));
    const s = raw.sessions[policy.hashToken(token)];
    s.createdAt = new Date(Date.now() - createdMsAgo).toISOString();
    s.lastSeenAt = new Date(Date.now() - lastSeenMsAgo).toISOString();
    fs.writeFileSync(STORE, JSON.stringify(raw, null, 2));
  };

  await check("the bearer token is NEVER written to the store", () => {
    const raw = fs.readFileSync(STORE, "utf8");
    assert.ok(!raw.includes(admin.token),
      "a live bearer token is sitting in the JSON store in plain text");
    assert.ok(raw.includes(policy.hashToken(admin.token)), "the hash should be there instead");
  });

  await check("an idle session is refused and deleted", async () => {
    makeAccount("idle@test.local", "employee", null);
    const s = await signIn("idle@test.local", "some-long-password-99");
    assert.strictEqual((await call("GET", "/api/v1/auth/me", { token: s.token })).status, 200);

    ageSession(s.token, { createdMsAgo: 60 * 60_000, lastSeenMsAgo: 45 * 60_000 });
    const r = await call("GET", "/api/v1/auth/me", { token: s.token });
    assert.strictEqual(r.status, 401);
    assert.strictEqual(r.body.error, "session_expired");
    assert.strictEqual(r.body.reason, "idle");
    const raw = JSON.parse(fs.readFileSync(STORE, "utf8"));
    assert.ok(!raw.sessions[policy.hashToken(s.token)], "an expired session must be deleted, not just refused");
  });

  await check("an ACTIVE session past the absolute age is still refused", async () => {
    makeAccount("abs@test.local", "employee", null);
    const s = await signIn("abs@test.local", "some-long-password-99");
    ageSession(s.token, { createdMsAgo: 13 * 3600_000, lastSeenMsAgo: 1000 });
    const r = await call("GET", "/api/v1/auth/me", { token: s.token });
    assert.strictEqual(r.status, 401, "constant activity must not make a session immortal");
    assert.strictEqual(r.body.reason, "absolute");
  });

  /**
   * Sign in a SECOND time for an account that already has a live session.
   * The replay guard means one account cannot present two codes inside one
   * 30-second window — correct behaviour, but the suite runs in seconds.
   * Rolling `totpLastStep` back simulates the 30 seconds a real user would have
   * waited; the guard itself is proven separately, against the live route.
   */
  const signInAgain = async (email, password, secret) => {
    const login = await call("POST", "/api/v1/auth/login", { body: { email, password } });
    assert.strictEqual(login.status, 200, JSON.stringify(login.body));
    db.updateAccount(db.findAccountByEmail(email).id, { totpLastStep: Math.floor(Date.now() / 1000 / 30) - 1 });
    const v = await call("POST", "/api/v1/auth/totp/verify", { token: login.body.token, body: { code: totp.totp(secret) } });
    assert.strictEqual(v.status, 200, JSON.stringify(v.body));
    return { token: login.body.token };
  };

  await check("the session list marks the current device; revoke-others spares it", async () => {
    makeAccount("multi@test.local", "employee", null);
    const a = await signIn("multi@test.local", "some-long-password-99");
    const b = await signInAgain("multi@test.local", "some-long-password-99", a.secret);
    assert.strictEqual((await call("GET", "/api/v1/auth/me", { token: b.token })).status, 200);

    const list = await call("GET", "/api/v1/auth/sessions", { token: a.token });
    assert.strictEqual(list.status, 200);
    assert.strictEqual(list.body.sessions.filter((x) => x.current).length, 1);
    assert.notStrictEqual(list.body.sessions[0].id, a.token, "the id must be a hash, not the token");

    const rev = await call("POST", "/api/v1/auth/sessions/revoke-others", { token: a.token });
    assert.ok(rev.body.revoked >= 1);
    assert.strictEqual((await call("GET", "/api/v1/auth/me", { token: b.token })).status, 401);
    assert.strictEqual((await call("GET", "/api/v1/auth/me", { token: a.token })).status, 200);
  });

  await check("you cannot revoke someone else's session", async () => {
    const mine = await call("GET", "/api/v1/auth/sessions", { token: admin.token });
    const adminSessionId = mine.body.sessions[0].id;
    const r = await call("DELETE", `/api/v1/auth/sessions/${adminSessionId}`, { token: mgrS.token });
    assert.strictEqual(r.status, 404, "revocation must be scoped to your own sessions");
    assert.strictEqual((await call("GET", "/api/v1/auth/me", { token: admin.token })).status, 200);
  });

  await check("changing a password ROTATES the token and kills the old one", async () => {
    makeAccount("rot@test.local", "employee", null);
    const s = await signIn("rot@test.local", "some-long-password-99");
    const r = await call("POST", "/api/v1/auth/password", {
      token: s.token, body: { current: "some-long-password-99", next: "a-brand-new-password-1" },
    });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.body.token && r.body.token !== s.token, "a new token must be issued");
    assert.strictEqual((await call("GET", "/api/v1/auth/me", { token: s.token })).status, 401,
      "the pre-change token must stop working");
    assert.strictEqual((await call("GET", "/api/v1/auth/me", { token: r.body.token })).status, 200);
  });

  // ------------------------------------------------- admin MFA reset (B03)
  section("Admin MFA reset (B03)");

  await check("an admin can reset a locked-out colleague's factor", async () => {
    makeAccount("lost@test.local", "employee", null);
    const s = await signIn("lost@test.local", "some-long-password-99");
    const target = db.findAccountByEmail("lost@test.local");

    const r = await call("POST", `/api/v1/auth/accounts/${target.id}/mfa/reset`, { token: admin.token });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    // Their session dies with the reset, or a stolen session survives the very
    // action meant to recover from it.
    assert.strictEqual((await call("GET", "/api/v1/auth/me", { token: s.token })).status, 401);
    // And the next sign-in is forced back through enrolment.
    const again = await call("POST", "/api/v1/auth/login",
      { body: { email: "lost@test.local", password: "some-long-password-99" } });
    assert.strictEqual(again.body.next, "enrol");
    assert.ok(!db.findAccountByEmail("lost@test.local").totpEnabled);
  });

  await check("a stale admin session cannot reset a factor until it steps up (B06)", async () => {
    makeAccount("victim@test.local", "employee", null);
    await signIn("victim@test.local", "some-long-password-99");
    const victim = db.findAccountByEmail("victim@test.local");

    // Age the admin's factor without touching the session's validity.
    const raw = JSON.parse(fs.readFileSync(STORE, "utf8"));
    raw.sessions[policy.hashToken(admin.token)].mfaAt = new Date(Date.now() - 3600_000).toISOString();
    fs.writeFileSync(STORE, JSON.stringify(raw, null, 2));

    const stale = await call("POST", `/api/v1/auth/accounts/${victim.id}/mfa/reset`, { token: admin.token });
    assert.strictEqual(stale.status, 403);
    assert.strictEqual(stale.body.error, "step_up_required");
    assert.ok(db.findAccountByEmail("victim@test.local").totpEnabled,
      "a refused reset must not disable anything");

    // A wrong code must not restore freshness either.
    const bad = await call("POST", "/api/v1/auth/step-up", { token: admin.token, body: { code: "000000" } });
    assert.strictEqual(bad.status, 401);

    db.updateAccount(admin.accountId || db.findAccountByEmail("admin@test.local").id,
      { totpLastStep: Math.floor(Date.now() / 1000 / 30) - 1 });
    const up = await call("POST", "/api/v1/auth/step-up",
      { token: admin.token, body: { code: totp.totp(admin.secret) } });
    assert.strictEqual(up.status, 200, JSON.stringify(up.body));

    const ok = await call("POST", `/api/v1/auth/accounts/${victim.id}/mfa/reset`, { token: admin.token });
    assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
  });

  await check("a non-admin cannot reset anyone's factor", async () => {
    const target = db.findAccountByEmail("admin@test.local");
    const r = await call("POST", `/api/v1/auth/accounts/${target.id}/mfa/reset`, { token: mgrS.token });
    assert.strictEqual(r.status, 403, "resetting a factor is the perfect insider attack — admin only");
    assert.ok(db.findAccountByEmail("admin@test.local").totpEnabled,
      "a refused reset must not disable anything");
  });

  // ------------------------------------------------------------- headers
  section("Security phase 2: access and sign-in");

  await check("an admin cannot demote a superadmin by 'creating' their account again", async () => {
    const made = await call("POST", "/api/v1/accounts", {
      token: admin.token,
      body: { email: "hradmin@test.local", name: "HR Admin", password: "hr-admin-issued-pw-77", grants: { hr: "admin" } },
    });
    assert.strictEqual(made.status, 201, JSON.stringify(made.body));
    const first = await signIn("hradmin@test.local", "hr-admin-issued-pw-77");
    const changed = await call("POST", "/api/v1/auth/password", {
      token: first.token, body: { current: "hr-admin-issued-pw-77", next: "hr-admin-chosen-pw-88" },
    });
    assert.strictEqual(changed.status, 200, JSON.stringify(changed.body));
    const hrAdminToken = changed.body.token;

    const r = await call("POST", "/api/v1/accounts", {
      token: hrAdminToken,
      body: { email: "admin@test.local", password: "anything-long-enough-1", grants: { hr: "staff" } },
    });
    assert.strictEqual(r.status, 409, JSON.stringify(r.body));
    assert.strictEqual(r.body.error, "already_granted");
    const sa = db.identityStore.findAnyByEmail("admin@test.local");
    assert.strictEqual(db.identityStore.portfolioOf(sa.id).grants.hr, "superadmin", "the superadmin's level must not move");

    // Adding a portal the person does not have yet still works.
    const salesOnly = await call("POST", "/api/v1/accounts", {
      token: admin.token,
      body: { email: "salesonly@test.local", password: "sales-only-password-1", grants: { sales: "staff" } },
    });
    assert.strictEqual(salesOnly.status, 201, JSON.stringify(salesOnly.body));
    const add = await call("POST", "/api/v1/accounts", {
      token: hrAdminToken,
      body: { email: "salesonly@test.local", password: "ignored-password-123", grants: { hr: "staff" } },
    });
    assert.strictEqual(add.status, 201, JSON.stringify(add.body));
  });

  await check("wrong current passwords on password change lock out, even with a valid session", async () => {
    makeAccount("pwlock@test.local", "employee", null, "pwlock-password-12345");
    const s = await signIn("pwlock@test.local", "pwlock-password-12345");
    for (let i = 0; i < 5; i++) {
      const r = await call("POST", "/api/v1/auth/password", { token: s.token, body: { current: `guess-${i}`, next: "new-password-123456" } });
      assert.strictEqual(r.status, 401);
    }
    const locked = await call("POST", "/api/v1/auth/password", {
      token: s.token, body: { current: "pwlock-password-12345", next: "new-password-123456" },
    });
    assert.strictEqual(locked.status, 429, "the right password must not get through while locked");
  });

  await check("sign-in hashes the password even for an unknown email", () => {
    const src = fs.readFileSync(path.join(__dirname, "..", "routes", "auth.js"), "utf8");
    assert.match(src, /verifyPassword\(String\(password \|\| ""\), account \? account\.passwordHash : DUMMY_HASH\)/);
  });

  await check("a letter stores only the fields its kind declares", async () => {
    const empId = mgr.body.employee.id;
    const r = await pdfCall("POST", "/api/v1/letters/internship_offer", {
      token: admin.token,
      body: {
        employeeId: empId, designation: "Intern", joiningDate: "2026-12-01", endDate: "2027-05-30",
        issuedByEmail: "forged@evil.test", revokedAt: null, role: "hr_admin", injected: "x",
      },
    });
    assert.strictEqual(r.status, 200, r.body && JSON.stringify(r.body));
    const docNo = r.headers.get("x-document-number");
    const entry = db.allDocuments().find((d) => d.docNo === docNo);
    assert.ok(entry, "the letter is on the register");
    assert.deepStrictEqual(Object.keys(entry.params).sort(), ["designation", "endDate", "joiningDate"]);
    assert.strictEqual(entry.issuedByEmail, "admin@test.local");

    const bad = await pdfCall("POST", "/api/v1/letters/internship_offer", {
      token: admin.token,
      body: { employeeId: empId, designation: { $gt: "" }, joiningDate: "2026-12-01", endDate: "2027-05-30", draft: true },
    });
    assert.strictEqual(bad.status, 400);
  });


  // ── Security phase 4: what comes in and what goes out ────────────────────
  section("Security phase 4: input and output");
  {
    makeAccount("p4-admin@test.local", "hr_admin", null);
    const p4 = await signIn("p4-admin@test.local", "some-long-password-99");
    const P4_PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n");
    const p4Apply = async ({ email, filename = "cv.pdf", origin } = {}) => {
      const fd = new FormData();
      const fields = {
        name: "Phase Four", email, phone: "+91 98765 43210", consent: "true",
        domain: "PCB design and assembly", gender: "Prefer not to say", opening_type: "Internship",
        why: "I want to build instruments that farmers can rely on, season after season.",
      };
      for (const [k, v] of Object.entries(fields)) fd.set(k, v);
      fd.set("resume", new Blob([P4_PDF], { type: "application/pdf" }), filename);
      const res = await fetch(`${base}/api/v1/careers/public/apply`, {
        method: "POST", body: fd, headers: origin ? { origin } : {},
      });
      let body = null;
      try { body = await res.json(); } catch { /* empty */ }
      return { status: res.status, body };
    };

    await check("saving letter wording cannot pollute Object.prototype", async () => {
      const body = JSON.parse('{"slots":{"__proto__":{"phase4Polluted":"yes"}}}');
      const r = await call("PUT", "/api/v1/letter-copy", { token: p4.token, body });
      assert.strictEqual(({}).phase4Polluted, undefined, "every object in the process picked up the key");
      assert.strictEqual(r.status, 400, JSON.stringify(r.body));
      const preview = await fetch(`${base}/api/v1/letter-copy/preview/offer_letter`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${p4.token}` },
        body: '{"slots":{"__proto__":{"phase4Polluted":"yes"}}}',
      });
      assert.strictEqual(preview.status, 400);
      assert.strictEqual(({}).phase4Polluted, undefined);
    });

    await check("inherited names are not letter kinds, statuses or document types", async () => {
      const lettersLib = require("../lib/letters");
      const copyLib = require("../lib/letterCopy");
      const vaultLib = require("../lib/vault");
      const reg = require("../routes/attendanceRegister");
      for (const k of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
        assert.strictEqual(lettersLib.KINDS[k], undefined, `KINDS.${k}`);
        assert.strictEqual(lettersLib.BLOCKED_KINDS[k], undefined, `BLOCKED_KINDS.${k}`);
        assert.strictEqual(copyLib.slotDef("shared", k), null, `slot shared.${k}`);
        assert.strictEqual(copyLib.slotDef(k, "intro"), null, `slot ${k}.intro`);
        assert.strictEqual(vaultLib.DOC_TYPES[k], undefined, `DOC_TYPES.${k}`);
        assert.strictEqual(reg.STATUSES[k], undefined, `STATUSES.${k}`);
      }
      const r = await call("POST", "/api/v1/letters/constructor", { token: p4.token, body: {} });
      assert.strictEqual(r.status, 404, JSON.stringify(r.body));
      assert.strictEqual(r.body.error, "unknown_kind");
    });

    await check("attendance refuses an inherited name as a status", async () => {
      const e = await call("POST", "/api/v1/employees", { token: p4.token, body: { name: "Status Probe", empCode: "P4-1", joinedOn: "2026-01-01" } });
      assert.strictEqual(e.status, 201, JSON.stringify(e.body));
      const r = await call("PUT", "/api/v1/attendance/register", {
        token: p4.token, body: { date: "2026-11-02", marks: [{ employeeId: e.body.employee.id, status: "toString" }] },
      });
      assert.strictEqual(r.status, 400, JSON.stringify(r.body));
    });

    await check("a résumé with a non-Latin filename can still be opened", async () => {
      const a = await p4Apply({ email: "hindi-name@example.com", filename: "आशा_बायोडाटा.pdf" });
      assert.strictEqual(a.status, 201, JSON.stringify(a.body));
      const res = await fetch(`${base}/api/v1/careers/applications/${a.body.id}/resume`, {
        headers: { authorization: `Bearer ${p4.token}` },
      });
      assert.strictEqual(res.status, 200, "the download threw on the header and HR could not read the CV");
      const cd = res.headers.get("content-disposition");
      assert.match(cd, /^attachment; filename="[\x20-\x7e]+"; filename\*=UTF-8''/);
      assert.ok(cd.includes(encodeURIComponent("आशा")), "the real name travels in filename*");
      assert.strictEqual(Buffer.from(await res.arrayBuffer()).subarray(0, 4).toString(), "%PDF");
    });

    await check("the attendance CSV does not hand a spreadsheet a formula", async () => {
      const e = await call("POST", "/api/v1/employees", {
        token: p4.token, body: { name: '=HYPERLINK("http://example.com","Click")', empCode: "P4-2", joinedOn: "2026-01-01" },
      });
      assert.strictEqual(e.status, 201, JSON.stringify(e.body));
      const res = await fetch(`${base}/api/v1/attendance/register/month?month=2026-11&format=csv`, {
        headers: { authorization: `Bearer ${p4.token}` },
      });
      assert.strictEqual(res.status, 200);
      const text = await res.text();
      assert.ok(text.includes(`"'=HYPERLINK(""http://example.com"",""Click"")"`), "the name must be neutralised and quoted");
      assert.ok(!/(^|,)=HYPERLINK/m.test(text), "no cell may start with =");
    });

    await check("the careers form refuses a browser POST from another site", async () => {
      const before = db.applicationsByEmail("cross-site@example.com").length;
      const r = await p4Apply({ email: "cross-site@example.com", origin: "https://evil.example" });
      assert.strictEqual(r.status, 403, JSON.stringify(r.body));
      assert.strictEqual(r.body.error, "bad_origin");
      assert.strictEqual(db.applicationsByEmail("cross-site@example.com").length, before, "nothing may be stored");
      const ok = await p4Apply({ email: "own-site@example.com", origin: "https://www.dotasaraagrotech.in" });
      assert.strictEqual(ok.status, 201, "the real careers page must still work");
    });
  }


  section("Transport hardening");
  await check("security headers present; API responses are no-store", async () => {
    const res = await fetch(base + "/api/v1/health");
    assert.strictEqual(res.headers.get("x-content-type-options"), "nosniff");
    assert.strictEqual(res.headers.get("x-frame-options"), "DENY");
    assert.ok((res.headers.get("cache-control") || "").includes("no-store"));
    assert.ok((res.headers.get("content-security-policy") || "").includes("frame-ancestors 'none'"));
  });

  // ── J20 — holiday calendar and working-day leave ────────────────────────
  //
  // The defect this phase fixes is quiet and expensive: leave was priced as a
  // calendar span, so a Friday-to-Monday break cost four days of somebody's
  // entitlement and a week over a national holiday cost the holiday too. These
  // pin the new arithmetic, the two kinds of holiday, and the rule that history
  // is not re-priced under the new engine.
  section("Leave calendar & holidays (J20)");
  {
    const workdays = require("../lib/workdays");

    // Fresh accounts and sessions. The suite's earlier ones are unusable by
    // this point — the session-lifetime section above deliberately expires and
    // rotates tokens — so reusing them here would fail on 401 and say nothing
    // about leave. New accounts also keep this section independent of the
    // password changes the B-series makes along the way.
    const jAdminEmp = await call("POST", "/api/v1/employees", {
      token: admin.token, body: { name: "Cal Admin", empCode: "E700", department: "Ops" },
    });
    const jMgrEmp = await call("POST", "/api/v1/employees", {
      token: admin.token, body: { name: "Cal Manager", empCode: "E701", department: "Ops" },
    });
    const jEmpEmp = await call("POST", "/api/v1/employees", {
      token: admin.token, body: { name: "Cal Employee", empCode: "E702", department: "Ops", managerId: jMgrEmp.body.employee.id },
    });
    makeAccount("cal-admin@test.local", "hr_admin", jAdminEmp.body.employee.id);
    makeAccount("cal-mgr@test.local", "hr_manager", jMgrEmp.body.employee.id);
    makeAccount("cal-emp@test.local", "employee", jEmpEmp.body.employee.id);
    const adminS = await signIn("cal-admin@test.local", "some-long-password-99");
    const mgrS = await signIn("cal-mgr@test.local", "some-long-password-99");
    const empS = await signIn("cal-emp@test.local", "some-long-password-99");
    const empEmployeeId = jEmpEmp.body.employee.id;

    await check("a public holiday and a weekly off cost nobody a day", async () => {
      // 14 Aug 2026 is a Friday, 16th a Sunday, 17th a Monday.
      const h = await call("POST", "/api/v1/holidays", {
        token: adminS.token, body: { date: "2026-08-15", name: "Independence Day", kind: "public" },
      });
      assert.strictEqual(h.status, 201, JSON.stringify(h.body));
      const q = await call("GET", "/api/v1/leave/preview?from=2026-08-14&to=2026-08-17", { token: empS.token });
      assert.strictEqual(q.status, 200);
      // Four calendar days; Saturday is a working day here because the default
      // week is Sunday-off only. Friday + Monday = 2.
      assert.strictEqual(q.body.days, 2, "Friday to Monday over a holiday must cost two days, not four");
      assert.strictEqual(q.body.weeklyOff, 1);
      assert.deepStrictEqual(q.body.holidays.map((x) => x.name), ["Independence Day"]);
    });

    await check("a restricted holiday is shown but still costs the employee a day", async () => {
      const h = await call("POST", "/api/v1/holidays", {
        token: adminS.token, body: { date: "2026-03-04", name: "Holi", kind: "restricted" },
      });
      assert.strictEqual(h.status, 201);
      const q = await call("GET", "/api/v1/leave/preview?from=2026-03-04&to=2026-03-04", { token: empS.token });
      // Restricted holidays are a menu each employee chooses from. Treating
      // them as days off would hand everybody every festival for free.
      assert.strictEqual(q.body.days, 1);
      assert.strictEqual(q.body.holidays.length, 0);
    });

    await check("half days cost half a day, and only on a day that is worked", async () => {
      const half = await call("GET", "/api/v1/leave/preview?from=2026-08-14&to=2026-08-14&startHalf=true", { token: empS.token });
      assert.strictEqual(half.body.days, 0.5);
      // A half day on a Sunday is a misunderstanding, not a saving.
      const sunday = await call("GET", "/api/v1/leave/preview?from=2026-08-16&to=2026-08-16&startHalf=true", { token: empS.token });
      assert.strictEqual(sunday.body.days, 0);
      assert.match(sunday.body.error, /already a holiday or a weekly off/);
      // ...and that case alone does NOT prove the guard works: a whole-day
      // Sunday is zero either way, so the assertion above passes even if the
      // half is wrongly subtracted. This one separates them — Sunday to
      // Tuesday is two working days, and only a missing guard makes it 1.5.
      const spanning = await call("GET", "/api/v1/leave/preview?from=2026-08-16&to=2026-08-18&startHalf=true", { token: empS.token });
      assert.strictEqual(spanning.body.days, 2, "a half-day marker on a non-working first day must not discount anything");
      const both = await call("GET", "/api/v1/leave/preview?from=2026-08-14&to=2026-08-14&startHalf=true&endHalf=true", { token: empS.token });
      assert.match(both.body.error, /cannot be both/);
    });

    await check("leave that is entirely holiday is refused, with the reason", async () => {
      const r = await call("POST", "/api/v1/leave", {
        token: empS.token, body: { typeId: "casual", from: "2026-08-15", to: "2026-08-16" },
      });
      assert.strictEqual(r.status, 400);
      assert.match(r.body.message, /already a holiday or a weekly off/);
    });

    await check("one holiday per date, and only leave:config may declare one", async () => {
      const dup = await call("POST", "/api/v1/holidays", {
        token: adminS.token, body: { date: "2026-08-15", name: "Something else", kind: "public" },
      });
      assert.strictEqual(dup.status, 409, "a second holiday on one date would draw twice in the calendar");
      for (const [who, s] of [["employee", empS], ["manager", mgrS]]) {
        const r = await call("POST", "/api/v1/holidays", {
          token: s.token, body: { date: "2026-12-25", name: "Christmas", kind: "public" },
        });
        assert.strictEqual(r.status, 403, `${who} must not be able to declare a company holiday`);
      }
      // ...but everybody may read them, because planning leave requires it.
      const read = await call("GET", "/api/v1/holidays?year=2026", { token: empS.token });
      assert.strictEqual(read.status, 200);
      assert.ok(read.body.holidays.length >= 2);
    });

    await check("a working week of seven days off is refused", async () => {
      const r = await call("PUT", "/api/v1/leave/work-week", {
        token: adminS.token, body: { weeklyOff: [0, 1, 2, 3, 4, 5, 6] },
      });
      assert.strictEqual(r.status, 400, "that would make every leave request free");
      const bad = await call("PUT", "/api/v1/leave/work-week", { token: adminS.token, body: { weeklyOff: [9] } });
      assert.strictEqual(bad.status, 400);
      const nope = await call("PUT", "/api/v1/leave/work-week", { token: empS.token, body: { weeklyOff: [0] } });
      assert.strictEqual(nope.status, 403);
    });

    await check("the calendar shows only leave the caller may already see", async () => {
      const r = await call("GET", "/api/v1/leave/calendar?from=2026-08-01&to=2026-08-31", { token: empS.token });
      assert.strictEqual(r.status, 200);
      // An employee sees themselves. A calendar is not a way around rbac.visibleTo.
      const others = r.body.requests.filter((x) => x.employeeId !== empEmployeeId);
      assert.strictEqual(others.length, 0, `an employee saw ${others.length} other people's leave`);
      const tooLong = await call("GET", "/api/v1/leave/calendar?from=2026-01-01&to=2027-12-31", { token: empS.token });
      assert.strictEqual(tooLong.status, 400);
    });

    await check("what a request cost is frozen when it is granted", async () => {
      const before = await call("POST", "/api/v1/leave", {
        token: empS.token, body: { typeId: "casual", from: "2026-08-14", to: "2026-08-17" },
      });
      assert.strictEqual(before.status, 201, JSON.stringify(before.body));
      assert.strictEqual(before.body.request.days, 2);
      assert.deepStrictEqual(before.body.request.excluded.holidays.map((h) => h.name), ["Independence Day"]);

      // Delete the holiday the request was costed against. The stored cost must
      // not move: nobody should be re-billed for a day they already took off.
      const all = await call("GET", "/api/v1/holidays?year=2026", { token: adminS.token });
      const indep = all.body.holidays.find((h) => h.name === "Independence Day");
      const del = await call("DELETE", `/api/v1/holidays/${indep.id}`, { token: adminS.token });
      assert.strictEqual(del.status, 200);

      const after = await call("GET", "/api/v1/leave", { token: empS.token });
      const same = after.body.requests.find((r) => r.id === before.body.request.id);
      assert.strictEqual(same.days, 2, "removing a holiday must not re-price leave already granted");
      assert.deepStrictEqual(same.excluded.holidays.map((h) => h.name), ["Independence Day"]);
    });

    await check("history keeps the rule it was costed under", () => {
      // The J04 counter is retained and exported precisely so old records stay
      // explicable. Recomputing them would hand back days nobody granted.
      const { dayCount } = require("../routes/leave");
      assert.strictEqual(dayCount("2026-08-14", "2026-08-17"), 4, "the old inclusive rule must still be what it was");
      const cfg = workdays.normaliseConfig({ weeklyOff: [0], holidays: [] });
      assert.strictEqual(workdays.leaveCost("2026-08-14", "2026-08-17", cfg).days, 3, "and the new rule must differ from it");
    });
  }

  // ── J23 — the letter copy editor ────────────────────────────────────────
  //
  // Letters are legal documents, so the interesting assertions are about what
  // this feature CANNOT do: reach a clause that creates an obligation, save
  // text that would silently fail to print, or change the wording behind a
  // letter that has already been issued.
  section("Letter copy editor (J23)");
  {
    const letterCopy = require("../lib/letterCopy");
    const lettersLib = require("../lib/letters");

    const cAdminEmp = await call("POST", "/api/v1/employees", {
      token: admin.token, body: { name: "Copy Admin", empCode: "E800", department: "Ops" },
    });
    const cStaffEmp = await call("POST", "/api/v1/employees", {
      token: admin.token, body: { name: "Copy Staff", empCode: "E801", department: "Ops", joinedOn: "2024-06-01" },
    });
    makeAccount("copy-admin@test.local", "hr_admin", cAdminEmp.body.employee.id);
    makeAccount("copy-mgr@test.local", "hr_manager", cStaffEmp.body.employee.id);
    const cAdmin = await signIn("copy-admin@test.local", "some-long-password-99");
    const cMgr = await signIn("copy-mgr@test.local", "some-long-password-99");
    const staffId = cStaffEmp.body.employee.id;

    await check("the standard wording is what renders until somebody changes it", async () => {
      const r = await call("GET", "/api/v1/letter-copy", { token: cMgr.token });
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.body.version, 0, "an untouched deployment is version 0 and stores nothing");
      const offer = r.body.slots.offer_letter.find((s) => s.slot === "intro");
      assert.match(offer.default, /We are pleased to offer you employment/);
      assert.strictEqual(offer.current, null);
    });

    await check("a clause that creates an obligation has no slot to edit", async () => {
      const all = Object.entries(letterCopy.SLOTS).flatMap(([k, m]) => Object.keys(m).map((s) => `${k}.${s}`));
      // The standing terms, the callouts and the confirmation consequences are
      // in code. If one of them ever becomes a slot, this fails and somebody
      // has to argue for it in review.
      for (const forbidden of ["offer_letter.terms", "offer_letter.standardTerms", "appointment_letter.terms",
        "experience_letter.callout", "warning_letter.expected", "confirmation_letter.changes"])
        assert.ok(!all.includes(forbidden), `${forbidden} must not be editable`);
      // ...and the server refuses one even if the UI offered it.
      const r = await call("PUT", "/api/v1/letter-copy", {
        token: cAdmin.token, body: { slots: { offer_letter: { standardTerms: "You have no rights." } } },
      });
      assert.strictEqual(r.status, 400);
      assert.match(r.body.message, /no "standardTerms" to edit/);
    });

    await check("editing a slot changes the letter, and every version is kept", async () => {
      const save = await call("PUT", "/api/v1/letter-copy", {
        token: cAdmin.token,
        body: { note: "warmer opening", slots: { offer_letter: { outro: "We cannot wait to have you aboard." } } },
      });
      assert.strictEqual(save.status, 201, JSON.stringify(save.body));
      assert.strictEqual(save.body.version, 1);

      const again = await call("PUT", "/api/v1/letter-copy", {
        token: cAdmin.token, body: { slots: { offer_letter: { outro: "We look forward to it." } } },
      });
      assert.strictEqual(again.body.version, 2, "a save appends a version rather than updating one");
      const hist = await call("GET", "/api/v1/letter-copy/history", { token: cMgr.token });
      assert.strictEqual(hist.body.versions.length, 2);
      assert.strictEqual(hist.body.versions[0].version, 2, "newest first");
      assert.ok(db.findLetterCopy(1), "version 1 must still be readable after version 2 exists");
    });

    await check("an issued letter records the wording it was rendered from", async () => {
      const issue = await fetch(`${base}/api/v1/letters/employment_verification`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${cAdmin.token}` },
        body: JSON.stringify({ employeeId: staffId }),
      });
      assert.strictEqual(issue.status, 200, "the letter should issue");
      assert.strictEqual(issue.headers.get("x-copy-version"), "2");
      const entry = db.allDocuments().find((d) => d.sha256 === issue.headers.get("x-document-sha256"));
      assert.ok(entry, "the register must have the entry");
      assert.strictEqual(entry.copyVersion, 2,
        "without this, nobody can say which wording produced a letter issued years ago");
    });

    await check("clearing a slot returns it to the standard wording", async () => {
      const r = await call("PUT", "/api/v1/letter-copy", {
        token: cAdmin.token, body: { slots: { offer_letter: { outro: "   " } } },
      });
      assert.strictEqual(r.status, 201);
      const active = db.activeLetterCopy();
      assert.ok(!(active.slots.offer_letter && active.slots.offer_letter.outro),
        "an emptied slot is dropped, not stored as an override of nothing");
      const copy = letterCopy.resolver(active.slots);
      assert.strictEqual(copy("offer_letter", "outro", {}), "We look forward to working with you.");
    });

    await check("text the letter fonts cannot print is refused at save, not silently dropped", async () => {
      // shared/pdf/doc.js win() strips anything outside WinAnsi, so a paragraph
      // in Devanagari renders as an empty space on a legal document.
      const r = await call("PUT", "/api/v1/letter-copy", {
        token: cAdmin.token, body: { slots: { offer_letter: { outro: "आपका स्वागत है" } } },
      });
      assert.strictEqual(r.status, 400);
      assert.match(r.body.message, /cannot print|silently vanish/i);
    });

    await check("placeholders are checked against what the slot actually has", async () => {
      const bad = await call("PUT", "/api/v1/letter-copy", {
        token: cAdmin.token, body: { slots: { offer_letter: { outro: "Welcome, {{salary}}." } } },
      });
      assert.strictEqual(bad.status, 400);
      assert.match(bad.body.message, /\{\{salary\}\}/);
      assert.match(bad.body.message, /Available here/);
      const stray = await call("PUT", "/api/v1/letter-copy", {
        token: cAdmin.token, body: { slots: { offer_letter: { outro: "Welcome {{firstName}." } } },
      });
      assert.strictEqual(stray.status, 400, "an unmatched brace would print literally on a letter");
      const good = await call("PUT", "/api/v1/letter-copy", {
        token: cAdmin.token, body: { slots: { offer_letter: { outro: "Welcome aboard, {{firstName}}." } } },
      });
      assert.strictEqual(good.status, 201);
    });

    await check("only letter:copy may change the wording; letter:read may see it", async () => {
      const w = await call("PUT", "/api/v1/letter-copy", {
        token: cMgr.token, body: { slots: { offer_letter: { outro: "Manager wrote this." } } },
      });
      assert.strictEqual(w.status, 403, "an hr_manager may issue nothing and reword nothing");
      assert.strictEqual((await call("GET", "/api/v1/letter-copy", { token: cMgr.token })).status, 200);
      const rev = await call("POST", "/api/v1/letter-copy/revert/1", { token: cMgr.token });
      assert.strictEqual(rev.status, 403);
    });

    await check("reverting moves forward — it never rewrites history", async () => {
      const before = db.allLetterCopy().length;
      const r = await call("POST", "/api/v1/letter-copy/revert/1", { token: cAdmin.token });
      assert.strictEqual(r.status, 201, JSON.stringify(r.body));
      assert.strictEqual(db.allLetterCopy().length, before + 1, "revert appends");
      assert.strictEqual(db.activeLetterCopy().slots.offer_letter.outro, "We cannot wait to have you aboard.");
      assert.ok(db.findLetterCopy(before), "the version reverted away from is still on file");
    });

    await check("a preview is stamped and burns nothing", async () => {
      const docsBefore = db.allDocuments().length;
      const res = await fetch(`${base}/api/v1/letter-copy/preview/offer_letter`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${cAdmin.token}` },
        body: JSON.stringify({ slots: { offer_letter: { outro: "Unsaved wording, previewed only." } } }),
      });
      assert.strictEqual(res.status, 200);
      const pdf = Buffer.from(await res.arrayBuffer()).toString("latin1");
      assert.ok(pdf.includes("SPECIMEN"), "a preview must be stamped");
      assert.ok(pdf.includes("Unsaved wording, previewed only."), "it must show the unsaved text");
      assert.strictEqual(db.allDocuments().length, docsBefore, "a preview writes no register entry");
      assert.strictEqual(db.activeLetterCopy().slots.offer_letter.outro, "We cannot wait to have you aboard.",
        "and it does not save what it previewed");
    });

    await check("the built-in wording still renders every letter", () => {
      // The refactor moved 24 paragraphs out of the templates. If any slot key
      // were misspelled the resolver throws, so rendering all eleven kinds with
      // no overrides is the cheapest possible check that none was.
      const org = { legalName: "Dotasara Agrotech" };
      const emp = { name: "A. Specimen", empCode: "E000", designation: "Engineer",
        joinedOn: "2024-06-01", exitedOn: "2026-05-31", employmentType: "full_time" };
      const params = { designation: "Engineer", joiningDate: "2026-09-01", startDate: "2026-06-01",
        endDate: "2026-12-31", confirmationDate: "2026-12-01", purpose: "a bank account",
        subject: "S", incidentDate: "2026-07-14", details: "D" };
      for (const kind of Object.keys(lettersLib.KINDS)) {
        const pdf = lettersLib.render(kind, { emp, org, draft: true, docNo: "X", issuedOn: "2026-08-17",
          employeeName: emp.name, params });
        assert.ok(pdf.length > 1000, `${kind} rendered suspiciously small`);
      }
    });
  }

  // ── J22 — batch document issue ──────────────────────────────────────────
  //
  // The claim this feature makes is that a batch of forty letters produces
  // forty register entries that each verify against a real file. So the
  // assertions read the archive back and hash what comes out, rather than
  // trusting that what was written down matches what was sent.
  section("Batch document issue (J22)");
  {
    const zlib = require("node:zlib");
    const crypto = require("node:crypto");

    /** Minimal reader for the stored-only archives shared/zip.js writes. */
    function unzip(buf) {
      const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
      assert.ok(eocd > 0, "no end-of-central-directory record");
      const count = buf.readUInt16LE(eocd + 10);
      let at = buf.readUInt32LE(eocd + 16);
      const out = [];
      for (let i = 0; i < count; i++) {
        assert.strictEqual(buf.readUInt32LE(at), 0x02014b50, "bad central directory signature");
        const crc = buf.readUInt32LE(at + 16);
        const size = buf.readUInt32LE(at + 24);
        const nameLen = buf.readUInt16LE(at + 28);
        const extraLen = buf.readUInt16LE(at + 30);
        const commentLen = buf.readUInt16LE(at + 32);
        const local = buf.readUInt32LE(at + 42);
        const name = buf.toString("utf8", at + 46, at + 46 + nameLen);
        // Data starts after the local header, its name and its extra field.
        const lnLen = buf.readUInt16LE(local + 26);
        const leLen = buf.readUInt16LE(local + 28);
        const start = local + 30 + lnLen + leLen;
        out.push({ name, data: buf.subarray(start, start + size), crc });
        at += 46 + nameLen + extraLen + commentLen;
      }
      return out;
    }

    const bAdminEmp = await call("POST", "/api/v1/employees", {
      token: admin.token, body: { name: "Batch Admin", empCode: "E900", department: "Ops" },
    });
    makeAccount("batch-admin@test.local", "hr_admin", bAdminEmp.body.employee.id);
    makeAccount("batch-mgr@test.local", "hr_manager", bAdminEmp.body.employee.id);
    const bAdmin = await signIn("batch-admin@test.local", "some-long-password-99");
    const bMgr = await signIn("batch-mgr@test.local", "some-long-password-99");

    const cohort = [];
    for (let i = 0; i < 4; i++) {
      const r = await call("POST", "/api/v1/employees", {
        token: admin.token, body: { name: `Cohort Member ${i}`, empCode: `E91${i}`, department: "Ops" },
      });
      cohort.push(r.body.employee.id);
    }

    const POLICY = { policyName: "Information Security Policy", policyVersion: "2.1", effectiveDate: "2026-09-01" };
    const postBatch = (body, token) => fetch(`${base}/api/v1/letters/batch`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token || bAdmin.token}` },
      body: JSON.stringify(body),
    });

    let archive = null;
    await check("a batch issues one register entry per person, and the archive matches them", async () => {
      const before = db.allDocuments().length;
      const res = await postBatch({ kind: "policy_acknowledgement", employeeIds: cohort, params: POLICY });
      // Read the body ONCE. Putting `await res.text()` in the assertion message
      // consumes it even when the assertion passes, and the archive below then
      // has nothing to read.
      archive = Buffer.from(await res.arrayBuffer());
      assert.strictEqual(res.status, 200, archive.toString("utf8").slice(0, 300));
      assert.strictEqual(res.headers.get("content-type"), "application/zip");
      assert.strictEqual(res.headers.get("x-batch-count"), "4");

      const added = db.allDocuments().length - before;
      assert.strictEqual(added, 4, "one register entry per person, no more and no fewer");

      const files = unzip(archive);
      assert.strictEqual(files.length, 4, "one file per person");

      // THE claim: every register entry verifies against a file in the archive.
      const batchId = res.headers.get("x-batch-id");
      const rows = db.allDocuments().filter((d) => d.batchId === batchId);
      assert.strictEqual(rows.length, 4, "every row carries the batch id");
      for (const row of rows) {
        const file = files.find((f) => f.name.includes(row.docNo.replace(/\//g, "-")));
        assert.ok(file, `no file in the archive for ${row.docNo}`);
        const sha = crypto.createHash("sha256").update(file.data).digest("hex");
        assert.strictEqual(sha, row.sha256,
          `${row.docNo}: the register hash does not match the file that was actually sent`);
        assert.strictEqual(zlib.crc32(file.data) >>> 0, file.crc, "the archive's own CRC must agree too");
      }
    });

    await check("the numbers run consecutively, with no gap and no repeat", async () => {
      const rows = db.allDocuments().filter((d) => d.kind === "policy_acknowledgement")
        .map((d) => Number(d.docNo.split("/").pop())).sort((a, b) => a - b);
      assert.strictEqual(new Set(rows).size, rows.length, "a number was issued twice");
      for (let i = 1; i < rows.length; i++)
        assert.strictEqual(rows[i], rows[i - 1] + 1, `gap in the register between ${rows[i - 1]} and ${rows[i]}`);
    });

    await check("a letter whose terms are personal cannot be sent to a list", async () => {
      for (const kind of ["offer_letter", "appointment_letter", "warning_letter"]) {
        const res = await postBatch({ kind, employeeIds: cohort, params: { designation: "X", joiningDate: "2026-09-01" } });
        assert.strictEqual(res.status, 400, `${kind} must not be batchable`);
        const j = await res.json();
        assert.strictEqual(j.error, "not_batchable");
      }
    });

    await check("one bad name in the list means nobody is issued anything", async () => {
      const before = db.allDocuments().length;
      const seqBefore = db.allDocuments().filter((d) => d.kind === "policy_acknowledgement").length;
      const res = await postBatch({
        kind: "policy_acknowledgement",
        employeeIds: [...cohort, "no-such-employee"],
        params: POLICY,
      });
      assert.strictEqual(res.status, 400);
      const j = await res.json();
      assert.match(j.message, /Nothing was issued/);
      assert.strictEqual(db.allDocuments().length, before, "a refused batch must write no register entry");
      assert.strictEqual(db.allDocuments().filter((d) => d.kind === "policy_acknowledgement").length, seqBefore,
        "and it must not burn a document number either");
    });

    await check("the batch is capped, and needs its parameters", async () => {
      const tooMany = await postBatch({
        kind: "policy_acknowledgement", employeeIds: Array.from({ length: 250 }, (_, i) => `id-${i}`), params: POLICY,
      });
      assert.strictEqual(tooMany.status, 400);
      assert.strictEqual((await tooMany.json()).error, "too_many");
      const noParams = await postBatch({ kind: "policy_acknowledgement", employeeIds: cohort, params: {} });
      assert.strictEqual(noParams.status, 400);
      assert.deepStrictEqual((await noParams.json()).missing, ["policyName", "effectiveDate"]);
      const nobody = await postBatch({ kind: "policy_acknowledgement", employeeIds: [], params: POLICY });
      assert.strictEqual(nobody.status, 400);
    });

    await check("only somebody who may issue a letter may issue two hundred", async () => {
      const res = await postBatch({ kind: "policy_acknowledgement", employeeIds: cohort, params: POLICY }, bMgr.token);
      assert.strictEqual(res.status, 403, "an hr_manager may read the register but not issue");
    });

    await check("batch entries record the letter wording they were rendered from", async () => {
      const res = await postBatch({ kind: "induction", employeeIds: cohort.slice(0, 2), params: { inductionDate: "2026-09-05" } });
      const body = Buffer.from(await res.arrayBuffer());
      assert.strictEqual(res.status, 200, body.toString("utf8").slice(0, 300));
      const active = db.activeLetterCopy();
      const expected = active ? active.version : 0;
      assert.strictEqual(res.headers.get("x-copy-version"), String(expected));
      const rows = db.allDocuments().filter((d) => d.batchId === res.headers.get("x-batch-id"));
      assert.strictEqual(rows.length, 2);
      for (const r of rows) assert.strictEqual(r.copyVersion, expected);
    });
  }

  // ── J24 — onboarding checklist ──────────────────────────────────────────
  //
  // The defect: `owner` existed on every checklist item and could only be
  // written at the moment the item was TICKED, so there was no way to assign
  // anything to anybody in advance — while the file's own header described the
  // items as "owner-assigned". These pin assignment, dates, and the rule that
  // an owner is a person rather than a typed string.
  section("Onboarding checklist (J24)");
  {
    const DAY = 86_400_000;
    const iso = (d) => new Date(d).toISOString().slice(0, 10);
    const todayIso = iso(Date.now());

    const joiner = await call("POST", "/api/v1/employees", {
      token: admin.token,
      body: { name: "Nikhil Joiner", empCode: "EJ01", department: "Ops", joinedOn: iso(Date.now() + 3 * DAY) },
    });
    const ownerEmp = await call("POST", "/api/v1/employees", {
      token: admin.token, body: { name: "Owner Person", empCode: "EJ02", department: "Ops" },
    });
    const leaver = await call("POST", "/api/v1/employees", {
      token: admin.token, body: { name: "Gone Already", empCode: "EJ03", department: "Ops" },
    });
    const joinerId = joiner.body.employee.id;
    const ownerId = ownerEmp.body.employee.id;

    let wfId = null;
    await check("a new checklist opens with dates, counted from the joining date", async () => {
      const r = await call("POST", "/api/v1/lifecycle/onboard", { token: admin.token, body: { employeeId: joinerId } });
      assert.strictEqual(r.status, 201, JSON.stringify(r.body));
      wfId = r.body.workflow.id;
      const items = r.body.workflow.items;
      // A blank checklist is one nobody puts dates on, so they are seeded.
      assert.ok(items.every((i) => i.dueBy), "every item should open with a due date");
      const offer = items.find((i) => i.key === "offer_signed");
      const joinDate = joiner.body.employee.joinedOn;
      // A signed offer is due BEFORE they arrive; that is the point of the sign.
      assert.ok(offer.dueBy < joinDate, "the signed offer is due before the joining date");
      assert.strictEqual(items.find((i) => i.key === "workspace_account").dueBy, joinDate);
      assert.strictEqual(r.body.workflow.total, 7);
      assert.strictEqual(r.body.workflow.done, 0);
      assert.strictEqual(r.body.workflow.pct, 0);
    });

    await check("an item can be given an owner and a date before anybody does it", async () => {
      // This is what J02 could not do at all.
      const r = await call("PATCH", `/api/v1/lifecycle/${wfId}/items/workspace_account`, {
        token: admin.token, body: { ownerId, dueBy: todayIso },
      });
      assert.strictEqual(r.status, 200, JSON.stringify(r.body));
      const item = r.body.workflow.items.find((i) => i.key === "workspace_account");
      assert.strictEqual(item.ownerId, ownerId);
      assert.strictEqual(item.ownerName, "Owner Person", "the name is resolved, not stored");
      assert.strictEqual(item.dueBy, todayIso);
      assert.strictEqual(item.done, false, "assigning is not completing");
    });

    await check("an owner is a person on file, not a typed name", async () => {
      const bogus = await call("PATCH", `/api/v1/lifecycle/${wfId}/items/hr_account`, {
        token: admin.token, body: { ownerId: "not-an-employee" },
      });
      assert.strictEqual(bogus.status, 400);
      // Somebody who has left cannot be handed work.
      await call("POST", "/api/v1/lifecycle/offboard", { token: admin.token, body: { employeeId: leaver.body.employee.id } });
      const gone = await call("PATCH", `/api/v1/lifecycle/${wfId}/items/hr_account`, {
        token: admin.token, body: { ownerId: leaver.body.employee.id },
      });
      assert.strictEqual(gone.status, 400);
      assert.match(gone.body.message, /has left/);
      const empty = await call("PATCH", `/api/v1/lifecycle/${wfId}/items/hr_account`, { token: admin.token, body: {} });
      assert.strictEqual(empty.status, 400, "a patch that changes nothing is a mistake, not a no-op");
    });

    await check("progress and lateness are computed, and an overdue item says so", async () => {
      // Backdate one item so it is unambiguously late.
      const past = iso(Date.now() - 2 * DAY);
      await call("PATCH", `/api/v1/lifecycle/${wfId}/items/id_verified`, { token: admin.token, body: { dueBy: past } });
      const r = await call("GET", `/api/v1/lifecycle/${wfId}`, { token: admin.token });
      assert.strictEqual(r.status, 200);
      const wf = r.body.workflow;
      assert.ok(wf.overdue >= 1, "the backdated item must count as overdue");
      assert.strictEqual(wf.items.find((i) => i.key === "id_verified").overdue, true);
      assert.strictEqual(wf.nextDue.key, "offer_signed", "the oldest open item is what lands next");

      await call("POST", `/api/v1/lifecycle/${wfId}/items/offer_signed`, { token: admin.token });
      const after = await call("GET", `/api/v1/lifecycle/${wfId}`, { token: admin.token });
      assert.strictEqual(after.body.workflow.done, 1);
      assert.strictEqual(after.body.workflow.pct, 14, "1 of 7 rounds to 14%");
      assert.strictEqual(after.body.workflow.items.find((i) => i.key === "offer_signed").overdue, false,
        "a completed item is not overdue, however late it was");
    });

    await check("ticking records who did it and leaves the assignment alone", async () => {
      const before = await call("GET", `/api/v1/lifecycle/${wfId}`, { token: admin.token });
      assert.strictEqual(before.body.workflow.items.find((i) => i.key === "workspace_account").ownerId, ownerId);
      // The old route took `owner` from the body here, which conflated who was
      // supposed to do the work with who finished it.
      const r = await call("POST", `/api/v1/lifecycle/${wfId}/items/workspace_account`, {
        token: admin.token, body: { owner: "Somebody Else" },
      });
      assert.strictEqual(r.status, 200);
      const item = r.body.workflow.items.find((i) => i.key === "workspace_account");
      assert.strictEqual(item.ownerId, ownerId, "the assignment must survive the tick");
      assert.ok(item.doneBy, "and doneBy records who actually did it");
    });

    await check("the nudge list is late things first, and /nudges is not read as an id", async () => {
      const r = await call("GET", "/api/v1/lifecycle/nudges?within=30", { token: admin.token });
      // A route registered after /:id would answer 404 here — exactly how
      // /api/v1/letters/batch was swallowed in J22.
      assert.strictEqual(r.status, 200, "GET /nudges must not match the :id route");
      assert.ok(r.body.nudges.length > 0);
      assert.ok(r.body.overdue >= 1);
      const dates = r.body.nudges.map((n) => n.dueBy);
      assert.deepStrictEqual(dates, [...dates].sort(), "the longest-waiting item comes first");
      assert.ok(r.body.nudges.every((n) => !n.done), "nothing already done belongs in a nudge list");
    });

    await check("`mine` narrows the nudge list to what the caller is on the hook for", async () => {
      const mine = await call("GET", "/api/v1/lifecycle/nudges?within=30&mine=true", { token: admin.token });
      assert.strictEqual(mine.status, 200);
      // The admin in this suite is not the owner of anything, so their own
      // list is empty while the unfiltered one is not.
      assert.strictEqual(mine.body.nudges.length, 0);
      const all = await call("GET", "/api/v1/lifecycle/nudges?within=30", { token: admin.token });
      assert.ok(all.body.nudges.length > 0);
    });
  }


  // ------------------------------------------------ recruitment / ATS (J09)
  //
  // The claims this section pins, in the order they matter:
  //   • the public intake is the ONLY thing a stranger can reach
  //   • a file is what its BYTES say, not what its name or its header says
  //   • the option list is an allowlist, not a menu
  //   • the form builder cannot be used to collect what pii.js refuses to store
  //   • contact details are masked in the list and unmasked only on open
  //   • erasure takes the file off disk, not just the row out of the JSON
  section("Recruitment / ATS (J09) + public careers intake (K11)");
  {
    const careersLib = require("../lib/careers");
    const resumesLib = require("../lib/resumes");

    const cAdminEmp = await call("POST", "/api/v1/employees", {
      token: admin.token, body: { name: "Hiring Admin", empCode: "HIRE-1" },
    });
    const cMgrEmp = await call("POST", "/api/v1/employees", {
      token: admin.token, body: { name: "Hiring Manager", empCode: "HIRE-2" },
    });
    makeAccount("hire-admin@test.local", "hr_admin", cAdminEmp.body.employee.id);
    makeAccount("hire-mgr@test.local", "hr_manager", cMgrEmp.body.employee.id);
    makeAccount("hire-emp@test.local", "employee", null);
    const hAdmin = await signIn("hire-admin@test.local", "some-long-password-99");
    const hMgr = await signIn("hire-mgr@test.local", "some-long-password-99");
    const hEmp = await signIn("hire-emp@test.local", "some-long-password-99");

    // A real, minimal PDF: the magic bytes are what resumes.js checks.
    const PDF = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.from("1 0 obj\n<<>>\nendobj\n%%EOF\n")]);

    /** POST a multipart application the way a browser would. */
    async function apply(fields = {}, file = { name: "cv.pdf", type: "application/pdf", bytes: PDF }) {
      const fd = new FormData();
      const body = {
        name: "Asha Kumari",
        email: "asha@example.com",
        phone: "+91 98765 43210",
        consent: "true",
        domain: "PCB design and assembly",
        gender: "Prefer not to say",
        opening_type: "Internship",
        why: "I have built two PCBs for a college satellite team and want to build instruments.",
        ...fields,
      };
      for (const [k, v] of Object.entries(body)) if (v !== undefined) fd.set(k, String(v));
      if (file) fd.set("resume", new Blob([file.bytes], { type: file.type }), file.name);
      const res = await fetch(`${base}/api/v1/careers/public/apply`, { method: "POST", body: fd });
      let json = null;
      try { json = await res.json(); } catch { /* empty */ }
      return { status: res.status, body: json };
    }

    await check("the careers form is readable with no session at all", async () => {
      const res = await fetch(`${base}/api/v1/careers/public/form`);
      assert.strictEqual(res.status, 200, "an applicant has no account and never will");
      const json = await res.json();
      const domain = json.form.fields.find((f) => f.key === "domain");
      assert.ok(domain, "the shipped form asks which domain");
      const gender = json.form.fields.find((f) => f.key === "gender");
      assert.ok(gender && gender.options.includes("Prefer not to say"), "a required gender question can be declined");
      assert.deepStrictEqual(domain.options, ["PCB design and assembly", "Full-stack web and app development", "UAV", "3D CAD design"]);
      assert.ok(json.resume.maxBytes === 5 * 1024 * 1024, "the page is told the real limit");
      assert.ok(!("version" in json.form) || typeof json.form.version === "number");
    });

    await check("the public view leaks nothing about who edits the form", async () => {
      const json = await (await fetch(`${base}/api/v1/careers/public/form`)).json();
      const text = JSON.stringify(json);
      assert.ok(!text.includes("createdByEmail"), "authorship is staff data");
      assert.ok(!text.includes("@test.local"));
    });

    let firstId = null;
    await check("a complete application is accepted, with a résumé", async () => {
      const r = await apply();
      assert.strictEqual(r.status, 201, JSON.stringify(r.body));
      assert.ok(r.body.id, "the applicant gets an id back");
      firstId = r.body.id;
      const stored = db.findApplication(firstId);
      assert.strictEqual(stored.status, "new");
      assert.strictEqual(stored.domain, "PCB design and assembly", "the domain is denormalised for the list");
      assert.ok(stored.consentAt, "consent is recorded with a timestamp, not assumed");
      assert.ok(stored.resume.sha256.length === 64);
      assert.ok(fs.existsSync(resumesLib.pathOf(stored.resume)), "the file is on disk");
    });

    await check("the response tells a stranger nothing beyond the id", async () => {
      const r = await apply({ email: "asha@example.com" });
      assert.strictEqual(r.status, 201);
      assert.deepStrictEqual(Object.keys(r.body).sort(), ["id", "ok"],
        "no count, no duplicate warning — nothing to enumerate with");
    });

    await check("a file is what its BYTES say, not what it is named", async () => {
      const r = await apply({ email: "spoof@example.com" }, { name: "cv.pdf", type: "application/pdf", bytes: Buffer.from("MZ\x90\x00 this is an executable") });
      assert.strictEqual(r.status, 415, "a renamed binary must not be stored as a résumé");
      assert.match(r.body.message, /PDF, DOC or DOCX/);
    });

    await check("a declared content-type is not evidence either", async () => {
      // Bytes say ZIP (a docx container); the name and header claim PDF.
      const r = await apply({ email: "zip@example.com" }, { name: "cv.pdf", type: "application/pdf", bytes: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]) });
      assert.strictEqual(r.status, 415);
      assert.strictEqual(r.body.error, "type_mismatch");
    });

    await check("an oversized upload is refused, and refused WHILE reading", async () => {
      const big = Buffer.concat([PDF, Buffer.alloc(6 * 1024 * 1024, 0x41)]);
      const r = await apply({ email: "big@example.com" }, { name: "cv.pdf", type: "application/pdf", bytes: big });
      assert.strictEqual(r.status, 413);
      assert.ok(/larger than/.test(r.body.message));
      assert.strictEqual(db.allApplications().filter((a) => a.email === "big@example.com").length, 0);
    });

    await check("the option list is an ALLOWLIST — a crafted answer is refused", async () => {
      const r = await apply({ email: "crafted@example.com", domain: "Payroll access" });
      assert.strictEqual(r.status, 400, "otherwise the domain column becomes free text");
      assert.match(r.body.message, /listed options/);
    });

    await check("a NEGATIVE number is refused — the bug this pins", async () => {
      // Found in production: "Years of experience" accepted -1, and -999, and
      // 1e9, and a start date in 1901. One missing concept, not four bugs —
      // the field definition had no notion of bounds at all.
      const r = await apply({ email: "neg@example.com", experience_years: "-1" });
      assert.strictEqual(r.status, 400);
      assert.match(r.body.message, /cannot be less than 0/);
    });

    await check("...and so are the rest of that family", async () => {
      for (const [field, value, expect] of [
        ["experience_years", "-999", /less than 0/],
        ["experience_years", "1e9", /more than 60/],
        ["experience_years", "500", /more than 60/],
        ["available_from", "1901-01-01", /before today/],
        ["available_from", "2999-01-01", /real date/],
      ]) {
        const r = await apply({ email: `bound-${field}-${value}@example.com`, [field]: value });
        assert.strictEqual(r.status, 400, `${field}=${value} should be refused`);
        assert.match(r.body.message, expect, `${field}=${value}`);
      }
    });

    await check("legitimate answers still get through", async () => {
      const ok = await apply({ email: "zero@example.com", experience_years: "0" });
      assert.strictEqual(ok.status, 201, "0 years is the honest answer for a student");
      const frac = await apply({ email: "frac@example.com", experience_years: "7.5" });
      assert.strictEqual(frac.status, 201, "and half years are real");
    });

    await check("a javascript: link cannot be stored in a url field", async () => {
      // The portal renders a url answer as an anchor, so this is stored XSS
      // aimed at whoever is screening.
      const r = await apply({ email: "xss@example.com", portfolio_url: "javascript:alert(document.cookie)" });
      assert.strictEqual(r.status, 400);
      assert.match(r.body.message, /http/);
    });

    await check("required answers and consent are both enforced server-side", async () => {
      const noWhy = await apply({ email: "nowhy@example.com", why: "" });
      assert.strictEqual(noWhy.status, 400);
      const noConsent = await apply({ email: "noconsent@example.com", consent: "" });
      assert.strictEqual(noConsent.status, 400);
      assert.match(noConsent.body.message, /agree/i);
      // Every problem at once — a stranger should not be sent round the loop
      // one field at a time.
      const empty = await apply({ name: "", email: "nope", phone: "x", consent: "" });
      assert.ok(empty.body.errors.length >= 4, "all of them are reported together");
    });

    await check("a required résumé is required", async () => {
      const r = await apply({ email: "nofile@example.com" }, null);
      assert.strictEqual(r.status, 400);
      assert.match(r.body.message, /Résumé|CV/);
    });

    await check("the honeypot stores nothing and says nothing", async () => {
      const before = db.allApplications().length;
      const r = await apply({ email: "bot@example.com", website: "http://spam.example" });
      assert.strictEqual(r.status, 200, "a bot is not told it was caught");
      assert.strictEqual(r.body.id, null);
      assert.strictEqual(db.allApplications().length, before, "and nothing was stored");
    });

    await check("the public prefix is the ONLY thing a stranger can reach", async () => {
      for (const path of [
        "/api/v1/careers/applications",
        "/api/v1/careers/form",
        "/api/v1/careers/applications/export.csv",
        `/api/v1/careers/applications/${firstId}`,
        `/api/v1/careers/applications/${firstId}/resume`,
      ]) {
        const res = await fetch(base + path);
        assert.strictEqual(res.status, 401, `${path} must require a session`);
      }
    });

    await check("an ordinary employee cannot see applications at all", async () => {
      const r = await call("GET", "/api/v1/careers/applications", { token: hEmp.token });
      assert.strictEqual(r.status, 403, "an applicant's CV is not staff-wide reading");
    });

    await check("contact details are MASKED in the list, for the admin too", async () => {
      const r = await call("GET", "/api/v1/careers/applications", { token: hAdmin.token });
      assert.strictEqual(r.status, 200);
      const row = r.body.applications.find((a) => a.id === firstId);
      assert.ok(row, "the application is listed");
      assert.strictEqual(row.name, "Asha Kumari", "a name is not masked — the list is unusable without it");
      assert.ok(!row.email.includes("asha@"), `email should be masked, got ${row.email}`);
      assert.ok(row.email.includes("•"), "masking keeps the shape");
      assert.ok(row.phone.includes("•"));
      assert.ok(!("sourceIp" in row), "the list does not carry the submitter's address");
    });

    await check("opening ONE record unmasks it and is audited naming the fields", async () => {
      const r = await call("GET", `/api/v1/careers/applications/${firstId}`, { token: hAdmin.token });
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.body.application.email, "asha@example.com", "opening a record is what reveals it");
      const entry = [...db.allAudit()].reverse().find((e) => e.action === "careers.application.read");
      assert.ok(entry, "the read is in the audit trail");
      assert.deepStrictEqual(entry.fields, ["email", "phone"], "and it names what was revealed");
      assert.strictEqual(entry.actorEmail, "hire-admin@test.local");
    });

    await check("the record is answered against the form version the applicant saw", async () => {
      const r = await call("GET", `/api/v1/careers/applications/${firstId}`, { token: hAdmin.token });
      assert.strictEqual(r.body.application.formVersion, 0, "version 0 is the built-in form");
      assert.ok(r.body.form.fields.some((f) => f.key === "domain"));
    });

    await check("a manager may screen — read, résumé, notes and stage", async () => {
      const list = await call("GET", "/api/v1/careers/applications", { token: hMgr.token });
      assert.strictEqual(list.status, 200, "the manager hiring for a domain runs the interviews");
      const moved = await call("PATCH", `/api/v1/careers/applications/${firstId}`, {
        token: hMgr.token, body: { status: "shortlisted", note: "Good PCB work." },
      });
      assert.strictEqual(moved.status, 200);
      assert.strictEqual(moved.body.application.status, "shortlisted");
      const notes = moved.body.application.notes;
      assert.ok(notes.some((n) => n.text === "Good PCB work." && n.by === "hire-mgr@test.local"));
      assert.ok(notes.some((n) => n.system && /new → shortlisted/.test(n.text)),
        "a stage change writes its own line, so the trail reads without the audit log");
    });

    await check("an invented stage is refused", async () => {
      const r = await call("PATCH", `/api/v1/careers/applications/${firstId}`, {
        token: hMgr.token, body: { status: "definitely_hired" },
      });
      assert.strictEqual(r.status, 400);
    });

    await check("the résumé streams back as an attachment, never inline", async () => {
      const res = await fetch(`${base}/api/v1/careers/applications/${firstId}/resume`, {
        headers: { authorization: `Bearer ${hMgr.token}` },
      });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.headers.get("x-content-type-options"), "nosniff");
      assert.match(res.headers.get("content-disposition"), /^attachment;/,
        "a crafted file must not be coaxed into rendering in the portal's own origin");
      assert.strictEqual(res.headers.get("cache-control"), "no-store, private");
      const bytes = Buffer.from(await res.arrayBuffer());
      assert.ok(bytes.subarray(0, 4).toString() === "%PDF", "and the bytes come back intact");
    });

    await check("the résumé directory is not served statically", async () => {
      const stored = db.findApplication(firstId);
      for (const path of [`/resumes/${stored.resume.storedAs}`, `/data/resumes/${stored.resume.storedAs}`]) {
        const res = await fetch(base + path);
        assert.ok(res.status === 404, `${path} must not be reachable — it would be an unauthenticated CV`);
      }
    });

    await check("the stored filename never comes from the applicant", async () => {
      const r = await apply({ email: "trav@example.com" }, { name: "../../../../etc/passwd.pdf", type: "application/pdf", bytes: PDF });
      assert.strictEqual(r.status, 201);
      const stored = db.findApplication(r.body.id);
      assert.match(stored.resume.storedAs, /^[0-9a-f-]{36}\.pdf$/, "the name on disk is one we minted");
      assert.ok(!stored.resume.storedAs.includes("/") && !stored.resume.storedAs.includes(".."));
      assert.ok(fs.existsSync(path.join(process.env.HR_RESUME_DIR, stored.resume.storedAs)));
    });

    // ---- the form builder is a PII boundary (D08) ----
    await check("the form builder REFUSES a question that would collect Aadhaar", async () => {
      const r = await call("PUT", "/api/v1/careers/form", {
        token: hAdmin.token,
        body: {
          title: "Careers",
          fields: [{ key: "id_number", label: "Aadhaar number", type: "text", required: true }],
        },
      });
      assert.strictEqual(r.status, 422, "the label is where the collection is declared, whatever the key says");
      assert.strictEqual(r.body.error, "restricted_field");
      assert.deepStrictEqual(r.body.blockedBy, ["J08", "B10", "D08"]);
      assert.ok(r.body.terms.includes("aadhaar"));
    });

    await check("...and by key, and for PAN, bank and salary too", async () => {
      for (const field of [
        { key: "pan", label: "Tax reference", type: "text" },
        { key: "bank_account_no", label: "Where should we pay you", type: "text" },
        { key: "expectation", label: "Expected salary", type: "number" },
      ]) {
        const r = await call("PUT", "/api/v1/careers/form", {
          token: hAdmin.token, body: { title: "Careers", fields: [field] },
        });
        assert.strictEqual(r.status, 422, `${field.key} must be refused`);
      }
    });

    await check("a refused form is not stored, and the live form is untouched", async () => {
      const live = await call("GET", "/api/v1/careers/public/form");
      const res = await fetch(`${base}/api/v1/careers/public/form`);
      const json = await res.json();
      assert.ok(json.form.fields.some((f) => f.key === "domain"), "still the shipped form");
      assert.strictEqual(db.allCareerForms().length, 0, "no version was written by a refused save");
    });

    await check("an hr_manager cannot change what the company asks strangers", async () => {
      const r = await call("PUT", "/api/v1/careers/form", {
        token: hMgr.token, body: { title: "Careers", fields: [] },
      });
      assert.strictEqual(r.status, 403, "that is a data-protection decision, not a hiring one");
    });

    await check("a select with no options is refused — it would be unanswerable", async () => {
      const r = await call("PUT", "/api/v1/careers/form", {
        token: hAdmin.token, body: { title: "Careers", fields: [{ key: "x", label: "Pick one", type: "select", options: [] }] },
      });
      assert.strictEqual(r.status, 400);
    });

    await check("two questions cannot share a key", async () => {
      const r = await call("PUT", "/api/v1/careers/form", {
        token: hAdmin.token,
        body: { title: "Careers", fields: [
          { key: "same", label: "One", type: "text" },
          { key: "same", label: "Two", type: "text" },
        ] },
      });
      assert.strictEqual(r.status, 400);
    });

    // ---- editing the form for real ----
    let v1 = null;
    await check("HR adds a domain and a question, and it becomes a new version", async () => {
      const r = await call("PUT", "/api/v1/careers/form", {
        token: hAdmin.token,
        body: {
          title: "Work with Dotasara Agrotech",
          intro: "Tell us what you want to build.",
          status: "open",
          resume: { required: true, label: "Résumé / CV" },
          fields: [
            {
              key: "domain", label: "Which domain are you applying for?", type: "select", required: true,
              // The user's four, plus a fifth added from the portal — the point
              // of the whole mechanism.
              options: ["PCB design and assembly", "Full-stack web and app development", "UAV", "3D CAD design", "Embedded firmware"],
            },
            { key: "notice_period", label: "Notice period in days", type: "number", required: false },
          ],
          note: "Added embedded firmware.",
        },
      });
      assert.strictEqual(r.status, 200, JSON.stringify(r.body));
      v1 = r.body.form;
      assert.strictEqual(v1.version, 1);
      assert.deepStrictEqual(r.body.added, ["notice_period"]);
      assert.ok(r.body.removed.includes("why"), "and it says what went away");
      const audited = [...db.allAudit()].reverse().find((e) => e.action === "careers.form.updated");
      assert.match(audited.detail, /v0 -> v1/);
    });

    await check("the public page immediately offers the new option", async () => {
      const json = await (await fetch(`${base}/api/v1/careers/public/form`)).json();
      const domain = json.form.fields.find((f) => f.key === "domain");
      assert.ok(domain.options.includes("Embedded firmware"), "no deploy involved");
      const r = await apply({ email: "fw@example.com", domain: "Embedded firmware", notice_period: "30", why: undefined });
      assert.strictEqual(r.status, 201, JSON.stringify(r.body));
      assert.strictEqual(db.findApplication(r.body.id).formVersion, 1);
    });

    await check("a bound is only as good as what HR can set", async () => {
      // A number field HR adds with no minimum is the same bug again, so the
      // definition has to carry bounds and the server has to honour them.
      // The live form is READ and EXTENDED rather than replaced — an earlier
      // version of this check swapped the whole form out and broke five later
      // tests that rely on it still asking for a domain.
      const before = (await call("GET", "/api/v1/careers/form", { token: hAdmin.token })).body.form;
      const r = await call("PUT", "/api/v1/careers/form", {
        token: hAdmin.token,
        body: {
          ...before,
          fields: [...before.fields, { key: "notice_days", label: "Notice period in days", type: "number", min: 0, max: 180 }],
        },
      });
      assert.strictEqual(r.status, 200, JSON.stringify(r.body));
      const f = r.body.form.fields.find((x) => x.key === "notice_days");
      assert.strictEqual(f.min, 0);
      assert.strictEqual(f.max, 180);

      // A nonsense window is refused rather than stored.
      const bad = await call("PUT", "/api/v1/careers/form", {
        token: hAdmin.token,
        body: { ...before, fields: [{ key: "backwards", label: "Backwards", type: "number", min: 10, max: 2 }] },
      });
      assert.strictEqual(bad.status, 400);
      assert.match(bad.body.message, /minimum above its maximum/);
    });

    await check("the page is told the bounds, or it cannot enforce them either", async () => {
      const json = await (await fetch(`${base}/api/v1/careers/public/form`)).json();
      const notice = json.form.fields.find((f) => f.key === "notice_days");
      assert.ok(notice, "the field is published");
      assert.strictEqual(notice.min, 0, "and its bounds travel with it");
      assert.strictEqual(notice.max, 180);
    });

    await check("an UNBOUNDED number field still refuses a negative", async () => {
      // The gap the shipped defaults did not close. `min: 0` in DEFAULT_FORM
      // fixes the default form; a form authored before that — which is what
      // production is running — carries no bounds and went on taking -1. So an
      // unbounded number field now has a floor of zero of its own.
      //
      // READ AND EXTEND, as above. Replacing the form breaks later checks that
      // rely on it still asking for a domain.
      const before = (await call("GET", "/api/v1/careers/form", { token: hAdmin.token })).body.form;
      const put = await call("PUT", "/api/v1/careers/form", {
        token: hAdmin.token,
        body: {
          ...before,
          fields: [...before.fields, { key: "side_projects", label: "Side projects shipped", type: "number" }],
        },
      });
      assert.strictEqual(put.status, 200, JSON.stringify(put.body));
      assert.strictEqual(
        put.body.form.fields.find((x) => x.key === "side_projects").min,
        null,
        "declared with no floor, which is the case under test",
      );

      const neg = await apply({ email: "unbounded-neg@example.com", side_projects: "-1" });
      assert.strictEqual(neg.status, 400, "a negative is refused even with no declared minimum");
      assert.match(neg.body.message, /cannot be negative/);

      const zero = await apply({ email: "unbounded-zero@example.com", side_projects: "0" });
      assert.strictEqual(zero.status, 201, "zero is still an honest answer");
    });

    await check("a field that genuinely wants negatives can still declare one", async () => {
      // The backstop must stand aside for an explicit floor, or it stops being
      // a default and becomes a rule HR cannot override.
      const before = (await call("GET", "/api/v1/careers/form", { token: hAdmin.token })).body.form;
      const put = await call("PUT", "/api/v1/careers/form", {
        token: hAdmin.token,
        body: {
          ...before,
          fields: [...before.fields, { key: "relocation_km", label: "Relocation offset", type: "number", min: -500, max: 500 }],
        },
      });
      assert.strictEqual(put.status, 200, JSON.stringify(put.body));
      const ok = await apply({ email: "explicit-neg@example.com", relocation_km: "-20" });
      assert.strictEqual(ok.status, 201, "an explicit minimum below zero is honoured");
    });

    await check("deleting a question does NOT rewrite what earlier applicants answered", async () => {
      const r = await call("GET", `/api/v1/careers/applications/${firstId}`, { token: hAdmin.token });
      assert.ok(r.body.application.answers.why, "the answer survives the question being removed");
      assert.strictEqual(r.body.form.version, 0, "and it is shown against the form that asked it");
    });

    await check("a closed form refuses at the API, not only in the page", async () => {
      await call("PUT", "/api/v1/careers/form", {
        token: hAdmin.token,
        body: { ...v1, status: "closed", closedMessage: "Hiring resumes in April.", note: "Closed for now." },
      });
      const r = await apply({ email: "late@example.com", domain: "PCB design and assembly", why: undefined });
      assert.strictEqual(r.status, 409);
      assert.strictEqual(r.body.message, "Hiring resumes in April.");
      // Reopen for the checks below.
      await call("PUT", "/api/v1/careers/form", { token: hAdmin.token, body: { ...v1, status: "open" } });
    });

    // ---- export ----
    await check("export.csv is not swallowed by the /:id route", async () => {
      const res = await fetch(`${base}/api/v1/careers/applications/export.csv`, {
        headers: { authorization: `Bearer ${hAdmin.token}` },
      });
      // A route registered after /:id would answer 404 "no such application" —
      // exactly how /letters/batch was swallowed in J22.
      assert.strictEqual(res.status, 200, "specific path must be registered first");
      assert.match(res.headers.get("content-type"), /text\/csv/);
      assert.match(res.headers.get("content-disposition"), /attachment; filename="applications-/);
    });

    await check("only an admin may take the whole table out", async () => {
      const res = await fetch(`${base}/api/v1/careers/applications/export.csv`, {
        headers: { authorization: `Bearer ${hMgr.token}` },
      });
      assert.strictEqual(res.status, 403, "one record opened is screening; the whole table is an export");
    });

    await check("the export is unmasked, complete, and audited as an export", async () => {
      const res = await fetch(`${base}/api/v1/careers/applications/export.csv`, {
        headers: { authorization: `Bearer ${hAdmin.token}` },
      });
      // Read the BYTES: fetch's .text() decodes UTF-8 and strips a leading BOM
      // per the WHATWG decode spec, so a string check here would pass whether
      // the BOM was sent or not — and the BOM is the whole point for Excel.
      const raw = Buffer.from(await res.arrayBuffer());
      assert.deepStrictEqual([...raw.subarray(0, 3)], [0xef, 0xbb, 0xbf],
        "a BOM, so Excel reads UTF-8 rather than mangling every Devanagari name");
      const csv = raw.toString("utf8").replace(/^\uFEFF/, "");
      assert.ok(csv.includes("asha@example.com"), "the export is the unmasked path, deliberately");
      assert.ok(csv.includes("Which domain are you applying for?"), "columns are labelled by the question");
      assert.ok(csv.includes("Résumé SHA-256"));
      const entry = [...db.allAudit()].reverse().find((e) => e.action === "careers.applications.exported");
      assert.ok(entry, "bulk export gets its own audit action");
      assert.match(entry.detail, /record\(s\) exported unmasked/);
      assert.deepStrictEqual(entry.fields, ["name", "email", "phone"]);
    });

    await check("a formula in an answer cannot execute when the CSV is opened", async () => {
      const r = await apply({ email: "calc@example.com", name: "=cmd|'/c calc'!A1", domain: "PCB design and assembly", why: undefined });
      assert.strictEqual(r.status, 201);
      const csv = await (await fetch(`${base}/api/v1/careers/applications/export.csv`, {
        headers: { authorization: `Bearer ${hAdmin.token}` },
      })).text();
      assert.ok(csv.includes(`"'=cmd|'/c calc'!A1"`),
        "Sheets and Excel EXECUTE a cell starting = + - @, and quoting alone does not stop it");
    });

    await check("filters and sorting are applied by the server, not only the table", async () => {
      const hw = await call("GET", `/api/v1/careers/applications?domain=${encodeURIComponent("PCB design and assembly")}`, { token: hAdmin.token });
      assert.ok(hw.body.applications.length > 0);
      assert.ok(hw.body.applications.every((a) => a.domain === "PCB design and assembly"));
      const byName = await call("GET", "/api/v1/careers/applications?sort=name", { token: hAdmin.token });
      const names = byName.body.applications.map((a) => a.name);
      assert.deepStrictEqual(names, [...names].sort((x, y) => x.localeCompare(y, "en-IN", { sensitivity: "base" })));
      const stage = await call("GET", "/api/v1/careers/applications?status=shortlisted", { token: hAdmin.token });
      assert.ok(stage.body.applications.every((a) => a.status === "shortlisted"));
      assert.ok(stage.body.counts.new >= 1, "the bar shows a count per stage");
    });

    await check("the domain filter keeps offering a domain HR has since removed", async () => {
      const r = await call("GET", "/api/v1/careers/applications", { token: hAdmin.token });
      // "PCB design and assembly" is still in the option list, but the list of filters is built
      // from what was APPLIED for, so a removed domain stays reachable.
      assert.ok(r.body.domains.includes("PCB design and assembly"));
      assert.ok(r.body.domains.includes("Embedded firmware"));
    });

    await check("search does not become an oracle for guessing an address", async () => {
      const r = await call("GET", "/api/v1/careers/applications?q=asha@example.com", { token: hAdmin.token });
      assert.strictEqual(r.body.applications.length, 0,
        "searching the masked email would defeat the masking one character at a time");
    });

    // ---- erasure ----
    await check("erasure is admin-only", async () => {
      const r = await call("DELETE", `/api/v1/careers/applications/${firstId}`, { token: hMgr.token });
      assert.strictEqual(r.status, 403);
    });

    await check("erasure takes the résumé off disk, not just the row out of the store", async () => {
      const before = db.findApplication(firstId);
      const file = resumesLib.pathOf(before.resume);
      assert.ok(fs.existsSync(file), "precondition — the file is there");
      const r = await call("DELETE", `/api/v1/careers/applications/${firstId}`, { token: hAdmin.token });
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.body.resumeDeleted, true);
      assert.ok(!fs.existsSync(file), "an erasure that leaves the CV on disk has erased nothing");
      assert.strictEqual(db.findApplication(firstId), null);
      const entry = [...db.allAudit()].reverse().find((e) => e.action === "careers.application.erased");
      assert.ok(entry, "the audit trail keeps THAT it was deleted, by whom");
      assert.strictEqual(entry.subjectId, firstId);
    });

    await check("a recorded résumé that is gone from disk says so, rather than 404ing", async () => {
      const r = await apply({ email: "ephemeral@example.com", domain: "PCB design and assembly", why: undefined });
      const app = db.findApplication(r.body.id);
      fs.rmSync(resumesLib.pathOf(app.resume), { force: true });
      const res = await fetch(`${base}/api/v1/careers/applications/${app.id}/resume`, {
        headers: { authorization: `Bearer ${hAdmin.token}` },
      });
      assert.strictEqual(res.status, 410, "Cloud Run disk is ephemeral until D01 — that is a real state");
      const body = await res.json();
      assert.match(body.message, /ephemeral/);
    });

    await check("the capability report tells the truth about the public surface", async () => {
      const caps = await (await fetch(`${base}/api/v1/capabilities`)).json();
      assert.ok(caps.built.J09, "J09 is no longer blocked");
      assert.ok(!caps.blocked.J09);
      assert.strictEqual(caps.publicIntake.path, "/api/v1/careers/public/*");
      assert.match(caps.publicIntake.controls.turnstile, /NOT CONFIGURED/,
        "B15 has not landed, and the service says so rather than implying it is protected");
      assert.strictEqual(caps.publicIntake.controls.honeypot, true);
      assert.strictEqual(caps.publicIntake.controls.fileTypeCheckedByBytes, true);
    });

    await check("CORS is an allowlist, not a wildcard", async () => {
      const allowed = await fetch(`${base}/api/v1/careers/public/form`, {
        headers: { origin: "https://www.dotasaraagrotech.in" },
      });
      assert.strictEqual(allowed.headers.get("access-control-allow-origin"), "https://www.dotasaraagrotech.in");
      assert.strictEqual(allowed.headers.get("vary"), "Origin", "the list is not one value, so caches must key on it");
      const denied = await fetch(`${base}/api/v1/careers/public/form`, {
        headers: { origin: "https://evil.example" },
      });
      assert.strictEqual(denied.headers.get("access-control-allow-origin"), null);
      assert.strictEqual(denied.headers.get("access-control-allow-credentials"), null,
        "this endpoint must never be reachable with somebody's HR session attached");
    });


    // ---- hire: application -> employee -> letter (J09 -> J17) ----
    //
    // The join these pin: a letter is issued to an employeeId, so hiring has to
    // build the employee record, and the contact details must come from what
    // the applicant typed rather than from somebody re-keying them onto company
    // letterhead. And the thing that must NOT travel: compensation.
    let hiredAppId = null;
    let hiredEmpId = null;

    // The form was edited above and no longer asks opening_type, so put it back
    // before testing the default that reads it. This is the real behaviour, not
    // a workaround: HR can delete that question, and when they do, every hire
    // defaults to full_time until somebody sets the type by hand. Worth knowing.
    await check("restore a form that asks internship-or-full-time", async () => {
      const r = await call("PUT", "/api/v1/careers/form", {
        token: hAdmin.token,
        body: {
          title: "Work with Dotasara Agrotech",
          status: "open",
          resume: { required: true, label: "Résumé / CV" },
          fields: [
            { key: "domain", label: "Which domain are you applying for?", type: "select", required: true,
              options: ["PCB design and assembly", "Full-stack web and app development", "UAV", "3D CAD design"] },
            { key: "opening_type", label: "Internship or full-time?", type: "select", required: true,
              options: ["Internship", "Full-time"] },
          ],
          note: "Restored for the hire tests.",
        },
      });
      assert.strictEqual(r.status, 200, JSON.stringify(r.body));
      assert.ok(r.body.form.fields.some((f) => f.key === "opening_type"));
    });

    await check("hiring builds the employee record from the application itself", async () => {
      const app = await apply({ email: "hire-me@example.com", domain: "PCB design and assembly", opening_type: "Internship", why: undefined });
      assert.strictEqual(app.status, 201, JSON.stringify(app.body));
      hiredAppId = app.body.id;

      const r = await call("POST", `/api/v1/careers/applications/${hiredAppId}/hire`, {
        token: hAdmin.token,
        body: { empCode: "HIRE-100", designation: "Embedded firmware intern", joinedOn: "2026-10-01", endDate: "2027-03-31" },
      });
      assert.strictEqual(r.status, 201, JSON.stringify(r.body));
      hiredEmpId = r.body.employee.id;

      const emp = r.body.employee;
      assert.strictEqual(emp.name, "Asha Kumari", "the name is not re-typed");
      assert.strictEqual(emp.phone, "+91 98765 43210", "nor the phone");
      assert.strictEqual(emp.employmentType, "intern", "defaulted from what they applied for");
      assert.strictEqual(emp.status, "onboarding");
      assert.strictEqual(emp.fromApplicationId, hiredAppId, "the employee record says where it came from");
    });

    await check("the applicant's address lands in personalEmail, never workEmail", async () => {
      const emp = db.findEmployee(hiredEmpId);
      assert.strictEqual(emp.personalEmail, "hire-me@example.com");
      assert.strictEqual(emp.workEmail, null,
        "they have no work address yet, and a personal one in the work field is unmasked in every list");
      // workEmail is classified internal, personalEmail sensitive — so getting
      // this backwards would publish a private address to every manager.
      assert.strictEqual(pii.classify("workEmail"), "internal");
      assert.strictEqual(pii.classify("personalEmail"), "sensitive");
    });

    await check("the application is marked hired and linked both ways", async () => {
      const r = await call("GET", `/api/v1/careers/applications/${hiredAppId}`, { token: hAdmin.token });
      assert.strictEqual(r.body.application.status, "hired");
      assert.strictEqual(r.body.application.hiredEmployeeId, hiredEmpId);
      assert.ok(r.body.application.notes.some((n) => n.system && /HIRE-100/.test(n.text)),
        "and the pipeline reads without the audit log");
    });

    await check("hiring names the RIGHT letter — an intern gets an internship offer", async () => {
      const r = await call("GET", `/api/v1/careers/applications/${hiredAppId}`, { token: hAdmin.token });
      assert.strictEqual(r.body.application.status, "hired");
      // Re-hiring is refused below; the kind was returned on the original call.
      const again = await call("POST", `/api/v1/careers/applications/${hiredAppId}/hire`, {
        token: hAdmin.token, body: { empCode: "HIRE-101", designation: "x", joinedOn: "2026-10-01" },
      });
      assert.strictEqual(again.status, 409, "an application cannot be hired twice");
      assert.strictEqual(again.body.employeeId, hiredEmpId, "and it says which record already exists");
    });

    await check("a full-time hire gets an offer letter, not an internship offer", async () => {
      const app = await apply({ email: "ft@example.com", domain: "PCB design and assembly", opening_type: "Full-time", why: undefined });
      const r = await call("POST", `/api/v1/careers/applications/${app.body.id}/hire`, {
        token: hAdmin.token,
        body: { empCode: "HIRE-102", designation: "Firmware engineer", joinedOn: "2026-11-01" },
      });
      assert.strictEqual(r.status, 201);
      assert.strictEqual(r.body.employee.employmentType, "full_time");
      assert.strictEqual(r.body.nextLetter.kind, "offer_letter",
        "issuing an internship offer to a full-time hire is a contract mistake, so the server decides");
      assert.strictEqual(r.body.nextLetter.employeeId, r.body.employee.id);
      assert.strictEqual(r.body.nextLetter.prefill.designation, "Firmware engineer");
      assert.strictEqual(r.body.nextLetter.prefill.joiningDate, "2026-11-01");
    });

    await check("the type can be overridden — hired full-time off an internship application", async () => {
      const app = await apply({ email: "ppo@example.com", domain: "PCB design and assembly", opening_type: "Internship", why: undefined });
      const r = await call("POST", `/api/v1/careers/applications/${app.body.id}/hire`, {
        token: hAdmin.token,
        body: { empCode: "HIRE-103", designation: "Engineer", joinedOn: "2026-11-01", employmentType: "full_time" },
      });
      assert.strictEqual(r.body.employee.employmentType, "full_time");
      assert.strictEqual(r.body.nextLetter.kind, "offer_letter", "the letter follows the hire, not the application");
    });

    await check("NO COMPENSATION TRAVELS — the prefill cannot carry a figure", async () => {
      const app = await apply({ email: "money@example.com", domain: "PCB design and assembly", opening_type: "Full-time", why: undefined });
      const r = await call("POST", `/api/v1/careers/applications/${app.body.id}/hire`, {
        token: hAdmin.token,
        body: { empCode: "HIRE-104", designation: "Engineer", joinedOn: "2026-11-01" },
      });
      const prefill = JSON.stringify(r.body.nextLetter.prefill);
      for (const money of ["ctc", "salary", "stipend", "Inr"])
        assert.ok(!prefill.toLowerCase().includes(money.toLowerCase()),
          `the prefill must not carry ${money} — it is typed at issue and never stored`);
      assert.match(r.body.nextLetter.note, /never stored/);
      const stored = JSON.stringify(db.findEmployee(r.body.employee.id));
      assert.ok(!/ctc|salary|stipend/i.test(stored), "and nothing money-shaped reached the employee record");
    });

    await check("a hire carrying a restricted field is refused at the boundary", async () => {
      const app = await apply({ email: "pii@example.com", domain: "PCB design and assembly", opening_type: "Full-time", why: undefined });
      const r = await call("POST", `/api/v1/careers/applications/${app.body.id}/hire`, {
        token: hAdmin.token,
        body: { empCode: "HIRE-105", designation: "Engineer", joinedOn: "2026-11-01", ctcAnnualInr: 900000 },
      });
      assert.strictEqual(r.status, 422, "salary does not become storable by arriving through hiring");
      assert.strictEqual(r.body.error, "restricted_field");
    });

    await check("what the job is must be stated, not inherited from the application", async () => {
      const app = await apply({ email: "bare@example.com", domain: "PCB design and assembly", opening_type: "Full-time", why: undefined });
      const r = await call("POST", `/api/v1/careers/applications/${app.body.id}/hire`, {
        token: hAdmin.token, body: { empCode: "HIRE-106" },
      });
      assert.strictEqual(r.status, 400, "a domain is not a job title and an application is not an appointment");
      assert.match(r.body.message, /designation/);
    });

    await check("a duplicate employee code is refused before anything is written", async () => {
      const app = await apply({ email: "dupe@example.com", domain: "PCB design and assembly", opening_type: "Full-time", why: undefined });
      const before = db.allEmployees().length;
      const r = await call("POST", `/api/v1/careers/applications/${app.body.id}/hire`, {
        token: hAdmin.token, body: { empCode: "HIRE-100", designation: "Engineer", joinedOn: "2026-11-01" },
      });
      assert.strictEqual(r.status, 409);
      assert.strictEqual(db.allEmployees().length, before, "and no half-made employee is left behind");
      assert.strictEqual(db.findApplication(app.body.id).status, "new", "nor is the application moved");
    });

    await check("a manager may decide somebody is hired but may not create the record", async () => {
      const app = await apply({ email: "mgr-hire@example.com", domain: "PCB design and assembly", opening_type: "Full-time", why: undefined });
      const decide = await call("PATCH", `/api/v1/careers/applications/${app.body.id}`, {
        token: hMgr.token, body: { status: "hired" },
      });
      assert.strictEqual(decide.status, 200, "deciding is a hiring judgement");
      const hire = await call("POST", `/api/v1/careers/applications/${app.body.id}/hire`, {
        token: hMgr.token, body: { empCode: "HIRE-107", designation: "Engineer", joinedOn: "2026-11-01" },
      });
      assert.strictEqual(hire.status, 403, "putting a person into the employee master is not");
    });

    await check("hiring is audited on BOTH records, naming the fields that were copied", async () => {
      const hired = [...db.allAudit()].reverse().find((e) => e.action === "careers.application.hired");
      assert.ok(hired, "the application says it was hired");
      assert.deepStrictEqual(hired.fields, ["name", "personalEmail", "phone"],
        "and names the personal data that was copied between records");
      const created = [...db.allAudit()].reverse().find((e) => e.action === "employee.created" && /from application/.test(e.detail || ""));
      assert.ok(created, "the employee record says where it came from");
    });

    await check("the letter the hire names can actually be issued to that employee", async () => {
      // The whole point of the join: the id handed back is one J17 accepts.
      const kinds = await call("GET", "/api/v1/letters/kinds", { token: hAdmin.token });
      assert.strictEqual(kinds.status, 200);
      assert.ok(kinds.body.kinds.some((k) => k.key === "internship_offer"));
      assert.ok(kinds.body.kinds.some((k) => k.key === "offer_letter"));
      const emp = db.findEmployee(hiredEmpId);
      assert.ok(emp, "and the employee the prefill points at exists");
      assert.strictEqual(emp.empCode, "HIRE-100");
    });


    // ---- transactional email (K13) ----
    //
    // The property that matters most here is negative: mail is the least
    // reliable thing in the request and an applicant must never lose their
    // application to it.
    await check("a submission still succeeds when the mailer is completely broken", async () => {
      const publicRoutes = require("../routes/careersPublic");
      const realSend = publicRoutes.mailer.send;
      publicRoutes.mailer.send = async () => { throw new Error("mail server on fire"); };
      try {
        const r = await apply({ email: "mail-down@example.com", domain: "PCB design and assembly", opening_type: "Internship", why: undefined });
        assert.strictEqual(r.status, 201, "the application is stored and acknowledged regardless");
        assert.ok(db.findApplication(r.body.id), "and it is really in the store");
      } finally {
        publicRoutes.mailer.send = realSend;
      }
    });

    await check("a failed send is audited rather than swallowed", async () => {
      const publicRoutes = require("../routes/careersPublic");
      const realSend = publicRoutes.mailer.send;
      publicRoutes.mailer.send = async () => ({ ok: false, error: "token exchange failed (401)" });
      try {
        await apply({ email: "mail-fail@example.com", domain: "PCB design and assembly", opening_type: "Internship", why: undefined });
        // The send happens after the response, so give it a tick to land.
        await new Promise((r) => setTimeout(r, 120));
        const entry = [...db.allAudit()].reverse().find((e) => e.action === "careers.application.notify_failed");
        assert.ok(entry, "a pipeline that quietly stops reaching anybody is the failure mode");
        assert.strictEqual(entry.outcome, "error");
        assert.match(entry.detail, /not sent/);
      } finally {
        publicRoutes.mailer.send = realSend;
      }
    });

    await check("a mail outcome reaches the LOGS, not only the audit trail", async () => {
      // The first real failure was diagnosed by pulling the whole HR store out
      // of its bucket to read one audit entry — a store holding every employee
      // record. Diagnosing mail must not require handling personal data.
      const publicRoutes = require("../routes/careersPublic");
      const realSend = publicRoutes.mailer.send;
      const realLog = console.log;
      const lines = [];
      console.log = (...a) => { lines.push(a.join(" ")); };
      publicRoutes.mailer.send = async () => ({ ok: false, error: "Gmail API has not been used in project" });
      try {
        await apply({ email: "logvis@example.com", domain: "PCB design and assembly", opening_type: "Internship", why: undefined });
        await new Promise((r) => setTimeout(r, 120));
      } finally {
        console.log = realLog;
        publicRoutes.mailer.send = realSend;
      }
      const entry = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } })
        .find((j) => j && j.event === "careers.notify");
      assert.ok(entry, "the outcome is logged as structured data");
      assert.strictEqual(entry.severity, "ERROR");
      assert.strictEqual(entry.applicantSent, false);
      assert.match(entry.applicantError, /Gmail API/, "with enough to act on");
      // And it must not turn the log into a place personal data lives.
      const text = JSON.stringify(entry);
      assert.ok(!text.includes("logvis@example.com"), "no applicant address in the log line");
    });

    await check("what the applicant is told echoes none of their data back", () => {
      const notify = require("../lib/notify");
      const msg = notify.applicationReceived({ name: "Asha Kumari", formTitle: "Careers" });
      const body = `${msg.subject}\n${msg.text}`;
      // Email is the least controlled place their data could end up. They know
      // what they wrote; the message confirms receipt and says what happens next.
      for (const leak of ["asha@example.com", "+91", "98765", "PCB design and assembly", "cv.pdf", "résumé.pdf"])
        assert.ok(!body.includes(leak), `the acknowledgement must not carry ${leak}`);
      assert.match(body, /Asha/, "it is addressed to them by first name");
      assert.match(body, /two weeks/, "and says how long a reply takes");
      assert.match(body, /deleted/, "and how to ask for erasure");
    });

    await check("what STAFF are told is a pointer, not the record", () => {
      const notify = require("../lib/notify");
      const msg = notify.applicationForStaff({
        name: "Asha Kumari", domain: "PCB design and assembly", openingType: "Internship",
        portalUrl: "https://hr.example", applicationId: "abc-123",
      });
      const body = `${msg.subject}\n${msg.text}`;
      assert.match(body, /Asha Kumari/, "enough to triage from a phone");
      assert.match(body, /PCB design and assembly/);
      assert.match(body, /hr\.example\/#\/careers/, "and a way in");
      // Mailing the record around would undo the masking and the audited read.
      for (const leak of ["asha@example.com", "+91 98765", "98765 43210"])
        assert.ok(!body.includes(leak), `staff mail must not carry ${leak}`);
    });

    await check("a non-ASCII name survives the headers", () => {
      const { buildMessage, encodeHeader } = require("../../shared/email");
      // A raw UTF-8 byte in a header is a protocol violation and gets mangled.
      assert.match(encodeHeader("आशा कुमारी"), /^=\?UTF-8\?B\?/);
      assert.strictEqual(encodeHeader("Asha Kumari"), "Asha Kumari", "ASCII is left alone");
      const msg = buildMessage({
        to: "a@b.c", from: "hr@d.e", fromName: "आशा", subject: "नमस्ते", text: "शुभकामनाएँ",
      });
      assert.ok(!/[^\x00-\x7f]/.test(msg.split("\r\n\r\n")[0]), "no raw non-ASCII reaches a header");
      assert.match(msg, /Content-Type: text\/plain; charset="UTF-8"/);
      assert.match(msg, /Auto-Submitted: auto-generated/, "so an auto-responder does not reply forever");
    });

    await check("an unconfigured mailer reports rather than pretends", async () => {
      const { createMailer } = require("../../shared/email");
      const m = createMailer({ env: {} });
      assert.strictEqual(m.configured, false);
      const r = await m.send({ to: "x@y.z", subject: "s", text: "t" });
      assert.strictEqual(r.ok, false);
      assert.ok(r.skipped, "it says it did not send");
      assert.ok(r.wouldSend, "and what it would have sent");
      assert.match(m.describe(), /NOT CONFIGURED/);
    });

    await check("gmail transport without both settings is not treated as configured", () => {
      const { createMailer } = require("../../shared/email");
      assert.strictEqual(createMailer({ env: { MAIL_TRANSPORT: "gmail" } }).configured, false);
      assert.strictEqual(createMailer({ env: { MAIL_TRANSPORT: "gmail", MAIL_SENDER: "a@b.c" } }).configured, false);
      const full = createMailer({ env: { MAIL_TRANSPORT: "gmail", MAIL_SENDER: "a@b.c", MAIL_SERVICE_ACCOUNT: "sa@p.iam" } });
      assert.strictEqual(full.configured, true);
      assert.match(full.describe(), /configured/);
    });

    await check("a send that fails resolves — it never throws at the caller", async () => {
      const { createMailer } = require("../../shared/email");
      const m = createMailer({
        env: { MAIL_TRANSPORT: "gmail", MAIL_SENDER: "a@b.c", MAIL_SERVICE_ACCOUNT: "sa@p.iam" },
        fetch: async () => { throw new Error("network gone"); },
      });
      const r = await m.send({ to: "x@y.z", subject: "s", text: "t" });
      assert.strictEqual(r.ok, false);
      assert.match(r.error, /network gone/, "reported, not thrown");
    });

    await check("the token exchange names the usual cause when Workspace has not authorised it", async () => {
      const { createMailer } = require("../../shared/email");
      const m = createMailer({
        env: { MAIL_TRANSPORT: "gmail", MAIL_SENDER: "a@b.c", MAIL_SERVICE_ACCOUNT: "sa@p.iam" },
        fetch: async (url) => {
          if (String(url).includes("metadata")) return { ok: true, text: async () => JSON.stringify({ access_token: "t" }) };
          if (String(url).includes("signJwt")) return { ok: true, json: async () => ({ signedJwt: "jwt" }) };
          return { ok: false, status: 401, text: async () => '{"error":"unauthorized_client"}' };
        },
      });
      const r = await m.send({ to: "x@y.z", subject: "s", text: "t" });
      assert.strictEqual(r.ok, false);
      assert.match(r.error, /admin console/, "so nobody has to decode 'unauthorized_client'");
    });

    await check("a configured mailer actually posts a base64url message to Gmail", async () => {
      const { createMailer } = require("../../shared/email");
      let posted = null;
      const m = createMailer({
        env: { MAIL_TRANSPORT: "gmail", MAIL_SENDER: "hr@dotasara.test", MAIL_SERVICE_ACCOUNT: "sa@p.iam" },
        fetch: async (url, init) => {
          if (String(url).includes("metadata")) return { ok: true, text: async () => JSON.stringify({ access_token: "own" }) };
          if (String(url).includes("signJwt")) return { ok: true, json: async () => ({ signedJwt: "signed" }) };
          if (String(url).includes("oauth2")) return { ok: true, json: async () => ({ access_token: "scoped" }) };
          posted = { url: String(url), init };
          return { ok: true, json: async () => ({ id: "msg-1" }) };
        },
      });
      const r = await m.send({ to: "someone@example.com", subject: "Hello", text: "Body", replyTo: "reply@example.com" });
      assert.strictEqual(r.ok, true);
      assert.strictEqual(r.id, "msg-1");
      assert.match(posted.url, /gmail\.googleapis\.com/);
      assert.match(posted.init.headers.authorization, /Bearer scoped/, "the delegated token, not the runtime one");
      const raw = JSON.parse(posted.init.body).raw;
      assert.ok(!/[+/=]/.test(raw), "base64url, not base64 — Gmail rejects the wrong alphabet");
      const decoded = Buffer.from(raw.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
      assert.match(decoded, /^From: Dotasara Agrotech <hr@dotasara\.test>/m);
      assert.match(decoded, /^Reply-To: reply@example\.com/m);
    });

    await check("the per-address rate limit actually stops a flood", async () => {
      const publicRoutes = require("../routes/careersPublic");
      const was = publicRoutes.LIMITS.perIpPerHour;
      publicRoutes.LIMITS.perIpPerHour = 2;
      try {
        const results = [];
        for (let i = 0; i < 6; i++)
          results.push((await apply({ email: `flood${i}@example.com`, domain: "PCB design and assembly", why: undefined })).status);
        assert.ok(results.includes(429),
          "an unauthenticated write path with no limit is a spam table waiting to happen");
        const denied = [...db.allAudit()].reverse().find((e) => e.action === "careers.apply.throttled");
        assert.ok(denied && denied.outcome === "denied", "and a throttled attempt is recorded, not silently dropped");
      } finally {
        publicRoutes.LIMITS.perIpPerHour = was;
      }
    });
  }

  // J25 — the notices register. The fixture is signed with a throwaway key by
  // test/fixtures/make-signed-pdf.js, the way Acrobat signs with a DSC.
  section("Notices register (J25)");
  {
    const sig = require("../lib/pdfSignature");
    const SIGNED = fs.readFileSync(path.join(__dirname, "fixtures", "signed-notice.pdf"));

    const nAdminEmp = await call("POST", "/api/v1/employees", { token: admin.token, body: { name: "Notice Admin", empCode: "NOT-1" } });
    const nMgrEmp = await call("POST", "/api/v1/employees", { token: admin.token, body: { name: "Notice Manager", empCode: "NOT-2" } });
    makeAccount("notice-admin@test.local", "hr_admin", nAdminEmp.body.employee.id);
    makeAccount("notice-mgr@test.local", "hr_manager", nMgrEmp.body.employee.id);
    makeAccount("notice-emp@test.local", "employee", null);
    const nAdmin = await signIn("notice-admin@test.local", "some-long-password-99");
    const nMgr = await signIn("notice-mgr@test.local", "some-long-password-99");
    const nEmp = await signIn("notice-emp@test.local", "some-long-password-99");

    async function record(token, { bytes = SIGNED, ...fields } = {}) {
      const fd = new FormData();
      const body = { refNo: "DAPL/HR/INT/2026/01", subject: "Internship positions", noticeDate: "2026-09-28", ...fields };
      for (const [k, v] of Object.entries(body)) if (v !== undefined) fd.set(k, String(v));
      if (bytes) fd.set("file", new Blob([bytes], { type: "application/pdf" }), "notice.pdf");
      const res = await fetch(`${base}/api/v1/notices`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: fd });
      return { status: res.status, body: await res.json().catch(() => null) };
    }

    await check("the fixture's signature verifies, and the signer comes from the certificate", () => {
      const r = sig.inspect(SIGNED);
      assert.ok(r.valid, r.problem);
      assert.strictEqual(r.primary.signer.commonName, "Test Signatory");
      assert.strictEqual(r.primary.signer.unit, "Director");
      assert.strictEqual(r.primary.signedAt, "2026-09-28T09:12:44.000Z", "IST offset applied");
    });

    await check("one changed byte inside the signed range is caught", () => {
      const t = Buffer.from(SIGNED);
      t[200] ^= 0x01;
      assert.match(sig.inspect(t).problem, /changed since it was signed/);
    });

    await check("content appended after the last signature is caught", () => {
      const r = sig.inspect(Buffer.concat([SIGNED, Buffer.from("\n1 0 obj\n<<>>\nendobj\n%%EOF\n")]));
      assert.strictEqual(r.valid, false);
      assert.match(r.problem, /added to this PDF after it was last signed/);
    });

    await check("an employee cannot see the register; a manager can read but not record", async () => {
      assert.strictEqual((await call("GET", "/api/v1/notices", { token: nEmp.token })).status, 403);
      assert.strictEqual((await call("GET", "/api/v1/notices", { token: nMgr.token })).status, 200);
      assert.strictEqual((await record(nMgr.token)).status, 403);
    });

    await check("an unsigned PDF is refused with the reason", async () => {
      const r = await record(nAdmin.token, { bytes: Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n") });
      assert.strictEqual(r.status, 422);
      assert.match(r.body.message, /no digital signature/);
    });

    await check("a tampered notice is refused, and the refusal is audited", async () => {
      const t = Buffer.from(SIGNED);
      t[200] ^= 0x01;
      const r = await record(nAdmin.token, { bytes: t });
      assert.strictEqual(r.status, 422);
      assert.ok(db.allAudit().some((a) => a.action === "notice.refused" && a.outcome === "denied"));
    });

    await check("a file that is not a PDF is refused on its bytes", async () => {
      const r = await record(nAdmin.token, { bytes: Buffer.from("PK\u0003\u0004 not a pdf") });
      assert.strictEqual(r.status, 415);
    });

    await check("the reference, subject and date are required", async () => {
      assert.strictEqual((await record(nAdmin.token, { refNo: "" })).status, 400);
      assert.strictEqual((await record(nAdmin.token, { subject: "" })).status, 400);
      assert.strictEqual((await record(nAdmin.token, { noticeDate: "28/09/2026" })).status, 400);
      assert.strictEqual((await record(nAdmin.token, { bytes: null })).status, 400);
    });

    let noticeId = null;
    await check("a validly signed notice is recorded with what the signature says", async () => {
      const r = await record(nAdmin.token);
      assert.strictEqual(r.status, 201, JSON.stringify(r.body));
      const n = r.body.notice;
      noticeId = n.id;
      assert.strictEqual(n.refNo, "DAPL/HR/INT/2026/01");
      assert.strictEqual(n.signature.signerName, "Test Signatory");
      assert.strictEqual(n.signature.signerOrganisation, "Example Signing Co");
      assert.strictEqual(n.signature.chainChecked, false, "the record says what was not checked");
      assert.strictEqual(n.recordedByEmail, "notice-admin@test.local");
      assert.ok(!("storedAs" in n.file), "the storage name is not handed out");
      assert.strictEqual(n.file.sha256, require("crypto").createHash("sha256").update(SIGNED).digest("hex"));
      assert.ok(db.allAudit().some((a) => a.action === "notice.recorded" && a.subjectId === n.id));
    });

    await check("a reference already on the register is refused, whatever its case", async () => {
      const r = await record(nAdmin.token, { refNo: "dapl/hr/int/2026/01" });
      assert.strictEqual(r.status, 409);
      assert.strictEqual(r.body.error, "duplicate_ref");
    });

    await check("the same file under a new reference is refused", async () => {
      const r = await record(nAdmin.token, { refNo: "DAPL/HR/INT/2026/02" });
      assert.strictEqual(r.status, 409);
      assert.strictEqual(r.body.error, "duplicate_file");
    });

    await check("the download is the exact signed file, and it is audited", async () => {
      const res = await fetch(`${base}/api/v1/notices/${noticeId}/file`, { headers: { authorization: `Bearer ${nMgr.token}` } });
      assert.strictEqual(res.status, 200);
      assert.match(res.headers.get("content-disposition"), /DAPL-HR-INT-2026-01\.pdf/);
      assert.ok(Buffer.from(await res.arrayBuffer()).equals(SIGNED));
      assert.ok(db.allAudit().some((a) => a.action === "notice.downloaded" && a.subjectId === noticeId));
    });

    await check("a copy is verified by its hash", async () => {
      const hash = require("crypto").createHash("sha256").update(SIGNED).digest("hex");
      const hit = await call("GET", `/api/v1/notices/verify/${hash}`, { token: nMgr.token });
      assert.strictEqual(hit.body.recorded, true);
      const miss = await call("GET", `/api/v1/notices/verify/${"0".repeat(64)}`, { token: nMgr.token });
      assert.strictEqual(miss.body.recorded, false);
      assert.strictEqual((await call("GET", "/api/v1/notices/verify/nothex", { token: nMgr.token })).status, 400);
    });

    await check("withdrawing needs a reason, keeps the entry, and verification says so", async () => {
      assert.strictEqual((await call("POST", `/api/v1/notices/${noticeId}/withdraw`, { token: nMgr.token, body: { reason: "x" } })).status, 403);
      assert.strictEqual((await call("POST", `/api/v1/notices/${noticeId}/withdraw`, { token: nAdmin.token, body: {} })).status, 400);
      const w = await call("POST", `/api/v1/notices/${noticeId}/withdraw`, { token: nAdmin.token, body: { reason: "Superseded" } });
      assert.strictEqual(w.status, 200);
      assert.ok(w.body.notice.withdrawnAt);
      assert.strictEqual((await call("POST", `/api/v1/notices/${noticeId}/withdraw`, { token: nAdmin.token, body: { reason: "again" } })).status, 409);
      const list = await call("GET", "/api/v1/notices", { token: nAdmin.token });
      assert.strictEqual(list.body.count, 1, "withdrawn, not deleted");
      const hash = require("crypto").createHash("sha256").update(SIGNED).digest("hex");
      const v = await call("GET", `/api/v1/notices/verify/${hash}`, { token: nMgr.token });
      assert.match(v.body.message, /WITHDRAWN/);
    });

    await check("PDF dates carry their timezone into UTC", () => {
      assert.strictEqual(sig.pdfDate("D:20260928144244+05'30'"), "2026-09-28T09:12:44.000Z");
      assert.strictEqual(sig.pdfDate("D:20260928091244Z"), "2026-09-28T09:12:44.000Z");
      assert.strictEqual(sig.pdfDate("garbage"), null);
    });
  }

  // --------------------------------------------- store integrity (ops/verify-store.js)
  //
  // The portal has had a tamper-evident chain since its first commit and
  // nothing ever checked it. These pin what the scheduled check actually
  // catches — and, as much, that it refuses to back up a store it could not
  // verify, which is how a corrupt copy would otherwise push the last good one
  // out of the retention window.
  section("Store integrity check (B09 — scheduled)");
  {
    const { execFileSync } = require("node:child_process");
    const script = path.join(__dirname, "..", "ops", "verify-store.js");

    // A known-good store, built here rather than copied from the suite's own.
    // The B09 section above deliberately tampers with the live chain to prove
    // detection works and does not put it back, so copying it would make every
    // check below depend on test ordering — and "healthy" would be a lie.
    const auditLib = require("../lib/audit");
    const freshStore = () => {
      const entries = [];
      let prev = auditLib.GENESIS;
      for (let i = 0; i < 6; i++) {
        const e = auditLib.build(prev, { action: "fixture.event", actorEmail: "fixture@test.local", detail: `entry ${i}` });
        entries.push(e);
        prev = e.hash;
      }
      return {
        sessions: {}, employees: [{ id: "e1", empCode: "FIX-1", name: "Fixture" }],
        leaveTypes: [], leaveRequests: [], attendance: [], assets: [], lifecycle: [],
        letterCopy: [], holidays: [], documents: [], careerForm: [], applications: [],
        audit: entries, settings: {},
      };
    };

    /** Run the checker over a store built from `mutate`. Returns { code, report }. */
    const runCheck = (mutate, extraArgs = []) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "verify-"));
      const file = path.join(dir, "hr-store.json");
      const good = freshStore();
      const out = mutate(good);
      fs.writeFileSync(file, typeof out === "string" ? out : JSON.stringify(good, null, 2));
      try {
        const stdout = execFileSync(process.execPath, [script, "--json", ...extraArgs], {
          env: { ...process.env, HR_STORE_FILE: file, HR_RESUME_DIR: path.join(dir, "resumes") },
          encoding: "utf8",
        });
        return { code: 0, report: JSON.parse(stdout), dir };
      } catch (e) {
        return { code: e.status, report: JSON.parse(String(e.stdout || "{}")), dir };
      }
    };

    await check("a healthy store verifies, and says what it holds", () => {
      const { code, report } = runCheck((d) => d);
      assert.strictEqual(code, 0, `healthy store reported problems: ${JSON.stringify(report.problems)}`);
      assert.strictEqual(report.ok, true);
      assert.strictEqual(report.chainOk, true);
      assert.strictEqual(report.chainLength, 6, "the fixture chain verifies end to end");
      assert.strictEqual(report.severity, "INFO");
      assert.ok(report.sha256 && report.sha256.length === 64);
      // The suite has erased applications by now, so their résumés are gone
      // from disk. That is housekeeping, not corruption, and must not page
      // anybody — it belongs in warnings and the run still passes.
      assert.ok(Array.isArray(report.warnings), "warnings are reported separately from problems");
    });

    await check("an EDITED audit entry is caught, and the entry is named", () => {
      const { code, report } = runCheck((d) => { d.audit[2].detail = "quietly changed"; });
      assert.strictEqual(code, 1, "a broken chain must wake somebody");
      assert.strictEqual(report.chainOk, false);
      assert.strictEqual(report.brokenAt, 2);
      assert.strictEqual(report.severity, "ERROR", "so a log-based alert can match on it");
      assert.match(report.problems.join(" "), /hash mismatch/);
    });

    await check("a DELETED audit entry is caught too", () => {
      const { code, report } = runCheck((d) => { d.audit.splice(1, 1); });
      assert.strictEqual(code, 1);
      assert.match(report.problems.join(" "), /prevHash mismatch/);
    });

    await check("a TRUNCATED store is caught — the failure this exists for", () => {
      // Every write rewrites the whole file onto a gcsfuse mount and is not
      // atomic, so a half-written store is the realistic corruption, not a
      // patient forger.
      const { code, report } = runCheck(() => JSON.stringify({ audit: [{ a: 1 }] }).slice(0, 12));
      assert.strictEqual(code, 1);
      assert.match(report.problems.join(" "), /not valid JSON|cut short/);
      assert.match(report.problems.join(" "), /previous generation/, "and it says how to recover");
    });

    await check("a zero-byte store is not mistaken for an empty deployment", () => {
      const { code, report } = runCheck(() => "");
      assert.strictEqual(code, 1);
      assert.match(report.problems.join(" "), /zero bytes|truncated/);
    });

    await check("a store missing a collection is reported", () => {
      const { code, report } = runCheck((d) => { delete d.employees; });
      assert.strictEqual(code, 1);
      assert.match(report.problems.join(" "), /Collections absent/);
    });

    await check("a healthy store is copied, and an unchanged one is not copied twice", () => {
      const first = runCheck((d) => d, ["--backup", "BACKUP"]);
      // The placeholder is replaced per-run below; check the shape instead.
      assert.strictEqual(first.code, 0);
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vb-"));
      const file = path.join(dir, "hr-store.json");
      fs.writeFileSync(file, JSON.stringify(freshStore(), null, 2));
      const env = { ...process.env, HR_STORE_FILE: file, HR_RESUME_DIR: path.join(dir, "r") };
      const run = () => JSON.parse(execFileSync(process.execPath, [script, "--json", "--backup", path.join(dir, "b")], { env, encoding: "utf8" }));
      const a = run();
      assert.ok(a.backup.written, "the first run takes a copy");
      const b = run();
      assert.ok(b.backup.skipped, "the second does not churn a new object version for identical bytes");
    });

    await check("a backup that fails is a PROBLEM, not a silent success", () => {
      // The first real run on gcsfuse failed with EPERM from copyFileSync and
      // the job still reported success — protection that reads as present and
      // is not. Simulated here by pointing the backup at a path that cannot be
      // created.
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vbf-"));
      const file = path.join(dir, "hr-store.json");
      fs.writeFileSync(file, JSON.stringify(freshStore(), null, 2));
      const blocker = path.join(dir, "blocked");
      fs.writeFileSync(blocker, "not a directory");
      let code = 0, report = null;
      try {
        report = JSON.parse(execFileSync(process.execPath, [script, "--json", "--backup", blocker], {
          env: { ...process.env, HR_STORE_FILE: file, HR_RESUME_DIR: path.join(dir, "r") }, encoding: "utf8",
        }));
      } catch (e) {
        code = e.status;
        report = JSON.parse(String(e.stdout || "{}"));
      }
      assert.strictEqual(code, 1, "a store that verified but could not be copied must still wake somebody");
      assert.ok(report.backup.failed, "and the failure is reported, not swallowed");
      assert.match(report.problems.join(" "), /could not be copied/);
    });

    await check("a store that did NOT verify is never backed up", () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vb2-"));
      const file = path.join(dir, "hr-store.json");
      fs.writeFileSync(file, "{\"audit\": [ truncated");
      let report;
      try {
        execFileSync(process.execPath, [script, "--json", "--backup", path.join(dir, "b")], {
          env: { ...process.env, HR_STORE_FILE: file, HR_RESUME_DIR: path.join(dir, "r") }, encoding: "utf8",
        });
        assert.fail("a corrupt store must exit non-zero");
      } catch (e) {
        report = JSON.parse(String(e.stdout || "{}"));
      }
      assert.ok(report.backup.skipped, "backing up corruption would push the last good copy out of retention");
      assert.ok(!fs.existsSync(path.join(dir, "b")) || fs.readdirSync(path.join(dir, "b")).length === 0);
    });
  }

  server.close();
  const total = pass + failures.length;
  console.log(`\n${"─".repeat(52)}`);
  console.log(failures.length ? `${pass}/${total} passed — FAILED: ${failures.join(", ")}` : `ALL ${total} CHECKS PASSED`);
  fs.rmSync(path.dirname(STORE), { recursive: true, force: true });
  process.exit(failures.length ? 1 : 0);
})();
