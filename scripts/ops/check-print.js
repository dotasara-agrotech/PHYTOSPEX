#!/usr/bin/env node
/**
 * K23 — the print gate for the public website.
 *
 * WHAT IT GUARDS, AND WHY EACH CHECK EXISTS. Every one of these is a failure
 * that actually happened while building this phase, not a hypothetical:
 *
 *  1. THE LINK. A print stylesheet whose rules are perfect proves nothing if a
 *     page stops loading it. Same reasoning as the portals' equivalent in
 *     check-visual-regression.js (R11): the rules and the wiring fail
 *     independently, so both are asserted.
 *
 *  2. THE ORDER. This is the one worth having. Astro emits its own <style> and
 *     the bundled Base.*.css AFTER whatever the layout puts in <head>, so a
 *     print rule placed there loses every equal-specificity tie to the screen
 *     rule it exists to override — silently, and only on paper, where nobody
 *     looks. Measured: `.section { padding-block: 0 }` still computed 53px of
 *     padding top and bottom, and the product sheet ran to two pages because of
 *     it. The fix is to load the sheet at the end of <body>, which the body
 *     always being after the head makes robust. This check is what stops
 *     somebody tidying it back into the head.
 *
 *  3. THE HANDOVER BLOCK. Paper carries no links. A sheet that drops the site
 *     chrome and says nothing else leaves the reader with a specification and no
 *     way to check whether it is current or to reach anybody. The block is the
 *     whole "offline-usable" half of the phase, and it is built from the page's
 *     own canonical URL — so this asserts the URL on the paper is the URL of the
 *     page, not a hard-coded one that will rot.
 *
 * WHAT IT DELIBERATELY DOES NOT CLAIM. It does not check that anything LOOKS
 * right, or that the dealer sheet still fits on one page — that needs a browser
 * laying out at real paper width, and the page count from Chrome's own
 * printToPDF is the only honest source for it. This is the dependency-free half
 * that can run on every PR in seconds, next to the payload and a11y budgets, in
 * the same spirit as check-a11y.js: stop the regressions that are cheap to
 * catch rather than certify the output.
 *
 * Run: node scripts/ops/check-print.js [--ci]
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const DIST = path.join(ROOT, "website", "dist");

let failures = 0;
const problems = [];
const fail = (file, msg) => { failures++; problems.push(`${file}: ${msg}`); };

if (!fs.existsSync(DIST)) {
  console.error("website/dist does not exist — run `npm run build` in website/ first.");
  process.exit(1);
}

function pages(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) pages(p, out);
    else if (e.name.endsWith(".html")) out.push(p);
  }
  return out;
}

// --- the stylesheet itself -------------------------------------------------
const sheet = path.join(DIST, "print.css");
if (!fs.existsSync(sheet)) {
  fail("dist/print.css", "the print stylesheet is not in the build at all");
} else {
  const css = fs.readFileSync(sheet, "utf8");
  if (!/@media\s+print/.test(css)) fail("dist/print.css", "contains no @media print block");
  if (!/@page/.test(css)) fail("dist/print.css", "sets no @page size/margin");
}

const files = pages(DIST);
console.log(`\nPrint stylesheet (K23) — ${files.length} built pages`);

for (const file of files) {
  const rel = path.relative(DIST, file);
  const html = fs.readFileSync(file, "utf8");

  // 1. The link, with the media attribute that keeps it off the critical path.
  const printLink = [...html.matchAll(/<link\b([^>]*)>/gi)]
    .find((m) => /href\s*=\s*["'][^"']*print\.css/i.test(m[1]) && /media\s*=\s*["']?print/i.test(m[1]));
  if (!printLink) {
    fail(rel, "does not link /print.css with media=\"print\"");
    continue;
  }

  // 2. It must come after every screen stylesheet, or it loses the cascade.
  //    Both the bundled <link rel="stylesheet"> and Astro's inlined <style>
  //    count: either can carry the rule a print rule is overriding.
  const screenStyleEnds = [
    ...[...html.matchAll(/<link\b([^>]*)>/gi)]
      .filter((m) => /rel\s*=\s*["']?stylesheet/i.test(m[1]) && !/media\s*=\s*["']?print/i.test(m[1]))
      .map((m) => m.index + m[0].length),
    ...[...html.matchAll(/<style[^>]*>[\s\S]*?<\/style>/gi)].map((m) => m.index + m[0].length),
  ];
  const last = Math.max(-1, ...screenStyleEnds);
  if (printLink.index < last) {
    fail(rel, "links print.css BEFORE a screen stylesheet — on equal specificity "
      + "every print rule loses, silently and only on paper");
  }

  // 3. The handover block, carrying this page's own canonical URL.
  const block = html.match(/<div class="print-only print-contact"[^>]*>([\s\S]*?)<\/div>/i);
  if (!block) {
    fail(rel, "carries no print-only handover block — a printed sheet would have "
      + "no address on it and no way back to a current specification");
    continue;
  }
  const canonical = html.match(/<link[^>]*rel="canonical"[^>]*href="([^"]+)"/i);
  if (!canonical) fail(rel, "has no canonical URL to print");
  else if (!block[1].includes(canonical[1]))
    fail(rel, `the handover block does not carry the page's canonical URL (${canonical[1]})`);
  if (!/@/.test(block[1])) fail(rel, "the handover block carries no contact address");
}

console.log("─".repeat(62));
if (failures) {
  problems.forEach((p) => console.log(`  FAIL  ${p}`));
  console.log(`\n${failures} print failure(s).`);
  process.exit(1);
}
console.log(`Every page loads the print sheet last and carries its own address.`);
