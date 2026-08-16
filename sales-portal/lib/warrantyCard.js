/*
 * K20 — the public warranty card.
 *
 * WHY THIS IS A PUBLISHED FILE AND NOT A LOOKUP ENDPOINT. The obvious build is
 * a box on the website where a farmer types a serial. It cannot be built here.
 * SECURITY_ARCHITECTURE.md §2 sets a hard rule — T0/T1 and T3/T4 never share an
 * origin — and this portal is T3 (staff · money), so it may not answer an
 * anonymous request. The public website is T0 but statically built with zero
 * JavaScript and "no DB credentials at the edge", so it cannot ask anything
 * either. The one public data path in the plan, api.dotasaraagrotech.in, is
 * unbuilt and keyed rather than anonymous.
 *
 * So the data travels the other way: at delivery this portal renders a small,
 * self-contained HTML file per unit, which the deployment publishes to the
 * public origin. Nothing at the edge holds a credential, nothing public reaches
 * the database, and the file is generated from the same rows the warranty
 * certificate is rendered from — so the card and the certificate cannot
 * disagree.
 *
 * WHY THE PATH IS SIGNED. A file per unit at a guessable path is an inventory
 * listing: anyone could walk PHX-0001 upward and count how many units exist and
 * when they were sold. The slug carries a truncated HMAC of the serial under a
 * deployment secret, so a card can only be found by someone holding the
 * certificate it was printed on. It is a capability URL, not an authorisation
 * check — which is exactly why the card carries no personal data.
 *
 * WHAT THE CARD MAY SAY. Serial, product, cover dates, and whether cover is
 * live. Never the customer, never the invoice number, never a price. The
 * staff-only /api/v1/warranty/:serial returns all of those; this is a
 * deliberately narrower projection of the same row, and `publicFields` is the
 * only thing that builds it.
 */
"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const SECRET = process.env.WARRANTY_CARD_SECRET || "";
const BASE_URL = (process.env.WARRANTY_CARD_BASE_URL || "https://www.dotasaraagrotech.in").replace(/\/+$/, "");
const DIR = process.env.WARRANTY_CARD_DIR || "";

/** Publishing is off unless the deployment has given it both a secret and a
    place to write. Off is a legitimate state — see enabled() at the call site —
    and it must never silently fall back to a constant, because a predictable
    secret makes every card path guessable and turns the set of files into the
    inventory listing the HMAC exists to prevent. */
const enabled = () => !!(SECRET && DIR);

function slug(serial) {
  if (!SECRET) throw new Error("WARRANTY_CARD_SECRET is not set");
  const mac = crypto.createHmac("sha256", SECRET).update(String(serial)).digest("base64url").slice(0, 12);
  // The serial is in the path as well as the MAC so a support desk reading a
  // URL over the phone can tell which unit it belongs to.
  return `${String(serial).replace(/[^A-Za-z0-9._-]/g, "-")}-${mac}`;
}

const cardPath = (serial) => `/w/${slug(serial)}.html`;
const cardUrl = (serial) => `${BASE_URL}${cardPath(serial)}`;

/** The only projection of a serial row that may leave this origin. */
function publicFields(u, today) {
  const live = !!(u.warranty_start && u.warranty_end && today >= u.warranty_start && today <= u.warranty_end);
  return {
    serial: u.serial_no,
    product: u.product_name || "",
    hwRev: u.hw_rev || "",
    months: u.warranty_months || null,
    start: u.warranty_start || null,
    end: u.warranty_end || null,
    live,
    state: !u.warranty_start ? "not-sold" : live ? "in-warranty" : "expired",
  };
}

const esc = (s) => String(s == null ? "" : s)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const LONG = (iso) => {
  if (!iso) return "—";
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return String(iso);
  return `${d.getUTCDate()} ${["January","February","March","April","May","June","July","August","September","October","November","December"][d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};

/**
 * A whole page in one file: no script, no stylesheet, no font, no image. It is
 * served from the public origin under that origin's CSP, and a card that
 * fetched anything would be a third-party request on a page a farmer opens from
 * a paper certificate.
 *
 * `generatedOn` is stamped rather than computed on read, because this file is
 * static once written: a card claiming "in warranty" months after it was
 * published would be stating a fact it cannot know. The dates are printed so
 * the reader can see the answer for themselves.
 */
function renderCard(u, { today, generatedOn } = {}) {
  const day = today || new Date().toISOString().slice(0, 10);
  const f = publicFields(u, day);
  const tone = { "in-warranty": ["#1f6d3a", "#eaf5ee"], expired: ["#8a2b20", "#fbeeec"], "not-sold": ["#6b5f22", "#f7f2df"] }[f.state];
  const headline = { "in-warranty": "In warranty", expired: "Warranty expired", "not-sold": "Not yet sold" }[f.state];
  const detail = f.state === "in-warranty" ? `Cover runs until ${LONG(f.end)}.`
    : f.state === "expired" ? `Cover ended on ${LONG(f.end)}.`
    : "No warranty has started for this unit yet.";

  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Warranty — ${esc(f.serial)}</title>
<style>
:root { color-scheme: light }
body { margin:0; padding:24px; background:#f3ece0; color:#211e19;
  font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; }
main { max-width:34rem; margin:0 auto; background:#fbf7f0; border:1px solid #dededa;
  border-radius:14px; padding:24px; }
h1 { font-size:1.05rem; letter-spacing:.06em; text-transform:uppercase; color:#5d564a; margin:0 0 4px; font-weight:500 }
.serial { font-size:1.6rem; font-weight:600; margin:0 0 16px; word-break:break-all }
.verdict { background:${tone[1]}; color:${tone[0]}; border:1px solid ${tone[0]}33;
  border-radius:9px; padding:12px 14px; margin:0 0 18px }
.verdict strong { display:block; font-size:1.15rem }
dl { display:grid; grid-template-columns:auto 1fr; gap:6px 16px; margin:0 0 18px; font-size:.95rem }
dt { color:#5d564a } dd { margin:0 }
footer { border-top:1px solid #dededa; padding-top:12px; font-size:.8rem; color:#5d564a }
a { color:#3f5d33 }
@media (prefers-color-scheme: dark) {
  body { background:#211e19; color:#f0ece5 } main { background:#2a2620; border-color:#3a352d }
  h1, dt, footer { color:#b6ada0 } a { color:#a8c39a }
}
</style></head>
<body><main>
<h1>Warranty status</h1>
<p class="serial">${esc(f.serial)}</p>
<div class="verdict"><strong>${headline}</strong>${esc(detail)}</div>
<dl>
  <dt>Product</dt><dd>${esc(f.product) || "—"}</dd>
  ${f.hwRev ? `<dt>Hardware revision</dt><dd>${esc(f.hwRev)}</dd>` : ""}
  <dt>Cover</dt><dd>${f.months ? `${f.months} months` : "—"}</dd>
  <dt>From</dt><dd>${LONG(f.start)}</dd>
  <dt>Until</dt><dd>${LONG(f.end)}</dd>
</dl>
<footer>
  Checked on ${LONG(generatedOn || day)}. This page shows the cover recorded for this unit and
  nothing about who owns it. Terms are on the warranty certificate supplied with the
  equipment. Questions: <a href="mailto:support@dotasaraagrotech.in">support@dotasaraagrotech.in</a>.
</footer>
</main></body></html>
`;
}

/** Write one card. Returns its public path, or null when publishing is off. */
function writeCard(u, opts = {}) {
  if (!enabled()) return null;
  const rel = cardPath(u.serial_no);
  const file = path.join(DIR, rel.replace(/^\//, ""));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, renderCard(u, opts));
  return rel;
}

module.exports = { enabled, slug, cardPath, cardUrl, publicFields, renderCard, writeCard, BASE_URL };
