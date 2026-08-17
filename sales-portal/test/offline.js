// I32 — the dispatch queue, tested outside a browser.
//
// The portals have had no client-side tests at all, which was tolerable while
// the client only rendered what the server sent. A queue is different: it holds
// operations that have NOT happened yet, on a screen that moves stock, and its
// correctness is not observable from any server assertion. So the four browser
// globals it touches are shimmed and the logic is exercised directly.
//
// The two properties worth the file: a retry reuses the key it first attempted
// with (a fresh key is exactly how a queued dispatch becomes two challan
// numbers), and one person's queue is never flushed under another's session
// (localStorage is per-origin, not per-user, and the audit entry would carry
// the wrong name).
const fs = require("node:fs");
const assert = require("node:assert");

const store = new Map();
global.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
};
global.sessionStorage = { getItem: () => "test-token" };
global.crypto = require("node:crypto").webcrypto;
global.navigator = { onLine: true };
const listeners = {};
global.window = {
  ME: { id: "staff-1" },
  addEventListener: (t, fn) => { listeners[t] = fn; },
};
global.setInterval = () => 0;
global.el = () => ({});
Object.assign(global, { window: global.window });

let calls = [];
let behaviour = () => ({ ok: true, json: async () => ({ challanNo: "DC/1" }) });
global.fetch = async (url, opts) => { calls.push({ url, key: opts.headers["idempotency-key"], body: opts.body }); return behaviour(); };

const src = fs.readFileSync(require("node:path").join(__dirname, "..", "public", "offline.js"), "utf8");
new Function("window", "navigator", "localStorage", "sessionStorage", "crypto", "fetch", "setInterval", "el", src)
  (global.window, global.navigator, global.localStorage, global.sessionStorage, global.crypto, global.fetch, global.setInterval, global.el);
const Q = global.window.SalesOffline;

let pass = 0; const fail = [];
const check = async (name, fn) => { try { await fn(); pass++; console.log("  ok  ", name); } catch (e) { fail.push(name); console.log("  FAIL", name, "\n      " + e.message); } };

(async () => {
  await check("a dead connection queues instead of losing the dispatch", async () => {
    behaviour = () => { throw new TypeError("Failed to fetch"); };
    calls = [];
    const r = await Q.send({ method: "POST", url: "/api/v1/invoices/i1/dispatch", body: { destination: "H" }, label: "Dispatch INV-1" });
    assert.ok(r.queued, "it must be queued");
    assert.strictEqual(r.response, null, "and NOT reported as done");
    assert.strictEqual(Q.summary().pending, 1);
  });

  await check("the retry reuses the SAME key it first attempted with", async () => {
    const keyAtQueueTime = Q.summary().entries[0].id;
    behaviour = () => ({ ok: true, json: async () => ({ challanNo: "DC/1" }) });
    calls = [];
    await Q.flush();
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].key, keyAtQueueTime,
      "a new key on retry is exactly how a queued dispatch becomes two challan numbers");
    assert.strictEqual(Q.summary().pending, 0, "a delivered entry leaves the queue");
  });

  await check("a refusal on the merits is kept for a human, not silently dropped", async () => {
    behaviour = () => { throw new TypeError("Failed to fetch"); };
    await Q.send({ method: "POST", url: "/api/v1/invoices/i2/dispatch", body: {}, label: "Dispatch INV-2" });
    behaviour = () => ({ ok: false, status: 409, json: async () => ({ error: "not_allocated", message: "Already dispatched." }) });
    await Q.flush();
    const s = Q.summary();
    assert.strictEqual(s.pending, 0);
    assert.strictEqual(s.blocked, 1, "it must still be visible to somebody");
    assert.match(s.entries.find((e) => e.state === "blocked").lastError, /Already dispatched/);
  });

  await check("'still being processed' keeps the entry pending with its key", async () => {
    store.clear();
    behaviour = () => { throw new TypeError("Failed to fetch"); };
    await Q.send({ method: "POST", url: "/api/v1/invoices/i3/dispatch", body: {}, label: "Dispatch INV-3" });
    const key = Q.summary().entries[0].id;
    behaviour = () => ({ ok: false, status: 409, json: async () => ({ error: "in_flight", message: "in_flight — still being processed." }) });
    await Q.flush();
    assert.strictEqual(Q.summary().pending, 1, "it must not be given up on");
    assert.strictEqual(Q.summary().entries[0].id, key, "and must keep its key");
  });

  await check("another person's queue is not flushed under this session", async () => {
    store.clear();
    behaviour = () => { throw new TypeError("Failed to fetch"); };
    await Q.send({ method: "POST", url: "/api/v1/invoices/i4/dispatch", body: {}, label: "theirs" });
    // the browser is now used by somebody else
    global.window.ME = { id: "staff-2" };
    calls = [];
    behaviour = () => ({ ok: true, json: async () => ({}) });
    await Q.flush();
    assert.strictEqual(calls.length, 0, "staff-2 must not send staff-1's dispatch under their own name");
    global.window.ME = { id: "staff-1" };
  });

  console.log(fail.length ? `\n${pass}/${pass + fail.length} — FAILED: ${fail.join(", ")}` : `\nALL ${pass} QUEUE CHECKS PASSED`);
  process.exit(fail.length ? 1 : 0);
})();
