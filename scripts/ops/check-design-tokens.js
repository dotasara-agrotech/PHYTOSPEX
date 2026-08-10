#!/usr/bin/env node
/**
 * R01 — the design-token gate.
 *
 * The palette used to exist in four copies (website, grower, sales, HR) and had
 * already drifted: --sage-dark was two different colours, the divider was
 * --hair in one place and --hairline in three, and the grower portal's muted
 * text measured 2.9:1 against its own background. Nobody noticed, because
 * nothing was checking.
 *
 * This checks three things, and each one corresponds to a way the drift
 * actually happened:
 *
 *   1. NOBODY REDECLARES A SHARED TOKEN. A property that sets --sage or --ink
 *      in its own stylesheet has forked the palette, whatever the value is.
 *
 *   2. EVERY PROPERTY CONSUMES THE SHARED FILE. A stylesheet that uses
 *      var(--sage) without anything defining it renders unstyled — the failure
 *      mode is silent and looks like a caching problem.
 *
 *   3. TEXT TOKENS CLEAR WCAG AA ON EVERY SURFACE. The ratios are recomputed
 *      here, not trusted from the comments next to them. This is what stops a
 *      future "let's lighten that a bit" from quietly going under 4.5:1.
 *
 * Run: node scripts/ops/check-design-tokens.js [--ci]
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const SHARED = path.join(ROOT, "shared", "ui", "tokens.css");

let failures = 0;
const fail = (m) => { failures++; console.log(`  FAIL  ${m}`); };
const ok = (m) => console.log(`  ok    ${m}`);

// --- contrast maths (WCAG 2.x relative luminance) --------------------------
const hex = (h) => { h = h.replace("#", ""); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); };
const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const lum = (h) => { const [r, g, b] = hex(h); return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b); };
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)];
  const [hi, lo] = x > y ? [x, y] : [y, x];
  return (hi + 0.05) / (lo + 0.05);
};

// --- parse the canonical :root block ---------------------------------------
const sharedSrc = fs.readFileSync(SHARED, "utf8");
// The light palette is the FIRST :root; the dark-mode block below redefines the
// same names for a different set of surfaces.
const rootBlock = sharedSrc.slice(sharedSrc.indexOf(":root {"), sharedSrc.indexOf("@media"));
const tokens = {};
for (const m of rootBlock.matchAll(/^\s*(--[a-z0-9-]+)\s*:\s*([^;]+);/gim)) tokens[m[1]] = m[2].trim();

// R07 — dark mode gets measured too. It shipped with no gate at all, which is
// precisely how the light palette drifted in the first place: a theme nothing
// checks is a theme that quietly goes under AA.
const darkBlock = sharedSrc.slice(sharedSrc.indexOf("@media"));
const darkTokens = {};
for (const m of darkBlock.matchAll(/^\s*(--[a-z0-9-]+)\s*:\s*([^;]+);/gim)) darkTokens[m[1]] = m[2].trim();

// Literal colour tokens only — the aliases are `var(--x)` and the type/space
// scales are not colours.
const colourTokens = Object.fromEntries(
  Object.entries(tokens).filter(([, v]) => /^#[0-9a-f]{6}$/i.test(v)),
);

console.log(`\nShared tokens (${path.relative(ROOT, SHARED)})`);
ok(`${Object.keys(tokens).length} tokens declared, ${Object.keys(colourTokens).length} literal colours`);

// ---------------------------------------------------------------------------
// 1 + 2. Consumers must use the shared file and must not redeclare its tokens.
// ---------------------------------------------------------------------------
const CONSUMERS = [
  { name: "grower portal", css: "portal/public/styles.css", html: "portal/public/index.html", link: "/shared/tokens.css" },
  { name: "sales portal", css: "sales-portal/public/style.css", html: "sales-portal/public/index.html", link: "/shared/tokens.css" },
  { name: "HR portal", css: "hr-portal/public/style.css", html: "hr-portal/public/index.html", link: "/shared/tokens.css" },
  { name: "website", css: "website/src/styles/tokens.css", html: null, link: "shared/ui/tokens.css" },
];

// Tokens a property may legitimately set for itself: none of the palette. The
// check is deliberately on the NAME, not the value — a property that sets
// --sage to exactly the right colour has still forked the palette, and will
// drift the next time the shared value changes.
const OWNED = new Set(Object.keys(tokens));

console.log("\nConsumers");
for (const c of CONSUMERS) {
  const cssPath = path.join(ROOT, c.css);
  if (!fs.existsSync(cssPath)) { fail(`${c.name}: ${c.css} does not exist`); continue; }
  const src = fs.readFileSync(cssPath, "utf8");

  // Comments describe the migration and legitimately name old token values.
  // `var(--x)` is a USE, not a declaration, so it is removed before the scan —
  // otherwise every consumer would look like it redeclares everything.
  //
  // NB. do NOT anchor this to the start of a line. The sales portal wrote four
  // tokens per line (`--beige: #f3ece0; --cream: #fbf7f0; …`), so a `^\s*--`
  // pattern silently misses all but the first and the gate passes a file that
  // has forked the entire palette. It did exactly that on the first run.
  const code = src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/var\(\s*--[a-z0-9-]+\s*(,[^)]*)?\)/gi, "");

  const redeclared = [...code.matchAll(/(--[a-z0-9-]+)\s*:/gi)]
    .map((m) => m[1])
    .filter((t) => OWNED.has(t));
  if (redeclared.length)
    fail(`${c.name}: redeclares shared token(s) → ${[...new Set(redeclared)].join(", ")}`);
  else ok(`${c.name}: declares no shared token of its own`);

  // It must actually pull the shared file in — via @import for the website,
  // via a <link> in the HTML for the portals.
  const wired = c.html
    ? fs.readFileSync(path.join(ROOT, c.html), "utf8").includes(c.link)
    : src.includes("@import") && src.includes(c.link);
  if (!wired) fail(`${c.name}: never loads the shared tokens (expected ${c.link})`);
  else ok(`${c.name}: loads the shared tokens`);
}

// ---------------------------------------------------------------------------
// 3. Contrast. Every text token, against every surface it can sit on.
// ---------------------------------------------------------------------------
const SURFACES = ["--beige", "--beige-alt", "--cream", "--cream-muted"];
// Small text and UI text both need 4.5:1 under WCAG 2.2 AA. The decorative
// --status-* hues are excluded on purpose: they are chart lines, dots and
// borders, and the -ink variants exist precisely so text never uses them.
const TEXT_TOKENS = [
  "--ink", "--ink-muted", "--link", "--link-hover",
  "--status-good-ink", "--status-warn-ink", "--status-bad-ink", "--status-info-ink",
];
const AA = 4.5;

console.log("\nContrast (WCAG 2.2 AA, 4.5:1 — measured, not trusted)");
for (const t of TEXT_TOKENS) {
  const fg = colourTokens[t];
  if (!fg) { fail(`${t} is not a literal colour in the shared file`); continue; }
  const results = SURFACES.map((s) => ({ s, r: ratio(fg, colourTokens[s]) }));
  const worst = results.reduce((a, b) => (a.r < b.r ? a : b));
  const line = results.map((x) => x.r.toFixed(2)).join(" / ");
  if (worst.r < AA) fail(`${t} ${fg} → ${line}  (worst ${worst.r.toFixed(2)} on ${worst.s}, needs ${AA})`);
  else ok(`${t} ${fg} → ${line}`);
}

console.log("\nContrast — dark mode (same rule, dark surfaces)");
{
  const darkColour = (t) => (/^#[0-9a-f]{6}$/i.test(darkTokens[t] || "") ? darkTokens[t] : colourTokens[t]);
  for (const t of TEXT_TOKENS) {
    const fg = darkColour(t);
    if (!fg) { fail(`${t} resolves to no colour in dark mode`); continue; }
    const results = SURFACES.map((s) => ({ s, r: ratio(fg, darkColour(s)) }));
    const worst = results.reduce((a, b) => (a.r < b.r ? a : b));
    const line = results.map((x) => x.r.toFixed(2)).join(" / ");
    if (worst.r < AA) fail(`dark ${t} ${fg} → ${line}  (worst ${worst.r.toFixed(2)} on ${worst.s}, needs ${AA})`);
    else ok(`${t} ${fg} → ${line}`);
  }
}

// The decorative hues must NOT be mistaken for text colours. Assert the pairing
// exists, so a future token cannot be added without an ink counterpart.
console.log("\nDecorative hues have text-safe counterparts");
for (const d of ["--status-good", "--status-bad", "--status-info"]) {
  const ink = `${d}-ink`;
  if (!colourTokens[ink]) fail(`${d} has no ${ink} — text would have to use the decorative hue`);
  else ok(`${d} → ${ink}`);
}

// ---------------------------------------------------------------------------
console.log(`\n${"─".repeat(62)}`);
if (failures) {
  console.log(`${failures} design-token problem(s).`);
  console.log("The palette lives in shared/ui/tokens.css. Consume it; do not copy it.");
  process.exit(1);
}
console.log("Design tokens are shared, wired and AA-clean.");
