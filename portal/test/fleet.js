// G05 — the device rollup.
//
// These test fleet.deviceRollup directly rather than through HTTP, because the
// derivations are the whole phase: the routes only rename orgId and format a
// timestamp. Each case below is a specific way the rollup can lie about a
// device, and two of them were real defects caught while building it —
// cadence extrapolating "14 scans a week" from two scans a day apart, and a
// deficiency leader picked by raw count so a parameter measured twice as often
// always won.
const assert = require("node:assert");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");

// db.js is required transitively by fleet.js; point it at scratch before that.
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "portal-fleet-"));
process.env.DATA_DIR = DIR;
process.env.STORE_FILE = path.join(DIR, "store.json");

const fleet = require("../fleet.js");

let pass = 0;
const failures = [];
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { failures.push(name); console.log(`  ✗ ${name}\n      ${e.message}`); }
};

const DAY = 86400000;
const NOW = Date.parse("2026-06-01T12:00:00Z");
const scan = (serial, agoDays, extra = {}) => ({
  deviceSerial: serial, orgId: "org1", capturedAt: NOW - agoDays * DAY,
  crop: "Wheat", score: 60, lat: null, lon: null, parameters: [], ...extra,
});
const roll = (scans) => fleet.deviceRollup(scans, { now: NOW });
const one = (scans) => roll(scans)[0];

console.log("Sync status is recency, and the boundaries are where they are documented");

check("a device seen inside 24h is active", () => {
  assert.strictEqual(one([scan("A", 0.5)]).status, "active");
});
check("a device seen 3 days ago is idle, not active", () => {
  assert.strictEqual(one([scan("A", 3)]).status, "idle");
});
check("a device seen 8 days ago is stale", () => {
  assert.strictEqual(one([scan("A", 8)]).status, "stale");
});
check("the idle/stale boundary is 7 days, not 7 and a bit", () => {
  assert.strictEqual(one([scan("A", 6.9)]).status, "idle");
  assert.strictEqual(one([scan("A", 7.1)]).status, "stale");
});

console.log("\nA device is only what its scans say it is");

check("scans with no serial do not invent a device", () => {
  assert.strictEqual(roll([scan(null, 1), scan(undefined, 1)]).length, 0);
});
check("crops are deduplicated and first/last seen span the whole history", () => {
  const d = one([scan("A", 10, { crop: "Rice" }), scan("A", 1, { crop: "Rice" }), scan("A", 5, { crop: "Wheat" })]);
  assert.deepStrictEqual(d.crops.sort(), ["Rice", "Wheat"]);
  assert.strictEqual(d.scans, 3);
  assert.strictEqual(d.lastSeen, NOW - 1 * DAY);
  assert.strictEqual(d.firstSeen, NOW - 10 * DAY);
});
check("devices come back most-recently-seen first", () => {
  const r = roll([scan("OLD", 20), scan("NEW", 1), scan("MID", 5)]);
  assert.deepStrictEqual(r.map((d) => d.serial), ["NEW", "MID", "OLD"]);
});

console.log("\nA trend needs enough of both windows to be a trend");

check("two scans produce no trend at all", () => {
  assert.strictEqual(one([scan("A", 1), scan("A", 40)]).trend, null);
});
check("a full recent window with a thin prior one still refuses", () => {
  const s = [0, 1, 2, 3].map((i) => scan("A", i)).concat([scan("A", 40), scan("A", 41)]);
  assert.strictEqual(one(s).trend, null, "2 prior samples is below the floor");
});
check("both windows populated gives the real delta and its sample counts", () => {
  const recent = [1, 2, 3].map((i) => scan("A", i, { score: 80 }));
  const prior = [35, 40, 45].map((i) => scan("A", i, { score: 50 }));
  const t = one(recent.concat(prior)).trend;
  assert.strictEqual(t.delta, 30);
  assert.strictEqual(t.recent, 80);
  assert.strictEqual(t.prior, 50);
  assert.strictEqual(t.recentN, 3);
  assert.strictEqual(t.priorN, 3);
});
check("a decline is reported as a decline", () => {
  const s = [1, 2, 3].map((i) => scan("A", i, { score: 40 }))
    .concat([35, 40, 45].map((i) => scan("A", i, { score: 70 })));
  assert.strictEqual(one(s).trend.delta, -30);
});
check("scans older than both windows are not counted as prior", () => {
  const s = [1, 2, 3].map((i) => scan("A", i))
    .concat([200, 300, 400].map((i) => scan("A", i, { score: 10 })));
  assert.strictEqual(one(s).trend, null, "a scan 200 days old is not last month");
});

console.log("\nCadence refuses to extrapolate (the 14-a-week defect)");

check("two scans a day apart do NOT become a weekly rate", () => {
  assert.strictEqual(one([scan("A", 3), scan("A", 4)]).perWeek, null);
});
check("three scans inside a week is still too short a span", () => {
  assert.strictEqual(one([scan("A", 1), scan("A", 3), scan("A", 5)]).perWeek, null);
});
check("a real service life reports a real rate", () => {
  // 9 scans across 42 days = 1.5 a week.
  const s = Array.from({ length: 9 }, (_, i) => scan("A", i * 5.25));
  assert.strictEqual(one(s).perWeek, 1.5);
});

console.log("\nThe deficiency leader is a rate, not a tally");

check("a parameter deficient in every scan beats one deficient more often but rarer", () => {
  // Nitrogen: low in 2 of 8. Zinc: low in 2 of 2. Zinc is the leader.
  const s = Array.from({ length: 8 }, (_, i) => scan("A", i, {
    parameters: [{ key: "Nitrogen", level: i < 2 ? "Low" : "Medium" }]
      .concat(i < 2 ? [{ key: "Zinc", level: "Low" }] : []),
  }));
  const d = one(s).deficiency;
  assert.strictEqual(d.key, "Zinc", "picked by count rather than rate");
  assert.strictEqual(d.pct, 100);
  assert.strictEqual(d.n, 2);
});
check("a device whose readings are all healthy reports no deficiency", () => {
  const s = [scan("A", 1, { parameters: [{ key: "Nitrogen", level: "Medium" }] })];
  assert.strictEqual(one(s).deficiency, null);
});
check("high pH counts as deficient, matching the shared rule", () => {
  const s = [scan("A", 1, { parameters: [{ key: "Ph", level: "High" }] })];
  assert.strictEqual(one(s).deficiency.key, "Ph");
});

console.log("\nRegion is where the device mostly works");

check("a device with no located scans has no region", () => {
  assert.strictEqual(one([scan("A", 1)]).region, null);
});
check("the modal cell wins, and the located count is honest", () => {
  const s = [scan("A", 1, { lat: 30.2, lon: 76.1 }), scan("A", 2, { lat: 30.3, lon: 76.2 }),
    scan("A", 3, { lat: 12.1, lon: 77.9 }), scan("A", 4)];
  const r = one(s).region;
  assert.strictEqual(r.scans, 2, "the busiest cell holds two scans");
  assert.strictEqual(r.located, 3, "one of the four scans has no location");
});

console.log("\nAverages ignore what is not a number");

check("a scan with no score does not drag the average to zero", () => {
  const d = one([scan("A", 1, { score: 80 }), scan("A", 2, { score: null })]);
  assert.strictEqual(d.avgScore, 80);
});

console.log(`\n${"─".repeat(52)}`);
console.log(failures.length ? `${pass}/${pass + failures.length} passed — FAILED: ${failures.join(", ")}` : `ALL ${pass} FLEET ROLLUP CHECKS PASSED`);
fs.rmSync(DIR, { recursive: true, force: true });
process.exit(failures.length ? 1 : 0);
