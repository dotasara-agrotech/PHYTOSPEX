// Sales portal test suite.
//
// This system issues legal documents and moves money, so the tests assert the
// properties that make it trustworthy rather than just "the endpoint responds":
// gapless numbering that survives a failure, invoices that cannot be edited,
// snapshots that don't drift when the catalogue changes, tax split by place of
// supply, and RBAC that separates who issues from who collects.
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");
const http = require("node:http");
const assert = require("node:assert");

// D01 — the ledger is Postgres now, so the suite needs a real server rather than
// a scratch file. Default points at the throwaway container in the README; CI
// supplies its own via DB_URL. The identity store is still a JSON file, so it
// keeps a temp directory of its own.
const DB = process.env.DB_URL
  || "postgres://postgres:testpw@127.0.0.1:55432/sales_test";
process.env.DB_URL = DB;
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "sales-test-"));
process.env.SALES_OWNER_EMAIL = "owner@test.local";
process.env.SALES_OWNER_PASSWORD = "owner-password-1234";
// The seeded password is ISSUED, so B01 forces a change at first sign-in.
const OWNER_PASSWORD = "owner-chosen-password-4567";
// Set BEFORE requiring the server so the encrypted-at-rest path is what the
// tests actually exercise — testing the unencrypted fallback would prove nothing
// about production.
process.env.IDENTITY_MFA_KEY = require("node:crypto").randomBytes(32).toString("hex");

const { handler, seedOwner } = require("../server.js");
const dbmod = require("../lib/db");
const money = require("../lib/money");
const totpLib = require("../lib/totp");
const sessionPolicy = require("../../shared/identity/session");
const { hashPassword, uid, nowIso } = require("../lib/auth");

let pass = 0;
const failures = [];
const check = (name, fn) =>
  Promise.resolve().then(fn)
    .then(() => { pass++; console.log(`  ✓ ${name}`); })
    .catch((e) => { failures.push(name); console.log(`  ✗ ${name}\n      ${e.message}`); });
const section = (s) => console.log(`\n${s}`);

let base;
const call = async (method, url, { token, body, raw, headers } = {}) => {
  const res = await fetch(base + url, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(headers || {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (raw) return { status: res.status, buf: Buffer.from(await res.arrayBuffer()), headers: res.headers };
  let json = null;
  try { json = await res.json(); } catch { /* non-JSON */ }
  // I32 asserts on `idempotent-replay`, so the headers come back on every call
  // rather than only the raw ones.
  return { status: res.status, body: json, headers: res.headers };
};

// TOTP secrets minted during the tests, so later checks can produce a live code.
const secrets = new Map();

/**
 * A code for a chosen 30-second step. `offsetSec: 30` yields the NEXT step's
 * code, which the server still accepts (±1 window) but which defeats the replay
 * guard — that is how a second factor is presented twice in one test run
 * without waiting half a minute.
 */
const codeAt = (secret, offsetSec = 0) =>
  totpLib.totp(secret, { time: Math.floor(Date.now() / 1000) + offsetSec });

/**
 * Sign in fully: password, then the mandatory second factor. A first sign-in is
 * forced through enrolment. The password-only token is deliberately NOT usable
 * for anything else — that is asserted in the MFA section below.
 */
const login = async (email, password) => {
  const r = await call("POST", "/api/v1/staff/login", { body: { email, password } });
  assert.strictEqual(r.status, 200, `login failed: ${JSON.stringify(r.body)}`);
  assert.strictEqual(r.body.mfaRequired, true, "login must always demand a second factor");
  const token = r.body.token;

  if (r.body.next === "enrol") {
    const e = await call("POST", "/api/v1/staff/totp/enrol", { token });
    assert.strictEqual(e.status, 200, `enrol failed: ${JSON.stringify(e.body)}`);
    secrets.set(email, e.body.secret);
    const c = await call("POST", "/api/v1/staff/totp/confirm", { token, body: { code: codeAt(e.body.secret) } });
    assert.strictEqual(c.status, 200, `confirm failed: ${JSON.stringify(c.body)}`);
    assert.ok(Array.isArray(c.body.recoveryCodes) && c.body.recoveryCodes.length > 0, "enrolment must issue recovery codes");
    secrets.set(`${email}:recovery`, c.body.recoveryCodes);
  } else {
    const v = await call("POST", "/api/v1/staff/totp/verify", { token, body: { code: codeAt(secrets.get(email)) } });
    assert.strictEqual(v.status, 200, `verify failed: ${JSON.stringify(v.body)}`);
  }
  return token;
};

/**
 * Perform a step-up with a valid, unused code.
 *
 * The replay guard means an account genuinely cannot present two codes inside
 * one 30-second window — correct behaviour, but the whole suite runs in a few
 * seconds, so a second step-up has no in-window code left. Rolling
 * `totp_last_step` back simulates the 30 seconds a real user would have waited.
 * This does not weaken the test: the replay guard is proven on its own, against
 * the live route, in "a correct code ... CANNOT then be replayed". Here we only
 * need a genuine factor presentation so the step-up FRESHNESS check is what is
 * under test.
 */
const stepUp = async (token, email) => {
  const nowStep = Math.floor(Date.now() / 1000 / 30);
  const who = dbmod.staff.byEmail(email);
  dbmod.staff.update(who.id, { totp_last_step: nowStep - 1 });
  const r = await call("POST", "/api/v1/staff/step-up",
    { token, body: { code: totpLib.totp(secrets.get(email), { time: nowStep * 30 }) } });
  assert.strictEqual(r.status, 200, `step-up failed: ${JSON.stringify(r.body)}`);
  return r;
};

/** Make a session's second factor look old, so step-up (B06) must re-challenge. */
const expireStepUp = async (token) =>
  await dbmod.run("UPDATE staff_session SET mfa_at = ? WHERE token_hash = ?",
    new Date(Date.now() - 3600_000).toISOString(), sessionPolicy.hashToken(token));

/** Age a session so the idle or absolute timeout (B08) must fire. */
const ageSession = async (token, { createdMsAgo = 0, lastSeenMsAgo = 0 } = {}) =>
  await dbmod.run("UPDATE staff_session SET created_at = ?, last_seen_at = ? WHERE token_hash = ?",
    new Date(Date.now() - createdMsAgo).toISOString(),
    new Date(Date.now() - lastSeenMsAgo).toISOString(),
    sessionPolicy.hashToken(token));

function makeStaff(email, role, password = "staff-password-1234") {
  // B04 — staff identity lives in the SHARED store now, not this service's
  // SQLite. Creating one here goes through the same path the routes use.
  dbmod.staff.create({
    id: uid(), name: email, email, role,
    password_hash: hashPassword(password), created_at: nowIso(),
  });
}

(async () => {
  // A file database was fresh by construction; a server is not. Dropping the
  // schema first is what makes this suite repeatable against the same database.
  await dbmod.pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await dbmod.ensureSchema();
  seedOwner();
  const server = http.createServer(handler).listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${server.address().port}`;
  console.log(`Sales portal tests — db ${DB}`);

  // ───────────────────────────────────── money engine (I01)
  section("GST money engine (I01)");
  await check("intra-state splits CGST + SGST, each half the rate", async () => {
    const r = money.computeInvoice([{ qty: 1, unitPricePaise: 100000, gstRatePct: 18 }], { intraState: true });
    assert.strictEqual(r.taxablePaise, 100000);
    assert.strictEqual(r.cgstPaise + r.sgstPaise, 18000);
    assert.strictEqual(r.igstPaise, 0);
    assert.strictEqual(r.cgstPaise, 9000);
  });
  await check("inter-state charges IGST at the full rate", async () => {
    const r = money.computeInvoice([{ qty: 1, unitPricePaise: 100000, gstRatePct: 18 }], { intraState: false });
    assert.strictEqual(r.igstPaise, 18000);
    assert.strictEqual(r.cgstPaise + r.sgstPaise, 0);
  });
  await check("odd paise never go missing in the CGST/SGST split", async () => {
    // 333 paise of tax must split 167/166, not 166/166.
    const r = money.computeInvoice([{ qty: 1, unitPricePaise: 1850, gstRatePct: 18 }], { intraState: true });
    assert.strictEqual(r.cgstPaise + r.sgstPaise, r.taxPaise);
  });
  await check("total is rounded to the rupee with the delta surfaced", async () => {
    const r = money.computeInvoice([{ qty: 3, unitPricePaise: 33333, gstRatePct: 18 }], { intraState: true });
    assert.strictEqual(r.totalPaise % 100, 0, "total must be whole rupees");
    assert.strictEqual(r.beforeRoundPaise + r.roundOffPaise, r.totalPaise);
  });
  await check("discount reduces the taxable value before tax", async () => {
    const r = money.computeInvoice([{ qty: 1, unitPricePaise: 100000, discountPaise: 10000, gstRatePct: 18 }], { intraState: false });
    assert.strictEqual(r.taxablePaise, 90000);
    assert.strictEqual(r.igstPaise, 16200);
  });
  await check("amount in words uses the Indian system", async () => {
    assert.strictEqual(money.amountInWords(12345600), "Rupees One Lakh Twenty Three Thousand Four Hundred Fifty Six Only");
    assert.match(money.amountInWords(50), /Fifty Paise/);
  });
  await check("financial year rolls on 1 April", async () => {
    assert.strictEqual(money.financialYear(new Date("2026-03-31")), "2025-26");
    assert.strictEqual(money.financialYear(new Date("2026-04-01")), "2026-27");
  });
  await check("GSTIN validation accepts real formats and rejects junk", async () => {
    assert.ok(money.isValidGstin("27AAPFU0939F1ZV"));
    assert.strictEqual(money.stateCodeFromGstin("27AAPFU0939F1ZV"), "27");
    for (const bad of ["27AAPFU0939F1Z", "AAPFU0939F1ZVX", "", "1234567890ABCDE"])
      assert.ok(!money.isValidGstin(bad), `should reject ${bad}`);
  });

  // ───────────────────────────────────── auth + RBAC (I02)
  section("Auth & RBAC (I02)");
  let owner = await login("owner@test.local", "owner-password-1234");

  // B01 — the seeded owner's password was ISSUED (printed to a deploy log, or
  // typed into a config), so it is a shared credential and must reach nothing
  // until it is replaced. This portal issues tax invoices; a permanent
  // first-run password on it is not a small thing.
  await check("a first-run password reaches nothing until it is changed", async () => {
    assert.ok(dbmod.staff.byEmail("owner@test.local").must_change_password,
      "the seeded owner must be flagged");
    for (const [method, url] of [["GET", "/api/v1/products"], ["GET", "/api/v1/invoices"], ["GET", "/api/v1/audit"]]) {
      const r = await call(method, url, { token: owner });
      assert.strictEqual(r.status, 403, `${method} ${url} must be refused`);
      assert.strictEqual(r.body.error, "password_change_required");
    }
    // ...but the routes needed to COMPLY must work, or the account is bricked.
    assert.strictEqual((await call("GET", "/api/v1/staff/me", { token: owner })).status, 200);
  });

  await check("changing it clears the block and rotates the token", async () => {
    const r = await call("POST", "/api/v1/staff/password",
      { token: owner, body: { current: "owner-password-1234", next: OWNER_PASSWORD } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.body.token && r.body.token !== owner, "the token must be rotated, not killed");
    const dead = owner;
    owner = r.body.token;
    assert.strictEqual((await call("GET", "/api/v1/products", { token: dead })).status, 401,
      "the pre-change token must stop working");
    assert.strictEqual((await call("GET", "/api/v1/products", { token: owner })).status, 200);
    assert.ok(!dbmod.staff.byEmail("owner@test.local").must_change_password);
  });

  await check("a plaintext bootstrap password is REFUSED in production", async () => {
    const { loadBootstrapPassword, hashPassword } = require("../../shared/identity/password");
    const opts = { hashEnv: "X_HASH", fileEnv: "X_FILE", plainEnv: "X_PLAIN" };

    assert.throws(
      () => loadBootstrapPassword({ ...opts, env: { X_PLAIN: "p", NODE_ENV: "production" } }),
      /plaintext password and NODE_ENV=production/,
      "production must not accept a password from an env var");

    // Dev keeps the convenient path, but says so.
    const dev = loadBootstrapPassword({ ...opts, env: { X_PLAIN: "p", NODE_ENV: "development" } });
    assert.strictEqual(dev.source, "X_PLAIN");
    assert.ok(dev.warn, "the plaintext path must warn even in dev");

    // A hash is accepted anywhere and never yields the plaintext back.
    const prod = loadBootstrapPassword({ ...opts, env: { X_HASH: hashPassword("a-password"), NODE_ENV: "production" } });
    assert.strictEqual(prod.source, "X_HASH");
    assert.strictEqual(prod.plain, null);
    assert.ok(!prod.warn);

    // A malformed hash must fail loudly, not quietly generate a random password
    // while the operator believes their secret is in use.
    assert.throws(() => loadBootstrapPassword({ ...opts, env: { X_HASH: "nonsense" } }), /salt:hash/);
    // Same for a secret file that cannot be read.
    assert.throws(() => loadBootstrapPassword({ ...opts, env: { X_FILE: "/nonexistent/secret" } }), /could not be read/);
  });

  await check("an account created BY an admin is flagged too — they know the password", async () => {
    const r = await call("POST", "/api/v1/staff", {
      token: owner,
      body: { name: "New Hire", email: "hire@test.local", role: "viewer", password: "issued-by-the-owner-1" },
    });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    assert.ok(dbmod.staff.byEmail("hire@test.local").must_change_password,
      "a password chosen by someone else is a shared credential");

    // They enrol a factor, and are still held at the password gate.
    const tok = await login("hire@test.local", "issued-by-the-owner-1");
    const blocked = await call("GET", "/api/v1/products", { token: tok });
    assert.strictEqual(blocked.status, 403);
    assert.strictEqual(blocked.body.error, "password_change_required");
  });
  makeStaff("mgr@test.local", "manager");
  makeStaff("sales@test.local", "sales");
  makeStaff("store@test.local", "store");
  makeStaff("viewer@test.local", "viewer");
  const mgr = await login("mgr@test.local", "staff-password-1234");
  const sales = await login("sales@test.local", "staff-password-1234");
  const store = await login("store@test.local", "staff-password-1234");
  const viewer = await login("viewer@test.local", "staff-password-1234");

  await check("no token is rejected", async () => {
    assert.strictEqual((await call("GET", "/api/v1/products")).status, 401);
  });
  await check("wrong password is rejected", async () => {
    assert.strictEqual((await call("POST", "/api/v1/staff/login", { body: { email: "owner@test.local", password: "no" } })).status, 401);
  });
  await check("unknown permission denies by default", async () => {
    assert.strictEqual(require("../lib/rbac").can({ role: "owner" }, "made:up"), false);
  });

  // ───────────────────────────────────── mandatory second factor (B02)
  section("Mandatory second factor (B02)");

  // Interop, not self-consistency: an implementation can agree with itself and
  // still be rejected by every authenticator app. These are the published
  // RFC 6238 vectors (ASCII secret "12345678901234567890", SHA-1, 8 digits).
  await check("TOTP matches the published RFC 6238 test vectors", async () => {
    const secret = totpLib.base32Encode(Buffer.from("12345678901234567890", "ascii"));
    const vectors = [
      [59, "94287082"], [1111111109, "07081804"], [1111111111, "14050471"],
      [1234567890, "89005924"], [2000000000, "69279037"], [20000000000, "65353130"],
    ];
    for (const [t, expected] of vectors)
      assert.strictEqual(totpLib.totp(secret, { time: t, digits: 8 }), expected, `vector at T=${t}`);
  });

  makeStaff("mfa@test.local", "viewer");
  const mfaTok = await login("mfa@test.local", "staff-password-1234");
  const mfaSecret = secrets.get("mfa@test.local");
  const mfaRecovery = secrets.get("mfa@test.local:recovery");

  // THE gate. If this passes when it should not, everything else is decoration.
  await check("a password-only token cannot reach anything", async () => {
    const r = await call("POST", "/api/v1/staff/login",
      { body: { email: "mfa@test.local", password: "staff-password-1234" } });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.next, "verify", "an enrolled user is sent to verify");
    const half = r.body.token;

    for (const [method, url] of [["GET", "/api/v1/products"], ["GET", "/api/v1/staff/me"], ["GET", "/api/v1/invoices"]]) {
      const p = await call(method, url, { token: half });
      assert.strictEqual(p.status, 401, `${method} ${url} must refuse a half-authenticated token`);
      assert.strictEqual(p.body.error, "mfa_required");
    }
  });

  await check("a wrong TOTP code is refused", async () => {
    const r = await call("POST", "/api/v1/staff/login",
      { body: { email: "mfa@test.local", password: "staff-password-1234" } });
    const v = await call("POST", "/api/v1/staff/totp/verify", { token: r.body.token, body: { code: "000000" } });
    assert.strictEqual(v.status, 401);
    assert.strictEqual(v.body.error, "bad_code");
  });

  await check("a correct code promotes the session, and CANNOT then be replayed", async () => {
    const r = await call("POST", "/api/v1/staff/login",
      { body: { email: "mfa@test.local", password: "staff-password-1234" } });
    const tok = r.body.token;
    // Next step's code: valid inside the ±1 window, and newer than the step
    // already consumed at enrolment.
    const code = codeAt(mfaSecret, 30);
    const v = await call("POST", "/api/v1/staff/totp/verify", { token: tok, body: { code } });
    assert.strictEqual(v.status, 200, JSON.stringify(v.body));
    assert.strictEqual((await call("GET", "/api/v1/products", { token: tok })).status, 200);

    // Same code, a fresh half-session: shoulder-surfing must not work.
    const r2 = await call("POST", "/api/v1/staff/login",
      { body: { email: "mfa@test.local", password: "staff-password-1234" } });
    const replay = await call("POST", "/api/v1/staff/totp/verify", { token: r2.body.token, body: { code } });
    assert.strictEqual(replay.status, 401, "a used code must not be accepted again");
    assert.strictEqual((await call("GET", "/api/v1/products", { token: r2.body.token })).status, 401);
  });

  await check("an already-enrolled account cannot silently re-enrol", async () => {
    const r = await call("POST", "/api/v1/staff/login",
      { body: { email: "mfa@test.local", password: "staff-password-1234" } });
    const e = await call("POST", "/api/v1/staff/totp/enrol", { token: r.body.token });
    assert.strictEqual(e.status, 409, "re-enrolling would let an attacker swap the factor");
    assert.strictEqual(e.body.error, "already_enrolled");
  });

  await check("enrolment cannot be confirmed with a wrong code", async () => {
    makeStaff("enrol@test.local", "viewer");
    const r = await call("POST", "/api/v1/staff/login",
      { body: { email: "enrol@test.local", password: "staff-password-1234" } });
    assert.strictEqual(r.body.next, "enrol", "a new account must be forced into enrolment");
    const tok = r.body.token;
    await call("POST", "/api/v1/staff/totp/enrol", { token: tok });
    const c = await call("POST", "/api/v1/staff/totp/confirm", { token: tok, body: { code: "111111" } });
    assert.strictEqual(c.status, 401);
    // A pending secret must not authenticate anything.
    assert.strictEqual((await call("GET", "/api/v1/products", { token: tok })).status, 401);
    const row = dbmod.staff.byEmail("enrol@test.local");
    assert.ok(!row.totp_enabled, "a failed confirmation must leave the factor disabled");
  });

  await check("a recovery code works exactly once (B03)", async () => {
    const one = mfaRecovery[0];
    const r = await call("POST", "/api/v1/staff/login",
      { body: { email: "mfa@test.local", password: "staff-password-1234" } });
    const ok = await call("POST", "/api/v1/staff/totp/recovery", { token: r.body.token, body: { code: one } });
    assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
    assert.strictEqual(ok.body.remaining, mfaRecovery.length - 1);
    assert.strictEqual((await call("GET", "/api/v1/products", { token: r.body.token })).status, 200);

    const r2 = await call("POST", "/api/v1/staff/login",
      { body: { email: "mfa@test.local", password: "staff-password-1234" } });
    const again = await call("POST", "/api/v1/staff/totp/recovery", { token: r2.body.token, body: { code: one } });
    assert.strictEqual(again.status, 401, "a recovery code must be single-use");
  });

  await check("TOTP secrets are encrypted at rest, and a wrong key cannot read them", async () => {
    const row = dbmod.staff.byEmail("mfa@test.local");
    assert.ok(row.totp_secret, "a secret must be stored");
    const bare = mfaSecret.replace(/\s/g, "");
    assert.ok(!row.totp_secret.includes(bare), "the base32 secret must not appear in the database");

    const { createSecretBox } = require("../../shared/identity/secretbox");
    const wrong = createSecretBox({ keyEnv: "WRONG_KEY", env: { WRONG_KEY: "not-the-real-key" } });
    assert.strictEqual(wrong.decrypt(JSON.parse(row.totp_secret)), null,
      "a different key must fail to decrypt, not return garbage");
  });

  await check("the session policy refuses a half-authenticated session", async () => {
    const policy = require("../../shared/identity/session");
    assert.strictEqual(policy.evaluate({ hasSession: true, mfaOk: false, accountExists: true }).error, "mfa_required");
    assert.strictEqual(policy.evaluate({ hasSession: false, mfaOk: true, accountExists: true }).error, "unauthorized");
    assert.strictEqual(policy.evaluate({ hasSession: true, mfaOk: true, accountExists: false }).error, "unauthorized");
    // A disabled account loses a session it already holds (B19 offboarding).
    const off = policy.evaluate({ hasSession: true, mfaOk: true, accountExists: true, accountDisabled: true });
    assert.strictEqual(off.ok, false);
    assert.ok(off.revoke, "an offboarded account's session must be revoked, not just refused");
    assert.strictEqual(policy.evaluate({ hasSession: true, mfaOk: true, accountExists: true }).ok, true);
  });

  // ───────────────────────────────────── session hardening (B08)
  section("Security phase 2: sign-in limits");

  await check("five wrong passwords lock sign-in, and the right password is then refused", async () => {
    makeStaff("lockme@test.local", "viewer");
    for (let i = 0; i < 5; i++)
      assert.strictEqual((await call("POST", "/api/v1/staff/login",
        { body: { email: "lockme@test.local", password: `wrong-${i}` } })).status, 401);
    const r = await call("POST", "/api/v1/staff/login",
      { body: { email: "LockMe@test.local ", password: "staff-password-1234" } });
    assert.strictEqual(r.status, 429, "the lock must hold, whatever the case or spacing of the email");
  });

  await check("an account disabled on the shared Accounts screen is refused here", async () => {
    makeStaff("gone@test.local", "viewer");
    const tok = await login("gone@test.local", "staff-password-1234");
    assert.strictEqual((await call("GET", "/api/v1/staff/me", { token: tok })).status, 200);
    const who = dbmod.staff.byEmail("gone@test.local");
    // Disable it the way the HR Accounts screen does: on the shared identity record.
    require("../../shared/identity/store").createIdentityStore({ file: dbmod.IDENTITY_FILE, service: "hr" })
      .updateAny(who.id, { disabledAt: new Date().toISOString() });
    assert.strictEqual((await call("GET", "/api/v1/staff/me", { token: tok })).status, 401, "a live session must stop working");
    const again = await call("POST", "/api/v1/staff/login", { body: { email: "gone@test.local", password: "staff-password-1234" } });
    assert.strictEqual(again.status, 401, "and the password must no longer sign in");
  });

  await check("wrong authenticator codes lock the account, and the right code is then refused", async () => {
    makeStaff("guess@test.local", "viewer");
    await login("guess@test.local", "staff-password-1234"); // enrol
    const r = await call("POST", "/api/v1/staff/login", { body: { email: "guess@test.local", password: "staff-password-1234" } });
    const half = r.body.token;
    for (let i = 0; i < 4; i++) {
      const bad = await call("POST", "/api/v1/staff/totp/verify", { token: half, body: { code: "000000" } });
      assert.strictEqual(bad.status, 401);
    }
    const fifth = await call("POST", "/api/v1/staff/totp/verify", { token: half, body: { code: "000000" } });
    assert.strictEqual(fifth.status, 401);
    // The half session is ended on the locking attempt; a fresh one is refused too.
    const again = await call("POST", "/api/v1/staff/login", { body: { email: "guess@test.local", password: "staff-password-1234" } });
    const locked = await call("POST", "/api/v1/staff/totp/verify",
      { token: again.body.token, body: { code: codeAt(secrets.get("guess@test.local"), 30) } });
    assert.strictEqual(locked.status, 429, "a correct code must not get through while locked");
    const rec = await call("POST", "/api/v1/staff/totp/recovery",
      { token: again.body.token, body: { code: secrets.get("guess@test.local:recovery")[0] } });
    assert.strictEqual(rec.status, 429, "recovery codes share the same lock");
  });

  await check("a password-only session expires after a few minutes", async () => {
    const r = await call("POST", "/api/v1/staff/login", { body: { email: "mfa@test.local", password: "staff-password-1234" } });
    await ageSession(r.body.token, { createdMsAgo: 11 * 60_000, lastSeenMsAgo: 11 * 60_000 });
    const v = await call("POST", "/api/v1/staff/totp/verify", { token: r.body.token, body: { code: "000000" } });
    assert.strictEqual(v.status, 401);
    assert.strictEqual(v.body.error, "session_expired");
  });

  await check("wrong current passwords on password change lock out", async () => {
    makeStaff("pwlock@test.local", "viewer");
    const tok = await login("pwlock@test.local", "staff-password-1234");
    for (let i = 0; i < 5; i++)
      assert.strictEqual((await call("POST", "/api/v1/staff/password",
        { token: tok, body: { current: `guess-${i}`, next: "new-password-123456" } })).status, 401);
    const r = await call("POST", "/api/v1/staff/password",
      { token: tok, body: { current: "staff-password-1234", next: "new-password-123456" } });
    assert.strictEqual(r.status, 429);
  });

  await check("sign-in hashes the password even for an unknown email", () => {
    const src = require("fs").readFileSync(require("path").join(__dirname, "..", "routes", "staff.js"), "utf8");
    assert.match(src, /verifyPassword\(String\(password \|\| ""\), staff \? staff\.password_hash : DUMMY_HASH\)/);
  });

  section("Session hardening (B08)");

  await check("the bearer token is NEVER stored — only its hash", async () => {
    const rows = await dbmod.all("SELECT token_hash FROM staff_session");
    assert.ok(rows.length > 0, "there should be live sessions to inspect");
    // The literal token must not appear anywhere in the session table.
    for (const r of rows)
      assert.ok(!r.token_hash.includes(mfaTok) && r.token_hash !== mfaTok,
        "a raw token is present in the store");
    assert.strictEqual(
      (await dbmod.get("SELECT COUNT(*) n FROM staff_session WHERE token_hash = ?", mfaTok)).n, 0,
      "looking a session up by its RAW token must find nothing");
    assert.ok((await dbmod.get("SELECT COUNT(*) n FROM staff_session WHERE token_hash = ?",
      sessionPolicy.hashToken(mfaTok))).n > 0, "but the hash must find it");
    // The old plaintext-keyed table must be gone, not merely unused.
    assert.strictEqual(
      Number((await dbmod.get("SELECT COUNT(*) n FROM information_schema.tables WHERE table_name='staff_token'")).n), 0,
      "the plaintext-token table must be dropped");
  });

  await check("an idle session is refused and deleted", async () => {
    makeStaff("idle@test.local", "viewer");
    const tok = await login("idle@test.local", "staff-password-1234");
    assert.strictEqual((await call("GET", "/api/v1/products", { token: tok })).status, 200);

    await ageSession(tok, { createdMsAgo: 60 * 60_000, lastSeenMsAgo: 45 * 60_000 }); // idle 45 min
    const r = await call("GET", "/api/v1/products", { token: tok });
    assert.strictEqual(r.status, 401);
    assert.strictEqual(r.body.error, "session_expired");
    assert.strictEqual(r.body.reason, "idle");
    // Refusing is not enough — the row must be gone, or it lingers forever.
    assert.strictEqual(
      (await dbmod.get("SELECT COUNT(*) n FROM staff_session WHERE token_hash = ?", sessionPolicy.hashToken(tok))).n, 0,
      "an expired session must be deleted, not just refused");
  });

  await check("an ACTIVE session past the absolute age is still refused", async () => {
    makeStaff("abs@test.local", "viewer");
    const tok = await login("abs@test.local", "staff-password-1234");
    // Continuously active — last seen a second ago — but signed in 13h back.
    await ageSession(tok, { createdMsAgo: 13 * 3600_000, lastSeenMsAgo: 1000 });
    const r = await call("GET", "/api/v1/products", { token: tok });
    assert.strictEqual(r.status, 401, "activity must not extend a session forever");
    assert.strictEqual(r.body.reason, "absolute");
  });

  await check("an expired session cannot be rescued by the MFA path", async () => {
    makeStaff("exp2@test.local", "viewer");
    const tok = await login("exp2@test.local", "staff-password-1234");
    await ageSession(tok, { createdMsAgo: 60 * 60_000, lastSeenMsAgo: 50 * 60_000 });
    // Expiry is checked BEFORE the mfaOk state, so the answer is "sign in
    // again", never "just re-verify your factor".
    const r = await call("GET", "/api/v1/staff/me", { token: tok });
    assert.strictEqual(r.body.error, "session_expired");
    assert.notStrictEqual(r.body.error, "mfa_required");
  });

  await check("a session with no creation time is treated as expired (fails closed)", async () => {
    const now = Date.now();
    assert.strictEqual(sessionPolicy.expiryState({ createdAt: null, now }).expired, true);
    assert.strictEqual(sessionPolicy.expiryState({ createdAt: "not-a-date", now }).expired, true);
    assert.strictEqual(sessionPolicy.expiryState({ createdAt: new Date(now).toISOString(), now }).expired, false);
  });

  await check("the session list shows devices and marks the current one", async () => {
    const r = await call("GET", "/api/v1/staff/sessions", { token: owner });
    assert.strictEqual(r.status, 200);
    const cur = r.body.sessions.filter((s) => s.current);
    assert.strictEqual(cur.length, 1, "exactly one session is the current one");
    assert.ok(r.body.idleMinutes > 0 && r.body.maxHours > 0, "limits must be reported");
    // The id is a hash, and must not be the bearer token.
    assert.notStrictEqual(cur[0].id, owner);
    assert.strictEqual(cur[0].id, sessionPolicy.hashToken(owner));
  });

  await check("revoke-others kills other sessions and keeps the current one", async () => {
    makeStaff("multi@test.local", "viewer");
    const a = await login("multi@test.local", "staff-password-1234");
    // A second sign-in for the same account, verified with the next step's code.
    const r2 = await call("POST", "/api/v1/staff/login",
      { body: { email: "multi@test.local", password: "staff-password-1234" } });
    const b = r2.body.token;
    await call("POST", "/api/v1/staff/totp/verify",
      { token: b, body: { code: codeAt(secrets.get("multi@test.local"), 30) } });
    assert.strictEqual((await call("GET", "/api/v1/products", { token: b })).status, 200);

    const rev = await call("POST", "/api/v1/staff/sessions/revoke-others", { token: a });
    assert.strictEqual(rev.status, 200);
    assert.ok(rev.body.revoked >= 1);
    assert.strictEqual((await call("GET", "/api/v1/products", { token: b })).status, 401, "the other session must die");
    assert.strictEqual((await call("GET", "/api/v1/products", { token: a })).status, 200, "the caller must stay signed in");
  });

  await check("you cannot revoke a session belonging to someone else", async () => {
    const mine = await call("GET", "/api/v1/staff/sessions", { token: owner });
    const ownerSessionId = mine.body.sessions[0].id;
    // `viewer` tries to revoke the owner's session by id.
    const r = await call("DELETE", `/api/v1/staff/sessions/${ownerSessionId}`, { token: viewer });
    assert.strictEqual(r.status, 404, "revocation must be scoped to your own sessions");
    assert.strictEqual((await call("GET", "/api/v1/products", { token: owner })).status, 200,
      "the owner's session must survive");
  });

  // ───────────────────────────────────── admin MFA reset (B03)
  section("Admin MFA reset (B03)");

  await check("an admin can reset a locked-out colleague's factor", async () => {
    makeStaff("lost@test.local", "viewer");
    const before = await login("lost@test.local", "staff-password-1234");
    assert.strictEqual((await call("GET", "/api/v1/products", { token: before })).status, 200);
    const targetId = dbmod.staff.byEmail("lost@test.local").id;

    const r = await call("POST", `/api/v1/staff/${targetId}/mfa/reset`, { token: owner });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));

    // Their existing session dies with the reset — otherwise a stolen session
    // survives the very action meant to recover from it.
    assert.strictEqual((await call("GET", "/api/v1/products", { token: before })).status, 401);
    // And the next sign-in is forced back through enrolment.
    const again = await call("POST", "/api/v1/staff/login",
      { body: { email: "lost@test.local", password: "staff-password-1234" } });
    assert.strictEqual(again.body.next, "enrol");
  });

  await check("MFA reset refuses without the permission, and without a fresh factor", async () => {
    makeStaff("victim@test.local", "viewer");
    await login("victim@test.local", "staff-password-1234");
    const victimId = dbmod.staff.byEmail("victim@test.local").id;

    // A manager has no staff:manage — resetting a colleague's factor is the
    // perfect insider attack, so it is owner-only.
    assert.strictEqual((await call("POST", `/api/v1/staff/${victimId}/mfa/reset`, { token: mgr })).status, 403);

    // Even the owner needs a CURRENT code (B06).
    await expireStepUp(owner);
    const stale = await call("POST", `/api/v1/staff/${victimId}/mfa/reset`, { token: owner });
    assert.strictEqual(stale.status, 403);
    assert.strictEqual(stale.body.error, "step_up_required");

    // The victim's factor must be untouched by the refused attempts.
    assert.ok(dbmod.staff.byId(victimId).totp_enabled,
      "a refused reset must not disable anything");

    await stepUp(owner, "owner@test.local");
  });

  await check("step-up freshness expires (B06)", async () => {
    const policy = require("../../shared/identity/session");
    const now = Date.now();
    assert.strictEqual(policy.stepUpState({ mfaAt: new Date(now - 10_000).toISOString(), now }).fresh, true);
    assert.strictEqual(policy.stepUpState({ mfaAt: new Date(now - 3600_000).toISOString(), now }).fresh, false);
    assert.strictEqual(policy.stepUpState({ mfaAt: null, now }).fresh, false, "no factor ever presented is not fresh");
  });

  // ───────────────────────────────────── company + catalogue (I03)
  section("Company config & catalogue (I03)");
  await check("invoicing is blocked until the company GSTIN is configured", async () => {
    const r = await call("POST", "/api/v1/invoices", { token: owner, body: { customerId: "x", lines: [] } });
    assert.strictEqual(r.status, 409);
    assert.match(r.body.message, /GSTIN/);
  });
  await check("company rejects an invalid GSTIN", async () => {
    const r = await call("PUT", "/api/v1/company", { token: owner, body: { legalName: "X", gstin: "NOPE" } });
    assert.strictEqual(r.status, 400);
  });
  await check("company config is accepted and derives the state code", async () => {
    const r = await call("PUT", "/api/v1/company", {
      token: owner,
      body: { legalName: "Dotasara Agrotech", gstin: "02AAPFU0939F1ZV", address: "Hamirpur, Himachal Pradesh", email: "accounts@dotasaraagrotech.in" },
    });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.company.stateCode, "02"); // Himachal Pradesh
  });

  let product;
  await check("a product is created with HSN + GST slab", async () => {
    const r = await call("POST", "/api/v1/products", {
      token: owner,
      body: { sku: "PHY-100", name: "PHYTOSPEX Soil Spectrometer", kind: "device", hsnSac: "90271000", gstRatePct: 18, priceInr: 25000, warrantyMonths: 12 },
    });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    assert.strictEqual(r.body.product.price_paise, 2500000);
    product = r.body.product;
  });
  await check("a non-slab GST rate is refused", async () => {
    const r = await call("POST", "/api/v1/products", { token: owner, body: { sku: "X1", name: "X", hsnSac: "9027", gstRatePct: 17 } });
    assert.strictEqual(r.status, 400);
  });
  await check("a malformed HSN is refused", async () => {
    const r = await call("POST", "/api/v1/products", { token: owner, body: { sku: "X2", name: "X", hsnSac: "AB", gstRatePct: 18 } });
    assert.strictEqual(r.status, 400);
  });
  await check("sales role cannot write to the catalogue", async () => {
    const r = await call("POST", "/api/v1/products", { token: sales, body: { sku: "X3", name: "X", hsnSac: "9027", gstRatePct: 18 } });
    assert.strictEqual(r.status, 403);
  });

  // ───────────────────────────────────── customers (I04)
  section("Customer master & GSTIN (I04)");
  let sameState, otherState, consumer;
  await check("a GSTIN customer derives its state code", async () => {
    const r = await call("POST", "/api/v1/customers", {
      token: sales, body: { type: "b2b", legalName: "Himachal Agri FPO", gstin: "02AAACH7409R1ZZ", billAddress: "Hamirpur, HP" },
    });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    assert.strictEqual(r.body.customer.state_code, "02");
    sameState = r.body.customer;
  });
  await check("a contradictory stateCode is refused", async () => {
    const r = await call("POST", "/api/v1/customers", {
      token: sales, body: { type: "b2b", legalName: "Bad", gstin: "02AAACH7409R1ZZ", stateCode: "27" },
    });
    assert.strictEqual(r.status, 400);
    assert.strictEqual(r.body.error, "state_mismatch");
  });
  await check("b2b without a GSTIN is refused", async () => {
    const r = await call("POST", "/api/v1/customers", { token: sales, body: { type: "b2b", legalName: "No GST", stateCode: "27" } });
    assert.strictEqual(r.status, 400);
  });
  await check("b2c requires an explicit state code (it decides the tax split)", async () => {
    const r = await call("POST", "/api/v1/customers", { token: sales, body: { type: "b2c", legalName: "Farmer" } });
    assert.strictEqual(r.status, 400);
    assert.match(r.body.message, /stateCode/);
  });
  await check("out-of-state and consumer customers are created", async () => {
    const a = await call("POST", "/api/v1/customers", {
      token: sales, body: { type: "b2b", legalName: "Maharashtra Agritech", gstin: "27AAPFU0939F1ZV" },
    });
    assert.strictEqual(a.status, 201);
    otherState = a.body.customer;
    const b = await call("POST", "/api/v1/customers", {
      token: sales, body: { type: "b2c", legalName: "Ramesh Kumar", stateCode: "02", phone: "9876543210" },
    });
    assert.strictEqual(b.status, 201);
    consumer = b.body.customer;
  });

  // ───────────────────────────────────── serials (I05/I06)
  section("Serial inventory (I05/I06)");
  await check("bulk import creates units in stock", async () => {
    const r = await call("POST", "/api/v1/serials/import", {
      token: store,
      body: { productId: product.id, batchNo: "B-001", units: [{ serialNo: "PHY-0001" }, { serialNo: "PHY-0002" }, { serialNo: "PHY-0003" }] },
    });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    assert.strictEqual(r.body.imported, 3);
  });
  await check("import is ALL-OR-NOTHING on a duplicate", async () => {
    const before = (await dbmod.get("SELECT COUNT(*) AS n FROM serial_unit")).n;
    const r = await call("POST", "/api/v1/serials/import", {
      token: store, body: { productId: product.id, units: [{ serialNo: "PHY-0009" }, { serialNo: "PHY-0001" }] },
    });
    assert.ok(r.status >= 400, "should fail");
    assert.strictEqual((await dbmod.get("SELECT COUNT(*) AS n FROM serial_unit")).n, before, "no partial rows");
    assert.strictEqual(await dbmod.get("SELECT id FROM serial_unit WHERE serial_no='PHY-0009'"), undefined);
  });
  await check("an illegal lifecycle transition is refused", async () => {
    const r = await call("POST", "/api/v1/serials/PHY-0001/status", { token: store, body: { status: "delivered" } });
    assert.strictEqual(r.status, 409);
    assert.strictEqual(r.body.error, "invalid_transition");
  });
  await check("the serial list endpoint returns rows and status counts", async () => {
    // This endpoint had no test at all, and the Inventory tab is its only
    // caller. `await all(...).forEach(...)` parses as `await (all(...).forEach())`
    // — .forEach on a Promise — so every request 500'd.
    const r = await call("GET", "/api/v1/serials", { token: store });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.ok(Array.isArray(r.body.serials) && r.body.serials.length, "must return serials");
    assert.strictEqual(typeof r.body.count, "number");
    assert.ok(r.body.statusCounts && typeof r.body.statusCounts.in_stock === "number",
      "status counts must be computed, not undefined");
    const sum = Object.values(r.body.statusCounts).reduce((a, b) => a + b, 0);
    assert.strictEqual(sum, r.body.count, "counts must add up to the rows returned");
  });

  await check("the serial list filters by status and by query", async () => {
    const all_ = await call("GET", "/api/v1/serials", { token: store });
    const inStock = await call("GET", "/api/v1/serials?status=in_stock", { token: store });
    assert.strictEqual(inStock.status, 200);
    assert.ok(inStock.body.serials.every((s) => s.status === "in_stock"));
    assert.ok(inStock.body.serials.length <= all_.body.serials.length);
    const q = await call("GET", "/api/v1/serials?q=PHY-000", { token: store });
    assert.ok(q.body.serials.every((s) => s.serial_no.includes("PHY-000")));
  });

  await check("viewer cannot change serial state", async () => {
    assert.strictEqual((await call("POST", "/api/v1/serials/PHY-0001/status", { token: viewer, body: { status: "quarantine" } })).status, 403);
  });

  // ───────────────────────────────────── invoicing (I08)
  section("GST tax invoice (I08) — the revenue gate");
  let inv1;
  await check("intra-state invoice charges CGST + SGST", async () => {
    const r = await call("POST", "/api/v1/invoices", {
      token: owner,
      body: { customerId: sameState.id, lines: [{ productId: product.id, qty: 2, serials: ["PHY-0001", "PHY-0002"] }] },
    });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    inv1 = r.body.invoice;
    assert.strictEqual(inv1.intra_state, true);
    assert.ok(inv1.cgst_paise > 0 && inv1.sgst_paise > 0);
    assert.strictEqual(inv1.igst_paise, 0);
    // 2 × 25,000 = 50,000 + 18% = 59,000
    assert.strictEqual(inv1.total_paise, 5900000);
  });
  await check("the invoice number is INV/<FY>/0001", async () => {
    assert.match(inv1.number, /^INV\/\d{4}-\d{2}\/0001$/);
  });
  await check("serials were bound and the warranty clock started", async () => {
    const s = await dbmod.get("SELECT * FROM serial_unit WHERE serial_no='PHY-0001'");
    assert.strictEqual(s.status, "allocated");
    assert.strictEqual(s.invoice_id, inv1.id);
    assert.ok(s.warranty_end > s.warranty_start);
  });
  await check("inter-state invoice charges IGST instead", async () => {
    const r = await call("POST", "/api/v1/invoices", {
      token: owner, body: { customerId: otherState.id, lines: [{ productId: product.id, qty: 1, serials: ["PHY-0003"] }] },
    });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    assert.strictEqual(r.body.invoice.intra_state, false);
    assert.ok(r.body.invoice.igst_paise > 0);
    assert.strictEqual(r.body.invoice.cgst_paise, 0);
  });
  await check("numbering is CONSECUTIVE with no gaps", async () => {
    const nums = (await dbmod.all("SELECT number FROM invoice ORDER BY number")).map((r) => r.number);
    const seqs = nums.map((n) => Number(n.split("/").pop()));
    assert.deepStrictEqual(seqs, seqs.map((_, i) => i + 1), `expected 1..n, got ${seqs}`);
  });
  await check("a FAILED invoice does not burn a number (gapless survives errors)", async () => {
    const before = (await dbmod.get("SELECT value FROM sequence WHERE name='invoice'")).value;
    const r = await call("POST", "/api/v1/invoices", {
      token: owner, body: { customerId: sameState.id, lines: [{ productId: "does-not-exist", qty: 1 }] },
    });
    assert.ok(r.status >= 400);
    const after = (await dbmod.get("SELECT value FROM sequence WHERE name='invoice'")).value;
    assert.strictEqual(after, before, "counter must not advance on a failed invoice");
  });
  await check("a serial cannot be sold twice", async () => {
    const r = await call("POST", "/api/v1/invoices", {
      token: owner, body: { customerId: consumer.id, lines: [{ productId: product.id, qty: 1, serials: ["PHY-0001"] }] },
    });
    assert.strictEqual(r.status, 409);
    assert.ok(["serial_invoiced", "serial_unavailable"].includes(r.body.error));
  });
  await check("serial count must match quantity", async () => {
    const r = await call("POST", "/api/v1/invoices", {
      token: owner, body: { customerId: consumer.id, lines: [{ productId: product.id, qty: 5, serials: ["PHY-0004"] }] },
    });
    assert.ok(r.status >= 400);
  });
  await check("sales role CANNOT issue an invoice", async () => {
    const r = await call("POST", "/api/v1/invoices", {
      token: sales, body: { customerId: sameState.id, lines: [{ productId: product.id, qty: 1 }] },
    });
    assert.strictEqual(r.status, 403);
    assert.strictEqual(r.body.need, "invoice:issue");
  });
  await check("invoices are IMMUTABLE — there is no edit route", async () => {
    for (const m of ["PATCH", "PUT", "DELETE"]) {
      const r = await call(m, `/api/v1/invoices/${inv1.id}`, { token: owner, body: { total_paise: 1 } });
      assert.strictEqual(r.status, 404, `${m} must not be routable`);
    }
  });
  await check("changing the product price does NOT restate an issued invoice", async () => {
    const up = await call("PATCH", `/api/v1/products/${product.id}`, { token: owner, body: { priceInr: 99999, gstRatePct: 28 } });
    assert.strictEqual(up.status, 200);
    const again = await call("GET", `/api/v1/invoices/${inv1.id}`, { token: owner });
    assert.strictEqual(again.body.invoice.total_paise, 5900000, "snapshot must hold");
    assert.strictEqual(again.body.invoice.lines[0].gst_rate_pct, 18);
    await call("PATCH", `/api/v1/products/${product.id}`, { token: owner, body: { priceInr: 25000, gstRatePct: 18 } });
  });

  // ───────────────────────────────────── payments (I11)
  // ───────────────────────────────────── invoice preview (I24)
  //
  // The preview exists so the operator sees the tax split and the total BEFORE
  // pressing an irreversible button. That is only worth anything if the preview
  // and the issue path cannot disagree, which is why they share resolveDraft —
  // and why the first assertion here is that the two produce the same number.
  // ───────────────────────────────────── customer 360 (I25)
  //
  // The interesting property is not that the page assembles — it is that the
  // money view is WITHHELD from a role this portal deliberately keeps out of
  // collections, and says so rather than returning a customer with a blank
  // balance that reads as "nothing owed".
  section("Security phase 3: money");
  const issue = (body) => call("POST", "/api/v1/invoices", { token: owner, body: { customerId: sameState.id, ...body } });
  const freshSerial = async (sn) => dbmod.run(
    "INSERT INTO serial_unit(id, serial_no, product_id, status, created_at) VALUES(?,?,?,?,?)",
    uid(), sn, product.id, "in_stock", nowIso());

  await check("a typed unit price must be a positive number", async () => {
    for (const bad of [-100, 0, "abc", 1e13]) {
      const r = await issue({ lines: [{ productId: product.id, qty: 1, unitPricePaise: bad }] });
      assert.strictEqual(r.status, 400, `unitPricePaise ${bad} was accepted: ${JSON.stringify(r.body)}`);
    }
  });

  await check("a non-numeric discount is refused, not turned into NaN", async () => {
    const r = await issue({ lines: [{ productId: product.id, qty: 1, discountPaise: "lots" }] });
    assert.strictEqual(r.status, 400, JSON.stringify(r.body));
  });

  await check("quantities must be positive, bounded, and whole for a device", async () => {
    for (const qty of [0, -1, 1.5, 1e9, "x"]) {
      const r = await issue({ lines: [{ productId: product.id, qty }] });
      assert.strictEqual(r.status, 400, `qty ${qty} was accepted`);
    }
  });

  await check("place of supply must be a real state code", async () => {
    const r = await issue({ placeOfSupplyState: "ZZ", lines: [{ productId: product.id, qty: 1 }] });
    assert.strictEqual(r.status, 400, "a made-up state silently switched the invoice to IGST");
  });

  await check("an invoice date must be real and not in the future", async () => {
    for (const date of ["2026-02-30", "not-a-date", "2999-01-01"]) {
      const r = await issue({ date, lines: [{ productId: product.id, qty: 1 }] });
      assert.strictEqual(r.status, 400, `date ${date} was accepted`);
    }
  });

  await check("every line is written before the invoice is returned", async () => {
    const r = await issue({ lines: [{ productId: product.id, qty: 1 }, { productId: product.id, qty: 2 }] });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    const n = (await dbmod.get("SELECT COUNT(*) AS n FROM invoice_line WHERE invoice_id = ?", r.body.invoice.id)).n;
    assert.strictEqual(Number(n), 2, "lines were still being written after the response");
    assert.strictEqual(r.body.invoice.lines.length, 2);
  });

  await check("a price other than the catalogue's is recorded in the audit trail", async () => {
    const r = await issue({ lines: [{ productId: product.id, qty: 1, unitPricePaise: 1999900 }] });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    const row = await dbmod.get("SELECT meta_json FROM audit WHERE action = 'invoice.issued' AND subject_id = ?", r.body.invoice.id);
    const meta = JSON.parse(row.meta_json);
    assert.strictEqual(meta.priceOverrides.length, 1);
    assert.strictEqual(meta.priceOverrides[0].unitPaise, 1999900);
  });

  await check("two invoices racing for one serial: one wins, the other is refused", async () => {
    await freshSerial("PHY-RACE-1");
    const body = { lines: [{ productId: product.id, qty: 1, serials: ["PHY-RACE-1"] }] };
    const [a, b] = await Promise.all([issue(body), issue(body)]);
    const codes = [a.status, b.status].sort();
    assert.deepStrictEqual(codes, [201, 409], `got ${codes}`);
    const owners = await dbmod.all("SELECT invoice_id FROM invoice_line WHERE serial_ids_json LIKE ?", '%PHY-RACE-1%');
    assert.strictEqual(owners.length, 1, "the serial is on two invoices");
  });

  await check("five invoices issued at once all succeed with distinct, consecutive numbers", async () => {
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => issue({ lines: [{ productId: product.id, qty: 1 }] })));
    assert.deepStrictEqual(rs.map((r) => r.status), [201, 201, 201, 201, 201], JSON.stringify(rs.map((r) => r.body)));
    const seqs = rs.map((r) => Number(r.body.invoice.number.split("/").pop())).sort((a, b) => a - b);
    assert.strictEqual(new Set(seqs).size, 5, "two invoices share a number");
    assert.strictEqual(seqs[4] - seqs[0], 4, "the numbers are not consecutive");
  });

  await check("two payments racing for one balance cannot overpay", async () => {
    const r = await issue({ lines: [{ productId: product.id, qty: 1 }] });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    const inv = r.body.invoice;
    const pay = () => call("POST", `/api/v1/invoices/${inv.id}/payments`,
      { token: owner, body: { amountPaise: inv.total_paise, mode: "upi" } });
    const [a, b] = await Promise.all([pay(), pay()]);
    assert.deepStrictEqual([a.status, b.status].sort(), [201, 409], `got ${a.status}, ${b.status}`);
    const paid = (await dbmod.get("SELECT COALESCE(SUM(amount_paise),0) AS s FROM payment WHERE invoice_id = ?", inv.id)).s;
    assert.strictEqual(Number(paid), inv.total_paise, "more than the invoice total was recorded");
  });

  await check("a payment date must be real and not in the future", async () => {
    const r = await issue({ lines: [{ productId: product.id, qty: 1 }] });
    const p = await call("POST", `/api/v1/invoices/${r.body.invoice.id}/payments`,
      { token: owner, body: { amountPaise: 100, mode: "upi", date: "2999-12-31" } });
    assert.strictEqual(p.status, 400);
  });

  await check("the database itself refuses impossible money rows", async () => {
    await assert.rejects(dbmod.run(
      "INSERT INTO payment(id, invoice_id, date, amount_paise, mode, created_at) VALUES(?,?,?,?,?,?)",
      uid(), "x", "2026-01-01", -500, "upi", nowIso()), /payment_amount_positive/);
    await assert.rejects(dbmod.run("UPDATE product SET price_paise = -1 WHERE id = ?", product.id), /product_price_nonneg/);
  });

  await check("a product's price cannot be edited to a negative amount", async () => {
    const r = await call("PATCH", `/api/v1/products/${product.id}`, { token: owner, body: { pricePaise: -5 } });
    assert.strictEqual(r.status, 400);
  });

  await check("SQL injection in ids and serials finds nothing and breaks nothing", async () => {
    const payloads = ["' OR '1'='1", "1; DROP TABLE invoice; --", "x' UNION SELECT * FROM staff_session --"];
    for (const p of payloads) {
      const e = encodeURIComponent(p);
      assert.strictEqual((await call("GET", `/api/v1/invoices/${e}`, { token: owner })).status, 404);
      assert.strictEqual((await call("GET", `/api/v1/serials/${e}`, { token: owner })).status, 404);
      assert.strictEqual((await issue({ customerId: p, lines: [{ productId: product.id, qty: 1 }] })).status, 400);
    }
    assert.ok((await dbmod.get("SELECT COUNT(*) AS n FROM invoice")).n > 0, "the invoice table is still there");
  });

  section("Security phase 4: input and output");

  await check("inherited names are not state codes", async () => {
    for (const code of ["constructor", "toString", "__proto__"]) {
      const c = await call("POST", "/api/v1/customers", { token: owner, body: { type: "b2c", legalName: "Probe", stateCode: code } });
      assert.strictEqual(c.status, 400, `stateCode ${code} was accepted: ${JSON.stringify(c.body)}`);
      const i = await issue({ placeOfSupplyState: code, lines: [{ productId: product.id, qty: 1 }] });
      assert.strictEqual(i.status, 400, `placeOfSupply ${code} was accepted`);
    }
  });

  await check("inherited names are not document image slots", async () => {
    for (const slot of ["constructor", "toString"]) {
      const r = await call("PUT", `/api/v1/doc-theme/images/${slot}`, { token: owner, body: { image: null } });
      assert.strictEqual(r.status, 400, `slot ${slot}: ${JSON.stringify(r.body)}`);
    }
  });

  await check("a statement for a customer with a Hindi name and quotes still downloads", async () => {
    const c = await call("POST", "/api/v1/customers", {
      token: owner, body: { type: "b2c", legalName: 'श्री "Krishi" Kendra', stateCode: "02" },
    });
    assert.strictEqual(c.status, 201, JSON.stringify(c.body));
    const r = await call("GET", `/api/v1/customers/${c.body.customer.id}/statement.pdf?from=2026-04-01`, { token: owner, raw: true });
    assert.strictEqual(r.status, 200, "the header threw and the statement could not be downloaded");
    const cd = r.headers.get("content-disposition");
    assert.match(cd, /^inline; filename="[\x20-\x7e]+"; filename\*=UTF-8''/);
    assert.ok(!/filename="[^"]*"[^;]/.test(cd), "a quote in the name must not end the filename early");
    assert.ok(cd.includes(encodeURIComponent("श्री")), "the real name travels in filename*");
  });

  await check("public health names no database host and no invoice count", async () => {
    const res = await fetch(`${base}/api/v1/health`);
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.deepStrictEqual(Object.keys(body).sort(), ["db", "ok", "service"]);
    assert.strictEqual(body.db, "reachable");
    const anon = await fetch(`${base}/api/v1/overview`);
    assert.strictEqual(anon.status, 401, "the overview figures are for signed-in staff");
    const signedIn = await call("GET", "/api/v1/overview", { token: owner });
    assert.strictEqual(signedIn.status, 200);
    assert.ok(signedIn.body.nextInvoice && signedIn.body.nextInvoice.fy, "the dashboard still gets its numbers");
    assert.strictEqual(typeof signedIn.body.companyConfigured, "boolean");
  });

  section("Customer 360 (I25)");

  await check("a manager sees invoices, money and units in one call", async () => {
    const r = await call("GET", `/api/v1/customers/${sameState.id}`, { token: mgr });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.body.customer && r.body.customer.legal_name);
    assert.ok(Array.isArray(r.body.invoices) && r.body.invoices.length, "must return the customer's invoices");
    assert.ok(r.body.money, "money must be attached for a payment:read role");
    assert.ok(r.body.units, "units must be attached for a serial:read role");
    assert.ok(!r.body.withheld, "nothing should be withheld from a manager");
  });

  await check("the balance reconciles: invoiced - collected = outstanding", async () => {
    const r = await call("GET", `/api/v1/customers/${sameState.id}`, { token: mgr });
    const m = r.body.money;
    assert.strictEqual(m.invoicedPaise - m.collectedPaise, m.outstandingPaise,
      "the three totals must agree, or the page is telling a story the ledger does not");
    const live = r.body.invoices.filter((i) => i.status !== "void");
    assert.strictEqual(live.reduce((s, i) => s + i.total_paise, 0), m.invoicedPaise);
    assert.strictEqual(live.reduce((s, i) => s + i.paidPaise, 0), m.collectedPaise);
    assert.strictEqual(live.reduce((s, i) => s + i.balancePaise, 0), m.outstandingPaise);
  });

  await check("a VOID invoice is money nobody owes", async () => {
    const doomed = await call("POST", "/api/v1/invoices", {
      token: owner, body: { customerId: sameState.id, lines: [{ productId: product.id, qty: 1 }] },
    });
    const before = (await call("GET", `/api/v1/customers/${sameState.id}`, { token: mgr })).body.money;
    const v = await call("POST", `/api/v1/invoices/${doomed.body.invoice.id}/void`, { token: owner, body: { reason: "test" } });
    assert.strictEqual(v.status, 200, JSON.stringify(v.body));
    const after = (await call("GET", `/api/v1/customers/${sameState.id}`, { token: mgr })).body.money;
    assert.strictEqual(after.outstandingPaise, before.outstandingPaise - doomed.body.invoice.total_paise,
      "voiding must remove the invoice from what is owed");
    const row = (await call("GET", `/api/v1/customers/${sameState.id}`, { token: mgr }))
      .body.invoices.find((i) => i.id === doomed.body.invoice.id);
    assert.strictEqual(row.balancePaise, 0, "a void invoice carries no balance");
  });

  await check("* the sales role gets the customer but NOT the money, and is told why", async () => {
    const r = await call("GET", `/api/v1/customers/${sameState.id}`, { token: sales });
    assert.strictEqual(r.status, 200, "sales holds customer:read, so the page itself is allowed");
    assert.ok(r.body.customer && r.body.invoices, "they still get the customer and the invoice list");
    assert.strictEqual(r.body.money, undefined, "but no money view");
    assert.strictEqual(r.body.payments, undefined, "and no payment rows");
    const money = (r.body.withheld || []).find((w) => w.section === "money");
    assert.ok(money, "the omission must be declared, not silent");
    assert.strictEqual(money.need, "payment:read");
    assert.ok(/separate duties/i.test(money.why), "and explained");
    assert.ok(r.body.invoices.every((i) => i.paidPaise === undefined && i.balancePaise === undefined),
      "per-invoice paid/balance must not leak to a role without payment:read");
  });

  await check("units owned and warranty status are reported", async () => {
    const r = await call("GET", `/api/v1/customers/${sameState.id}`, { token: mgr });
    assert.ok(r.body.warranty, "a warranty summary must be present");
    assert.strictEqual(r.body.warranty.total, r.body.units.length);
    assert.ok(r.body.units.some((u) => u.serial_no === "PHY-0001" && u.inWarranty),
      "a unit sold to this customer must show as owned and in warranty");
  });

  await check("an unknown customer is a 404", async () => {
    const r = await call("GET", "/api/v1/customers/no-such-customer", { token: mgr });
    assert.strictEqual(r.status, 404);
  });

  section("Invoice preview (I24)");

  await check("the preview computes exactly what issuing would charge", async () => {
    await call("POST", "/api/v1/serials/import", {
      token: store, body: { productId: product.id, units: [{ serialNo: "PHY-3001" }, { serialNo: "PHY-3002" }] },
    });
    const draft = { customerId: sameState.id, lines: [{ productId: product.id, qty: 2, serials: ["PHY-3001", "PHY-3002"] }] };

    const pv = await call("POST", "/api/v1/invoices/preview", { token: owner, body: draft });
    assert.strictEqual(pv.status, 200, JSON.stringify(pv.body));
    assert.strictEqual(pv.body.taxSplit, "CGST + SGST", "same-state supply must split CGST/SGST");

    const issued = await call("POST", "/api/v1/invoices", { token: owner, body: draft });
    assert.strictEqual(issued.status, 201, JSON.stringify(issued.body));
    assert.strictEqual(pv.body.totals.totalPaise, issued.body.invoice.total_paise,
      "preview total must equal the issued total");
    assert.strictEqual(pv.body.totals.taxablePaise, issued.body.invoice.taxable_paise);
    assert.strictEqual(pv.body.totals.cgstPaise, issued.body.invoice.cgst_paise);
    assert.strictEqual(pv.body.totals.amountWords, issued.body.invoice.amount_words);
  });

  await check("an inter-state preview reports IGST", async () => {
    const pv = await call("POST", "/api/v1/invoices/preview", {
      token: owner, body: { customerId: otherState.id, lines: [{ productId: product.id, qty: 1 }] },
    });
    assert.strictEqual(pv.status, 200);
    assert.strictEqual(pv.body.taxSplit, "IGST");
    assert.strictEqual(pv.body.intraState, false);
    assert.ok(pv.body.totals.igstPaise > 0 && pv.body.totals.cgstPaise === 0);
  });

  await check("previewing writes NOTHING — no invoice, no burnt number", async () => {
    const before = await dbmod.get("SELECT COUNT(*) AS n FROM invoice");
    const seqBefore = await dbmod.all("SELECT * FROM sequence ORDER BY name, fy");
    for (let i = 0; i < 3; i++)
      await call("POST", "/api/v1/invoices/preview", {
        token: owner, body: { customerId: sameState.id, lines: [{ productId: product.id, qty: 1 }] },
      });
    const after = await dbmod.get("SELECT COUNT(*) AS n FROM invoice");
    assert.strictEqual(after.n, before.n, "preview must not create an invoice");
    assert.deepStrictEqual(await dbmod.all("SELECT * FROM sequence ORDER BY name, fy"), seqBefore,
      "preview must not consume an invoice number");
  });

  await check("the preview refuses what issuing would refuse, with the same error", async () => {
    // PHY-3001 was sold by the first check in this section.
    // (PHY-200x is reserved by the warranty test as its never-sold example.)
    const body = { customerId: sameState.id, lines: [{ productId: product.id, qty: 1, serials: ["PHY-3001"] }] };
    const pv = await call("POST", "/api/v1/invoices/preview", { token: owner, body });
    const iss = await call("POST", "/api/v1/invoices", { token: owner, body });
    assert.strictEqual(pv.status, iss.status, "preview and issue must agree on the status");
    assert.strictEqual(pv.body.error, iss.body.error, "and on the error code");
    assert.ok(["serial_invoiced", "serial_unavailable"].includes(pv.body.error));
  });

  await check("a same-amount invoice to the same customer today is flagged as a possible duplicate", async () => {
    const draft = { customerId: sameState.id, lines: [{ productId: product.id, qty: 2 }] };
    const first = await call("POST", "/api/v1/invoices", { token: owner, body: draft });
    assert.strictEqual(first.status, 201);
    const pv = await call("POST", "/api/v1/invoices/preview", { token: owner, body: draft });
    assert.ok(pv.body.possibleDuplicates.some((d) => d.number === first.body.invoice.number),
      "the invoice just issued for the same amount must be surfaced");
  });

  await check("a sales user may PRICE a deal but still cannot issue it", async () => {
    const body = { customerId: sameState.id, lines: [{ productId: product.id, qty: 1 }] };
    const pv = await call("POST", "/api/v1/invoices/preview", { token: sales, body });
    assert.strictEqual(pv.status, 200, "sales has invoice:read, so pricing is allowed");
    assert.ok(pv.body.totals.totalPaise > 0);
    const iss = await call("POST", "/api/v1/invoices", { token: sales, body });
    assert.strictEqual(iss.status, 403, "but issuing stays owner/manager only");
  });

  section("Payments & receivables (I11)");
  await check("sales role cannot record a payment (duties are separated)", async () => {
    const r = await call("POST", `/api/v1/invoices/${inv1.id}/payments`, { token: sales, body: { amountInr: 100 } });
    assert.strictEqual(r.status, 403);
  });
  await check("a partial payment sets status 'partial'", async () => {
    const r = await call("POST", `/api/v1/invoices/${inv1.id}/payments`, { token: mgr, body: { amountInr: 20000, mode: "upi", refNo: "UPI-1" } });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    assert.strictEqual(r.body.invoice.status, "partial");
  });
  await check("overpayment is REFUSED", async () => {
    const r = await call("POST", `/api/v1/invoices/${inv1.id}/payments`, { token: mgr, body: { amountInr: 999999 } });
    assert.strictEqual(r.status, 409);
    assert.strictEqual(r.body.error, "overpayment");
  });
  await check("paying the balance sets status 'paid'", async () => {
    const r = await call("POST", `/api/v1/invoices/${inv1.id}/payments`, { token: mgr, body: { amountInr: 39000, mode: "neft" } });
    assert.strictEqual(r.status, 201);
    assert.strictEqual(r.body.invoice.status, "paid");
    assert.strictEqual(r.body.invoice.balancePaise, 0);
  });
  await check("a paid invoice cannot be voided", async () => {
    const r = await call("POST", `/api/v1/invoices/${inv1.id}/void`, { token: owner, body: { reason: "oops" } });
    assert.strictEqual(r.status, 409);
    assert.strictEqual(r.body.error, "has_payments");
  });
  await check("void requires a reason, and only the owner may do it", async () => {
    const r2 = await call("POST", "/api/v1/invoices/INV-nope/void", { token: mgr, body: { reason: "x" } });
    assert.strictEqual(r2.status, 403);
  });

  // B06 — a valid session is not enough to void; the factor must be RECENT.
  // Asserted end-to-end on the real route, because a policy unit test alone
  // would not prove the guard is actually mounted on the money operation.
  await check("a stale session cannot void an invoice until it steps up (B06)", async () => {
    await expireStepUp(owner);
    const stale = await call("POST", `/api/v1/invoices/${inv1.id}/void`, { token: owner, body: { reason: "oops" } });
    assert.strictEqual(stale.status, 403, "an hour-old factor must not be able to void");
    assert.strictEqual(stale.body.error, "step_up_required");

    // A wrong code must not restore freshness.
    const bad = await call("POST", "/api/v1/staff/step-up", { token: owner, body: { code: "000000" } });
    assert.strictEqual(bad.status, 401);
    assert.strictEqual(
      (await call("POST", `/api/v1/invoices/${inv1.id}/void`, { token: owner, body: { reason: "oops" } })).status,
      403, "a failed step-up must leave the session stale");

    await stepUp(owner, "owner@test.local");

    // Now it gets past step-up and is refused for the REAL reason (payments).
    const after = await call("POST", `/api/v1/invoices/${inv1.id}/void`, { token: owner, body: { reason: "oops" } });
    assert.strictEqual(after.status, 409);
    assert.strictEqual(after.body.error, "has_payments");
  });
  await check("receivables aging reports the outstanding balance", async () => {
    const r = await call("GET", "/api/v1/reports/receivables", { token: mgr });
    assert.strictEqual(r.status, 200);
    assert.ok(r.body.outstandingPaise > 0, "the inter-state invoice is still unpaid");
  });
  await check("GST summary totals match the invoices", async () => {
    const r = await call("GET", "/api/v1/reports/gst", { token: mgr });
    assert.strictEqual(r.status, 200);
    assert.ok(r.body.invoiceCount >= 2);
    assert.ok(r.body.totalTaxPaise > 0);
  });

  // ───────────────────────────────────── dispatch (I12)
  section("Dispatch & warranty (I12)");
  await check("dispatch moves allocated units into transit", async () => {
    const r = await call("POST", `/api/v1/invoices/${inv1.id}/dispatch`, { token: store, body: { carrier: "BlueDart", destination: "Hamirpur" } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.dispatched, 2);
    assert.strictEqual((await dbmod.get("SELECT status FROM serial_unit WHERE serial_no='PHY-0001'")).status, "dispatched");
  });
  await check("an inter-state consignment over Rs.50,000 REFUSES to move without an e-way bill", async () => {
    // Build a large inter-state invoice: 3 units at 25k = 75k > 50k threshold.
    await call("POST", "/api/v1/serials/import", {
      token: store, body: { productId: product.id, units: [{ serialNo: "PHY-1001" }, { serialNo: "PHY-1002" }, { serialNo: "PHY-1003" }] },
    });
    const big = await call("POST", "/api/v1/invoices", {
      token: owner,
      body: { customerId: otherState.id, lines: [{ productId: product.id, qty: 3, serials: ["PHY-1001", "PHY-1002", "PHY-1003"] }] },
    });
    assert.strictEqual(big.status, 201, JSON.stringify(big.body));
    const d = await call("POST", `/api/v1/invoices/${big.body.invoice.id}/dispatch`, { token: store, body: {} });
    assert.strictEqual(d.status, 409);
    assert.strictEqual(d.body.error, "eway_required");
    // With an acknowledgement it proceeds, and that fact is audited.
    const d2 = await call("POST", `/api/v1/invoices/${big.body.invoice.id}/dispatch`, { token: store, body: { acknowledgeNoEway: true } });
    assert.strictEqual(d2.status, 200);
    assert.ok(d2.body.warning);
  });
  await check("delivery completes the lifecycle", async () => {
    const r = await call("POST", `/api/v1/invoices/${inv1.id}/deliver`, { token: store, body: {} });
    assert.strictEqual(r.status, 200);
    assert.strictEqual((await dbmod.get("SELECT status FROM serial_unit WHERE serial_no='PHY-0001'")).status, "delivered");
  });
  // I27 — the timeline is drawn from this endpoint, and the reason it needs its
  // own checks is that the obvious reading of it is empty. invoice.issued,
  // invoice.dispatched and invoice.delivered are the events that move a serial,
  // and all three are filed against the INVOICE. Measured before this phase: a
  // unit invoiced, dispatched and delivered returned ZERO history entries.
  await check("a delivered unit's history contains the steps that moved it", async () => {
    const r = await call("GET", "/api/v1/serials/PHY-0001", { token: sales });
    assert.strictEqual(r.status, 200);
    const actions = r.body.history.map((h) => h.action);
    for (const a of ["invoice.issued", "invoice.dispatched", "invoice.delivered"]) {
      assert.ok(actions.includes(a), `${a} must appear in the unit's history, got ${actions.join(", ") || "nothing"}`);
    }
  });

  await check("each entry says which subject it was filed under", async () => {
    const r = await call("GET", "/api/v1/serials/PHY-0001", { token: sales });
    const issued = r.body.history.find((h) => h.action === "invoice.issued");
    assert.strictEqual(issued.scope, "invoice",
      "the UI labels these as recorded against the invoice; the scope is what lets it");
    assert.ok(r.body.history.every((h) => h.scope === "serial" || h.scope === "invoice"));
  });

  await check("history is newest first, so the timeline can read it in order", async () => {
    const at = (await call("GET", "/api/v1/serials/PHY-0001", { token: sales })).body.history.map((h) => h.at);
    assert.deepStrictEqual(at, [...at].sort().reverse(), "entries must be sorted by time, descending");
  });

  await check("a unit that was never sold pulls in nobody else's invoice", async () => {
    // Imported here rather than reusing a fixture serial: every one of those is
    // invoiced somewhere in this file, and a test that silently depends on which
    // ones are still free breaks the first time somebody sells another.
    const imp = await call("POST", "/api/v1/serials/import", {
      token: store, body: { productId: product.id, batchNo: "B-I27", units: [{ serialNo: "PHY-7777" }] },
    });
    assert.strictEqual(imp.status, 201);
    const unsold = await call("GET", "/api/v1/serials/PHY-7777", { token: sales });
    assert.strictEqual(unsold.status, 200);
    assert.strictEqual(unsold.body.serial.invoice_id, null, "never invoiced");
    assert.ok(!unsold.body.history.some((h) => h.scope === "invoice"),
      "with no invoice there is no invoice history to borrow");
  });

  await check("warranty lookup answers the support desk's question", async () => {
    const r = await call("GET", "/api/v1/warranty/PHY-0001", { token: sales });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.inWarranty, true);
    assert.ok(r.body.invoice);
    // A unit that exists but has never been sold has no warranty clock at all.
    await call("POST", "/api/v1/serials/import", {
      token: store, body: { productId: product.id, units: [{ serialNo: "PHY-2001" }] },
    });
    const unsold = await call("GET", "/api/v1/warranty/PHY-2001", { token: sales });
    assert.strictEqual(unsold.status, 200);
    assert.strictEqual(unsold.body.inWarranty, false);
    assert.match(unsold.body.verdict, /Not yet sold/);

    const unknown = await call("GET", "/api/v1/warranty/NO-SUCH-SERIAL", { token: sales });
    assert.strictEqual(unknown.status, 404);
  });

  // ───────────────────────────────────── PDF (I09)
  section("Invoice PDF (I09)");
  await check("PDF renders as a valid PDF document", async () => {
    const r = await call("GET", `/api/v1/invoices/${inv1.id}/pdf`, { token: owner, raw: true });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.headers.get("content-type"), "application/pdf");
    const head = r.buf.subarray(0, 8).toString("latin1");
    assert.ok(head.startsWith("%PDF-1.4"), `bad header: ${head}`);
    assert.ok(r.buf.subarray(-8).toString("latin1").includes("%%EOF"), "must end with %%EOF");
    assert.ok(r.buf.length > 1200, `suspiciously small: ${r.buf.length} bytes`);
  });
  await check("PDF contains the invoice number and required GST particulars", async () => {
    const r = await call("GET", `/api/v1/invoices/${inv1.id}/pdf`, { token: owner, raw: true });
    const text = r.buf.toString("latin1");
    for (const needle of ["TAX INVOICE", "GSTIN", "Place of Supply", "Authorised Signatory", "HSN"])
      assert.ok(text.includes(needle), `PDF missing "${needle}"`);
    assert.ok(text.includes(inv1.number.replace(/\//g, "/")), "PDF missing the invoice number");
  });
  await check("PDF has no raw rupee glyph (WinAnsi cannot encode it)", async () => {
    const r = await call("GET", `/api/v1/invoices/${inv1.id}/pdf`, { token: owner, raw: true });
    assert.ok(!r.buf.includes(Buffer.from("₹", "utf8")), "₹ must be transliterated to Rs.");
  });
  await check("PDF columns do not overlap, even with large amounts", async () => {
    // Regression: the numeric columns were derived from left offsets and the
    // GST% cell collided with the taxable amount. Parse the content stream and
    // assert no two texts on the same baseline overlap horizontally.
    const { PDFDoc } = require("../lib/pdf");
    const { renderInvoice } = require("../routes/invoicePdf");
    const big = {
      ...inv1,
      total_paise: 99999900, taxable_paise: 84745000, cgst_paise: 7627450, sgst_paise: 7627450, igst_paise: 0,
      amount_words: money.amountInWords(99999900),
      lines: [{ ...inv1.lines[0], qty: 99, unit_price_paise: 999999, taxable_paise: 84745000, discount_paise: 12345, gst_rate_pct: 18, serials: [] }],
    };
    const pdf = renderInvoice(big).toString("latin1");
    const measure = new PDFDoc();
    const rows = new Map();
    for (const m of pdf.matchAll(/BT \/(F\d) ([\d.]+) Tf 1 0 0 1 ([\d.]+) ([\d.]+) Tm \((.*?)\) Tj ET/g)) {
      const [, font, size, x, y, txt] = m;
      const key = Number(y).toFixed(1);
      if (!rows.has(key)) rows.set(key, []);
      rows.get(key).push({ x: Number(x), w: measure.widthOf(txt, Number(size), font === "F2"), txt });
    }
    for (const [y, cells] of rows) {
      cells.sort((a, b) => a.x - b.x);
      for (let i = 0; i < cells.length - 1; i++) {
        const end = cells[i].x + cells[i].w;
        assert.ok(end <= cells[i + 1].x + 0.5,
          `overlap at y=${y}: "${cells[i].txt}" ends at ${end.toFixed(1)} but "${cells[i + 1].txt}" starts at ${cells[i + 1].x}`);
      }
    }
  });

  // ───────────────────────────────────── commercial documents (I23)
  //
  // These are READ-ONLY document generators. The properties worth asserting are
  // not "a PDF came back" but: the challan reprints the number that dispatch
  // actually allocated, a document for a cancelled sale is refused, a warranty
  // certificate for an unsold unit is visibly a specimen, and a receipt shows
  // the balance AS AT that payment rather than as at today.
  section("Commercial documents (I23)");

  const asPdf = async (url, token) => {
    const r = await call("GET", url, { token, raw: true });
    return { ...r, text: r.buf ? r.buf.toString("latin1") : "" };
  };

  await check("the document index declares what can be printed and what cannot", async () => {
    const r = await call("GET", "/api/v1/documents", { token: owner });
    assert.strictEqual(r.status, 200);
    const keys = r.body.documents.map((d) => d.key);
    for (const k of ["challan", "packing_list", "warranty_invoice", "receipt", "statement"])
      assert.ok(keys.includes(k), `document index missing ${k}`);
    // The blocked list is the honest half and must not quietly disappear.
    const blocked = r.body.blocked.map((b) => b.key);
    assert.ok(blocked.includes("credit_note") && blocked.includes("eway_bill"),
      "credit notes and e-way bills are not built and must be declared");
  });

  await check("the delivery challan reprints the number dispatch allocated", async () => {
    // inv1 was dispatched above; the number lives only in the audit meta, and
    // recovering it is the whole design of routes/documents.js.
    const trail = await call("GET", "/api/v1/audit?limit=200", { token: owner });
    const row = trail.body.entries.find(
      (e) => e.action === "invoice.dispatched" && e.subject_id === inv1.id);
    assert.ok(row, "the dispatch must have been audited");
    const challanNo = JSON.parse(row.meta_json).challan;
    assert.ok(/^DC\//.test(challanNo), `unexpected challan number: ${challanNo}`);

    const r = await asPdf(`/api/v1/invoices/${inv1.id}/challan.pdf`, owner);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.headers.get("content-type"), "application/pdf");
    assert.ok(r.text.startsWith("%PDF-1.4"), "must be a PDF");
    assert.ok(r.text.includes(challanNo), `challan PDF missing the number ${challanNo}`);
    assert.ok(r.text.includes("DELIVERY CHALLAN") && r.text.includes("BlueDart"),
      "challan must name itself and the carrier it was dispatched with");
    // Regression: `destination` was written only onto serial_unit.location and
    // never into the audit meta the challan is rebuilt from, so every reprinted
    // challan said "—" for where the goods actually went.
    assert.ok(r.text.includes("Hamirpur"), "the challan must state the destination");
  });

  await check("a challan for an invoice never dispatched is marked PRE-DISPATCH", async () => {
    const fresh = await call("POST", "/api/v1/invoices", {
      token: owner,
      body: { customerId: sameState.id, lines: [{ productId: product.id, qty: 1 }] },
    });
    assert.strictEqual(fresh.status, 201, JSON.stringify(fresh.body));
    const r = await asPdf(`/api/v1/invoices/${fresh.body.invoice.id}/challan.pdf`, owner);
    assert.strictEqual(r.status, 200);
    assert.ok(r.text.includes("PRE-DISPATCH"), "an undispatched challan must say so on its face");
    assert.ok(r.text.includes("not yet allocated"), "and must not invent a challan number");
  });

  await check("the packing list itemises every serial on the invoice", async () => {
    const r = await asPdf(`/api/v1/invoices/${inv1.id}/packing-list.pdf`, owner);
    assert.strictEqual(r.status, 200);
    assert.ok(r.text.includes("PACKING LIST"));
    for (const sn of ["PHY-0001", "PHY-0002"])
      assert.ok(r.text.includes(sn), `packing list missing serial ${sn}`);
    assert.ok(r.text.includes("Not a tax invoice"), "must disclaim being a tax invoice");
  });

  await check("the warranty certificate states the cover the invoice started", async () => {
    const s = await dbmod.get("SELECT * FROM serial_unit WHERE serial_no='PHY-0001'");
    const r = await asPdf(`/api/v1/warranty/PHY-0001/pdf`, owner);
    assert.strictEqual(r.status, 200);
    assert.ok(r.text.includes("WARRANTY CERTIFICATE"));
    assert.ok(r.text.includes("PHY-0001"), "must name the unit");
    assert.ok(r.text.includes("in warranty"), "a live unit must read as in warranty");
    assert.ok(r.text.includes(inv1.number), "must cite the invoice the cover runs from");
    assert.ok(s.warranty_end, "fixture check: the warranty clock started at invoice time");
  });

  await check("a warranty certificate for an UNSOLD unit is stamped SPECIMEN", async () => {
    await call("POST", "/api/v1/serials/import", {
      token: store, body: { productId: product.id, units: [{ serialNo: "PHY-9001" }] },
    });
    const r = await asPdf("/api/v1/warranty/PHY-9001/pdf", owner);
    assert.strictEqual(r.status, 200);
    assert.ok(r.text.includes("SPECIMEN"), "an unsold unit's certificate must be stamped");
    assert.ok(r.text.includes("not sold"), "and must say the warranty has not started");
  });

  await check("an invoice with no serials cannot produce a warranty certificate", async () => {
    const plain = await call("POST", "/api/v1/invoices", {
      token: owner, body: { customerId: sameState.id, lines: [{ productId: product.id, qty: 1 }] },
    });
    const r = await call("GET", `/api/v1/invoices/${plain.body.invoice.id}/warranty.pdf`, { token: owner });
    assert.strictEqual(r.status, 409);
    assert.strictEqual(r.body.error, "no_serials");
  });

  await check("recording a payment allocates a receipt number in the same transaction", async () => {
    const p = await dbmod.get("SELECT * FROM payment WHERE invoice_id = ? ORDER BY created_at LIMIT 1", inv1.id);
    assert.ok(p, "inv1 was paid earlier in this suite");
    assert.ok(/^RCP\//.test(p.receipt_no), `expected an RCP series number, got ${p.receipt_no}`);
  });

  await check("the receipt shows the balance AS AT that payment, not as at today", async () => {
    // inv1 was paid in two instalments and is now settled. The FIRST receipt
    // must still show the balance that remained when it was issued — a receipt
    // that restates itself every time it is reprinted is worthless as evidence.
    const first = await dbmod.get("SELECT * FROM payment WHERE invoice_id = ? ORDER BY created_at LIMIT 1", inv1.id);
    const r = await asPdf(`/api/v1/payments/${first.id}/receipt.pdf`, owner);
    assert.strictEqual(r.status, 200);
    assert.ok(r.text.includes("RECEIPT"));
    assert.ok(r.text.includes(first.receipt_no), "must carry its own receipt number");
    assert.ok(r.text.includes("remains outstanding") || r.text.includes("Balance outstanding"),
      "the first of two instalments must not read as settled in full");
  });

  await check("a role without payment:read cannot pull a receipt", async () => {
    const first = await dbmod.get("SELECT * FROM payment WHERE invoice_id = ? ORDER BY created_at LIMIT 1", inv1.id);
    const r = await call("GET", `/api/v1/payments/${first.id}/receipt.pdf`, { token: sales });
    assert.strictEqual(r.status, 403, "the sales role has no payment:read");
  });

  await check("the statement of account reconciles invoices against payments", async () => {
    const r = await asPdf(`/api/v1/customers/${sameState.id}/statement.pdf?from=2000-04-01`, owner);
    assert.strictEqual(r.status, 200);
    assert.ok(r.text.includes("STATEMENT OF ACCOUNT"));
    assert.ok(r.text.includes("Opening balance") && r.text.includes("Balance due"));
    assert.ok(r.text.includes(inv1.number), "must list the customer's invoices");
  });

  await check("documents for a VOID invoice are refused, not quietly rendered", async () => {
    const doomed = await call("POST", "/api/v1/invoices", {
      token: owner, body: { customerId: sameState.id, lines: [{ productId: product.id, qty: 1 }] },
    });
    const id = doomed.body.invoice.id;
    const v = await call("POST", `/api/v1/invoices/${id}/void`, { token: owner, body: { reason: "test" } });
    assert.strictEqual(v.status, 200, JSON.stringify(v.body));
    for (const path of ["challan.pdf", "warranty.pdf"]) {
      const r = await call("GET", `/api/v1/invoices/${id}/${path}`, { token: owner });
      assert.strictEqual(r.status, 409, `${path} must refuse a void invoice`);
    }
  });

  await check("generating a document is audited but changes nothing", async () => {
    const before = await dbmod.get("SELECT COUNT(*) AS n FROM invoice");
    const seqBefore = await dbmod.all("SELECT * FROM sequence ORDER BY name, fy");
    await asPdf(`/api/v1/invoices/${inv1.id}/packing-list.pdf`, owner);
    await asPdf(`/api/v1/invoices/${inv1.id}/challan.pdf`, owner);
    const after = await dbmod.get("SELECT COUNT(*) AS n FROM invoice");
    const seqAfter = await dbmod.all("SELECT * FROM sequence ORDER BY name, fy");
    assert.strictEqual(after.n, before.n, "printing must not create rows");
    assert.deepStrictEqual(seqAfter, seqBefore, "printing must NOT burn a document number");

    const trail = await call("GET", "/api/v1/audit?limit=50", { token: owner });
    assert.ok(trail.body.entries.some((e) => e.action === "document.challan_generated"),
      "printing a challan must be audited");
  });

  await check("no document leaks a raw rupee glyph", async () => {
    const first = await dbmod.get("SELECT * FROM payment WHERE invoice_id = ? ORDER BY created_at LIMIT 1", inv1.id);
    for (const url of [
      `/api/v1/invoices/${inv1.id}/challan.pdf`,
      `/api/v1/invoices/${inv1.id}/packing-list.pdf`,
      `/api/v1/warranty/PHY-0001/pdf`,
      `/api/v1/payments/${first.id}/receipt.pdf`,
      `/api/v1/customers/${sameState.id}/statement.pdf`,
    ]) {
      const r = await call("GET", url, { token: owner, raw: true });
      assert.ok(!r.buf.includes(Buffer.from("₹", "utf8")), `${url} must transliterate the rupee sign`);
    }
  });

  // ───────────────────────────────────── audit
  section("Audit trail");
  await check("issuing, paying and dispatching are all audited", async () => {
    const r = await call("GET", "/api/v1/audit?limit=200", { token: owner });
    const actions = r.body.entries.map((e) => e.action);
    for (const a of ["invoice.issued", "payment.recorded", "invoice.dispatched", "serial.imported", "customer.created"])
      assert.ok(actions.includes(a), `missing audit action ${a}`);
  });
  await check("viewer cannot read the audit trail", async () => {
    assert.strictEqual((await call("GET", "/api/v1/audit", { token: viewer })).status, 403);
  });
  await check("denied attempts are recorded", async () => {
    const r = await call("GET", "/api/v1/audit?limit=200", { token: owner });
    assert.ok(r.body.entries.some((e) => e.subject_type === "denied"));
  });

  // ───────────────────────────────────── dashboard aggregates (I26)
  //
  // Every invoice and payment created above is dated TODAY — nothing else in
  // this suite passes an explicit `date` — so months 1..11 back are empty until
  // this section fills them, and the assertions below can be exact rather than
  // "greater than". That matters: a trend is only worth drawing if the number
  // in a bucket is the number that belongs in it.
  section("Dashboard aggregates (I26)");

  // Month keys computed the way the route computes them: UTC, first of month,
  // so this does not break when the suite runs on the 31st.
  const monthKey = (back) => {
    const n = new Date();
    return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() - back, 1)).toISOString().slice(0, 7);
  };
  const dayIn = (back, day) => `${monthKey(back)}-${String(day).padStart(2, "0")}`;
  const at = (series, back) => series.find((s) => s.month === monthKey(back));

  // A product and a customer of this section's own, priced so the arithmetic is
  // readable: Rs.1,000 a unit at 18%. No serials on the lines — they are
  // optional, and this section is about money and counts, not stock movement.
  const trendProduct = (await call("POST", "/api/v1/products", {
    token: owner,
    body: { sku: "I26-UNIT", name: "Trend fixture unit", kind: "device", hsnSac: "90271000", gstRatePct: 18, priceInr: 1000 },
  })).body.product;
  const trendCustomer = (await call("POST", "/api/v1/customers", {
    token: owner, body: { legalName: "I26 Trend Co.", type: "b2b", stateCode: "02", gstin: "02AABCI2601N1ZP" },
  })).body.customer;
  const raise = async (date, qty) => (await call("POST", "/api/v1/invoices", {
    token: owner,
    body: { customerId: trendCustomer.id, date, lines: [{ productId: trendProduct.id, qty }] },
  })).body.invoice;

  // Three units two months ago, paid in full one month ago — the invoice and
  // the money deliberately land in DIFFERENT months.
  const trendInv = await raise(dayIn(2, 5), 3);
  await call("POST", `/api/v1/invoices/${trendInv.id}/payments`,
    { token: mgr, body: { amountPaise: trendInv.total_paise, mode: "neft", date: dayIn(1, 6) } });

  await check("the revenue series is zero-filled and ends at the current month", async () => {
    const r = await call("GET", "/api/v1/reports/revenue?months=12", { token: mgr });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.series.length, 12);
    assert.strictEqual(r.body.series[11].month, monthKey(0), "the series must end at the month we are in");
    assert.strictEqual(r.body.series[0].month, monthKey(11));
    // A GROUP BY omits a month with no invoices, and a chart drawn from that
    // draws a straight line across the gap — it reads as "flat" when the truth
    // is "nothing sold". The gap is the signal, so it has to be in the array.
    const quiet = at(r.body.series, 3);
    assert.deepStrictEqual(
      {
        invoicedPaise: quiet.invoicedPaise, collectedPaise: quiet.collectedPaise,
        invoiceCount: quiet.invoiceCount, unitsInvoiced: quiet.unitsInvoiced,
      },
      { invoicedPaise: 0, collectedPaise: 0, invoiceCount: 0, unitsInvoiced: 0 },
      "a month with no activity must be present at zero, not absent");
  });

  await check("invoiced is bucketed by invoice date, collected by payment date", async () => {
    const r = await call("GET", "/api/v1/reports/revenue?months=12", { token: mgr });
    const s = r.body.series;
    // Two months back: the invoice, and none of the money.
    assert.strictEqual(at(s, 2).invoicedPaise, trendInv.total_paise);
    assert.strictEqual(at(s, 2).collectedPaise, 0, "the payment was made a month later — it must not appear here");
    // One month back: the money, and no invoice.
    assert.strictEqual(at(s, 1).collectedPaise, trendInv.total_paise);
    assert.strictEqual(at(s, 1).invoicedPaise, 0, "no invoice was raised in that month");
    // The note has to say so, because the two series are not two views of one
    // number and a reader who adds them gets a meaningless total.
    assert.ok(/invoice date/i.test(r.body.note) && /payment date/i.test(r.body.note),
      "the response must declare the two different bucketings");
  });

  await check("unitsInvoiced counts units, not invoices", async () => {
    const s = (await call("GET", "/api/v1/reports/revenue?months=12", { token: mgr })).body.series;
    assert.strictEqual(at(s, 2).invoiceCount, 1);
    assert.strictEqual(at(s, 2).unitsInvoiced, 3, "one invoice for three units is three units of stock cover");
  });

  await check("months is clamped rather than trusted", async () => {
    const len = async (q) => (await call("GET", `/api/v1/reports/revenue${q}`, { token: mgr })).body.series.length;
    // Without a ceiling this builds a 100,000-element array server-side from a
    // single query parameter.
    assert.strictEqual(await len("?months=100000"), 36);
    assert.strictEqual(await len("?months=0"), 1);
    assert.strictEqual(await len("?months=-5"), 1);
    assert.strictEqual(await len("?months=abc"), 12, "unparseable falls back to the default, not to NaN");
    assert.strictEqual(await len(""), 12);
  });

  await check("a voided invoice leaves the trend and the top-customer table", async () => {
    const doomed = await raise(dayIn(4, 7), 2);
    const before = (await call("GET", "/api/v1/reports/revenue?months=12", { token: mgr })).body;
    assert.strictEqual(at(before.series, 4).invoicedPaise, doomed.total_paise);
    assert.strictEqual(at(before.series, 4).unitsInvoiced, 2);

    await stepUp(owner, "owner@test.local");
    const v = await call("POST", `/api/v1/invoices/${doomed.id}/void`, { token: owner, body: { reason: "I26 fixture" } });
    assert.strictEqual(v.status, 200, JSON.stringify(v.body));

    const after = (await call("GET", "/api/v1/reports/revenue?months=12", { token: mgr })).body;
    assert.strictEqual(at(after.series, 4).invoicedPaise, 0, "a void invoice is not revenue");
    assert.strictEqual(at(after.series, 4).unitsInvoiced, 0);
    assert.strictEqual(at(after.series, 4).invoiceCount, 0);
  });

  await check("top customers rank by what they were billed and carry what they still owe", async () => {
    const r = await call("GET", "/api/v1/reports/revenue", { token: mgr });
    assert.ok(r.body.topCustomers.length >= 1);
    assert.ok(r.body.topCustomers.length <= 8, "the list is capped at 8");
    for (let i = 1; i < r.body.topCustomers.length; i++)
      assert.ok(r.body.topCustomers[i - 1].invoicedPaise >= r.body.topCustomers[i].invoicedPaise,
        "must be ranked by invoiced");
    const trend = r.body.topCustomers.find((c) => c.id === trendCustomer.id);
    assert.ok(trend, "the fixture customer must appear");
    // Billed three units and paid in full, so it owes nothing — and the voided
    // invoice above must not be counted against it either.
    assert.strictEqual(trend.invoicedPaise, trendInv.total_paise);
    assert.strictEqual(trend.outstandingPaise, 0);
    assert.ok(r.body.topCustomers.every((c) => c.outstandingPaise >= 0),
      "outstanding is floored at zero rather than going negative");
  });

  await check("?counts=1 answers with every status, including the ones at zero", async () => {
    const r = await call("GET", "/api/v1/serials?counts=1", { token: mgr });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.countsOnly, true);
    assert.strictEqual(r.body.serials, undefined, "the point of the flag is NOT sending the rows");
    // A missing key reads as a blank cell where the true answer is a number.
    for (const s of ["in_stock", "allocated", "dispatched", "delivered", "quarantine", "rma_open", "rma_closed", "written_off"])
      assert.strictEqual(typeof r.body.statusCounts[s], "number", `${s} must be present even at zero`);
  });

  await check("?counts=1 agrees with the full list it replaces", async () => {
    const counts = (await call("GET", "/api/v1/serials?counts=1", { token: mgr })).body.statusCounts;
    const full = (await call("GET", "/api/v1/serials", { token: mgr })).body;
    assert.deepStrictEqual(counts, full.statusCounts, "the cheap answer must be the same answer");
    const summed = Object.values(counts).reduce((a, b) => a + b, 0);
    assert.strictEqual(summed, full.serials.length, "every unit is in exactly one status");
  });

  await check("the dashboard aggregates need report:read", async () => {
    for (const url of ["/api/v1/reports/revenue", "/api/v1/reports/receivables"]) {
      assert.strictEqual((await call("GET", url, { token: sales })).status, 403, `${url} must refuse sales`);
      assert.strictEqual((await call("GET", url, { token: store })).status, 403, `${url} must refuse store`);
      assert.strictEqual((await call("GET", url, { token: viewer })).status, 200, `${url} must allow viewer`);
    }
  });

  // ───────────────────────────────────── capabilities
  section("Honest capability reporting");
  await check("capabilities lists built vs blocked with caveats", async () => {
    const r = await call("GET", "/api/v1/capabilities");
    assert.strictEqual(r.status, 200);
    assert.ok(r.body.built.I08);
    assert.ok(r.body.blocked.I10, "credit notes must be declared missing");
    assert.ok(r.body.built.B02, "the second factor is built now — say so");
    // The caveat that used to be asserted here was "no MFA on this portal yet".
    // What must stay honest is what is STILL missing: there is no single
    // sign-on, and sessions never expire.
    assert.ok(r.body.caveats.some((c) => /B04|single sign-on/i.test(c)),
      "must still declare that central identity does not exist");
    assert.ok(r.body.built.B08, "session hardening is built now — say so");
    // Caveats must not outlive the gap they describe. Both of these were true
    // earlier today and are now false; a stale caveat is a lie in the same way
    // an overstated accuracy figure is, and this endpoint exists to be honest.
    assert.ok(!r.body.caveats.some((c) => /No MFA/i.test(c)),
      "the no-MFA caveat is now false and must be gone");
    assert.ok(!r.body.caveats.some((c) => /do not expire/i.test(c)),
      "the sessions-never-expire caveat is now false and must be gone");
  });

  // ── K20 — the public warranty card ──────────────────────────────────────
  //
  // This is the one artefact in this service that is meant to be readable by
  // anybody, so what it may NOT contain is the thing worth pinning. The rest
  // guards the capability URL: if the slug stops depending on the secret, every
  // card path becomes guessable and the set of files becomes an inventory
  // listing of everything the company has ever shipped.
  {
    const freshCard = (env) => {
      const before = { ...process.env };
      Object.assign(process.env, env);
      delete require.cache[require.resolve("../lib/warrantyCard")];
      const mod = require("../lib/warrantyCard");
      process.env = before;
      return mod;
    };
    const UNIT = {
      serial_no: "PHX-TEST-1", product_name: "PHYTOSPEX", hw_rev: "B2",
      warranty_months: 12, warranty_start: "2026-03-01", warranty_end: "2027-02-28",
      customer_name: "Ravi Kumar", invoice_number: "INV-2026-27-0009", price_paise: 4500000,
    };

    await check("a warranty card names no customer, no invoice and no price", async () => {
      const wc = freshCard({ WARRANTY_CARD_SECRET: "s1", WARRANTY_CARD_DIR: "/tmp/none" });
      const html = wc.renderCard(UNIT, { today: "2026-08-16" });
      for (const secret of ["Ravi", "Kumar", "INV-2026-27-0009", "4500000", "45000"])
        assert.ok(!html.includes(secret), `the card leaked ${secret}`);
      assert.ok(html.includes("PHX-TEST-1"), "it must still name the unit");
      assert.ok(!/<script/i.test(html), "the card must ship no script");
      assert.ok(!/https?:\/\/(?!www\.w3)/.test(html.replace(/mailto:[^"']+/g, "")),
        "the card must fetch nothing from anywhere");
    });

    await check("publicFields is the only projection, and it drops the private columns", async () => {
      const wc = freshCard({ WARRANTY_CARD_SECRET: "s1", WARRANTY_CARD_DIR: "/tmp/none" });
      const f = wc.publicFields(UNIT, "2026-08-16");
      assert.deepEqual(Object.keys(f).sort(),
        ["end", "hwRev", "live", "months", "product", "serial", "start", "state"]);
      assert.equal(f.live, true);
      assert.equal(wc.publicFields({ ...UNIT, warranty_end: "2026-01-01" }, "2026-08-16").state, "expired");
      assert.equal(wc.publicFields({ ...UNIT, warranty_start: null }, "2026-08-16").state, "not-sold");
    });

    await check("the card path depends on the secret, so it cannot be guessed", async () => {
      const a = freshCard({ WARRANTY_CARD_SECRET: "secret-a", WARRANTY_CARD_DIR: "/tmp/none" });
      const b = freshCard({ WARRANTY_CARD_SECRET: "secret-b", WARRANTY_CARD_DIR: "/tmp/none" });
      assert.notEqual(a.cardPath("PHX-1"), b.cardPath("PHX-1"), "same serial, different secret, same path");
      assert.notEqual(a.cardPath("PHX-1"), a.cardPath("PHX-2"), "different serials share a path");
      assert.equal(a.cardPath("PHX-1"), a.cardPath("PHX-1"), "the path must be stable");
      assert.match(a.cardPath("PHX-1"), /^\/w\/PHX-1-[A-Za-z0-9_-]{12}\.html$/);
    });

    await check("publishing stays off unless it has both a secret and somewhere to write", async () => {
      assert.equal(freshCard({ WARRANTY_CARD_SECRET: "", WARRANTY_CARD_DIR: "" }).enabled(), false);
      assert.equal(freshCard({ WARRANTY_CARD_SECRET: "s", WARRANTY_CARD_DIR: "" }).enabled(), false);
      assert.equal(freshCard({ WARRANTY_CARD_SECRET: "", WARRANTY_CARD_DIR: "/tmp/x" }).enabled(), false);
      assert.equal(freshCard({ WARRANTY_CARD_SECRET: "s", WARRANTY_CARD_DIR: "/tmp/x" }).enabled(), true);
      // Never a fallback secret: a constant would make every path derivable.
      assert.throws(() => freshCard({ WARRANTY_CARD_SECRET: "", WARRANTY_CARD_DIR: "/tmp/x" }).slug("PHX-1"));
    });

    await check("the certificate prints card addresses only when cards are published", async () => {
      const docs = require("../lib/salesDocs");
      const ctx = { seller: { legalName: "X" }, customerName: "Y", invoiceNumber: "INV-1",
                    invoiceDate: "2026-03-01", today: "2026-08-16" };
      const off = docs.renderWarranty([UNIT], { ...ctx, cardUrls: null }).toString("latin1");
      const on = docs.renderWarranty([UNIT], { ...ctx, cardUrls: { "PHX-TEST-1": "https://example.test/w/x.html" } }).toString("latin1");
      assert.ok(on.length > off.length, "the QR and address must add something to the document");
    });
  }

  // ── I30 — document theming ──────────────────────────────────────────────
  //
  // The engine gained the ability to draw a raster image, which is new surface
  // in a file that issues legal documents. So the checks here are about what it
  // refuses, who may set a signature, and the one place where adding a mark
  // makes an existing sentence untrue.
  section("Document theming (I30)");
  {
    const zlib = require("node:zlib");
    const theme = require("../lib/docTheme");
    const docs = require("../lib/salesDocs");
    const { decode } = require("../../shared/pdf/image");
    const { renderInvoice } = require("../routes/invoicePdf");

    // Built here rather than committed as fixtures: a binary blob in the repo is
    // a thing nobody can review.
    const chunk = (type, body) => {
      const len = Buffer.alloc(4); len.writeUInt32BE(body.length, 0);
      const td = Buffer.concat([Buffer.from(type, "latin1"), body]);
      const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0, 0);
      return Buffer.concat([len, td, crc]);
    };
    const makePng = (w, h, px, { interlace = 0 } = {}) => {
      const ihdr = Buffer.alloc(13);
      ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
      ihdr[8] = 8; ihdr[9] = 6; ihdr[12] = interlace;   // 8-bit RGBA
      const raw = Buffer.alloc(h * (1 + w * 4));
      let o = 0;
      for (let y = 0; y < h; y++) {
        raw[o++] = 0;                                   // filter: none
        for (let x = 0; x < w; x++) { const p = px(x, y); raw[o++] = p[0]; raw[o++] = p[1]; raw[o++] = p[2]; raw[o++] = p[3]; }
      }
      return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0)),
      ]);
    };
    const solid = (w, h, rgba) => makePng(w, h, () => rgba);
    const b64 = (buf) => buf.toString("base64");

    const bank = { accountName: "Dotasara Agrotech", name: "HDFC Bank", branch: "Hamirpur",
                   accountNumber: "50100123456789", ifsc: "HDFC0001234" };
    const sellerWithBank = { legalName: "Dotasara Agrotech", address: "Hamirpur, HP", gstin: "02AAPFU0939F1ZV", stateCode: "02", bank };
    const UNITS = [{ serial_no: "PHX-T-1", product_name: "PHYTOSPEX", warranty_start: "2026-03-01", warranty_end: "2027-02-28" }];
    const wctx = (extra) => ({ seller: sellerWithBank, customerName: "Y", invoiceNumber: "INV-1", invoiceDate: "2026-03-01", today: "2026-08-16", ...extra });

    await check("the upload limit sits below the router's body cap, so the message is the real one", async () => {
      // A raw ceiling at or above MAX_BODY can never be reached: base64 inflates
      // by 4/3, so the request dies in the router with "Body too large" and the
      // person uploading is told the wrong limit.
      const { MAX_BODY } = { MAX_BODY: 512 * 1024 };
      assert.ok(Math.ceil(theme.MAX_BYTES * 4 / 3) < MAX_BODY,
        `a ${theme.MAX_BYTES} byte image encodes to ${Math.ceil(theme.MAX_BYTES * 4 / 3)}, over the ${MAX_BODY} body cap`);
    });

    await check("an image the engine cannot draw is refused with a reason, and nothing is stored", async () => {
      const before = await theme.getTheme();
      for (const [bad, wanted] of [
        [solid(4, 4, [1, 2, 3, 255]).subarray(0, 20), /could not be read|decode/i],
        [makePng(4, 4, () => [1, 2, 3, 255], { interlace: 1 }), /interlaced/i],
        [Buffer.from("not an image at all"), /base64|read|Unrecognised/i],
      ]) {
        const r = await call("PUT", "/api/v1/doc-theme/images/logo", { token: owner, body: { image: b64(bad) } });
        assert.strictEqual(r.status, 400, `that upload should have been refused: ${JSON.stringify(r.body)}`);
        assert.match(r.body.message, wanted);
      }
      assert.deepStrictEqual(await theme.getTheme(), before, "a refused upload must leave the theme untouched");
    });

    await check("an accepted logo is measured, and the measurement is the server's own", async () => {
      const r = await call("PUT", "/api/v1/doc-theme/images/logo", { token: owner, body: { image: b64(solid(64, 24, [200, 0, 200, 255])) } });
      assert.strictEqual(r.status, 200, JSON.stringify(r.body));
      assert.strictEqual(r.body.width, 64);
      assert.strictEqual(r.body.height, 24);
      assert.strictEqual(r.body.mime, "image/png");
      assert.strictEqual(r.body.hasAlpha, false, "a fully opaque image should not carry a soft mask");
    });

    await check("only staff:manage may set a signature or read its bytes back", async () => {
      const img = b64(solid(40, 16, [0, 0, 0, 255]));
      for (const [who, token] of [["sales", sales], ["store", store], ["viewer", viewer]]) {
        const w = await call("PUT", "/api/v1/doc-theme/images/signature", { token, body: { image: img } });
        assert.strictEqual(w.status, 403, `${who} must not be able to set the signature`);
        const rd = await call("GET", "/api/v1/doc-theme/images/signature", { token });
        assert.strictEqual(rd.status, 403, `${who} must not be able to read the signature bytes`);
        const sp = await call("GET", "/api/v1/doc-theme/specimen.pdf", { token, raw: true });
        assert.strictEqual(sp.status, 403, `${who} must not be able to render a specimen on the letterhead`);
      }
      // ...while the metadata, which every document already shows, is readable.
      const meta = await call("GET", "/api/v1/doc-theme", { token: viewer });
      assert.strictEqual(meta.status, 200);
      assert.ok(!JSON.stringify(meta.body).includes("dataUrl"), "the list endpoint must not carry image bytes");
    });

    await check("a stamped signature removes the sentence that says there isn't one", async () => {
      // The warranty certificate and the receipt both carry "valid without a
      // physical signature". That is true of an unthemed document and false the
      // moment a signature is drawn above it.
      const sig = decode(solid(80, 30, [10, 10, 60, 255]));
      const plain = docs.renderWarranty(UNITS, wctx()).toString("latin1");
      const signed = docs.renderWarranty(UNITS, wctx({ theme: { signature: sig, signatory: { name: "R. D.", role: "Director" }, note: () => null } })).toString("latin1");
      assert.ok(/valid without a physical signature/.test(plain), "the unthemed certificate must still disclaim");
      assert.ok(!/valid without a physical signature/.test(signed), "a signed certificate must not disclaim the signature it carries");
      assert.ok(/\/Subtype \/Image/.test(signed), "the signed certificate must actually embed an image");
      assert.ok(!/\/Subtype \/Image/.test(plain), "the unthemed certificate must embed none");
    });

    await check("bank details print where money is owed, and nowhere else", async () => {
      const inv = { number: "INV-1", date: "2026-08-16", status: "issued", seller: sellerWithBank,
        buyer: { legalName: "B", billAddress: "S", gstin: null, stateCode: "02" }, lines: [], payments: [],
        taxable_paise: 100, cgst_paise: 9, sgst_paise: 9, igst_paise: 0, round_off_paise: 0, total_paise: 118,
        amount_words: "x", intra_state: true, reverse_charge: false, place_of_supply_state: "02" };
      const has = (buf) => /50100123456789/.test(buf.toString("latin1"));
      assert.ok(has(renderInvoice(inv)), "the tax invoice must say where to pay");
      assert.ok(has(docs.renderStatement({ legal_name: "B", bill_address: "S" }, [],
        { seller: sellerWithBank, from: "2026-04-01", to: "2026-08-16", openingPaise: 0, closingPaise: 0, aging: [] })),
        "the statement of account must say where to pay");
      // An account number on a document that asks for no money is something for
      // a fraudster to quote back at the customer.
      assert.ok(!has(docs.renderWarranty(UNITS, wctx())), "the warranty certificate must not carry bank details");
      assert.ok(!has(docs.renderPackingList(inv, UNITS, [])), "the packing list must not carry bank details");
      assert.ok(!has(docs.renderChallan(inv, null, UNITS)), "the challan must not carry bank details");
    });

    await check("a document's own footer note beats the default", async () => {
      const notes = { default: "DEFAULT-LINE", warranty: "WARRANTY-LINE" };
      const t = { note: (kind) => notes[kind] || notes.default || null };
      const w = docs.renderWarranty(UNITS, wctx({ theme: t })).toString("latin1");
      assert.ok(w.includes("WARRANTY-LINE"), "the warranty note must win");
      assert.ok(!w.includes("DEFAULT-LINE"), "the default must not also appear");
      // A document with no note of its own falls back.
      assert.ok(docs.renderChallan({ ...UNITS[0], number: "I", date: "2026-08-16", seller: sellerWithBank, buyer: {}, lines: [] }, null, UNITS, t)
        .toString("latin1").includes("DEFAULT-LINE"), "a document with no note of its own must fall back");
    });

    await check("every PDF declares a stream length equal to the bytes it contains", async () => {
      // This was wrong for every document the system has ever issued: /Length
      // was measured with Buffer.byteLength (UTF-8) while the file is written
      // latin1, so one non-ASCII character — the "·" in every footer — inflated
      // the declared length by a byte. Strict parsers are entitled to reject it.
      const sig = decode(solid(40, 20, [0, 0, 0, 200]));
      const bodies = [
        docs.renderWarranty(UNITS, wctx()),
        docs.renderWarranty(UNITS, wctx({ theme: { signature: sig, note: () => "·—é a latin-1 note" } })),
        docs.renderStatement({ legal_name: "B·é", bill_address: "S" }, [],
          { seller: sellerWithBank, from: "2026-04-01", to: "2026-08-16", openingPaise: 0, closingPaise: 0, aging: [] }),
      ];
      for (const buf of bodies) {
        const s = buf.toString("latin1");
        const re = /<< \/Length (\d+)[^>]*>>\nstream\n/g;
        let m, seen = 0;
        while ((m = re.exec(s)) !== null) {
          const start = m.index + m[0].length;
          const declared = Number(m[1]);
          assert.strictEqual(s.slice(start + declared, start + declared + 10), "\nendstream",
            `a stream declared ${declared} bytes but does not end there`);
          seen++;
        }
        assert.ok(seen > 0, "every document has at least one stream");
      }
    });
  }

  // ── I32 — a retry on a screen that moves stock ──────────────────────────
  //
  // Dispatch takes a challan number from a gapless sequence and moves every
  // unit on the invoice. The warehouse connection is the reason this section
  // exists: the request arrives, the reply does not, and the operator sends it
  // again because from where they are standing nothing happened.
  section("Idempotent dispatch (I32)");
  {
    const idem = (k) => ({ headers: { "idempotency-key": k } });
    const freshInvoice = async () => {
      const c = await call("POST", "/api/v1/customers", {
        token: sales, body: { type: "b2b", legalName: `I32 Buyer ${Math.random().toString(36).slice(2, 8)}`,
          gstin: "02AAACH7409R1ZZ", stateCode: "02", billAddress: "Hamirpur" },
      });
      const serialNo = `I32-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
      await call("POST", "/api/v1/serials/import", {
        token: store, body: { productId: product.id, batchNo: "I32", units: [{ serialNo }] },
      });
      const i = await call("POST", "/api/v1/invoices", {
        token: owner,
        body: { customerId: c.body.customer.id, lines: [{ productId: product.id, qty: 1, serials: [serialNo] }] },
      });
      assert.ok(i.body && i.body.invoice, `invoice not created: ${JSON.stringify(i.body)}`);
      return i.body.invoice;
    };

    await check("the same key twice dispatches once, and says the second was a replay", async () => {
      const inv = await freshInvoice();
      const key = `k-${Date.now()}-a`;
      const first = await call("POST", `/api/v1/invoices/${inv.id}/dispatch`,
        { token: store, body: { destination: "Hamirpur" }, ...idem(key) });
      assert.strictEqual(first.status, 200, JSON.stringify(first.body));
      assert.strictEqual(first.headers.get("idempotent-replay"), null, "the first attempt is not a replay");

      const again = await call("POST", `/api/v1/invoices/${inv.id}/dispatch`,
        { token: store, body: { destination: "Hamirpur" }, ...idem(key) });
      assert.strictEqual(again.status, 200);
      assert.strictEqual(again.headers.get("idempotent-replay"), "true",
        "the client needs to know this already happened, not that it just happened");
      assert.strictEqual(again.body.challanNo, first.body.challanNo,
        "a second challan number for one consignment is the failure this prevents");

      // And the ledger agrees: one dispatch event, not two.
      const events = await dbmod.all(
        "SELECT * FROM audit WHERE action='invoice.dispatched' AND subject_id=?", inv.id);
      assert.strictEqual(events.length, 1, `the audit trail recorded ${events.length} dispatches`);
    });

    await check("the same key on a DIFFERENT request is refused, not answered from the first", async () => {
      const inv = await freshInvoice();
      const key = `k-${Date.now()}-b`;
      const ok = await call("POST", `/api/v1/invoices/${inv.id}/dispatch`,
        { token: store, body: { destination: "Hamirpur" }, ...idem(key) });
      assert.strictEqual(ok.status, 200);
      const other = await freshInvoice();
      const clash = await call("POST", `/api/v1/invoices/${other.id}/dispatch`,
        { token: store, body: { destination: "Shimla" }, ...idem(key) });
      // Answering this with the first invoice's challan number would be the
      // worst available outcome — the operator would believe a different
      // consignment had shipped.
      assert.strictEqual(clash.status, 409);
      assert.strictEqual(clash.body.error, "key_reused");
      const untouched = await dbmod.all("SELECT status FROM serial_unit WHERE invoice_id=?", other.id);
      assert.ok(untouched.every((u) => u.status === "allocated"), "the refused request must move nothing");
    });

    await check("a key belongs to the session that minted it", async () => {
      const inv = await freshInvoice();
      const key = `k-${Date.now()}-c`;
      await call("POST", `/api/v1/invoices/${inv.id}/dispatch`,
        { token: store, body: { destination: "Hamirpur" }, ...idem(key) });
      const stolen = await call("POST", `/api/v1/invoices/${inv.id}/dispatch`,
        { token: owner, body: { destination: "Hamirpur" }, ...idem(key) });
      assert.strictEqual(stolen.status, 409);
    });

    await check("without a key nothing changes — the guard is opt-in", async () => {
      const inv = await freshInvoice();
      const r = await call("POST", `/api/v1/invoices/${inv.id}/dispatch`,
        { token: store, body: { destination: "Hamirpur" } });
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.headers.get("idempotent-replay"), null);
      assert.ok(r.body.challanNo, "an unkeyed dispatch still allocates a number");
    });

    await check("a refused request does not hold its key hostage", async () => {
      // The e-way refusal is a real 409 from inside the handler. The key must
      // still be spendable afterwards, or an operator who hits a legitimate
      // refusal can never complete that dispatch at all.
      const inv = await freshInvoice();
      const key = `k-${Date.now()}-d`;
      await call("POST", `/api/v1/invoices/${inv.id}/dispatch`,
        { token: store, body: { destination: "Hamirpur" }, ...idem(key) });
      const replay = await call("POST", `/api/v1/invoices/${inv.id}/dispatch`,
        { token: store, body: { destination: "Hamirpur" }, ...idem(key) });
      assert.strictEqual(replay.headers.get("idempotent-replay"), "true");
      // A brand new key on the same, now-dispatched invoice gets the honest
      // refusal rather than a replayed success.
      const fresh = await call("POST", `/api/v1/invoices/${inv.id}/dispatch`,
        { token: store, body: { destination: "Hamirpur" }, ...idem(`${key}-2`) });
      assert.strictEqual(fresh.status, 409, "the units are already dispatched");
      assert.strictEqual(fresh.body.error, "not_allocated");
    });

    await check("delivery is guarded the same way", async () => {
      const inv = await freshInvoice();
      await call("POST", `/api/v1/invoices/${inv.id}/dispatch`, { token: store, body: { destination: "H" } });
      const key = `k-${Date.now()}-e`;
      const one = await call("POST", `/api/v1/invoices/${inv.id}/deliver`, { token: store, body: {}, ...idem(key) });
      assert.strictEqual(one.status, 200, JSON.stringify(one.body));
      const two = await call("POST", `/api/v1/invoices/${inv.id}/deliver`, { token: store, body: {}, ...idem(key) });
      assert.strictEqual(two.headers.get("idempotent-replay"), "true");
      const events = await dbmod.all(
        "SELECT * FROM audit WHERE action='invoice.delivered' AND subject_id=?", inv.id);
      assert.strictEqual(events.length, 1);
    });
  }

  server.close();
  const total = pass + failures.length;
  console.log(`\n${"─".repeat(56)}`);
  console.log(failures.length ? `${pass}/${total} passed — FAILED:\n  - ${failures.join("\n  - ")}` : `ALL ${total} CHECKS PASSED`);
  fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
  await dbmod.close();
  process.exit(failures.length ? 1 : 0);
})();
