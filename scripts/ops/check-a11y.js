#!/usr/bin/env node
/**
 * K22 — the accessibility gate for the public website.
 *
 * WHY THIS AND NOT pa11y/axe. Those need a browser and a network install. This
 * repo already enforces a payload budget, canonical/hreflang and JSON-LD
 * validity with plain Node over the built HTML, and the failures that actually
 * reach a farmer on a 3G phone are structural ones a parser can see: a missing
 * lang, an unlabelled control, an image with no alt, a heading order that jumps.
 * A dependency-free check that runs on every PR beats a thorough one that gets
 * skipped because it is slow to install.
 *
 * WHAT IT DELIBERATELY DOES NOT CLAIM. This is not a full WCAG audit. It cannot
 * see colour contrast in context, focus order, or anything that depends on
 * layout — check-design-tokens.js covers the contrast of the palette itself,
 * and the rest needs a human with a keyboard. The point is to stop the
 * regressions that are cheap to catch, not to certify the site.
 *
 * Run: node scripts/ops/check-a11y.js [--ci]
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

/** Every built page. */
function pages(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) pages(p, out);
    else if (e.name.endsWith(".html")) out.push(p);
  }
  return out;
}

const strip = (html) =>
  html.replace(/<!--[\s\S]*?-->/g, "").replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<style[\s\S]*?<\/style>/gi, "");

const files = pages(DIST);
console.log(`\nAccessibility (${files.length} built pages)`);

for (const file of files) {
  const rel = path.relative(DIST, file);
  const raw = fs.readFileSync(file, "utf8");
  const html = strip(raw);

  // 1. A page must declare its language. Screen readers pick a voice from it,
  //    and this site ships Hindi as well as English.
  const langMatch = raw.match(/<html[^>]*\slang=["']([^"']+)["']/i);
  if (!langMatch) fail(rel, "<html> has no lang attribute");
  else if (rel.startsWith("hi/") && !/^hi/i.test(langMatch[1]))
    fail(rel, `Hindi page declares lang="${langMatch[1]}"`);

  // 2. Exactly one <h1>. Zero leaves a screen-reader user with no page title in
  //    the heading list; several make "the heading" ambiguous.
  const h1s = (html.match(/<h1[\s>]/gi) || []).length;
  if (h1s === 0) fail(rel, "no <h1>");
  else if (h1s > 1) fail(rel, `${h1s} <h1> elements — there should be exactly one`);

  // 3. Headings must not skip a level (h2 -> h4). The outline is the document's
  //    table of contents for anyone not looking at the visual hierarchy.
  const levels = [...html.matchAll(/<h([1-6])[\s>]/gi)].map((m) => Number(m[1]));
  for (let i = 1; i < levels.length; i++) {
    if (levels[i] - levels[i - 1] > 1) {
      fail(rel, `heading level jumps from h${levels[i - 1]} to h${levels[i]}`);
      break; // one report per page is enough to act on
    }
  }

  // 4. Every <img> needs alt. An empty alt="" is correct for decoration and is
  //    accepted; a MISSING attribute is the failure, because it makes a screen
  //    reader announce the file name.
  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    if (!/\salt\s*=/i.test(m[0])) fail(rel, `<img> without alt: ${m[0].slice(0, 80)}`);
  }

  // 5. Form controls need a name: a label[for], aria-label or aria-labelledby.
  for (const m of html.matchAll(/<(input|select|textarea)\b[^>]*>/gi)) {
    const tagText = m[0];
    if (/type\s*=\s*["'](hidden|submit|button|image)["']/i.test(tagText)) continue;
    const id = (tagText.match(/\sid=["']([^"']+)["']/i) || [])[1];
    const labelled =
      /aria-label\s*=/i.test(tagText) ||
      /aria-labelledby\s*=/i.test(tagText) ||
      (id && new RegExp(`<label[^>]*\\sfor=["']${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']`, "i").test(html));
    if (!labelled) fail(rel, `unlabelled ${m[1]}: ${tagText.slice(0, 80)}`);
  }

  // 6. A link needs a discernible name. `<a href="x"></a>` and an icon-only
  //    link both read as "link" and nothing else.
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const [, attrsText, inner] = m;
    if (!/\shref\s*=/i.test(attrsText)) continue;
    const text = inner.replace(/<[^>]+>/g, "").replace(/&[a-z]+;/gi, " ").trim();
    const named = text.length > 0 || /aria-label\s*=/i.test(attrsText) || /\stitle\s*=/i.test(attrsText);
    if (!named) fail(rel, `link with no accessible name: ${m[0].slice(0, 80)}`);
  }

  // 7. A positive tabindex overrides the document order and is almost always a
  //    bug; it forces every later element behind it in the tab sequence.
  for (const m of html.matchAll(/tabindex\s*=\s*["']?(\d+)/gi)) {
    if (Number(m[1]) > 0) fail(rel, `positive tabindex=${m[1]} overrides document order`);
  }
}

console.log(`\n${"─".repeat(62)}`);
if (failures) {
  problems.slice(0, 40).forEach((p) => console.log(`  FAIL  ${p}`));
  if (problems.length > 40) console.log(`  … and ${problems.length - 40} more`);
  console.log(`\n${failures} accessibility problem(s) across ${files.length} pages.`);
  process.exit(1);
}
console.log(`No structural accessibility problems across ${files.length} pages.`);
