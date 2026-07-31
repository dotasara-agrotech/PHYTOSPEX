# PHYTOSPEX — Commercialization Roadmap

Phased plan for turning PHYTOSPEX into a shippable commercial product across the
four chosen tracks: **Firmware/device · App/UX · AI/advisory · Backend/portal**.
This is the *productization* track — distinct from the build phases 0–7 in
[ROADMAP.md](ROADMAP.md). Work top-to-bottom; phases A–D are shippable slices.

> **Background dependency (not in these four tracks, but gates everything):**
> today's soil values come from first-order transfer functions in
> `BaselineSoilAnalyzer`, **not** a lab-calibrated model. Advisory quality is
> capped by measurement trust, so a calibration/validation study should run in
> parallel. It's out of scope for this doc but referenced where advice depends on it.

**Legend** — status: ✓ have · ~ drafted · ⬜ new ·  priority: ☆ high-impact ·
effort: **S**(days) **M**(1–2 wk) **L**(3 wk+) ·  verifiability: `[here]` buildable
+ verifiable in the Node/app-logic env now · `[HW]` needs a real board to verify.

---

## How the phases fit together

| Phase | Theme | Gate it unlocks | Runs in parallel with |
|------|-------|-----------------|-----------------------|
| **Sprint 0** | Finish the drafted spine | A deployable backend | — |
| **A** | Secure, deployable pilot | A safe small-scale pilot | B |
| **B** | Field usability (app depth) | Real farmer adoption | A |
| **C** | Device fleet-readiness `[HW]` | Distributing beyond a hand-managed pilot | D |
| **D** | Advisory intelligence + scale | A defensible, integrated product | C |

**Critical path:** Sprint 0 → A → (B ∥ C) → D. B is app-only and can start the
moment A's security spine lands. C is hardware-gated. **OTA (Phase C) is the hard
gate before you distribute units you can't physically recall.**

### Item → phase map

| Item | Track | Phase | Effort | Verify |
|------|-------|-------|--------|--------|
| Fleet-learning loop + regional baselines ~ | Backend | **S0** | M | `[here]` |
| Staff auth + HTTPS + multi-tenant ~ | Backend | **S0/A** | M | `[here]` |
| Grower/coop dashboards (basics ✓) | Backend | **A** | S | `[here]` |
| Dose guardrails (safe-range validation) ☆ | AI | **A** | S | `[here]` |
| Per-device AP password (drop shared `phytospex`) ☆ | FW+App | **A** | M | `[HW]` |
| TLS app→portal | App+Backend | **A** | S | `[here]` |
| SMS + printable Soil-Health-Card report (PDF/CSV ✓) | App | **A** | M | part `[here]` |
| Privacy baseline (consent + retention, DPDP) | App+Backend | **A** | M | `[here]` |
| Observability (fleet health, usage, remote diag) | Backend | **A/B** | M | `[here]` |
| Full Hindi + regional languages (batch 1 ✅, ~) | App | **B** | L | part `[here]` |
| Voice-first workflow (TTS ✓) | App | **B** | M | Studio |
| Field/plot management (GPS boundaries, seasons) | App | **B** | M | Studio |
| Crop calendar & stage-aware advice ✅ | App+AI | **B** | M | `[here]` |
| Offline-first everything (maps, advice, queued sync ✓) | App | **B** | M | Studio |
| Onboarding + guided first scan + tutorials | App | **B** | S | Studio |
| Fertilizer calculator + local catalog (✅ v1) + ROI | App+AI | **B→D** | M | `[here]` |
| Signed OTA updates ☆ | FW | **C** | L | `[HW]` |
| BLE pairing/provisioning | FW+App | **C** | M | `[HW]` |
| Secure boot + flash encryption | FW | **C** | M | `[HW]` |
| Power management (deep sleep, battery targets) | FW | **C** | M | `[HW]` |
| On-device event/error logging | FW | **C** | S | `[HW]` |
| EOL manufacturing test mode (extends self-test ✓) | FW | **C** | M | `[HW]` |
| Ground advice in ICAR/SAU/SHC (RAG) ☆ | AI | **D** | L | `[here]` |
| Economic optimization (₹/yield) | AI | **D** | M | `[here]` |
| Outcome loop (yield feedback → learning) | AI+Backend | **D** | M | `[here]` |
| Crop disease/pest model + treatment catalog (✓ basic) | AI | **D** | M | part `[here]` |
| Public API + integrations (SHC/marketplaces/FPO/weather) | Backend | **D** | L | `[here]` |

---

## Sprint 0 — Finish the drafted spine  ·  ✅ DONE (verified)

Two backend pieces (`portal/fleet.js`, `portal/staff.js`, `portal/server.js`) were
drafted and are now **verified end-to-end** (Node + browser) — a deployable backend.

- ✅ **Fleet-learning loop** — regional/crop baseline training + `/api/v1/fleet/*`
  verified: model trains from synced scans, `baseline` falls back
  region+crop→region→crop→global with a k-anon floor, `retrain` works, and a
  POSTed grower scan folds into a region live (debounced retrain-on-ingest).
- ✅ **Staff auth** — `requireStaff`/`requireAdmin` verified: admin endpoints 401
  without token / 200 with; bad password 401; staff-role → 403 on admin-only
  routes; login overlay + Overview/Fleet-learning/Team views render; session
  persists via localStorage token. HTTPS path present in `server.js` (TLS_KEY/CERT).

**Follow-on:** ✅ **app ↔ `fleet/baseline` wiring done** — new `FleetBaselineRepository`
calls `GET /api/v1/fleet/baseline?lat&lon&crop` with the grower token; `ResultViewModel`
fetches it after loading a result; `ResultScreen` shows a **"Typical soil near you"**
reference card (mean · p10–p90 per parameter, clearly labelled as aggregate, not the
user's measurement). Guests/offline get nothing (best-effort). Grower-token contract
curl-verified (available/basis/samples/parameters shape); builds in Studio.

---

## Phase A — Secure, deployable pilot  ·  security spine + safety + reporting

**Goal:** a device+app+portal you can put in front of a *small controlled pilot*
(a few FPOs/KVKs) without a security or safety embarrassment.

**Backend**
- ✅ **HTTPS + org multi-tenant** — org (tenant) model with a Dotasara HQ
  **superadmin** over all orgs, org **admin/staff** scoped to their own org;
  growers+scans stamped with an org; every admin data view org-filtered (cross-org
  = 404); grower signup via `orgCode`; superadmin org filter + org management in
  the panel; fleet stays global (the data moat). HTTPS via `TLS_KEY/TLS_CERT` +
  HSTS/security headers + trust-proxy + redirect. **Verified here** (curl isolation
  + DOM UI + TLS smoke test). Idempotent tenancy migration backfills legacy stores.
- ✅ **Observability** — new **Ops** view + `GET /api/v1/ops`: system summary
  (uptime, counts, last-sync, TLS, training status), **fleet health** (devices
  classified active <24h / idle <7d / stale, from sync recency), **usage** (24h/7d
  + 14-day sparkline), and a **live activity feed** (scan.ingested · grower/staff/org
  events, capped ring-buffer). Org-scoped, no cross-org leak. **Verified here**
  (curl + DOM: a fresh scan flipped a device to *active* and appeared in the feed).
- Harden grower dashboards (aggregate views, exports — basics ✓). `[here]`
- ⏳ **Live cloud deployment (GCP)** — portal now deploying under the correct
  **PHYTOSPEX** Google Cloud project (region asia-south1), fronted by an external
  HTTPS load balancer `phytospex-admin-lb` (IP `34.120.137.188`) → Serverless NEG
  `phytospex-neg` → Cloud Run `phytospex-backend`, at custom domain
  `admin.dotasaraagrotech.in`. TLS terminates at the LB (managed cert), so the
  in-app `TLS_KEY/TLS_CERT` path is only for local `docker run`, not Cloud Run.
  **Blocked on:** managed cert `phytospex-admin-cert` is PENDING DNS auth — add the
  `_acme-challenge.admin` CNAME, wait for ACTIVE, attach to the LB. Full runbook +
  carry-over checklist (persistence bucket, superadmin, project id) in
  [MEMORY.md](MEMORY.md) → *Portal deployment (Google Cloud)*. `[here]`

**Security spine** (do this early — it's a contract change, cheapest now)
- ✅ **Login brute-force lockout** — `portal/ratelimit.js`: in-memory, per-email
  failed-attempt counter (per-account, not per-IP, since `trust proxy` makes `req.ip`
  spoofable behind the LB). 5 attempts → 15-min self-healing lockout (env-tunable),
  HTTP 429 + `Retry-After`, "N attempts left" warning; one `staff.login_locked` event
  per lockout (no per-attempt store writes). On staff + grower login. Verified here
  (Node unit test + curl + in-browser). OTP deferred (needs an email/SMS provider).
- ☆ **Per-device AP password** ✅ (firmware) — `Sensors::apPassphrase()` derives a
  unique WPA2 key `sha256(factory_salt ‖ full_MAC)` → 11-char `XXXXX-XXXXX` (base32,
  no ambiguous glyphs); `ApiServer::begin` takes it, `softAP` uses it; boot prints
  the SSID + password + WiFi-join QR for the label. Kills the shared `phytospex`.
  Salt is a build-flag secret (`AP_KEY_SALT`), never committed. Derivation verified
  (Node port: deterministic, salt-dependent, same-SSID units get different keys).
  Needs a board to flash-verify.
- ✅ **AP pairing UI + camera QR scan** (app companion to the above) — `WifiConnector`
  gained exact-SSID join; `DevicePairing`/`WifiQr` parse the label's `WIFI:…;S:;P:;;`;
  `DevicePairingStore` remembers it (one-tap reconnect); `ConnectScreen` → **Pair a
  new device** dialog with a **camera QR scanner** (`QrScannerView`: CameraX
  `ImageAnalysis` + bundled ML-Kit barcode `com.google.mlkit:barcode-scanning`,
  offline/no Play Services) that auto-fills the fields, plus manual entry / paste
  fallback. Parser verified (Node). New dep + camera code — **needs a rebuild**.
- ✅ **TLS app→portal** — enforced at the OS layer by `network_security_config.xml`
  (cleartext blocked except the local SoftAP `192.168.4.1` + dev loopback), so a
  production portal must be `https://`. Added `PortalConfig` (shared endpoint +
  `isSecure`) which logs a clear warning if the portal is misconfigured as remote
  cleartext (else it fails silently); wired into `PortalSyncClient`. ✅ builds.

**AI safety**
- ☆ **Dose guardrails** ✅ — `DoseGuard.sanitize` parses every recommendation's
  dose to kg/acre-equivalent (handles ranges, t/quintal/bag units, per-ha→per-acre)
  and caps anything above safe agronomic ceilings, appending a caution. Wired into
  both `SoilAdvisor.enrich` (Gemini output) and `SoilResultAssembler` (offline).
  Logic validated (15 cases, ported to Node) + unit-tested: zero false positives on
  the real rule-engine doses; catches "urea 500 kg/acre", "5 t DAP", "10 bags urea".

**App**
- ✅ **SMS + printable Soil-Health-Card report** — `ReportExporter.buildSmsSummary`
  (SMS-safe: folds ·/–/≈/× so English stays GSM-7, Hindi preserved as UCS-2) +
  `exportSoilHealthCard` (one-page govt-SHC-style PDF: boxed card, meta grid, rated
  parameter table, recommendations). Result share menu adds *Soil Health Card ·
  Full report · Send as SMS · CSV*; `sendSms` uses an `ACTION_SENDTO` intent (no
  SEND_SMS permission). SMS text logic verified (Node port, 1–2 GSM-7 segments);
  PDF renders in-app (Studio build needed to view).

**Privacy baseline** (needed before you collect real farmer data)
- ✅ **DPDP groundwork (portal)** — consent captured at signup with policy version;
  public `GET /api/v1/privacy` notice; grower self-service **data-subject rights**:
  `GET /me/export` (portability), `POST /me/consent` (withdraw/re-grant),
  `DELETE /me` (erasure → account removed, scans anonymised so aggregate baselines
  survive); admin **retention purge** (`RETENTION_DAYS`, org-scoped); consent
  coverage + retention shown in the Ops **Privacy & retention** card; every action
  audited in the activity feed. **Verified here** (curl full DSR flow + node purge
  logic + DOM).
- ✅ **Consent UI (app)** — signup now has a consent checkbox (gates account
  creation) + a privacy-notice dialog, and `register` sends `consent`. Settings has
  a **Privacy & data** section (notice + policy version, **Export my data**,
  **Delete my account & data** with confirm) backed by a new `PrivacyRepository`
  (`GET /api/v1/privacy`, `/me/export`, `/me/consent`, `DELETE /me`) + `PrivacyViewModel`.
  Guests/local-only see a "no server data" note. Closes the DPDP loop end-to-end.
  Client wiring consistent with the verified portal contract; builds in Studio.

**Exit:** HTTPS everywhere, no shared device password, every displayed dose passes
a safety check, farmers consent to data use, and staff can watch fleet health.

---

## Phase B — Field usability (app depth)  ·  parallel with A

**Goal:** an app a low-literacy farmer can complete a scan-to-advice loop with,
**offline**, in their own language. Pure app/Kotlin work — build/verify in Studio.

- **Full Hindi + regional languages** (L, multi-batch) — externalize in-code strings
  into `values/` + `values-hi/`. **Batch 1 ✅**: new `StringProvider` (locale-aware via
  `LocaleHelper`, so non-UI classes resolve the *in-app* language) + the whole offline
  `RecommendationEngine` advice (42 keys). **Batch 2 ✅**: `SoilResultAssembler` result headline
  + every per-parameter note + texture/nutrient notes + the scan-prompt fallback (48 keys) — the
  result screen's soil-reading text now speaks Hindi alongside the recommendations. **Batch 3 ✅**:
  the whole **crop-calendar card** — `CropStageInfo` moved to `@StringRes`/`@ArrayRes` ids resolved
  via `stringResource`, content generated from one en+hi source (`gen_calendar.py`) into
  `calendar_strings.xml` (**96 strings + 32 string-arrays** ×2) + `CropCalendar.kt`, plus crop
  names + prompts. ~**220 keys + 32 arrays** now, all verified here (en/hi + array-item + format-arg
  parity, full `R.string`/`R.array` resolution, no dead keys). **Batch 4 ✅**: the **fertilizer
  subsystem** (catalog product/nutrient names → `@StringRes`, plan-card labels + units + an
  acre `<plurals>`) and **`DoseGuard`** safety text (caution + safe-dose strings, `sanitize` now
  takes a `StringProvider`) — ~40 strings + 1 plural, validator extended to plurals. **Batch 5 ✅ →
  the result screen is now 100% Hindi**: all remaining Compose literals (SectionHeaders,
  `ParamKey.display` param rows + status chips, ShareMenu, how-to-read, disclaimer, TTS speech,
  regional-baseline card + a scans `<plurals>`). **307 en strings / 2 plurals / 32 arrays**, every
  `R.string`/`R.array`/`R.plurals` ref in the tree resolves. **B6 (part 1) ✅**: the whole **guided
  scan journey** (Connect · Calibrate · Analyzing · Scan) + a shared `cropNameRes` helper.
  **B6 (part 2) ✅**: **Home · Settings · Device** (hub + settings + live device detail; Device's
  non-Compose status helpers made `@Composable`). **B6 (part 3) ✅**: the **Manual** (15-section
  how-to accordion, 78 strings, generated from one en+hi source à la the calendar). **Remaining for
  full-app**: the library screens (History/Trends/Plots/FieldInfo/Health/Camera/Auth/Contact) +
  `ReportExporter` (PDF/CSV/SMS) via `StringProvider`; then Marathi/Punjabi/Telugu (`values-mr/pa/te`).
  (`GeminiClient` prompt stays English by design.)
- **Voice-first workflow** — spoken step prompts + simple voice input for
  crop/plot selection (TTS read-aloud ✓).
- ✅ **Field/plot management** — Room `Plot` (name, crop, GPS point, area, note) via
  `PlotEntity`/`PlotDao`/`PlotsRepository` (+ DB v1→v2 migration, results preserved).
  **Fields & plots** screen (list · create with **Capture GPS** via `LocationProvider`
  · delete) + Home entry. Scan flow: pick a saved field → scan adopts its crop + **GPS**
  (`ScanViewModel.selectPlot`, `finish` sets result lat/lon) → lands on the portal +
  geo baselines + per-plot history. Migration SQL verified (sqlite); builds in Studio.
  *(GPS boundary polygons remain a later enhancement — v1 is a captured point + area.)*
- ✅ **Crop calendar & stage-aware advice** — `CropCalendar` holds a per-crop calendar
  (4 canonical stages × all 8 crops: crop-specific names, day windows, what's-happening,
  and stage actions for nutrient timing/irrigation/ops). `RecommendationEngine.recommend`
  now takes an optional `CropStage` and times the nitrogen advice to it (basal at sowing →
  top-dress at tillering → hold at flowering → none at maturity) **without changing the
  amounts**. Result screen shows a **"Crop calendar · what to do now"** card: pick your
  stage → see the window + tasks (additive to the existing recs). **Verified here** (62-case
  Node port + `CropCalendarTest`/`RecommendationEngineStageTest`); builds in Studio.
  *Follow-up:* capture the stage at scan time (sowing date → `stageForDaysAfterSowing`).
- **Offline-first everything** — cached maps, offline advice, robust queued sync
  (sync scaffolding ✓).
- ✅ **Onboarding + guided first scan** — first-run `HorizontalPager` walkthrough (5 slides:
  welcome → connect → calibrate → scan → results, mirroring the real flow) gated by a
  `SettingsRepository.onboardingComplete` DataStore flag; `SplashViewModel` routes to it on first
  run, then to the session destination. Home shows a **"Ready for your first scan?"** card (→ Connect)
  until the grower has their first result (`HomeViewModel.hasResults`). 15 strings, **shipped in
  Hindi**; en/hi + `R.string` refs verified. Builds in Studio.
- ✅ **Fertilizer calculator (v1)** — `FertilizerCalculator.plan(recs, areaAcres)` turns
  the low-nutrient recommendation doses into a costed buy list for the plot's acreage:
  a shared `DoseParser` (extracted from `DoseGuard`, so cost + safety use the same kg/acre
  number) reads each dose, `FertilizerCatalog` (static local table: urea/DAP/SSP/MOP/SOP/
  gypsum/lime/zinc/borax/FYM — bag size + indicative ₹/kg) prices it, and the Result screen
  shows a **plot-area stepper** + per-input rows (kg · ≈ bags · ₹) + estimated total. Only
  purchasable inputs with a parseable dose appear. **Verified here** (32-case Node port +
  `FertilizerCalculatorTest`); builds in Studio. Live prices + ROI deepen in D.

**Exit:** a farmer with no literacy and no internet can scan, hear results in their
language, and get a costed fertilizer plan for their plot.

---

## Phase C — Device fleet-readiness (firmware)  ·  `[HW]`-gated

**Goal:** firmware you can safely ship and manufacture at volume. Needs real
boards to verify; this is the gate from "pilot units we hand-manage" to
"distribute units we can't physically touch."

- ☆ ✅ **Signed OTA updates** — **ECDSA P-256 over SHA-256(image)**, DER/base64. Release
  signing tool (`scripts/sign_firmware.js`); portal stores + serves signed images
  (`portal/firmware.js`: publish is admin-gated + verified, `.../firmware/latest` semver-gates,
  streams the `.bin`); the app relays it to the offline device's `POST /api/ota`; firmware
  (`Ota.h/.cpp` + `ApiServer`) verifies version + hash + signature against the baked-in public key,
  streams to the OTA partition via `Update.h`, reboots, and confirms/rolls-back on boot. Mock runs
  the identical check. **Verified here end-to-end** (scheme round-trip, tool→portal, portal
  integration, mock apply/reject, and a full portal→download→device relay 0.1.0→0.2.0); firmware
  needs a board to flash-verify. *Caveat:* auto-rollback needs the bootloader rollback config /
  secure boot (below). *Follow-up:* app update UI (`FirmwareUpdateRepository` + Device-Health prompt).
- ✅ **BLE pairing/provisioning** — device advertises a GATT service (name = AP SSID)
  with an identity char (plaintext) + AP-passphrase char (**encrypted/bonded** read);
  the app reads them over BLE and joins the WiFi with no QR-label scan or typing.
  Firmware `BleProvisioning.h/.cpp` (built-in BLE, "just works" bonding) + `main`
  wiring; app `BleProvisioning.parseIdentity` feeds the existing `DevicePairing` flow.
  **Parser verified here** (Node port — firmware identity JSON round-trips, hwRev
  agrees with OTA); UUIDs shared via `config.h`. *Remaining:* the Android BLE
  scan/connect (BluetoothGatt) client — unbuildable here, feeds the verified parser.
- ~ **Secure boot + flash encryption** — **documented** in
  [SECURITY_HARDENING.md](SECURITY_HARDENING.md): Secure Boot v2 (RSA-3072), Flash
  Encryption (AES-256-XTS release mode), **anti-rollback** (the `sdkconfig` that makes
  the OTA rollback real + refuses downgrades at boot), key custody, and the
  PlatformIO/Arduino precompiled-bootloader caveat (secured image via the IDF path).
  eFuse burning is an irreversible **manual hardware step**. `platformio.ini` bumped
  to `min_spiffs.csv` (two ~1.9 MB OTA app slots — fits WiFi+BLE+OTA).
- **Power management** — deep sleep between scans, battery-life target, charge +
  health reporting (MAX17048 fuel gauge ✓).
- ✅ **On-device event/error logging** — `EventLog` ring buffer in **RTC no-init RAM**
  (survives resets/OTA reboots, not power loss) of faults + notable events (boot/reset
  reason, optical fault, scan refusal, OTA applied); `GET /api/events` serves
  oldest→newest with `count`/`dropped`. Firmware `EventLog.h/.cpp` + `ApiServer`
  route + `main`/scan hooks; mock mirrors it. **Verified here** (7-case Node port of
  the ring logic — wrap/cap/dropped/ordering — + mock `/api/events` shows the boot
  event and logs an `ota` event after an update). *Remaining app work:* show it in
  the Device-Health screen (unbuildable here).
- **EOL manufacturing test mode** — extend the sensor-integrity self-test into a
  factory jig: golden-tile check, per-channel LED/photodiode verify, serial +
  factory-cal write, pass/fail record.

**Exit:** a unit can be provisioned over BLE, self-tests on the line, ships with a
signed firmware it can update remotely, and reports its own health.

---

## Phase D — Advisory intelligence + scale  ·  the moat

**Goal:** advice that's trustworthy, economically optimized, and integrated —
plus the data loop that compounds. Builds on data accumulated in A–C.

- ☆ **Ground advice in authoritative sources (RAG)** — retrieve ICAR / state
  agri-university / Soil Health Card recommendations and constrain Gemini to them,
  so doses are correct and defensible (not open-ended generation).
  - ✅ **Grounding backend landed** — `portal/knowledge/agronomy.js` (curated,
    source-attributed corpus: SHC/ICAR nutrient ratings, per-parameter corrective
    actions with safe per-acre envelopes, 8-crop N-P₂O₅-K₂O targets, product
    nutrient contents + citation catalogue) + `portal/advisory.js` (a generic
    `retrieve()` retriever — swappable for a vector index later — plus `ground()`
    which emits a `promptContext` block to constrain Gemini, and
    `validateRecommendations()` which converts product doses → nutrients and
    flags/clamps anything past the source-backed safe ceiling). Endpoints
    `POST /advisory/ground`, `POST /advisory/validate`, `GET /advisory/sources`
    (Part E-ADV). **Verified here** (unit tests: retrieval ranking, prompt
    grounding, dose over-application flagged, amendment clamp, product-name
    normalization + curl E2E, auth-gated). Both portal copies in sync.
  - ⬜ **Remaining:** wire the app to fetch grounding + inject `promptContext`
    into the Gemini call and clamp final doses via `/advisory/validate`; digitise
    verbatim, page-cited source passages (or a vector/embeddings index over the
    real PDFs) to replace the representative seed values; regional/state overrides.
- **Economic optimization** — rank inputs by cost-effectiveness and expected
  yield/₹; upgrades the Phase-B fertilizer calculator with live prices + ROI.
  - ✅ **Backend landed** — `portal/economics.js`: an admin-editable **price book**
    (₹/kg, persisted in db settings; `GET`/`PUT /api/v1/economics/prices`),
    **cost-effectiveness ranking** (benefit-weight ÷ ₹/acre, ₹/kg-nutrient, return
    tier) and **budget optimization** (`POST /api/v1/economics/plan`: greedy fund
    top-down under a ₹/acre cap, partial-fund the cutoff input, defer the rest,
    scale to acreage) — Part E-ECON. Benefit weights are transparent agronomic
    priorities (Liebig + response tiers), NOT fabricated yield numbers. **Verified
    here** (unit tests: ranking, ₹/kg-nutrient, greedy+partial budget, acreage
    scaling + curl E2E: price GET, admin PUT persists + event, plan, 400s). Both
    portal copies in sync.
  - ⬜ **Remaining:** app-side — cost the fertilizer plan against `/economics/prices`
    and show the budget-ranked buy order; a real market-price feed (mandi/retailer)
    to replace indicative defaults; per-crop yield-response coefficients for a true
    ₹-return (needs the outcome loop, item 3).
- **Outcome loop** — capture yield/feedback per plot, feed the fleet-learning
  model, and improve recommendations over time.
  - ✅ **Backend landed** — `portal/outcomes.js` + a `settings`-style `outcomes`
    store: growers `POST /api/v1/outcomes` (yield normalized to kg/acre, optional
    scan link snapshots score/cell/deficiencies); aggregation into a k-anonymity-
    floored model — per-crop & per-region yield, **followed-advice vs not** yield
    delta, **score→yield correlation**, and **per-nutrient response** (corrected vs
    not) that feeds ROI (item 2). Staff `GET /outcomes` + `/outcomes/model`
    (org-scoped); grower-facing `/outcomes/insights?crop=`; the fleet model now
    embeds an `outcomes` summary; DPDP erasure anonymises outcomes (keeps aggregate).
    Part E-OUT. **Verified here** (unit: unit-normalization, advice delta, corr,
    deficiency response, k-anon floor + full E2E: grower→scan→5 outcomes→staff
    model→insights→fleet embed→erasure-retains-aggregate). Both copies in sync.
  - ⬜ **Remaining:** app-side — a "report your harvest" screen (yield + followed?
    + what you applied) and show the `insights` lift; use `deficiencyResponse`
    coefficients to weight the economic optimizer's benefit weights (replacing the
    static priors).
- **Crop disease/pest expansion** — curated model + treatment/product catalog on
  top of the current Gemini leaf check (✓ basic).
  - ✅ **Backend landed** — `portal/knowledge/pests.js` (curated catalog of ~17
    common Indian crop diseases/pests across the 8 crops: symptoms, favorable
    conditions, **cultural/IPM-first** measures, chemical options with active
    ingredient + per-acre dose + **PHI** + caution, citations to ICAR/SAU/CIB&RC)
    + `portal/pests.js` (symptom/finding retriever → ranked candidates with
    confidence; crop-aware; safe fallback to "common problems" when no symptom
    signal). Endpoints `POST /pests/identify` (grounds the Gemini leaf check),
    `GET /pests/catalog`, `GET /pests/:id` (Part E-PEST). **Safety-first** — every
    result leads with IPM, carries PHI + caution, and a "confirm before spraying,
    label is authoritative" disclaimer. **Verified here** (unit: real leaf-check
    findings for potato/cotton/maize/wheat, crop disambiguation, name-mention,
    fallback, cross-crop shared entry + curl E2E: auth, identify, catalog, detail,
    404, 400). Both copies in sync.
  - ⬜ **Remaining:** app wiring (feed the camera leaf-check `findings` into
    `/pests/identify`, show the treatment plan); broaden the catalog + add verbatim
    label/PHI data per product; optional pesticide pricing for costed spray plans.
- **Public API + integrations** — Soil Health Card scheme, agri-input
  marketplaces, FPO/ERP systems, weather/advisory feeds.
- **Full DPDP compliance** — data residency, retention automation, audit, DSR
  (data-subject request) handling (baseline landed in A).

**Exit:** every recommendation is source-grounded, costed, and improving from real
outcomes; third parties can integrate via API.

---

## Start here — the first three actions

1. **Sprint 0** — run + verify the drafted `portal/fleet.js` + `portal/staff.js`
   (I wrote them; they just need the run/verify pass). Deployable backend.
2. **Phase A · Dose guardrails** — small, high-value safety win, fully doable in
   the app-logic layer now.
3. **Phase A · Per-device AP password + TLS** — the security change that's cheapest
   to make before any pilot ships.

Then split: **backend/security (A)** and **app usability (B)** proceed in parallel;
**firmware (C)** starts whenever real boards are in hand.
