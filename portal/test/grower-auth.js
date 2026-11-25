// Tests for grower registration and password reset.
//
// Registration had NO coverage before this file, which is how it came to require
// a verified phone without anything noticing either way. The routes decide who
// gets an account and who gets to replace a password, so the interesting cases
// are the refusals — and each one here is a door someone would otherwise walk
// through.
//
// The Firebase signing key is faked, not mocked: the test holds a real RSA key
// and primes firebase-auth's cert cache with its public half, so tokens travel
// the production verification path rather than a stub of it. A test that mocked
// verifyIdToken would pass just as happily with the check deleted.
const http = require("node:http");
const assert = require("node:assert");
const crypto = require("node:crypto");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "grower-auth-"));
process.env.DATA_DIR = DIR;
process.env.STORE_FILE = path.join(DIR, "store.json");
process.env.IDENTITY_MFA_KEY = crypto.randomBytes(32).toString("hex");
process.env.FIREBASE_PROJECT_ID = "phytospex-test";
process.env.PORT = "0";

const firebaseAuth = require("../firebase-auth.js");

const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const KID = "grower-test-key";
firebaseAuth._internals._setKeysForTest({ [KID]: publicKey });

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
function idToken(phone, overrides = {}) {
  const now = Math.floor(Date.now() / 1000);
  const h = { alg: "RS256", kid: KID, typ: "JWT" };
  const p = {
    aud: "phytospex-test",
    iss: "https://securetoken.google.com/phytospex-test",
    sub: `uid-${phone}`,
    iat: now - 10,
    exp: now + 3600,
    phone_number: phone,
    ...overrides,
  };
  const body = `${b64(h)}.${b64(p)}`;
  return `${body}.${crypto.sign("RSA-SHA256", Buffer.from(body), privateKey).toString("base64url")}`;
}

let pass = 0;
const failures = [];
const check = (name, fn) =>
  Promise.resolve().then(fn)
    .then(() => { pass++; console.log(`  ✓ ${name}`); })
    .catch((e) => { failures.push(name); console.log(`  ✗ ${name}\n      ${e.message}`); });

let base;
const call = async (method, url, body) => {
  const res = await fetch(base + url, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch { /* non-JSON */ }
  return { status: res.status, body: json };
};

(async () => {
  const mod = require("../server.js");
  const app = mod.app || mod;
  const server = http.createServer(app).listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${server.address().port}`;
  console.log(`\nGrower auth — store ${process.env.STORE_FILE}\n`);

  const PHONE = "+919876500001";

  console.log("Registration needs a phone it can actually verify");

  await check("a registration with no Firebase token is refused", async () => {
    const r = await call("POST", "/api/v1/auth/register", {
      name: "Asha", email: "asha@example.com", password: "field-pass-1",
    });
    assert.strictEqual(r.status, 401, JSON.stringify(r.body));
    assert.strictEqual(r.body.error, "phone_unverified");
  });

  await check("a token signed by somebody else's key is refused", async () => {
    const other = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
    const now = Math.floor(Date.now() / 1000);
    const h = { alg: "RS256", kid: KID, typ: "JWT" };
    const p = {
      aud: "phytospex-test", iss: "https://securetoken.google.com/phytospex-test",
      sub: "uid-x", iat: now - 10, exp: now + 3600, phone_number: "+919876500099",
    };
    const body = `${b64(h)}.${b64(p)}`;
    const forged = `${body}.${crypto.sign("RSA-SHA256", Buffer.from(body), other).toString("base64url")}`;
    const r = await call("POST", "/api/v1/auth/register", {
      name: "Forger", email: "forger@example.com", password: "field-pass-1", firebaseIdToken: forged,
    });
    assert.strictEqual(r.status, 401, JSON.stringify(r.body));
  });

  await check("the refusal does not leak WHY the token failed", async () => {
    const expired = idToken(PHONE, { exp: Math.floor(Date.now() / 1000) - 7200 });
    const r = await call("POST", "/api/v1/auth/register", {
      name: "Asha", email: "asha2@example.com", password: "field-pass-1", firebaseIdToken: expired,
    });
    assert.strictEqual(r.status, 401);
    // "expired" vs "forged" vs "wrong project" helps an attacker shape the next
    // attempt and tells an honest farmer nothing they can act on.
    assert.ok(!/expired|signature|project|issuer/i.test(r.body.message), r.body.message);
  });

  console.log("Registration, when the phone checks out");

  let registered;
  await check("a verified phone creates the account and returns a session", async () => {
    const r = await call("POST", "/api/v1/auth/register", {
      name: "Asha", email: "asha@example.com", password: "field-pass-1",
      firebaseIdToken: idToken(PHONE),
    });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    assert.ok(r.body.token, "no session token");
    assert.strictEqual(r.body.user.phone, PHONE);
    assert.strictEqual(r.body.user.phoneVerified, true);
    registered = r.body;
  });

  await check("the password set at registration actually signs in", async () => {
    const r = await call("POST", "/api/v1/auth/login", { email: "asha@example.com", password: "field-pass-1" });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  });

  await check("a second account cannot take the same phone number", async () => {
    const r = await call("POST", "/api/v1/auth/register", {
      name: "Someone Else", email: "else@example.com", password: "field-pass-2",
      firebaseIdToken: idToken(PHONE),
    });
    assert.strictEqual(r.status, 409, JSON.stringify(r.body));
    assert.strictEqual(r.body.error, "phone_exists");
  });

  console.log("Signing in by email OR mobile, both with the password");

  await check("★ the mobile number signs in, with the password", async () => {
    const r = await call("POST", "/api/v1/auth/login", { identifier: PHONE, password: "field-pass-1" });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  });

  await check("a locally-typed number works too, not just E.164", async () => {
    // A farmer types what is printed on their SIM pack, not what Firebase
    // returned. "9876500001" and "+919876500001" are the same account.
    const r = await call("POST", "/api/v1/auth/login", { identifier: "9876500001", password: "field-pass-1" });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  });

  await check("spaces in the number do not stop it", async () => {
    const r = await call("POST", "/api/v1/auth/login", { identifier: "98765 00001", password: "field-pass-1" });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  });

  await check("the number alone is NOT a way in", async () => {
    // The whole point: a phone identifies, a password authenticates. OTP is for
    // the two cases with no usable password — new account, forgotten one.
    const r = await call("POST", "/api/v1/auth/login", { identifier: PHONE, password: "wrong-password" });
    assert.strictEqual(r.status, 401, JSON.stringify(r.body));
  });

  await check("a number nobody has registered is refused", async () => {
    const r = await call("POST", "/api/v1/auth/login", { identifier: "9000000000", password: "field-pass-1" });
    assert.strictEqual(r.status, 401, JSON.stringify(r.body));
  });

  await check("the old `email` field still carries an identifier", async () => {
    // Builds already on phones send `email`. Breaking them would sign out every
    // existing tester the moment this deploys.
    const r = await call("POST", "/api/v1/auth/login", { email: "asha@example.com", password: "field-pass-1" });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  });

  console.log("Password reset is gated on the same proof");

  await check("reset with no token is refused", async () => {
    const r = await call("POST", "/api/v1/auth/password/reset", { newPassword: "brand-new-pass" });
    assert.strictEqual(r.status, 401, JSON.stringify(r.body));
  });

  await check("reset with a short password is refused before any phone work", async () => {
    const r = await call("POST", "/api/v1/auth/password/reset", {
      firebaseIdToken: idToken(PHONE), newPassword: "abc",
    });
    assert.strictEqual(r.status, 400, JSON.stringify(r.body));
  });

  await check("★ a proven phone replaces the password", async () => {
    const r = await call("POST", "/api/v1/auth/password/reset", {
      firebaseIdToken: idToken(PHONE), newPassword: "brand-new-pass",
    });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    const good = await call("POST", "/api/v1/auth/login", { email: "asha@example.com", password: "brand-new-pass" });
    assert.strictEqual(good.status, 200, "the new password does not work");
  });

  await check("★ the old password stops working", async () => {
    const r = await call("POST", "/api/v1/auth/login", { email: "asha@example.com", password: "field-pass-1" });
    assert.strictEqual(r.status, 401, "the OLD password still signs in after a reset");
  });

  await check("★ sessions held before the reset are dropped", async () => {
    // A password is reset because it is believed compromised. Leaving whoever
    // had it signed in would make the whole exercise theatre.
    const r = await fetch(`${base}/api/v1/auth/me`, {
      headers: { authorization: `Bearer ${registered.token}` },
    });
    assert.strictEqual(r.status, 401, "a pre-reset session still works");
  });

  await check("an unknown phone gets the same ok, revealing no customer list", async () => {
    const r = await call("POST", "/api/v1/auth/password/reset", {
      firebaseIdToken: idToken("+919876509999"), newPassword: "whatever-pass",
    });
    assert.strictEqual(r.status, 200, "a stranger's number answered differently — that is a customer oracle");
  });

  console.log("Security phase 2: grower sessions");

  const authed = async (method, url, token, body) => {
    const res = await fetch(base + url, {
      method,
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let json = null;
    try { json = await res.json(); } catch { /* non-JSON */ }
    return { status: res.status, body: json };
  };
  const storeNow = () => JSON.parse(fs.readFileSync(process.env.STORE_FILE, "utf8"));
  const { hashToken } = require("../../shared/identity/session");

  let tok;
  await check("a grower token is stored only as a hash", async () => {
    const r = await call("POST", "/api/v1/auth/register", {
      name: "Ravi", email: "ravi@example.com", password: "field-pass-2", firebaseIdToken: idToken("+919876500777"),
    });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    tok = r.body.token;
    const raw = fs.readFileSync(process.env.STORE_FILE, "utf8");
    assert.ok(!raw.includes(tok), "the bearer token is sitting in the store in plain text");
    assert.ok(storeNow().tokens[hashToken(tok)], "its hash should be there instead");
    assert.strictEqual((await authed("GET", "/api/v1/auth/me", tok)).status, 200);
  });

  await check("a token issued before the upgrade keeps working and is moved under its hash", async () => {
    const legacy = crypto.randomBytes(24).toString("hex");
    const st = storeNow();
    const uid = st.users.find((u) => u.email === "ravi@example.com").id;
    st.tokens[legacy] = uid;
    fs.writeFileSync(process.env.STORE_FILE, JSON.stringify(st));
    assert.strictEqual((await authed("GET", "/api/v1/auth/me", legacy)).status, 200);
    const after = storeNow();
    assert.ok(!(legacy in after.tokens), "the raw token must be gone from the store");
    assert.ok(after.tokens[hashToken(legacy)], "and kept under its hash");
  });

  await check("a grower token stops working after its age limit", async () => {
    const st = storeNow();
    st.tokens[hashToken(tok)].createdAt = new Date(Date.now() - 91 * 86_400_000).toISOString();
    fs.writeFileSync(process.env.STORE_FILE, JSON.stringify(st));
    assert.strictEqual((await authed("GET", "/api/v1/auth/me", tok)).status, 401);
  });

  await check("sign-out ends the token on the server", async () => {
    const r = await call("POST", "/api/v1/auth/login", { identifier: "ravi@example.com", password: "field-pass-2" });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual((await authed("POST", "/api/v1/auth/logout", r.body.token)).status, 200);
    assert.strictEqual((await authed("GET", "/api/v1/auth/me", r.body.token)).status, 401);
  });

  await check("registration does not reveal whether an email exists without a proven phone", async () => {
    const r = await call("POST", "/api/v1/auth/register", { name: "x", email: "ravi@example.com", password: "field-pass-3" });
    assert.strictEqual(r.status, 401, "an unproven caller must learn nothing about the email");
    assert.notStrictEqual(r.body.error, "exists");
  });

  server.close();
  console.log("\n────────────────────────────────────────────────────");
  if (failures.length) {
    console.log(`${failures.length} FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(`ALL ${pass} GROWER AUTH CHECKS PASSED`);
})();
