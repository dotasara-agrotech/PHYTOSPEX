// G14 — advisory diff & provenance.
//
// The thing under test is a judgement about advice already given to a named
// farmer, so the assertions are mostly about honesty: that the advice as issued
// survives beside the verdict, that a flag names the source it rests on, and
// that the one thing this cannot know — which corpus version was in force at
// the time — is reported as unknown rather than guessed.
const assert = require("node:assert");
const advisory = require("../advisory");

let pass = 0;
const failures = [];
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { failures.push(name); console.log(`  ✗ ${name}\n      ${e.message}`); }
};

console.log("\nAdvisory diff & provenance (G14)");

const scanWith = (recommendations, extra = {}) => ({
  id: "scan-1",
  crop: "wheat",
  parameters: [{ key: "Ph", level: "Low", value: 5.2 }],
  recommendations,
  ...extra,
});

check("a dose outside today's envelope is flagged, and names the source that says so", () => {
  const r = advisory.reviewAdvice(scanWith([{ product: "lime", dosePerAcre: 9000 }]));
  const item = r.items[0];
  assert.strictEqual(item.status, "above_max");
  assert.strictEqual(item.needsAttention, true);
  // A verdict without provenance is an assertion. This is the whole phase.
  assert.ok(item.citations.length > 0, "an envelope breach must name its citation");
  assert.ok(item.citations[0].id, "the citation must be a real source record");
  assert.ok(item.envelope && item.envelope.max, "and state the envelope it breached");
});

check("the advice as ISSUED survives beside the verdict", () => {
  const issued = { product: "lime", dosePerAcre: 9000 };
  const r = advisory.reviewAdvice(scanWith([issued]));
  // A review screen that shows only the corrected figure hides what was said to
  // the farmer, which is the one thing somebody reviewing it needs to see.
  assert.deepStrictEqual(r.items[0].asIssued, issued);
  assert.strictEqual(r.items[0].clampedDosePerAcre, r.items[0].envelope.max);
});

check("a product the corpus does not know is surfaced, not passed", () => {
  const r = advisory.reviewAdvice(scanWith([{ product: "unobtainium", dosePerAcre: 5 }]));
  assert.strictEqual(r.items[0].status, "unknown");
  assert.strictEqual(r.items[0].needsAttention, true);
});

check("advice that still sits inside the envelope is not flagged", () => {
  const r = advisory.reviewAdvice(scanWith([{ product: "lime", dosePerAcre: 400 }]));
  assert.strictEqual(r.items[0].status, "within");
  assert.strictEqual(r.items[0].needsAttention, false);
  assert.strictEqual(r.attention, 0);
});

check("a scan with no corpus version says so instead of guessing", () => {
  const r = advisory.reviewAdvice(scanWith([{ product: "lime", dosePerAcre: 400 }]));
  // Scans predate the idea of recording one. Reporting a difference here would
  // claim the advice CHANGED, when all that is known is that it does not match
  // today — a distinction this feature exists to respect.
  assert.strictEqual(r.issuedCorpusVersion, null);
  assert.strictEqual(r.corpusMoved, null, "unknown must not be reported as 'unchanged'");
  assert.ok(r.corpusVersion, "today's version is always known");
});

check("a scan that DOES carry a version is compared against today's", () => {
  const same = advisory.reviewAdvice(scanWith([], { advisoryCorpusVersion: advisory.ground({}).corpusVersion }));
  assert.strictEqual(same.corpusMoved, false);
  const old = advisory.reviewAdvice(scanWith([], { advisoryCorpusVersion: "1999.01" }));
  assert.strictEqual(old.corpusMoved, true);
  assert.strictEqual(old.issuedCorpusVersion, "1999.01");
});

check("a scan carrying no advice reviews cleanly rather than throwing", () => {
  for (const empty of [undefined, null, []]) {
    const r = advisory.reviewAdvice(scanWith(empty));
    assert.strictEqual(r.items.length, 0);
    assert.strictEqual(r.attention, 0);
  }
  assert.strictEqual(advisory.reviewAdvice().items.length, 0, "and neither does no scan at all");
});

check("NPK products are counted toward the crop target, not envelope-checked", () => {
  const r = advisory.reviewAdvice(scanWith([{ product: "Urea", dosePerAcre: 60 }]));
  assert.strictEqual(r.items[0].kind, "fertilizer");
  assert.strictEqual(r.items[0].status, "counted");
  assert.ok(r.items[0].nutrientsSupplied.N > 0, "urea must contribute nitrogen");
  assert.ok(r.nutrientTotals, "and the totals must be reported against the crop target");
});

console.log(`\n${"─".repeat(52)}`);
console.log(failures.length
  ? `${pass}/${pass + failures.length} passed — FAILED: ${failures.join(", ")}`
  : `ALL ${pass} ADVISORY CHECKS PASSED`);
process.exit(failures.length ? 1 : 0);
