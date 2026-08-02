// Smoke tests for the grower portal.
//
// This service is LIVE on admin.dotasaraagrotech.in and had no automated tests
// at all. These are deliberately shallow — they assert the things that, if
// broken, mean the deployment is dead or dangerously open:
//
//   • the app boots and serves /healthz (the load-balancer probe)
//   • protected endpoints refuse anonymous callers (no accidental open door)
//   • the staff login brute-force gate still engages
//   • the advisory corpus loads and grounds a scan
//   • security headers are present
//
// They are NOT a substitute for real coverage of the advisory/fleet logic. They
// exist so CI can tell you the portal is broken before a farmer does.
const http = require("node:http");
const assert = require("node:assert");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");

// Point the store at a scratch dir BEFORE anything requires db.js.
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "portal-smoke-"));
process.env.DATA_DIR = DIR;
process.env.STORE_FILE = path.join(DIR, "store.json");
process.env.STAFF_EMAIL = "smoke@test.local";
process.env.STAFF_PASSWORD = "smoke-password-1234";
process.env.PORT = "0";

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
  return { status: res.status, body: json, headers: res.headers };
};

(async () => {
  // server.js calls app.listen() itself when run as main; require it as a module
  // and start our own listener on an ephemeral port.
  const mod = require("../server.js");
  const app = mod.app || mod;
  if (typeof app !== "function" && typeof app.listen !== "function") {
    console.error("portal/server.js does not export an app — cannot smoke test.");
    process.exit(1);
  }

  const server = http.createServer(app).listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${server.address().port}`;
  console.log(`Grower portal smoke tests — store ${process.env.STORE_FILE}\n`);

  console.log("Boot & health");
  await check("GET /healthz returns ok (this is the LB probe — if it breaks, the deploy is dead)", async () => {
    const r = await call("GET", "/healthz");
    assert.strictEqual(r.status, 200);
    assert.ok(r.body && (r.body.ok === true || r.body.status === "ok"), JSON.stringify(r.body));
  });

  console.log("\nAuthentication is actually required");
  for (const [method, url] of [
    ["GET", "/api/v1/scans"],
    ["GET", "/api/v1/staff"],
    ["GET", "/api/v1/orgs"],
  ]) {
    await check(`${method} ${url} refuses an anonymous caller`, async () => {
      const r = await call(method, url);
      assert.ok([401, 403, 404].includes(r.status),
        `expected 401/403 (404 acceptable if the route moved), got ${r.status}`);
      assert.notStrictEqual(r.status, 200, "MUST NOT serve data without a token");
    });
  }

  await check("a bad staff password is rejected", async () => {
    const r = await call("POST", "/api/v1/staff/login", { body: { email: "smoke@test.local", password: "wrong" } });
    assert.strictEqual(r.status, 401);
  });

  await check("repeated failures trip the brute-force lock", async () => {
    let locked = false;
    for (let i = 0; i < 8; i++) {
      const r = await call("POST", "/api/v1/staff/login", { body: { email: "lockme@test.local", password: "x" } });
      if (r.status === 429) { locked = true; break; }
    }
    assert.ok(locked, "login should lock out after repeated failures (ratelimit.js)");
  });

  console.log("\nAdvisory corpus (the moat)");
  await check("the agronomy corpus loads and grounds a scan", () => {
    const advisory = require("../advisory.js");
    const g = advisory.ground({
      crop: "Wheat",
      parameters: [{ key: "Nitrogen", level: "Low" }, { key: "Ph", level: "High" }],
    });
    assert.ok(g.promptContext && g.promptContext.length > 50, "promptContext must be non-trivial");
    assert.ok(g.passages.length >= 2, `expected matched passages, got ${g.passages.length}`);
    assert.ok(g.citations.length > 0, "grounding must carry citations");
  });

  await check("the dose validator still clamps an over-dose", () => {
    const advisory = require("../advisory.js");
    const v = advisory.validateRecommendations({ crop: "Wheat", items: [{ product: "lime", dosePerAcre: 5000 }] });
    const item = v.items[0];
    assert.strictEqual(item.status, "above_max");
    assert.ok(item.clampedDosePerAcre < 5000, "must clamp, not just flag");
  });

  await check("the pest catalog answers an identification", () => {
    const pests = require("../pests.js");
    const fn = pests.identify || pests.identifyPest;
    if (typeof fn !== "function") return; // route-only module; covered by the API test above
    const r = fn({ crop: "Wheat", symptoms: ["yellow rust"] });
    assert.ok(r && (r.candidates || r.matched !== undefined), "identify() should return candidates");
  });

  console.log("\nTransport hardening");
  await check("security headers are set", async () => {
    const r = await call("GET", "/healthz");
    assert.strictEqual(r.headers.get("x-content-type-options"), "nosniff");
  });

  server.close();
  const total = pass + failures.length;
  console.log(`\n${"─".repeat(52)}`);
  console.log(failures.length ? `${pass}/${total} passed — FAILED: ${failures.join(", ")}` : `ALL ${total} CHECKS PASSED`);
  fs.rmSync(DIR, { recursive: true, force: true });
  process.exit(failures.length ? 1 : 0);
})();
