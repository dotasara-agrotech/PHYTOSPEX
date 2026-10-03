// Tests for Firebase ID token verification.
//
// This file decides whether an anonymous caller gets to claim a phone number,
// and a phone number is what the password-reset flow trusts. A verifier that is
// merely "mostly right" hands account takeover to anyone who reads the code, so
// the tests below are almost entirely about REFUSAL: each one forges a token
// that is wrong in exactly one way and asserts it is rejected for that reason.
//
// Real Google certificates are never fetched. The module's key cache is primed
// with a throwaway RSA key, so these tests are offline, deterministic, and do
// not depend on Google's rotation schedule.
const assert = require("node:assert");
const crypto = require("node:crypto");

process.env.FIREBASE_PROJECT_ID = "phytospex-test";

const fb = require("../firebase-auth.js");

let pass = 0;
const failures = [];
const check = async (name, fn) => {
  try { await fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { failures.push(name); console.log(`  ✗ ${name}\n      ${e.message}`); }
};

// --- a throwaway signing key, standing in for Google's ---------------------
// Prime the module's cache so nothing here touches the network: these tests are
// about what the verifier refuses, and every refusal worth testing is decided
// with a key we hold the private half of.
const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const KID = "test-key-1";
fb._internals._setKeysForTest({ [KID]: publicKey });

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");

/** Build a signed token, with any part overridable so a test can break one thing. */
function token({ header = {}, payload = {}, signWith = privateKey, tamper = false } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const h = { alg: "RS256", kid: KID, typ: "JWT", ...header };
  const p = {
    aud: "phytospex-test",
    iss: "https://securetoken.google.com/phytospex-test",
    sub: "firebase-uid-123",
    iat: now - 10,
    exp: now + 3600,
    phone_number: "+919876543210",
    ...payload,
  };
  const body = `${b64(h)}.${b64(p)}`;
  const sig = crypto.sign("RSA-SHA256", Buffer.from(body), signWith).toString("base64url");
  return `${body}.${tamper ? sig.slice(0, -4) + "AAAA" : sig}`;
}

(async () => {
  console.log("\nAccepting a token that is right in every way");

  await check("a well-formed token yields its uid and phone number", async () => {
    const out = await fb.verifyIdToken(token());
    assert.strictEqual(out.uid, "firebase-uid-123");
    assert.strictEqual(out.phoneNumber, "+919876543210");
  });

  console.log("\nRefusing forged signatures");

  await check("a tampered signature is rejected", async () => {
    await assert.rejects(() => fb.verifyIdToken(token({ tamper: true })), /signature/);
  });

  await check("a token signed by somebody else's key is rejected", async () => {
    const other = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
    await assert.rejects(() => fb.verifyIdToken(token({ signWith: other })), /signature/);
  });

  await check("an unknown key id is rejected rather than guessed at", async () => {
    await assert.rejects(() => fb.verifyIdToken(token({ header: { kid: "not-a-key" } })), /unknown key/);
  });

  console.log("\nRefusing algorithm confusion");

  await check('alg "none" is rejected', async () => {
    await assert.rejects(() => fb.verifyIdToken(token({ header: { alg: "none" } })), /algorithm/);
  });

  await check("HS256 is rejected — the public key is not a shared secret", async () => {
    await assert.rejects(() => fb.verifyIdToken(token({ header: { alg: "HS256" } })), /algorithm/);
  });

  console.log("\nRefusing another project's tokens (same Google signing keys)");

  await check("a token for a different aud is rejected", async () => {
    await assert.rejects(() => fb.verifyIdToken(token({ payload: { aud: "someone-else" } })), /another project/);
  });

  await check("a token with a mismatched issuer is rejected", async () => {
    await assert.rejects(
      () => fb.verifyIdToken(token({ payload: { iss: "https://securetoken.google.com/someone-else" } })),
      /issuer/,
    );
  });

  console.log("\nRefusing stale, premature and incomplete tokens");

  await check("an expired token is rejected", async () => {
    const past = Math.floor(Date.now() / 1000) - 7200;
    await assert.rejects(() => fb.verifyIdToken(token({ payload: { exp: past, iat: past - 10 } })), /expired/);
  });

  await check("a token issued in the future is rejected", async () => {
    const soon = Math.floor(Date.now() / 1000) + 7200;
    await assert.rejects(() => fb.verifyIdToken(token({ payload: { iat: soon } })), /future/);
  });

  await check("a token with no subject is rejected", async () => {
    await assert.rejects(() => fb.verifyIdToken(token({ payload: { sub: "" } })), /subject/);
  });

  console.log("\nThe claim this file exists to decide");

  await check("a token with no phone_number is rejected, however valid otherwise", async () => {
    await assert.rejects(
      () => fb.verifyIdToken(token({ payload: { phone_number: undefined } })),
      /phone number/,
    );
  });

  console.log("\nRefusing malformed input before doing any work");

  await check("a non-token string is rejected", async () => {
    await assert.rejects(() => fb.verifyIdToken("not.a.token.at.all"), /malformed/);
  });

  await check("a huge string is rejected without parsing", async () => {
    await assert.rejects(() => fb.verifyIdToken("x".repeat(9000)), /malformed/);
  });

  console.log("\n────────────────────────────────────────────────────");
  if (failures.length) {
    console.log(`${failures.length} FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(`ALL ${pass} FIREBASE TOKEN CHECKS PASSED`);
})();
