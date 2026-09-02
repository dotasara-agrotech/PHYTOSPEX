# Experience Roadmap — interface, usability and feature depth

Forward-looking plan for the four human-facing properties: the **grower/advisory portal**
(Track G), the **sales & commerce portal** (Track I), the **HR portal** (Track J) and the
**public website** (Track K), plus a new cross-cutting **Track R — Experience & Interface**.

Companion docs:
[MASTER_PROGRAM.md](MASTER_PROGRAM.md) (the 260-phase registry — phase IDs are allocated
there) ·
[PLATFORM_ROADMAP.md](PLATFORM_ROADMAP.md) (properties and subdomains) ·
[SECURITY_ARCHITECTURE.md](SECURITY_ARCHITECTURE.md) (read before touching any portal).

Same conventions as the master program: **E** = effort (S days · M 1–2 weeks · L 3–6 weeks ·
XL 2 months+), **St** = status, **★** = do not defer. IDs are stable — never renumber.
A dropped phase is marked **⊘** and keeps its row: the ID stays spent, and the reason it was
dropped is more useful to whoever asks again than a deleted line.

---

## The one hard constraint

> **The login procedure does not change.** Password → mandatory TOTP → session, the forced
> first-login password change (`B01`), recovery codes (`B03`), step-up re-auth on destructive
> money and identity operations (`B06`), and the idle/absolute session timeouts (`B08`) all
> stay exactly as they are. No phase in this document alters the authentication state
> machine, the session model, or the shape of any auth route.

Two consequences worth stating plainly, because they are the obvious things somebody would
otherwise propose:

- **`B04` central identity / SSO on `id.dotasaraagrotech.in` is out of scope here.** It is
  the right long-term move and it is already in the master program, but it *is* a change to
  how people log in. It does not belong in a UX workstream.
- **"Remember this device", social login, magic links and passkeys are all excluded** for
  the same reason, however much they would smooth the daily sign-in.

Everything below is presentation, navigation, information design and features that sit
*behind* the existing gate.

---

## What this roadmap is responding to

Findings from reading the three portal front-ends and the website. These are the specific
defects the work below is sized against, not general principles.

| # | Finding | Evidence |
|---|---|---|
| 1 | **The palette exists in four copies and has already drifted.** | Grower declares `--sage-dark: #556047`; HR and sales declare `#637154`. Grower calls the divider `--hair`, the others `--hairline`. Grower calls muted text `--muted`, the others `--ink-muted`. Grower has `--low` and `--info`; nobody else does. |
| 2 | **Tables silently hide data.** | `sales-portal/public/app.js` renders `serials.slice(0, 200)`. A store with 250 units shows 200 and says nothing. Attendance and receivables truncate to 10 the same way. |
| 3 | **Browser dialogs are used for real decisions.** | Five call sites across the three portals. One of them collects the *reason for revoking an issued document* through `prompt()` — an audited action captured in an unstyled, unlabelled, uncancellable-by-Esc box. |
| 4 | **No deep links.** | Tab state lives in a JS variable. Nobody can bookmark the audit trail, share a link to an invoice, or use the back button. |
| 5 | **One media query per portal, no dark mode, no reduced-motion.** | Staff use these on laptops and phones in the field. The HR "Issue a document" two-column grid collapses badly below ~900px. |
| 6 | **A failed request destroys the screen.** | `open(tab)` replaces the whole panel with a red box on any throw. The user loses their place and their form input, and there is no retry. |
| 7 | **The website has quality gates the portals do not.** | CI enforces 0 JS, a 12 kB gzipped home page, canonical + hreflang on every page and valid JSON-LD. No portal has a performance, accessibility or visual-regression gate. |
| 8 | **Documented contrast discipline stops at the website.** | `website/src/styles/tokens.css` records measured ratios (`5.05 / 4.53`) next to its link colours. The portal stylesheets carry no such reasoning. |

---

## Track R — Experience & Interface

Cross-cutting. This track is what makes the four properties feel like one company's work
rather than four separate projects, and it is a prerequisite for most of the per-portal
phases further down.

| ID | Phase | Delivers | Dep | E | St |
|---|---|---|---|---|---|
| **R01** ★ | Shared design tokens | One `shared/ui/tokens.css` consumed by all three portals and the website; the four drifted copies deleted; a CI check that fails a PR declaring a portal-local palette | — | S | ✅ |
| **R02** ★ | Shared component kit | `table` · `card` · `field` · `tag` · `notice` · `modal` · `toast` · `emptyState` · `skeleton`, as plain functions. Zero dependencies, no build step, CSP-safe under `script-src 'self'` — the same constraints the portals already work under | R01 | M | ✅ |
| **R03** ★ | Retire `alert` / `prompt` / `confirm` | An accessible modal (focus trap, `Esc`, `aria-modal`, labelled) and a toast queue. Destructive actions get a typed confirmation, not an OK button | R02 | S | ✅ |
| **R04** ★ | Data table primitive | Server-side `?limit=&cursor=` pagination contract, plus sticky headers, column sort, text filter, and an explicit **"showing 200 of 247"**. Kills finding #2 outright | R02 | M | ✅ |
| **R05** ★ | Accessibility baseline (WCAG 2.2 AA) | Roving tabindex on tab strips, focus moved to the panel on change, visible focus rings, every input labelled, `aria-live` on async results, contrast audit with ratios recorded in the token file. Gated by `pa11y`/`axe` in CI | R02 | M | ✅ |
| **R06** | Responsive layout + density | A card-stack breakpoint for every data table; a comfortable/compact toggle for inventory and audit screens | R02 | M | ✅ |
| **R07** | Dark mode & reduced motion | `prefers-color-scheme` and `prefers-reduced-motion` honoured. The tokens are already structured for it | R01 | S | ✅ |
| **R08** | Loading, empty and error states | Skeletons instead of "Loading…", per-card error surfaces with retry, and form state preserved across a failed submit. Kills finding #6 | R02 | M | ✅ |
| **R09** | Deep links & history | Hash routing (`#/invoices/INV-2026-27-0001`), restored scroll position, working back button. Kills finding #4 | R02 | M | ✅ |
| **R10** | ~~Portal UI in Hindi~~ | **Dropped.** The staff portals stay English-only — the people who use them work in English, and a second locale is upkeep on every screen for a reader who does not exist. The public website keeps its EN/HI | G08 | M | ⊘ |
| **R11** | Print stylesheets | Audit trail, receivables, org chart and leave calendar print legibly. Distinct from the PDF generators — this is the browser path | R01 | S | ✅ |
| **R12** | Portal performance budget | The bundle-size and render discipline the website already has in CI, applied to the portals | R02 | S | ✅ |
| **R13** | Visual regression harness | Screenshot the key screen of each portal in CI and diff on every PR, so a token change cannot quietly break a layout | R01, C03 | M | ✅ |

---

## Track G — Grower / Advisory portal

The daily-use tool for advisory staff. Its eight views (`overview`, `scans`, `growers`,
`devices`, `analytics`, `fleetlearning`, `ops`, `team`) are feature-complete in outline and
thin in workflow: a scan list with a back button is a viewer, not a workspace.

| ID | Phase | Delivers | Dep | E | St |
|---|---|---|---|---|---|
| **G10** ★ | Scan review workspace | The actual daily job: a triage queue, split view of spectrum and recommendation, keyboard shortcuts (`j`/`k` to move, `a`/`r` to accept or flag), and bulk action on a selection. This is the single highest-leverage screen in the portal | R02, R04 | L | ✅ |
| **G11** | Saved views & filters | Crop, date range, org, device and status filters that persist per user and survive a reload | R09 | M | ✅ |
| **G12** | Map view | Scans and devices plotted geographically. **The premise as written is out of date:** Analytics has plotted geotagged scans as an SVG scatter since G01 (`geoSvg`), and G05 now attributes each device to the training grid cell it mostly works in, so "where is this happening" has a partial answer. What is still missing is a real basemap — the scatter has no coastline, road or district behind it, so a cluster is legible only to somebody who already knows the region | G05 🟡 | M | ⬜ |
| **G13** | Device health timeline | Per-serial history in one view: calibration, firmware, faults, scan volume. Links across to the sales portal's serial record (`I05`). **Half of this landed with G05** — `#/devices/:serial` is the per-serial screen, with scan volume, cadence, score history and regional comparison. **The health half is not blocked on G05 and never was.** Calibration, firmware and faults are reported by the device over its LOCAL API to the phone and no portal endpoint accepts them, so there is nothing to draw a timeline from. The real dependency is telemetry ingest — a scan-time payload plus a route — not a dashboard | telemetry ingest (not G05) | M | ⬜ |
| **G14** | Advisory diff & provenance | The advice a scan carries, re-validated against the corpus as it stands TODAY, with the citation that drives each verdict named. The diff is deliberately NOT old-advice-vs-new-advice: nothing regenerates advice server-side, and inventing a second opinion to compare against would fabricate the very thing this is meant to check. It answers the real question instead — we told this farmer 9,000 kg/acre of lime in March; under the corpus as it now stands that is above the safe maximum, and `ICAR_ACID` is the source that says so. What it CANNOT know is stated rather than glossed: scans do not record which corpus version was in force at issue, so a difference means "does not match today", not "changed since issue", and `corpusMoved` reports null rather than guessing `false`. Where a scan does carry a version it is compared. Built entirely in `portal/advisory.js` and `portal/public/app.js` — no change to `server.js` or `db.js`, both of which are mid-flight on F21 | H01 | M | ✅ |
| **G15** | Bulk grower import + dedupe | CSV in, with a merge/dedupe review step before anything is written | R04 | M | ✅ |
| **G16** | Notification centre | Device offline, calibration due, failed scan batch, anomaly — in-app first, email later | R02 | M | ✅ |
| **G17** | Export on every table | CSV/XLSX from any list view, honouring the active filter | R04 | S | ✅ |
| **G18** | Command palette | `⌘K` to jump straight to a grower, serial, scan or org by ID. The fastest possible navigation for people who already know what they want | R09 | S | ✅ |

---

## Track I — Sales & Commerce portal

The revenue surface. The data model underneath is strong; the interface exposes it as flat
tables and one irreversible form.

| ID | Phase | Delivers | Dep | E | St |
|---|---|---|---|---|---|
| **I24** ★ | Invoice builder rebuild | Line editor with a **running tax preview** (CGST/SGST vs IGST resolved live from place of supply), product search, draft autosave, duplicate-invoice guard, and a full confirm step. Issuing is irreversible by design — the UI should act like it | R02, R03 | L | ✅ |
| **I25** ★ | Customer 360 | One page per customer: contact, invoices, payments, balance, serials owned, warranty status, statement. Today these are five separate lookups | R09 | M | ✅ |
| **I26** | Dashboard rebuild | Aged receivables chart, monthly revenue trend, top customers, stock cover, next invoice number — replacing three KPI tiles and a ten-row table | R04 | M | ✅ |
| **I27** | Serial timeline | `in_stock → allocated → dispatched → delivered → warranty` as a visual history per unit, with the documents issued at each step | R02 | M | ✅ |
| **I28** | Global search | One box: serial, invoice number, GSTIN, customer name, phone | R09 | M | ✅ |
| **I29** | Bulk actions | Multi-select invoices → print, dispatch, or record payment. The warehouse ships in batches; the UI makes them work one at a time | R04 | M | ✅ |
| **I30** | Document theming | Logo on the letterhead, signature above the rule, a footer note per document kind, and bank details printed at last. Bank details were not added here: `company.bank` has been accepted and stored by `PUT /api/v1/company` since I01 and read by nothing, so this is where it reaches paper — on the invoice and the statement, and deliberately not on documents that ask for no money. Rated S, and it was not: the PDF engine had no image support at all, so this built PNG/JPEG decoding and image XObjects with soft masks from scratch (zlib is Node core, so the one-dependency rule holds). "Previewed live" is two halves, because `X-Frame-Options: DENY` and `frame-ancestors 'none'` forbid framing a PDF and neither is worth weakening for a settings screen: the picked image is drawn at its true printed size, and the real output is a stamped specimen from the same renderer that issues invoices | I23 | M | ✅ |
| **I31** | Send documents to the customer | Email/WhatsApp delivery of invoice, receipt and statement, with a delivery log. Currently every document is downloaded and forwarded by hand | I23, K13 | M | ⬜ |
| **I32** | Connectivity-tolerant dispatch | A dispatch that cannot reach the server is queued under a client-minted key and retried under that SAME key until the server answers. That is the whole design: dispatch allocates a challan number from a gapless sequence, so a retry with a fresh key would burn a second number and move the stock twice — and the client cannot tell "request never arrived" from "reply never came back", so the server has to be the one that decides. `lib/idempotency.js` reserves the key BEFORE the handler runs, so two copies in flight together cannot both execute; a key reused for a *different* request is refused rather than answered with the first result, which on this screen would tell an operator a different consignment had shipped. **A queued dispatch is reported as queued, in those words** — stock has moved when the server says so and not before, so nothing is ticked optimistically. A refusal on the merits is kept and shown rather than dropped. **Not full offline**: reload with no connection and nothing loads, because there is no service worker and that is a bigger commitment than this phase; the gap is named in `public/offline.js` rather than papered over | I12 | L | ✅ |

---

## Track J — HR portal

Highest-sensitivity property, so every phase here inherits the PII boundary in
`hr-portal/lib/pii.js`: restricted fields stay refused until `J08` lands, and no UI
convenience is allowed to route around that.

| ID | Phase | Delivers | Dep | E | St |
|---|---|---|---|---|---|
| **J18** ★ | Employee profile page | A per-person view — profile, leave, attendance, assets, documents issued — replacing a flat table with no detail screen. Masking rules follow the existing RBAC scope exactly | R02, R09 | M | ✅ |
| **J19** | Org chart visualisation | `GET /api/v1/employees/org-chart` already returns the tree and the UI never draws it. Render it, make it navigable, print it (`R11`) | R02 | S | ✅ |
| **J20** | Leave calendar & holiday calendar | A month grid of team availability, the holiday calendar, a configurable working week, and leave costed in WORKING days. The defect was quiet and expensive: `dayCount` was a raw inclusive span, so Friday-to-Monday took four days off an entitlement and a week over a national holiday took the holiday too — and `routes/leave.js` had advertised a "holiday calendar" in its header since J04 without one existing. Half-days are supported, and only on days that are actually worked. Public holidays cost nobody a day; restricted ones are shown when planning but still charged, because they are a menu each employee chooses from rather than an office closure. History is NOT re-priced — every request keeps the cost it was granted at, and records now carry `daysRule` and a frozen `excluded`, so editing the calendar never re-bills leave already taken. First real use of the `leave:config` permission, which had sat in the matrix unused since J04 | J04 | M | ✅ |
| **J21** | Manager dashboard | Pending approvals, team attendance, upcoming absence, open onboarding items — the manager's landing page, which does not exist | R02 | M | ✅ |
| **J22** | Batch document issue | One letter to many employees, one register entry each. Neither kind the row named existed, so `policy_acknowledgement` and `induction` were built — what each letter REQUIRES of the reader is locked in the template, how it is introduced is J23 copy. Only kinds marked `batch: true` may be sent to a list: the test is whether the parameters are the same for everybody, so an offer letter is refused at any price and `money` kinds are refused again as a second line. **The batch is rendered twice on purpose.** A document number is printed on the document, so allocate-then-render means a template that throws on the thirty-first person has already burned thirty-one numbers and left a gap in a compliance register — so a dry run proves the whole batch can be produced before a single number is taken. One bad name in the list issues nothing at all. **The result is a ZIP, not a merged PDF**, because the register hashes what was actually sent: extract one letter years later and its SHA-256 still verifies. `shared/zip.js` is a store-only writer, no dependencies, checked against the real `unzip` | J17, R04 | M | ✅ |
| **J23** | Letter template editor | HR edits letter wording from the portal, versioned and audited. The lock is structural rather than a flag: 24 paragraphs of covering prose became named slots in `lib/letterCopy.js`, and everything that creates or disclaims an obligation stayed a literal in `lib/letters.js` — the standing terms, the internship and PPO conditions, what changes on confirmation, and every callout. There is no request shape that reaches them. Editing is text, never code: `{{placeholders}}` only, checked at save against what that slot actually offers, and text the base-14 fonts cannot print is REFUSED rather than silently vanishing from a legal document. Saving appends a version and nothing is ever updated in place or deleted, because every issued document now records the `copyVersion` it was rendered from — without which no letter produced years later could be explained by the wording that was live when it went out. Reverting is a forward save of the old text. Proven by rendering all 11 kinds twice, sparse and fully populated, byte-identical to pre-J23 | J17 | L | ✅ |
| **J24** | Onboarding checklist UX | Owners, due dates, progress and a nudge list on the joiner/leaver workflow. The defect was quiet: `owner` existed on every item and could only be written at the moment the item was TICKED — which records who *did* it, something `doneBy` already covered — so there was no way to assign anything to anybody in advance, while the file's own header described the items as "owner-assigned". Assignment is now its own route, and an owner is an employee on file rather than a typed name, because a typed one cannot be nudged, cannot be listed on its own screen, and goes stale the moment somebody leaves. Items open with dates counted from the joining date or the last working day — a signed offer is due BEFORE somebody arrives, so day one says so rather than the end of the week — and access-revocation items are all due the day they leave. Progress, lateness and the nudge list are computed, never stored | J02 | M | ✅ |

> Employee self-service is **`J13`** in the master program and is deliberately not restated
> here — it is gated on payroll (`J05`/`J06`), not on interface work.

---

## Track K — Public website

The only property a customer sees before they buy. It already carries real CI gates —
0 JS shipped, 12 kB gzipped home page, canonical + hreflang everywhere, valid JSON-LD — and
**those budgets are a constraint on this track, not a suggestion.**

| ID | Phase | Delivers | Dep | E | St |
|---|---|---|---|---|---|
| **K17** ★ | Product page depth | Full spec tables, side-by-side comparison, and a downloadable spec-sheet PDF generated from the same catalogue record the page renders from — reusing `shared/pdf`, so the sheet cannot drift from the page | K04 | M | ✅ |
| **K18** | Scroll-driven "how it works" | The spectrum explainer as a CSS-only scroll narrative, and the 0-JS budget never came under pressure: the narrative is `position: sticky`, which every browser the site supports has had for years. The reflectance curve pins beside the four steps and stays in view exactly while the prose explains what is being done to it. The scroll-driven fade is decoration, behind `@supports (animation-timeline: view())`, and the part that matters is that a step's RESTING state is fully visible — reveal-on-scroll written the usual way starts at `opacity: 0` and needs the animation to undo it, which in a browser without support is a page of invisible text. That safety net earned itself during the build: the minifier folded the timeline into the `animation` shorthand, a transformation that could have invalidated the declaration, and the page would still have read correctly. Reduced motion is guarded EXPLICITLY, because `base.css` disables motion site-wide by zeroing `animation-duration` and a scroll-driven animation takes its progress from scroll position, not time — the global guard does nothing to it. Zero new copy: the figure reuses `product.phytospex.body1`, already written in both locales, so no machine-written Hindi reached a public page | K02, R07 | M | ✅ |
| **K19** | ~~Regional locales~~ | **Dropped** with `R10`. Punjabi, Marathi and Telugu on the EN/HI scaffolding is real reach, but every locale is a permanent translation obligation on a site whose copy still changes weekly, and nothing measured says a buyer bounced for want of one. Reopen it when a region asks | K03 | M | ⊘ |
| **K20** | Public warranty & serial lookup | A published card per unit, reached by the QR and address printed on its warranty certificate — reading the same row as the certificate. **Not** a serial box on the website: the register is T3 and the site is a static T0 with no data path, and §2's origin rule forbids bridging them | I12 | S | ✅ |
| **K21** | Case studies & field results | Real measured outcomes with named institutions. The strongest available trust signal for FPO and government buyers | K10 | M | ⬜ |
| **K22** | Accessibility gate | Extend the existing CI budget philosophy to `pa11y` on every built page, so accessibility regressions fail a PR like a payload regression already does | K09, R05 | S | ✅ |
| **K23** | Dealer one-pager | A printable, offline-usable product sheet a field rep can hand over — print stylesheet plus the `K17` PDF | K17, R11 | S | ✅ |

---

## Suggested sequence

**Wave 1 — foundation (about 3 weeks).** `R01` → `R02` → `R03` → `R04`.
Nothing else in this document is cheap until these exist, and `R04` alone removes the
silently-truncated tables that are currently the most likely source of a real operational
mistake.

**Wave 2 — the daily jobs (about 5 weeks, parallel).**
`G10` (scan workspace) · `I24` (invoice builder) · `J18` (employee profile).
One flagship screen per portal, each the thing its users touch most. Run them in parallel —
they share the Wave 1 kit and touch different services.

**Wave 3 — quality gates (about 2 weeks).** `R05` → `R08` → `R09`, then `K22`.
Accessibility, error handling and deep links, plus the gate that stops them regressing.

**Wave 4 — depth and reach.** `I25` · `I26` · `J19`–`J21` · `G11`–`G13` · `K17` · `K19`.

**Wave 5 — polish and the long tail.** `R06` · `R07` · `R10`–`R13` · everything remaining.

---

## Standing rules for this track

1. **The login flow is untouched.** Stated at the top; repeated here because it is the one
   constraint that invalidates a phase rather than merely delaying it.
2. **No build step, no framework, no CDN.** The portals are vanilla JS under
   `script-src 'self'`. That is a security property, not an aesthetic one, and the component
   kit must live within it.
3. **The UI hides what a role cannot do; the server refuses it.** Every screen added here
   re-checks nothing and assumes nothing — RBAC stays server-enforced, exactly as now.
4. **Honest empty and blocked states.** The portals already report blocked capabilities by
   name with the phase that blocks them. New screens keep that: a missing feature says why,
   and never looks like an absent menu item.
5. **A gate, once earned, is permanent.** The website's payload budget and the data
   classification check are not negotiable against a nicer interface.
