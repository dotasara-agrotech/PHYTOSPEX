#!/usr/bin/env node
/**
 * R13 — the visual regression gate.
 *
 * WHAT IT GUARDS. Four properties now share one token file and one component
 * kit. A change to either can silently deform a layout in a portal nobody opened
 * during review — which is precisely the failure R01 fixed at the palette level
 * and left open at the layout level. This renders every kit component on top of
 * each portal's real stylesheet, at three viewports in light and dark, and
 * compares the result against a committed baseline.
 *
 * WHY IT COMPARES A FINGERPRINT AND NOT PIXELS. Both are captured; only the
 * fingerprint is the gate. Two reasons, in order of importance:
 *
 *   1. A pixel diff tells you a picture changed. A fingerprint diff tells you
 *      `card.radius: 14px -> 20px`, in the PR, without opening an image. The
 *      whole point is to make an accidental change legible during review.
 *   2. A pixel diff of anti-aliased text is where visual regression harnesses go
 *      to die. It reports a fraction of a percent on an unrelated commit, someone
 *      raises the threshold, and the gate is decoration. The fingerprint has no
 *      threshold to raise: within a pinned browser it is exact.
 *
 * The PNGs are still written, and CI uploads them, because when the fingerprint
 * does move a human wants to see it. They are evidence, not the assertion.
 *
 * WHY A PINNED CONTAINER. Rendering is not portable. Measured on the same
 * fixture: macOS produced a 9,638-byte screenshot and Alpine Linux an 11,070-byte
 * one, with different hashes; a card measured 153px tall against 156px, a button
 * 72.77x35 against 71.67x38. Block widths agreed — everything sized by font
 * metrics did not. Within one environment it is exact: three fresh browser
 * launches gave byte-identical screenshots. So the browser is pinned by digest,
 * and then the honest tolerance is zero. Floating the browser and adding a
 * tolerance to absorb it would be the same mistake as raising a pixel threshold.
 *
 * One more measurement settled the pixel question for good. Running the pinned
 * image on arm64 and on emulated amd64 — identical Chromium, identical fonts —
 * gave ZERO fingerprint differences across all 18 captures, and screenshots whose
 * hashes DIFFER in every one. So the fingerprint is architecture-independent and
 * the pixels are not, which is why the baseline records the browser and compares
 * on it, but records the platform only for information. It also means a baseline
 * generated on an arm64 laptop is valid for the amd64 CI runner.
 *
 * Run:
 *   node scripts/ops/check-visual-regression.js            compare (pinned image)
 *   node scripts/ops/check-visual-regression.js --update    rewrite the baseline
 *   node scripts/ops/check-visual-regression.js --local     use CHROME_BIN instead
 *                                                           of Docker (advisory:
 *                                                           will not match)
 */
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..", "..");
const BASELINE = path.join(__dirname, "visual", "baseline.json");

// Pinned by digest, not by tag: `with-node` would silently become a different
// Chromium and every baseline would break at once, looking like a layout bug.
// Bumping this is a deliberate act that regenerates the baseline in the same PR.
const IMAGE = "zenika/alpine-chrome@sha256:01212524dac7a050b2abd4637f615d4c3ea4a2ccceca2ee0410d4806378abcf8";

const args = process.argv.slice(2);
const UPDATE = args.includes("--update");
const LOCAL = args.includes("--local");
// `--ci` is accepted for symmetry with the other gates; this one behaves the
// same either way, because a visual difference is a failure in both places.

// VR_OUT_DIR lets CI put the screenshots somewhere it can upload them as an
// artifact. Locally a temp directory is friendlier: the point of a local run is
// the fingerprint diff, and nobody wants 18 PNGs appearing in their working tree.
const outDir = process.env.VR_OUT_DIR
  ? (fs.mkdirSync(process.env.VR_OUT_DIR, { recursive: true }), path.resolve(process.env.VR_OUT_DIR))
  : fs.mkdtempSync(path.join(os.tmpdir(), "vr-run-"));

// The pinned image runs as its own unprivileged user (uid 1000, `chrome`), which
// is not the uid that owns this directory on a CI runner — the first CI run died
// with EACCES writing the first PNG. Docker Desktop on macOS hides this by making
// bind mounts world-writable, so it passed locally and only failed on Linux.
// Widening a throwaway output directory is the cheap fix; the alternative,
// `--user $(id -u)`, changes the container's user model, and that model is part of
// what makes the rendering reproducible.
try { fs.chmodSync(outDir, 0o777); } catch { /* non-POSIX host; the mount will tell us */ }

function captureInDocker() {
  // The repo is mounted read-only: this tool measures the tree, it must never be
  // able to alter it. Only the output directory is writable.
  const r = spawnSync("docker", [
    "run", "--rm",
    "-v", `${ROOT}:/repo:ro`,
    "-v", `${outDir}:/out`,
    "-w", "/repo",
    "-e", "VR_OUT=/out",
    "-e", "CHROME_BIN=/usr/bin/chromium-browser",
    "--entrypoint", "node",
    IMAGE,
    // Node 20 in the pinned image needs the flag; Node 22 would not. Pinning the
    // image is what makes depending on it safe.
    "--experimental-websocket",
    "scripts/ops/visual/capture.js",
  ], { encoding: "utf8", stdio: ["ignore", "inherit", "inherit"] });

  if (r.error && r.error.code === "ENOENT") {
    console.error(
      "\nDocker is not available, and the baseline is only meaningful inside the\n" +
      "pinned image. Run with --local to capture with CHROME_BIN instead — useful\n" +
      "for eyeballing a change, but its numbers will not match the baseline.",
    );
    process.exit(1);
  }
  if (r.status !== 0) { console.error("capture failed inside the container"); process.exit(1); }
}

function captureLocal() {
  const r = spawnSync(process.execPath, [path.join(__dirname, "visual", "capture.js")], {
    encoding: "utf8",
    stdio: ["ignore", "inherit", "inherit"],
    env: { ...process.env, VR_OUT: outDir },
  });
  if (r.status !== 0) { console.error("local capture failed"); process.exit(1); }
}

/**
 * One line per measured element.
 *
 * `JSON.stringify(x, null, 2)` puts every box coordinate on its own line, which
 * made the baseline 8,196 lines and its diffs unreadable — a moved element showed
 * up as a dozen reshuffled lines. Since the argument for diffing a fingerprint
 * rather than pixels is that a reviewer can read it, the formatting is part of the
 * feature: one element per line means a changed element is exactly one changed
 * line, and `git diff` says which.
 */
function serialise(data) {
  const lines = [
    "{",
    `  "browser": ${JSON.stringify(data.browser)},`,
    `  "platform": ${JSON.stringify(data.platform)},`,
    '  "captures": {',
  ];
  const keys = Object.keys(data.captures).sort();
  keys.forEach((key, ki) => {
    const c = data.captures[key];
    lines.push(`    ${JSON.stringify(key)}: {`);
    lines.push(`      "portal": ${JSON.stringify(c.portal)},`);
    lines.push(`      "viewport": ${JSON.stringify(c.viewport)},`);
    lines.push(`      "dark": ${c.dark},`);
    lines.push(`      "reducedMotion": ${c.reducedMotion},`);
    lines.push(`      "overflow": ${JSON.stringify(c.overflow)},`);
    lines.push(`      "surface": ${JSON.stringify(c.surface)},`);
    lines.push(`      "bodyFont": ${JSON.stringify(c.bodyFont)},`);
    lines.push(`      "csvFirstRow": ${JSON.stringify(c.csvFirstRow)},`);
    lines.push('      "nodes": {');
    const nks = Object.keys(c.nodes).sort();
    nks.forEach((nk, ni) => {
      lines.push(`        ${JSON.stringify(nk)}: ${JSON.stringify(c.nodes[nk])}${ni === nks.length - 1 ? "" : ","}`);
    });
    lines.push("      }");
    lines.push(`    }${ki === keys.length - 1 ? "" : ","}`);
  });
  lines.push("  }", "}");
  return `${lines.join("\n")}\n`;
}

// R11 — the fixture loads print.css itself, so the print captures prove the RULES
// work but say nothing about whether a portal still loads them. A portal that
// dropped the link would print exactly as badly as before with every capture
// green, so the wiring is asserted here rather than assumed.
function checkPrintWiring() {
  const bad = [];
  for (const [name, shell] of [
    ["grower portal", "portal/public/index.html"],
    ["HR portal", "hr-portal/public/index.html"],
    ["sales portal", "sales-portal/public/index.html"],
  ]) {
    const html = fs.readFileSync(path.join(ROOT, shell), "utf8");
    const linked = [...html.matchAll(/<link\b([^>]*)>/gi)].some((m) => {
      const a = m[1];
      return /href\s*=\s*["'][^"']*print\.css/i.test(a) && /media\s*=\s*["']?print/i.test(a);
    });
    if (!linked) bad.push(`${name} (${shell}) does not link shared/print.css with media="print"`);
  }
  return bad;
}

console.log("\nVisual regression (R13)");
{
  const bad = checkPrintWiring();
  if (bad.length) {
    console.error(`\n${"\u2500".repeat(72)}`);
    bad.forEach((b) => console.error(`  FAIL  ${b}`));
    console.error("\nR11 — the print stylesheet is not reaching that portal, so its screens print\nas they did before it existed.");
    process.exit(1);
  }
}
console.log("─".repeat(72));
console.log(LOCAL ? "  capturing with CHROME_BIN (advisory)" : `  capturing in ${IMAGE.split("@")[0]} (pinned)`);

LOCAL ? captureLocal() : captureInDocker();

const fresh = JSON.parse(fs.readFileSync(path.join(outDir, "fingerprints.json"), "utf8"));

if (UPDATE) {
  if (LOCAL) {
    console.error("\nRefusing to write a baseline from --local: it would encode this machine's\n" +
      "font rendering and fail for everyone else. Run --update without --local.");
    process.exit(1);
  }
  fs.mkdirSync(path.dirname(BASELINE), { recursive: true });
  fs.writeFileSync(BASELINE, serialise(fresh));
  console.log(`\n  baseline written: ${path.relative(ROOT, BASELINE)}`);
  console.log(`  ${Object.keys(fresh.captures).length} captures · ${fresh.browser} · ${fresh.platform}`);
  console.log(`  screenshots in ${outDir}`);
  process.exit(0);
}

if (!fs.existsSync(BASELINE)) {
  console.error(`\nNo baseline at ${path.relative(ROOT, BASELINE)}. Create it with --update.`);
  process.exit(1);
}
const base = JSON.parse(fs.readFileSync(BASELINE, "utf8"));

// ---------------------------------------------------------------------------
// Comparison
// ---------------------------------------------------------------------------
const diffs = [];
const note = (scope, what, from, to) => diffs.push({ scope, what, from, to });

if (base.browser !== fresh.browser) {
  console.log(`\n  browser: baseline ${base.browser}, this run ${fresh.browser}`);
  console.error(
    "\nThe baseline was captured with a different browser, so any comparison would\n" +
    "report font-metric differences as layout changes. Either the pinned digest\n" +
    "changed (regenerate the baseline in that PR) or this ran outside the image.",
  );
  process.exit(1);
}

const keys = new Set([...Object.keys(base.captures), ...Object.keys(fresh.captures)]);
for (const key of [...keys].sort()) {
  const b = base.captures[key];
  const f = fresh.captures[key];
  if (!b) { note(key, "capture added", "—", "present"); continue; }
  if (!f) { note(key, "capture missing", "present", "—"); continue; }

  if (b.overflow.overflowing !== f.overflow.overflowing
      || b.overflow.scrollWidth !== f.overflow.scrollWidth) {
    note(key, "document overflow",
      `${b.overflow.scrollWidth}/${b.overflow.clientWidth}`,
      `${f.overflow.scrollWidth}/${f.overflow.clientWidth}`);
  }
  if (b.surface !== f.surface) note(key, "page background", b.surface, f.surface);
  if (b.bodyFont !== f.bodyFont) note(key, "body typography", b.bodyFont, f.bodyFont);
  if (b.csvFirstRow !== f.csvFirstRow) note(key, "CSV export row", b.csvFirstRow, f.csvFirstRow);

  const nodeKeys = new Set([...Object.keys(b.nodes), ...Object.keys(f.nodes)]);
  for (const nk of [...nodeKeys].sort()) {
    const bn = b.nodes[nk];
    const fn = f.nodes[nk];
    if (!bn) { note(key, `${nk} added`, "—", "present"); continue; }
    if (!fn) { note(key, `${nk} removed`, "present", "—"); continue; }
    for (const prop of Object.keys(bn)) {
      const x = JSON.stringify(bn[prop]);
      const y = JSON.stringify(fn[prop]);
      if (x !== y) note(key, `${nk}.${prop}`, x, y);
    }
  }
}

console.log(`  ${Object.keys(fresh.captures).length} captures · ${fresh.browser}`);
console.log(`  screenshots in ${outDir}`);
console.log(`\n${"─".repeat(72)}`);

if (!diffs.length) {
  console.log("No visual change against the baseline.");
  process.exit(0);
}

// Grouped by capture, because one token edit shows up in eighteen places and a
// flat list of 200 lines hides which portal or viewport actually broke.
const byScope = new Map();
for (const d of diffs) {
  if (!byScope.has(d.scope)) byScope.set(d.scope, []);
  byScope.get(d.scope).push(d);
}
for (const [scope, list] of byScope) {
  console.log(`\n  ${scope}`);
  for (const d of list.slice(0, 12)) {
    console.log(`      ${d.what.padEnd(30)} ${d.from}  ->  ${d.to}`);
  }
  if (list.length > 12) console.log(`      … and ${list.length - 12} more in this capture`);
}

console.log(
  `\n${diffs.length} visual difference(s) across ${byScope.size} capture(s).\n\n` +
  "If the change is intended, regenerate with:\n" +
  "    node scripts/ops/check-visual-regression.js --update\n" +
  "and commit the baseline in the same PR, so the diff shows what moved and the\n" +
  "review can agree it should have. The screenshots above are the picture.",
);
process.exit(1);
