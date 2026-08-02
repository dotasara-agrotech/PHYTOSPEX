// O04 — tests for the agronomic-impact statistics.
//
// This is the code that will eventually produce the sentence "PHYTOSPEX advice
// raised yields by X%". That sentence will end up in marketing, in a pitch deck
// and in front of farmers deciding what to spend money on. So the thing under
// test is not "does it compute a mean" — it is "does it REFUSE to produce a
// number the data cannot support".
const assert = require("node:assert");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "outcomes-test-"));
process.env.DATA_DIR = DIR;
process.env.STORE_FILE = path.join(DIR, "store.json");

const { buildOutcomeModel } = require("../outcomes.js");

let pass = 0;
const failures = [];
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { failures.push(name); console.log(`  ✗ ${name}\n      ${e.message}`); }
};

// Build n outcomes for a crop: `followed` plots at yield ~a, the rest ~b.
let uid = 0;
function outcomes({ crop = "Wheat", followedYields = [], notFollowedYields = [] }) {
  const mk = (y, followed) => ({
    id: `o${uid++}`, crop, yieldKgPerAcre: y, followedAdvice: followed,
    inputsApplied: [], userId: `u${uid}`,
  });
  return [...followedYields.map((y) => mk(y, true)), ...notFollowedYields.map((y) => mk(y, false))];
}
const spread = (n, centre, step = 40) =>
  Array.from({ length: n }, (_, i) => centre + ((i % 2 ? 1 : -1) * step * Math.ceil(i / 2)));

console.log("\nRefusing to over-claim (the point of the exercise)");

check("2 vs 2 plots produces NO lift figure, however big the gap", () => {
  const m = buildOutcomeModel(outcomes({ followedYields: [4000, 4100], notFollowedYields: [2000, 2100] }));
  const eff = m.crops[0].adviceEffect;
  assert.ok(eff, "means should still be computed");
  assert.strictEqual(eff.reportable, false, "must not be reportable");
  assert.strictEqual(eff.deltaPct, null, "must not emit a percentage");
  assert.strictEqual(eff.reason, "insufficient_sample");
});

check("group means are still shown, for transparency", () => {
  const m = buildOutcomeModel(outcomes({ followedYields: [4000, 4100], notFollowedYields: [2000, 2100] }));
  const eff = m.crops[0].adviceEffect;
  assert.strictEqual(eff.withMeanYield, 4050);
  assert.strictEqual(eff.withoutMeanYield, 2050);
});

check("just under the statistical floor is still refused", () => {
  const m = buildOutcomeModel(outcomes({ followedYields: spread(11, 3000), notFollowedYields: spread(11, 2500) }));
  assert.strictEqual(m.crops[0].adviceEffect.reportable, false);
});

check("a real difference at adequate n IS reported, with an interval", () => {
  // 20 vs 20, clearly separated relative to spread.
  const m = buildOutcomeModel(outcomes({
    followedYields: spread(20, 3000, 50), notFollowedYields: spread(20, 2400, 50),
  }));
  const eff = m.crops[0].adviceEffect;
  assert.strictEqual(eff.reportable, true, JSON.stringify(eff));
  assert.ok(eff.deltaPct > 20, `expected a clear lift, got ${eff.deltaPct}`);
  assert.ok(Array.isArray(eff.ci95Pct) && eff.ci95Pct.length === 2, "must carry a CI");
  assert.ok(eff.ci95Pct[0] > 0, "CI should exclude zero for a clear effect");
  assert.strictEqual(eff.significant, true);
});

check("overlapping groups at adequate n are NOT reported", () => {
  // Same centre, wide spread — no real effect. A naive mean difference would
  // still be non-zero and would look like a result.
  const m = buildOutcomeModel(outcomes({
    followedYields: spread(20, 2500, 600), notFollowedYields: spread(20, 2480, 600),
  }));
  const eff = m.crops[0].adviceEffect;
  assert.strictEqual(eff.reportable, false, JSON.stringify(eff));
  assert.strictEqual(eff.significant, false);
  assert.match(eff.interpretation, /includes zero/);
});

check("the confidence interval straddles zero exactly when it should", () => {
  const m = buildOutcomeModel(outcomes({
    followedYields: spread(20, 2500, 600), notFollowedYields: spread(20, 2480, 600),
  }));
  const [lo, hi] = m.crops[0].adviceEffect.ci95KgPerAcre;
  assert.ok(lo < 0 && hi > 0, `expected the CI to include 0, got [${lo}, ${hi}]`);
});

console.log("\nHonesty of the wording");

check("every effect object declares itself observational", () => {
  const m = buildOutcomeModel(outcomes({
    followedYields: spread(20, 3000, 50), notFollowedYields: spread(20, 2400, 50),
  }));
  const eff = m.crops[0].adviceEffect;
  assert.strictEqual(eff.observational, true);
  assert.match(eff.interpretation, /association|not proof/i,
    "a reportable effect must not read as causal");
});

check("a refused effect says plainly not to quote a figure", () => {
  const m = buildOutcomeModel(outcomes({ followedYields: [4000, 4100], notFollowedYields: [2000, 2100] }));
  assert.match(m.crops[0].adviceEffect.interpretation, /do not quote/i);
});

console.log("\nPrivacy floor still holds");

check("a single plot per arm withholds the whole crop, not just the effect", () => {
  // 2 total outcomes is below MIN_SAMPLES (3), so the crop never reaches the
  // model at all — a stronger guarantee than merely suppressing the comparison.
  const m = buildOutcomeModel(outcomes({ followedYields: [3000], notFollowedYields: [2000] }));
  assert.deepStrictEqual(m.crops, [], "crop must be withheld entirely below the sample floor");
});

check("at the crop floor but below the privacy floor, no comparison is made", () => {
  // 3 plots total clears MIN_SAMPLES, but 1 vs 2 is below MIN_GROUP on one arm.
  const m = buildOutcomeModel(outcomes({ followedYields: [3000], notFollowedYields: [2000, 2100] }));
  assert.strictEqual(m.crops.length, 1, "crop is reported");
  assert.strictEqual(m.crops[0].adviceEffect, null, "but the comparison is suppressed");
});

console.log("\nModel shape");

check("the model still builds and carries its caveat", () => {
  const m = buildOutcomeModel(outcomes({ followedYields: spread(14, 3000), notFollowedYields: spread(14, 2600) }));
  assert.strictEqual(m.apiVersion, 1);
  assert.ok(m.totalOutcomes === 28);
  assert.ok(m.note.length > 20);
});

check("no outcomes at all degrades cleanly", () => {
  const m = buildOutcomeModel([]);
  assert.strictEqual(m.totalOutcomes, 0);
  assert.deepStrictEqual(m.crops, []);
  assert.strictEqual(m.adviceEffectOverall, null);
});

const total = pass + failures.length;
console.log(`\n${"─".repeat(52)}`);
console.log(failures.length ? `${pass}/${total} passed — FAILED: ${failures.join(", ")}` : `ALL ${total} CHECKS PASSED`);
fs.rmSync(DIR, { recursive: true, force: true });
process.exit(failures.length ? 1 : 0);
