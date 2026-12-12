#!/usr/bin/env node
/**
 * R12 — the performance budget for the three staff portals.
 *
 * WHY THIS EXISTS. The website has had hard CI budgets since K09: zero JS, 12 kB
 * gzipped home page, 800 kB total. The portals had none, and it showed. Measured
 * across the six commits from R02 to I25, with nothing watching:
 *
 *   shared/ui/kit.js     17,984 -> 25,813 bytes  (+43%)
 *   shared/ui/kit.css     6,947 -> 12,467 bytes  (+79%)
 *   portal/app.js        33,039 -> 48,969 bytes  (+48%)
 *   hr-portal/app.js     22,374 -> 53,510 bytes  (+139%)
 *   sales-portal/app.js  17,481 -> 39,587 bytes  (+126%)
 *
 * None of that growth was wrong on its own — it bought a component kit, dialogs,
 * a real data table, keyboard access and dark mode. The problem is that no number
 * anywhere said when it would stop being worth it, and the shared kit is a cost
 * every portal pays whether or not it uses the part that grew.
 *
 * WHAT IT MEASURES. Two different costs, because they have different causes:
 *
 *   1. Wire bytes (brotli). What a phone in a field actually downloads. Since
 *      R12 the portals compress, so brotli is the honest number rather than raw.
 *   2. Raw JavaScript. Parse and compile time scales with source bytes, not with
 *      compressed bytes, so a 4 kB brotli saving that adds 20 kB of source is not
 *      a win on a cheap Android device. This is the "render discipline" half.
 *
 * Plus the blocking request count, which on a poor connection can outweigh both:
 * six round trips before first paint is the current shape, and a seventh should
 * be a decision somebody makes on purpose.
 *
 * HOW ASSETS ARE DISCOVERED. By parsing each portal's index.html for the
 * stylesheets and scripts it actually loads — not from a hard-coded file list.
 * A budget you can dodge by adding a fourth stylesheet is not a budget.
 *
 * Run: node scripts/ops/check-portal-budget.js [--ci]
 */
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const ROOT = path.join(__dirname, "..", "..");
const SHARED_UI = path.join(ROOT, "shared", "ui");

// ---------------------------------------------------------------------------
// The budgets.
//
// Each was set from the measurement above with deliberate headroom — roughly one
// more phase's worth of growth — so that crossing one is a conversation rather
// than a surprise. Raising a number here is allowed. Raising it without saying
// what the bytes bought is not.
// ---------------------------------------------------------------------------
const BUDGETS = {
  // Per-portal first load: everything index.html pulls in, plus index.html.
  // 37,888 B. Raised from 36 kB: the grower portal crossed it fixing a login
  // that could not be completed at all. Hidden steps now disable their inputs
  // as well as hiding them, because `hidden` does not bar a field from
  // constraint validation — the required password input, cleared on purpose
  // after step one, left the form permanently invalid, so the browser refused
  // to fire submit and the Continue button did nothing on every step after the
  // password. No request, no error, no console line. These bytes buy staff
  // being able to sign in, and hidden fields leaving the tab order with them.
  wire: 37 * 1024,
  // 92,160 B — worst portal today 82,226 (hr-portal).
  //
  // This went to 94 kB in J20 and is back. The raise was honest — hr-portal was
  // at 97.9% before that phase and half-day leave belongs in the apply form,
  // which is on the critical path by definition — but it was a GLOBAL number,
  // so grower and sales were handed slack neither asked for, and the note left
  // behind said the real fix was splitting hr-portal/public/app.js rather than
  // moving this again.
  //
  // That split is now done. The letter issue form (8.3 kB, eleven kinds' worth
  // of field building, opened when somebody joins or leaves) and the accounts
  // screen (3.7 kB, admin-only) are fetched on demand. app.js went from 63.2 kB
  // to 53.4 kB and the portal has ~10 kB of headroom again.
  //
  // The lesson worth keeping: when one portal is full, the cheap move is to
  // raise the number all three share and the correct one is to ask why a single
  // file needs that much. The second is more work and it is what J24 got to
  // spend instead of another raise.
  rawJs: 90 * 1024,
  // Subresources only — the navigation request itself is not negotiable. Every
  // portal loads 5 today (three stylesheets, two scripts), so this allows one
  // more and then wants a conversation.
  blockingRequests: 6,
  // Media-gated stylesheets (today: print.css). Off the critical path, but still
  // bytes on a server and still capable of growing without anyone looking.
  offPath: 4 * 1024,
};

// The shared kit is charged to all three portals at once, so it gets its own
// ceiling as well as counting toward each portal's total.
const SHARED_BUDGETS = {
  // 30,720 B — today 28,344 (8,346 brotli). Raised from 28 kB by G17's CSV export,
  // which costs +2,531 raw and +818 on the wire and gives every list view an
  // export that honours the active filter. This is the SECOND raise of this gate
  // (tokens.css went 10 -> 11 kB for the neutral palette), which is the number to
  // watch: the kit is the cost all three portals pay, and a third raise is the
  // point to ask whether it should be split rather than grown.
  "kit.js": 30 * 1024,
  "kit.css": 14 * 1024,  // 14,336 B — today 12,467 (15% headroom)
  // 11,264 B — today 10,165. Raised from 10 kB by the neutral-palette change,
  // which tripped this gate at 11.1 kB and was trimmed to 10.2 kB. The ~1.4 kB it
  // still adds over the warm palette is the measured contrast ratios for both
  // themes and the rule that keeps the brand hues out of a surface re-theme. The
  // portals serve this file with comments intact, so that prose is real bytes on
  // every cold load — it was worth trimming twice before raising the number, and
  // it is worth the 0.3 kB it costs on the wire after brotli.
  "tokens.css": 11 * 1024,
  // I28 — fetched on first ⌘K, so it appears in no index.html and the per-portal
  // walk above cannot see it. Without a ceiling here it would be the one shared
  // asset that could grow completely unwatched.
  "palette.js": 8 * 1024,
};

// J21 — a portal's own screen, fetched when its tab is first opened. Kept small
// deliberately: the moment one of these is big enough to matter on the wire, the
// right move is to ask why a single screen needs that much, not to raise this.
const LAZY_BUDGETS = {
  "hr-portal/public/dashboard.js": 8 * 1024,
  // I26 — the sales dashboard, fetched when the overview is first opened and
  // only for a role holding report:read. Bigger than the HR screen at 16 kB
  // because it is a different kind of screen: two hand-built SVG charts, an
  // aging legend, a stock-cover projection and three tables, against HR's four
  // count cards. It is deliberately NOT in app.js — that had 3,698 bytes of
  // raw-JS budget left and this is 14.7 kB.
  "sales-portal/public/dashboard.js": 16 * 1024,
  // Its stylesheet, split out for the same reason and measured in app.js's
  // loadDashboard(): on the critical path these rules cost 792 brotli bytes of
  // a first-load budget with 1,822 to spare, charged to every role including
  // the two that cannot render a chart.
  "sales-portal/public/dashboard.css": 4 * 1024,
  // The command palette's stylesheet, split out of kit.css when that file had 97
  // bytes left and .notice/.tag still needed a home in it. Fetched by palette.js
  // from its own script URL on first ⌘K, so it appears in no index.html and the
  // per-portal walk cannot see it. Charged to nobody on first load — and the HR
  // portal, which has no palette, now stops paying for one entirely.
  "shared/ui/palette.css": 4 * 1024,
  // R03's dialogs — toast, modal, and the alert/confirm/prompt on top of them.
  // Split out of kit.js and kit.css because every one of their fifteen call
  // sites is inside an event handler, so first paint never needs either file.
  // kit.js fetches both on the first pointerdown or keydown.
  "shared/ui/dialog.js": 12 * 1024,
  "shared/ui/dialog.css": 6 * 1024,
  // G11 — the grower portal's admin-only Team screen, fetched when that tab is
  // first opened. `nav-team` is hidden for every role below admin, so most
  // sessions never render it; carrying it in app.js was what put the portal
  // over its first-load budget when the scan queue gained its filters.
  "portal/public/team.js": 8 * 1024,
  // G16 — the notification panel. The unread badge is on every page load; the
  // list is not, and most sessions never open it.
  "portal/public/alerts.js": 6 * 1024,
  // G15 — the CSV importer, opened from the growers list a few times a season.
  // It carries an RFC 4180 parser and the review table, which every other
  // session would otherwise download to never use.
  "portal/public/import.js": 10 * 1024,
  // G16 — Ops and Fleet learning, the portal's two specialist screens, fetched
  // when either is first opened. Neither is the landing view and advisory staff
  // working the scan queue open neither in a normal day.
  "portal/public/ops.js": 12 * 1024,
  // The Analytics screen — parameter averages, the geotagged scatter, the scan
  // time series — on the same argument that split ops.js: a reporting screen,
  // not the daily queue. Overview is the landing view and already fetches
  // /api/v1/analytics for its KPI row, so only the chart renderers moved.
  "portal/public/analytics.js": 6 * 1024,
  // G05 — one device in depth, fetched when a fleet row is opened. The fleet
  // LIST stays in app.js on purpose: it is a daily screen, and splitting it to
  // move bytes off the first-load number would game this gate while the user
  // still paid for them. A single unit is a drill-down many sessions never open.
  "portal/public/device.js": 8 * 1024,
  // ENTOVE trap screen (list, install form, one trap). Lazy for the same reason
  // as team.js: the nav entry exists only with ENTOVE_ENABLED, and the people
  // who use it (technicians, HQ) are a small share of portal sessions.
  "portal/public/traps.js": 16 * 1024,
  // ENTOVE slice 2 — the trap screen's device card (health, GPS, photos), fetched
  // when a trap is opened; kept out of traps.js so the list stays small.
  "portal/public/trap-health.js": 8 * 1024,
  // I30 — the sales portal's document theming screen: logo, signature, footer
  // notes and the specimen link. Reachable only by `staff:manage`, and opened
  // when somebody sets the company up and then approximately never. app.js had
  // 4,867 bytes of raw-JS budget and 1,465 brotli of first-load headroom when
  // this was split out, and the screen does not fit in either. It carries no
  // stylesheet: its four presentation rules are set on the elements themselves
  // rather than putting an admin-only screen's CSS on every role's first load.
  //
  // 12 kB — today 11,268 (3,618 brotli). The number was first guessed at 10 kB
  // before the screen existed. The file was trimmed to fit it — repeated
  // element shapes named, prose tightened, 9.3% off — and then GREW again, by
  // ~850 bytes, for a real defect: the specimen preview was an <a href>, and
  // this portal authenticates with a header rather than a cookie, so that link
  // opened a tab carrying no token and got a 401. Fetch-plus-blob is the fix
  // and it is not optional. Level with ops.js at 12 kB; the dashboard has 16.
  "sales-portal/public/theme.js": 12 * 1024,
  // J20 — the HR leave calendar: a month grid, the holiday list and the
  // working-week editor. Opened when somebody is planning or approving leave,
  // which is not every session, so it passes the split test above. It fetches
  // its own stylesheet from currentScript.src the way shared/ui/palette.js
  // does, so neither file appears in an index.html and both are watched here.
  "hr-portal/public/calendar.js": 10 * 1024,
  "hr-portal/public/calendar.css": 4 * 1024,
  // J23 — the letter wording editor: eleven templates' slots, the version
  // history and the specimen preview. Opened when somebody rewords a letter,
  // which is rarer than never. It carries no stylesheet of its own; it is
  // built from the shared kit's cards, fields and details.
  "hr-portal/public/lettercopy.js": 8 * 1024,
  // J22 — the batch issue screen: pick a letter, fill the shared parameters,
  // choose the people. Opened a few times a year when a policy goes round, so
  // the employee picker lives here rather than as multi-select on the People
  // screen, which is opened constantly and pays nothing for this.
  "hr-portal/public/batch.js": 8 * 1024,
  // J25 — the notices register, opened when a signed notice is recorded or a
  // copy is checked. A few times a year, so it is nobody's first load.
  "hr-portal/public/notices.js": 10 * 1024,
  // I32 — the dispatch queue. Watched here rather than counted in the sales
  // portal's first load because it is fetched right after sign-in and only for
  // roles holding dispatch:write. It is NOT lazy in the usual sense: the moment
  // it is needed is the moment the warehouse has no signal to fetch it with, so
  // it is pulled while a connection certainly exists.
  "sales-portal/public/offline.js": 8 * 1024,
  // Split out of hr-portal/public/app.js so the daily path stops carrying them.
  // The letter issue form is the largest non-daily screen in the portal —
  // eleven kinds' worth of field building, opened when somebody joins, leaves
  // or asks for proof of employment. The accounts screen is admin-only, the
  // same profile that justified portal/public/team.js.
  "hr-portal/public/issue.js": 12 * 1024,
  // Letterhead settings and the HR email card, split out of issue.js so only
  // account:manage / mail:send download them.
  "hr-portal/public/orgsettings.js": 8 * 1024,
  // J08 — one employee's edit form and document vault. hr_admin only, opened
  // from a person's page.
  "hr-portal/public/employee.js": 12 * 1024,
  // HR's daily attendance register and month summary. hr_admin only.
  "hr-portal/public/register.js": 8 * 1024,
  "hr-portal/public/accounts.js": 6 * 1024,
  // J09 — the recruitment screen: the applicant pipeline, the form builder
  // behind it, and the hire panel that turns an application into an employee
  // record. The largest lazy screen in any portal, and the one with the
  // clearest case for being lazy: a role is open a few weeks a year, and the
  // builder is most of the weight. It is never fetched until somebody opens
  // the Recruitment tab, so the daily path pays nothing for it.
  //
  // Raised 28 -> 34 kB when the hire panel landed. 8.1 kB brotli on a screen
  // that is not on anyone's daily path, in exchange for never re-typing a
  // candidate's name onto a letter. Worth it — but the number exists so that
  // trade is made deliberately rather than discovered later.
  "hr-portal/public/careers.js": 34 * 1024,
};

const PORTALS = [
  { name: "portal", label: "grower/advisory" },
  { name: "hr-portal", label: "HR" },
  { name: "sales-portal", label: "sales & commerce" },
];

const brotli = (buf) =>
  zlib.brotliCompressSync(buf, {
    params: {
      [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
      [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length,
    },
  }).length;

const kb = (n) => `${(n / 1024).toFixed(1)} kB`;

let failures = 0;
const problems = [];
const fail = (msg) => { failures++; problems.push(msg); };

/**
 * The stylesheets and scripts a shell page loads, in document order.
 * Deliberately ignores anything with an explicit `defer`/`async` for the
 * blocking count, but still charges its bytes — deferring a script does not make
 * it free, it only stops it blocking paint.
 */
function referencedAssets(html) {
  const out = [];
  for (const m of html.matchAll(/<link\b([^>]*)>/gi)) {
    const attrs = m[1];
    if (!/rel\s*=\s*["']?stylesheet/i.test(attrs)) continue;
    const href = attrs.match(/href\s*=\s*["']([^"']+)["']/i);
    if (!href) continue;
    // R11 — a stylesheet with a media query that cannot match the current output
    // does not block rendering and is not on the first-load critical path. The
    // print stylesheet is fetched at low priority, or not at all. Charging it to
    // the wire budget would be measuring a cost nobody pays, and would push a
    // portal toward deleting a legitimate asset to stay under a number.
    const media = (attrs.match(/media\s*=\s*["']([^"']+)["']/i) || [, "all"])[1].trim().toLowerCase();
    const screenless = media === "print";
    out.push({ url: href[1], kind: "css", blocking: !screenless, critical: !screenless, media });
  }
  for (const m of html.matchAll(/<script\b([^>]*)>/gi)) {
    const attrs = m[1];
    const src = attrs.match(/src\s*=\s*["']([^"']+)["']/i);
    if (!src) continue; // inline script — its bytes are already in index.html
    const deferred = /\sdefer\b/i.test(attrs) || /\sasync\b/i.test(attrs);
    out.push({ url: src[1], kind: "js", blocking: !deferred, critical: true, media: "all" });
  }
  return out;
}

/** Map a URL as written in the HTML onto a file on disk. */
function resolveAsset(url, portalDir) {
  if (/^(https?:)?\/\//i.test(url)) return { external: true };
  const clean = url.split("?")[0].split("#")[0];
  if (clean.startsWith("/shared/")) return { file: path.join(SHARED_UI, clean.slice("/shared/".length)) };
  return { file: path.join(portalDir, "public", clean.replace(/^\//, "")) };
}

console.log("\nPortal performance budget (R12)");
console.log("─".repeat(78));

for (const { name, label } of PORTALS) {
  const portalDir = path.join(ROOT, name);
  const shell = path.join(portalDir, "public", "index.html");
  if (!fs.existsSync(shell)) {
    fail(`${name}: public/index.html not found`);
    continue;
  }

  const shellBuf = fs.readFileSync(shell);
  const html = shellBuf.toString("utf8");

  let wire = brotli(shellBuf);
  let raw = shellBuf.length;
  let rawJs = 0;
  let blocking = 0;
  let offPath = 0; // media-gated assets: real bytes, but not first-load ones
  const rows = [[`index.html`, shellBuf.length, brotli(shellBuf), ""]];

  for (const asset of referencedAssets(html)) {
    const r = resolveAsset(asset.url, portalDir);
    // A portal under `script-src 'self'` must not be reaching off-origin at all;
    // if that ever appears, it is a CSP problem before it is a budget problem.
    if (r.external) {
      fail(`${name}: ${asset.url} is off-origin — the portals run under script-src 'self'`);
      continue;
    }
    if (!fs.existsSync(r.file)) {
      fail(`${name}: index.html references ${asset.url}, which does not exist`);
      continue;
    }
    const buf = fs.readFileSync(r.file);
    const b = brotli(buf);
    if (asset.critical) {
      wire += b;
      raw += buf.length;
      if (asset.kind === "js") rawJs += buf.length;
    } else {
      offPath += b;
    }
    if (asset.blocking) blocking++;
    rows.push([asset.url, buf.length, b, asset.critical ? "" : `(${asset.media})`]);
  }

  const overWire = wire > BUDGETS.wire;
  const overRawJs = rawJs > BUDGETS.rawJs;
  const overReq = blocking > BUDGETS.blockingRequests;

  console.log(`\n  ${name}  (${label})`);
  for (const [url, r, b, tag] of rows) {
    console.log(`      ${url.padEnd(22)} ${String(r).padStart(7)} raw   ${String(b).padStart(6)} br ${tag}`);
  }
  console.log(`      ${"".padEnd(22)} ${"───────".padStart(7)}       ${"──────".padStart(6)}`);
  console.log(
    `      ${"first load".padEnd(22)} ${String(raw).padStart(7)} raw   ${String(wire).padStart(6)} br` +
    `   ${overWire ? "OVER" : "ok"} (budget ${kb(BUDGETS.wire)})`,
  );
  console.log(
    `      ${"JavaScript, raw".padEnd(22)} ${String(rawJs).padStart(7)}` +
    `             ${overRawJs ? "OVER" : "ok"} (budget ${kb(BUDGETS.rawJs)})`,
  );
  console.log(
    `      ${"blocking requests".padEnd(22)} ${String(blocking).padStart(7)}` +
    `             ${overReq ? "OVER" : "ok"} (budget ${BUDGETS.blockingRequests})`,
  );

  if (offPath) {
    const over = offPath > BUDGETS.offPath;
    console.log(
      `      ${"media-gated (print)".padEnd(22)} ${"".padStart(7)}       ${String(offPath).padStart(6)} br` +
      `   ${over ? "OVER" : "ok"} (budget ${kb(BUDGETS.offPath)})`,
    );
    if (over) fail(`${name}: ${kb(offPath)} of media-gated CSS, over the ${kb(BUDGETS.offPath)} budget`);
  }

  if (overWire) fail(`${name}: first load ${kb(wire)} brotli, over the ${kb(BUDGETS.wire)} budget by ${kb(wire - BUDGETS.wire)}`);
  if (overRawJs) fail(`${name}: ${kb(rawJs)} of raw JavaScript, over the ${kb(BUDGETS.rawJs)} budget by ${kb(rawJs - BUDGETS.rawJs)}`);
  if (overReq) fail(`${name}: ${blocking} blocking requests before first paint, budget is ${BUDGETS.blockingRequests}`);
}

// ---------------------------------------------------------------------------
// The shared kit, charged once. This is the number that grew 43% unwatched.
// ---------------------------------------------------------------------------
console.log(`\n  shared/ui  (paid by all three portals)`);
for (const [file, budget] of Object.entries(SHARED_BUDGETS)) {
  const p = path.join(SHARED_UI, file);
  if (!fs.existsSync(p)) { fail(`shared/ui/${file} is missing`); continue; }
  const buf = fs.readFileSync(p);
  const over = buf.length > budget;
  console.log(
    `      ${file.padEnd(22)} ${String(buf.length).padStart(7)} raw   ${String(brotli(buf)).padStart(6)} br` +
    `   ${over ? "OVER" : "ok"} (budget ${kb(budget)})`,
  );
  if (over) fail(`shared/ui/${file}: ${kb(buf.length)} raw, over the ${kb(budget)} budget by ${kb(buf.length - budget)}`);
}

// ---------------------------------------------------------------------------
// Portal-local files fetched on demand. Same reasoning as palette.js above: they
// are in no index.html, so the per-portal walk cannot see them, and an asset
// nothing measures is an asset that grows.
// ---------------------------------------------------------------------------
console.log(`\n  on demand  (not in any index.html, so watched by name)`);
for (const [rel, budget] of Object.entries(LAZY_BUDGETS)) {
  const p = path.join(ROOT, rel);
  if (!fs.existsSync(p)) { fail(`${rel} is missing`); continue; }
  const buf = fs.readFileSync(p);
  const over = buf.length > budget;
  console.log(
    `      ${rel.replace("/public/", " ").padEnd(22)} ${String(buf.length).padStart(7)} raw   ${String(brotli(buf)).padStart(6)} br` +
    `   ${over ? "OVER" : "ok"} (budget ${kb(budget)})`,
  );
  if (over) fail(`${rel}: ${kb(buf.length)} raw, over the ${kb(budget)} budget by ${kb(buf.length - budget)}`);
}

console.log(`\n${"─".repeat(78)}`);
if (failures) {
  problems.forEach((p) => console.log(`  FAIL  ${p}`));
  console.log(
    `\n${failures} budget failure(s).\n\n` +
    "If the bytes are worth it, raise the number in scripts/ops/check-portal-budget.js\n" +
    "and say in the commit message what they bought. If they are not, the fix is\n" +
    "smaller code — the portals are the tool staff use all day on whatever phone\n" +
    "they own.",
  );
  process.exit(1);
}
console.log("All three portals are within their performance budget.");
