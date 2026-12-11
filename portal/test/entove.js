// ENTOVE technician slices 1 and 2: trap registry, villages, zero-touch install;
// the trap's signed check-in and photo upload.
//
// What must never break:
//   • with ENTOVE_ENABLED unset the routes do not exist at all;
//   • install codes are shown once and stored only as hashes;
//   • a wrong code is refused, guessing is capped, and a wrong SERIAL answers
//     exactly like a wrong code (no serial enumeration);
//   • a technician works only inside their own organization;
//   • only HQ adds stock; only an admin uninstalls;
//   • a farmer-facing field set never carries the code hash;
//   • a trap is known only by a signature from its registered key: no forged,
//     stale or replayed token gets in, and nothing a trap is told names a lure
//     or lamp program;
//   • photo upload URLs are signed, expire and take only a complete JPEG.
const http = require("node:http");
const assert = require("node:assert");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");
const crypto = require("node:crypto");

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "portal-entove-"));
process.env.DATA_DIR = DIR;
process.env.STORE_FILE = path.join(DIR, "store.json");
process.env.STAFF_EMAIL = "hq@test.local";
process.env.STAFF_PASSWORD = "entove-password-1234";
process.env.IDENTITY_MFA_KEY = crypto.randomBytes(32).toString("hex");
process.env.ENTOVE_ENABLED = "true";
process.env.ENTOVE_MIN_SESSION_GAP_MS = "0";

let pass = 0;
const failures = [];
const check = (name, fn) =>
  Promise.resolve().then(fn)
    .then(() => { pass++; console.log(`  ✓ ${name}`); })
    .catch((e) => { failures.push(name); console.log(`  ✗ ${name}\n      ${e.message}`); });

let base;
const call = async (method, url, { token, body } = {}) => {
  const res = await fetch(base + url, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch { /* non-JSON */ }
  return { status: res.status, body: json };
};

(async () => {
  const { app } = require("../server.js");
  const db = require("../db.js");
  const totp = require("../totp.js");
  const { hashPassword } = require("../auth.js");
  const entove = require("../entove.js");

  const server = http.createServer(app).listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${server.address().port}`;
  console.log(`ENTOVE technician portal tests — store ${process.env.STORE_FILE}\n`);

  const hqOrg = db.allOrgs().find((o) => o.kind === "hq");
  const mkStaff = (email, role, orgId) => db.addStaff({
    id: crypto.randomUUID(), email, name: email.split("@")[0], role, orgId,
    passwordHash: hashPassword("entove-staff-123"), mustChangePassword: false, createdAt: new Date().toISOString(),
  });
  const signIn = async (email) => {
    const r = await call("POST", "/api/v1/staff/login", { body: { email, password: "entove-staff-123" } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    const e = await call("POST", "/api/v1/staff/totp/enrol", { token: r.body.token });
    const secret = e.body.secret.replace(/\s/g, "");
    const c = await call("POST", "/api/v1/staff/totp/confirm", { token: r.body.token, body: { code: totp.totp(secret) } });
    assert.strictEqual(c.status, 200, JSON.stringify(c.body));
    return r.body.token;
  };

  mkStaff("super@test.local", "superadmin", hqOrg.id);
  const superTok = await signIn("super@test.local");
  const orgA = (await call("POST", "/api/v1/orgs", { token: superTok, body: { name: "Mansa FPO" } })).body.org;
  const orgB = (await call("POST", "/api/v1/orgs", { token: superTok, body: { name: "Sirsa FPO" } })).body.org;
  assert.ok(orgA && orgA.id && orgB && orgB.id, "test orgs must be created");
  mkStaff("tech.a@test.local", "technician", orgA.id);
  mkStaff("tech.b@test.local", "technician", orgB.id);
  mkStaff("viewer.a@test.local", "staff", orgA.id);
  mkStaff("admin.a@test.local", "admin", orgA.id);
  const techA = await signIn("tech.a@test.local");
  const techB = await signIn("tech.b@test.local");
  const viewerA = await signIn("viewer.a@test.local");
  const adminA = await signIn("admin.a@test.local");

  console.log("Access");
  await check("every ENTOVE route refuses an anonymous caller", async () => {
    for (const [m, u] of [["GET", "/api/v1/entove/traps"], ["GET", "/api/v1/entove/villages"], ["POST", "/api/v1/entove/traps/stock"],
      ["POST", "/api/v1/entove/traps/ENT-000001/install"], ["GET", "/api/v1/entove/catalog"]]) {
      const r = await call(m, u, { body: m === "POST" ? {} : undefined });
      assert.strictEqual(r.status, 401, `${m} ${u} gave ${r.status}`);
    }
  });
  await check("status tells the UI what this role may do", async () => {
    assert.deepStrictEqual((await call("GET", "/api/v1/entove/status", { token: techA })).body, { enabled: true, canInstall: true, canAddStock: false });
    assert.strictEqual((await call("GET", "/api/v1/entove/status", { token: viewerA })).body.canInstall, false);
    assert.strictEqual((await call("GET", "/api/v1/entove/status", { token: superTok })).body.canAddStock, true);
  });

  console.log("\nStock (HQ only)");
  let stock = [];
  await check("a technician or org admin cannot add stock", async () => {
    assert.strictEqual((await call("POST", "/api/v1/entove/traps/stock", { token: techA, body: { count: 1 } })).status, 403);
    assert.strictEqual((await call("POST", "/api/v1/entove/traps/stock", { token: adminA, body: { count: 1 } })).status, 403);
  });
  await check("HQ adds stock and gets each install code exactly once", async () => {
    const r = await call("POST", "/api/v1/entove/traps/stock", { token: superTok, body: { count: 3 } });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    stock = r.body;
    assert.deepStrictEqual(stock.map((s) => s.serial), ["ENT-000001", "ENT-000002", "ENT-000003"]);
    for (const s of stock) {
      assert.match(s.code, /^[0-9A-HJKMNP-TV-Z]{8}$/);
      assert.ok(s.installUrl.endsWith(`#/traps/install?s=${s.serial}&c=${s.code}`), s.installUrl);
    }
    const again = await call("POST", "/api/v1/entove/traps/stock", { token: superTok, body: { count: 1 } });
    assert.strictEqual(again.body[0].serial, "ENT-000004", "serials continue, never repeat");
  });
  await check("the store holds a hash, never the code", () => {
    const raw = fs.readFileSync(process.env.STORE_FILE, "utf8");
    for (const s of stock) assert.ok(!raw.includes(s.code), `code for ${s.serial} is in the store`);
  });
  await check("a stock count outside 1-50 is refused", async () => {
    for (const count of [0, 51, "x"]) assert.strictEqual((await call("POST", "/api/v1/entove/traps/stock", { token: superTok, body: { count } })).status, 400);
  });
  await check("stock is invisible to an org's technician", async () => {
    assert.strictEqual((await call("GET", "/api/v1/entove/traps", { token: techA })).body.length, 0);
    assert.strictEqual((await call("GET", "/api/v1/entove/traps/ENT-000001", { token: techA })).status, 404);
    assert.strictEqual((await call("GET", "/api/v1/entove/traps", { token: superTok })).body.length, 4);
  });

  console.log("\nVillages");
  let villageA, villageB;
  await check("a technician adds a village in their own org only", async () => {
    const r = await call("POST", "/api/v1/entove/villages", { token: techA, body: { name: "Khiala Kalan", district: "Mansa", state: "Punjab", orgId: orgB.id } });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    assert.strictEqual(r.body.orgId, orgA.id, "a non-HQ caller cannot place a village in another org");
    villageA = r.body;
    villageB = (await call("POST", "/api/v1/entove/villages", { token: techB, body: { name: "Kalanwali", district: "Sirsa", state: "Haryana" } })).body;
  });
  await check("a duplicate village in the same org is refused", async () => {
    assert.strictEqual((await call("POST", "/api/v1/entove/villages", { token: techA, body: { name: "khiala  kalan", district: "Mansa" } })).status, 409);
  });
  await check("read-only staff cannot add villages", async () => {
    assert.strictEqual((await call("POST", "/api/v1/entove/villages", { token: viewerA, body: { name: "Bhaini" } })).status, 403);
  });
  await check("villages are scoped by org", async () => {
    const a = (await call("GET", "/api/v1/entove/villages", { token: techA })).body;
    assert.deepStrictEqual(a.map((v) => v.name), ["Khiala Kalan"]);
  });

  console.log("\nInstall");
  const [t1, t2, t3] = stock;
  const install = (tok, s, extra = {}) => call("POST", `/api/v1/entove/traps/${s.serial}/install`, {
    token: tok, body: { code: s.code, villageId: villageA.id, crop: "cotton", location: { lat: 29.98, lon: 75.39, accuracyM: 12 }, ...extra },
  });
  await check("a wrong code is refused", async () => {
    const r = await install(techA, { ...t1, code: "ZZZZZZZZ" });
    assert.strictEqual(r.status, 400); assert.strictEqual(r.body.error, "bad_code");
  });
  await check("an unknown serial answers exactly like a wrong code", async () => {
    const r = await install(techA, { serial: "ENT-999999", code: "ZZZZZZZZ" });
    assert.strictEqual(r.status, 400); assert.strictEqual(r.body.error, "bad_code");
  });
  await check("guessing a code is capped per serial", async () => {
    let last;
    for (let i = 0; i < 6; i++) last = await install(techA, { ...t3, code: "ZZZZZZZZ" });
    assert.strictEqual(last.status, 429, "the 6th wrong code must be locked out");
    assert.strictEqual((await install(techA, t3)).status, 429, "even the right code waits out the lock");
    require("../ratelimit.js")._clearAll();
  });
  await check("a technician cannot install into another org's village", async () => {
    const r = await install(techA, t1, { villageId: villageB.id });
    assert.strictEqual(r.status, 400); assert.strictEqual(r.body.error, "bad_village");
  });
  await check("an unknown crop and a position outside India are refused", async () => {
    assert.strictEqual((await install(techA, t1, { crop: "wheat" })).body.error, "bad_crop");
    assert.strictEqual((await install(techA, t1, { location: { lat: 51.5, lon: -0.1 } })).body.error, "bad_location");
  });
  await check("read-only staff cannot install", async () => {
    assert.strictEqual((await install(viewerA, t1)).status, 403);
  });
  await check("the right code installs the trap into the village's org", async () => {
    // Codes are typed off a label: lower case, spaces and an O for a 0 must still match.
    const sloppy = t1.code.toLowerCase().replace(/0/g, "o").replace(/^(....)/, "$1 ");
    const r = await install(techA, { ...t1, code: sloppy }, { name: "  North field <b>  " });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.state, "awaiting_first_report");
    assert.strictEqual(r.body.orgId, orgA.id);
    assert.strictEqual(r.body.villageName, "Khiala Kalan");
    assert.strictEqual(r.body.name, "North field b", "markup is stripped from names");
    assert.deepStrictEqual([r.body.location.lat, r.body.location.lon, r.body.location.source], [29.98, 75.39, "phone"]);
    assert.ok(!("codeHash" in r.body), "the code hash must never leave the server");
  });
  await check("an installed trap cannot be installed again", async () => {
    assert.strictEqual((await install(techA, t1)).status, 409);
  });
  await check("the other org cannot see the installed trap", async () => {
    assert.strictEqual((await call("GET", `/api/v1/entove/traps/${t1.serial}`, { token: techB })).status, 404);
    assert.deepStrictEqual((await call("GET", "/api/v1/entove/traps", { token: techA })).body.map((t) => t.serial), [t1.serial]);
  });

  console.log("\nAfter install");
  await check("a test photo is queued once, however often it is tapped", async () => {
    const a = await call("POST", `/api/v1/entove/traps/${t1.serial}/test-photo`, { token: techA });
    const b = await call("POST", `/api/v1/entove/traps/${t1.serial}/test-photo`, { token: techA });
    assert.strictEqual(a.status, 202); assert.strictEqual(b.body.alreadyQueued, true); assert.strictEqual(a.body.id, b.body.id);
    const t = (await call("GET", `/api/v1/entove/traps/${t1.serial}`, { token: techA })).body;
    assert.strictEqual(t.pendingCommands.length, 1);
    assert.ok(t.history.some((h) => h.what === "test photo requested"));
  });
  await check("the position can be corrected from the phone", async () => {
    const r = await call("PUT", `/api/v1/entove/traps/${t1.serial}/location`, { token: techA, body: { lat: 29.981, lon: 75.391 } });
    assert.strictEqual(r.status, 200); assert.strictEqual(r.body.location.lat, 29.981);
  });
  await check("only an admin uninstalls, and the trap returns to stock", async () => {
    assert.strictEqual((await call("POST", `/api/v1/entove/traps/${t1.serial}/uninstall`, { token: techA, body: {} })).status, 403);
    const r = await call("POST", `/api/v1/entove/traps/${t1.serial}/uninstall`, { token: adminA, body: { reason: "moved to Bhaini" } });
    assert.strictEqual(r.status, 200); assert.strictEqual(r.body.state, "stock");
    assert.strictEqual((await install(techA, t1)).status, 200, "the same code installs it again");
  });

  console.log("\nTrap check-in (slice 2)");
  const rsa = crypto.generateKeyPairSync("rsa", { modulusLength: 3072 });
  const rsaOther = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const ec = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const pem = (k) => k.publicKey.export({ type: "spki", format: "pem" });
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const trapJwt = (serial, pair, o = {}) => {
    const alg = o.alg || (pair.publicKey.asymmetricKeyType === "ec" ? "ES256" : "RS256");
    const iat = o.iat ?? Math.floor(Date.now() / 1000);
    const head = `${b64({ alg, typ: "JWT" })}.${b64({ iss: serial, aud: o.aud || "entove-session", iat, exp: o.exp ?? iat + 300, jti: o.jti || crypto.randomBytes(9).toString("base64url") })}`;
    const sig = crypto.sign("sha256", Buffer.from(head), alg === "ES256" ? { key: pair.privateKey, dsaEncoding: "ieee-p1363" } : pair.privateKey);
    return `${head}.${sig.toString("base64url")}`;
  };
  const session = async (jwt, body = {}) => {
    const res = await fetch(base + "/v1/entove/session", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${jwt}` }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const local = (url) => { const u = new URL(url); return base + u.pathname + u.search; };
  const jpeg = (n = 2000) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), crypto.randomBytes(n), Buffer.from([0xff, 0xd9])]);
  const put = (url, bytes, type = "image/jpeg") => fetch(local(url), { method: "PUT", headers: { "content-type": type }, body: bytes });
  const detail = async (serial, tok = techA) => (await call("GET", `/api/v1/entove/traps/${serial}`, { token: tok })).body;
  let testCmd, upload1, sessionBodies = [];

  await check("a trap with no registered key is refused, and told the time", async () => {
    const r = await session(trapJwt(t1.serial, rsa));
    assert.strictEqual(r.status, 401); assert.ok(Date.parse(r.body.serverTime), "serverTime lets a trap fix a bad clock");
  });
  await check("only HQ registers a trap's key, and weak or bogus keys are refused", async () => {
    const reg = (tok, serial, body) => call("PUT", `/api/v1/entove/traps/${serial}/key`, { token: tok, body });
    assert.strictEqual((await reg(techA, t1.serial, { publicKeyPem: pem(rsa) })).status, 403);
    assert.strictEqual((await reg(superTok, t1.serial, { publicKeyPem: "not a key" })).status, 400);
    const weak = crypto.generateKeyPairSync("rsa", { modulusLength: 1024 });
    assert.strictEqual((await reg(superTok, t1.serial, { publicKeyPem: pem(weak) })).status, 400);
    const r = await reg(superTok, t1.serial, { publicKeyPem: pem(rsa) });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body)); assert.strictEqual(r.body.alg, "RS256");
    assert.strictEqual((await reg(superTok, t3.serial, { publicKeyPem: pem(ec) })).body.alg, "ES256");
  });
  await check("a registered key is never silently replaced", async () => {
    const r = await call("PUT", `/api/v1/entove/traps/${t1.serial}/key`, { token: superTok, body: { publicKeyPem: pem(rsaOther) } });
    assert.strictEqual(r.status, 409);
    assert.strictEqual((await call("PUT", `/api/v1/entove/traps/${t1.serial}/key`, { token: superTok, body: { publicKeyPem: pem(rsa) } })).status, 200, "the same key again is fine");
  });
  await check("a forged, stale, mis-addressed, over-long or replayed token is refused", async () => {
    const now = Math.floor(Date.now() / 1000);
    for (const [why, jwt] of [
      ["signed by another key", trapJwt(t1.serial, rsaOther)],
      ["expired", trapJwt(t1.serial, rsa, { iat: now - 1200, exp: now - 900 })],
      ["issued in the future", trapJwt(t1.serial, rsa, { iat: now + 900, exp: now + 1000 })],
      ["wrong audience", trapJwt(t1.serial, rsa, { aud: "grower-api" })],
      ["lives too long", trapJwt(t1.serial, rsa, { exp: now + 86400 })],
      ["wrong algorithm", trapJwt(t1.serial, ec, { alg: "ES256" })],
      ["unsigned", `${b64({ alg: "none" })}.${b64({ iss: t1.serial, aud: "entove-session", iat: now, exp: now + 60, jti: "abcdefgh1" })}.`],
    ]) assert.strictEqual((await session(jwt)).status, 401, why);
    const once = trapJwt(t1.serial, rsa);
    assert.strictEqual((await session(once)).status, 200);
    assert.strictEqual((await session(once)).status, 401, "replayed");
  });
  await check("an oversized check-in is refused", async () => {
    assert.strictEqual((await session(trapJwt(t1.serial, rsa), { pad: "x".repeat(9000) })).status, 413);
  });
  await check("a check-in marks the trap reporting and hands over the queued test photo", async () => {
    testCmd = (await call("POST", `/api/v1/entove/traps/${t1.serial}/test-photo`, { token: techA })).body.id;
    const r = await session(trapJwt(t1.serial, rsa), {
      fw: "0.2.0", gnss: { lat: 29.9805, lon: 75.3902, accuracyM: 7, fixAt: new Date().toISOString() },
      health: { batteryMv: 3950, socPct: 81, solarWhToday: 42, powerLevel: "L0", boxTempC: 41.2, rssiDbm: -87, gridFault: false, lureAgeH: 30, evil: "<script>", lureProgram: "secret" },
    });
    sessionBodies.push(r.body);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.registered, true);
    assert.deepStrictEqual(r.body.config, { crop: "cotton", pests: ["pbw", "helicoverpa", "spodoptera"] });
    assert.deepStrictEqual(r.body.commands, [{ id: testCmd, type: "test_photo" }]);
    const t = await detail(t1.serial);
    assert.strictEqual(t.state, "reporting"); assert.strictEqual(t.fw, "0.2.0");
    assert.strictEqual(t.health.socPct, 81); assert.strictEqual(t.gnss.source, "gnss"); assert.strictEqual(t.gnss.accuracyM, 7);
    assert.strictEqual(t.pendingCommands[0].state, "sent");
    assert.ok(t.history.some((h) => /first report from the trap/.test(h.what)));
    assert.deepStrictEqual(t.deviceKey && t.deviceKey.alg, "RS256");
  });
  await check("unknown and out-of-range health fields are dropped, not stored", () => {
    const raw = fs.readFileSync(process.env.STORE_FILE, "utf8");
    assert.ok(!raw.includes("<script>") && !raw.includes("lureProgram"), "only whitelisted fields reach the store");
  });
  await check("a trap still in stock checks in but stays blue", async () => {
    const r = await session(trapJwt(t3.serial, ec), {});
    sessionBodies.push(r.body);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.registered, false); assert.strictEqual(r.body.config, null);
    assert.strictEqual((await detail(t3.serial, superTok)).state, "stock");
  });
  await check("check-ins too close together are refused", async () => {
    process.env.ENTOVE_MIN_SESSION_GAP_MS = "60000";
    try { assert.strictEqual((await session(trapJwt(t1.serial, rsa))).status, 429); }
    finally { process.env.ENTOVE_MIN_SESSION_GAP_MS = "0"; }
  });

  console.log("\nPhoto upload (slice 2)");
  await check("the trap gets a signed upload URL for the test photo", async () => {
    const r = await session(trapJwt(t1.serial, rsa), { photos: [
      { ref: "t-1", kind: "test", commandId: testCmd, bytes: 2006, takenAt: new Date().toISOString() },
      { ref: "t-2", kind: "test", bytes: 2006 },
      { ref: "../../etc", kind: "test", bytes: 2006 },
    ] });
    sessionBodies.push(r.body);
    assert.strictEqual(r.body.uploads.length, 3);
    upload1 = r.body.uploads[0];
    assert.strictEqual(upload1.method, "PUT"); assert.deepStrictEqual(upload1.headers, { "Content-Type": "image/jpeg" });
    assert.match(upload1.url, /\/v1\/entove\/photos\/ENT-000001\/[0-9a-f-]{36}\?exp=\d+&sig=/);
    assert.strictEqual(r.body.uploads[2].error, "invalid", "a ref is checked before it is used");
  });
  await check("a tampered, mismatched or non-JPEG upload is refused", async () => {
    assert.strictEqual((await put(upload1.url.replace(/sig=.*/, "sig=AAAA"), jpeg())).status, 403);
    assert.strictEqual((await put(upload1.url.replace(/exp=(\d+)/, (_, e) => `exp=${Number(e) + 1}`), jpeg())).status, 403);
    assert.strictEqual((await put(upload1.url, jpeg(), "image/png")).status, 415);
    assert.strictEqual((await put(upload1.url, jpeg().subarray(0, 1500))).status, 422, "a truncated file is not stored");
  });
  await check("the test photo is stored and completes the technician's request", async () => {
    const bytes = jpeg();
    const r = await put(upload1.url, bytes);
    assert.strictEqual(r.status, 201, await r.text());
    assert.strictEqual((await put(upload1.url, bytes)).status, 409, "stored once");
    const t = await detail(t1.serial);
    assert.strictEqual(t.pendingCommands.length, 0);
    assert.strictEqual(t.photos.find((p) => p.state === "stored").kind, "test");
    assert.ok(t.history.some((h) => h.what === "test photo received"));
    const photoId = t.photos.find((p) => p.state === "stored").id;
    const img = await fetch(`${base}/api/v1/entove/traps/${t1.serial}/photos/${photoId}`, { headers: { authorization: `Bearer ${techA}` } });
    assert.strictEqual(img.headers.get("content-type"), "image/jpeg");
    assert.ok(Buffer.from(await img.arrayBuffer()).equals(bytes), "staff read back the exact bytes");
    assert.strictEqual((await call("GET", `/api/v1/entove/traps/${t1.serial}/photos/${photoId}`, { token: techB })).status, 404, "other orgs cannot");
    assert.strictEqual((await call("GET", `/api/v1/entove/traps/${t1.serial}/photos/${photoId}`)).status, 401);
  });
  await check("a photo already stored is not asked for again", async () => {
    const r = await session(trapJwt(t1.serial, rsa), { photos: [{ ref: "t-1", kind: "test", bytes: 2006 }] });
    sessionBodies.push(r.body);
    assert.deepStrictEqual(r.body.uploads, [{ ref: "t-1", state: "stored" }]);
  });
  await check("nothing a trap is told names a lure, lamp or window program", () => {
    // URLs, ids and times are random or fixed format; every other key and value is checked.
    const text = JSON.stringify(sessionBodies, (k, v) => (["url", "photoId", "serverTime", "expiresAt"].includes(k) ? undefined : v));
    assert.ok(!/lure|lamp|carousel|window|uv|wavelength/i.test(text), text);
  });

  console.log("\nState and helpers");
  await check("state is derived from report times", () => {
    const now = Date.parse("2027-07-10T12:00:00Z");
    assert.strictEqual(entove.stateOf({ status: "installed" }, now), "awaiting_first_report");
    assert.strictEqual(entove.stateOf({ status: "installed", lastReportAt: "2027-07-10T02:00:00Z" }, now), "reporting");
    assert.strictEqual(entove.stateOf({ status: "installed", lastReportAt: "2027-07-07T02:00:00Z" }, now), "silent");
    assert.strictEqual(entove.stateOf({ status: "retired" }, now), "retired");
  });
  await check("the catalog carries every pest's source and marks trend-only pests", async () => {
    const c = (await call("GET", "/api/v1/entove/catalog", { token: viewerA })).body;
    const cotton = c.crops.find((x) => x.id === "cotton");
    const pbw = cotton.pests.find((p) => p.id === "pbw");
    assert.deepStrictEqual(pbw.trapEtl, { perTrapPerNight: 8, consecutiveNights: 3, fromDaysAfterSowing: 45 });
    assert.ok(pbw.source.includes("CICR"));
    assert.strictEqual(c.crops.find((x) => x.id === "guava").pests[0].trapEtl, null);
  });
  await check("the technician role can be granted by an org admin", async () => {
    const r = await call("POST", "/api/v1/staff", { token: adminA, body: { email: "tech.a2@test.local", password: "entove-staff-123", role: "technician" } });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body)); assert.strictEqual(r.body.role || (r.body.staff || {}).role, "technician");
  });

  server.close();
  console.log(`\n${"─".repeat(52)}`);
  if (failures.length) {
    console.log(`${failures.length} ENTOVE CHECK(S) FAILED:\n${failures.map((f) => "  • " + f).join("\n")}`);
    process.exit(1);
  }
  console.log(`ALL ${pass} ENTOVE CHECKS PASSED`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
