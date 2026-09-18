# PHYTOSPEX Companion — Project Memory

Living log of decisions, state, and open questions. Update as work proceeds.
(This is the *project* memory doc requested in the brief. Claude's cross-session
memory also has a pointer entry — see `phytospex-app` note.)

## What this is
Android app (Kotlin/Compose) + ESP32-S3 firmware for the PHYTOSPEX handheld soil
spectrometer. App first, then firmware. Lives in
`~/pcb phytospex/phytospex-app/`.

## Locked decisions
- **App stack:** Kotlin + Jetpack Compose, MVVM, Hilt, Navigation-Compose, Room,
  Retrofit/OkHttp (+ OkHttp WebSocket), WorkManager, DataStore, CameraX. *(User
  chose native Kotlin/Compose.)*
- **Firmware stack:** Arduino on ESP32-S3 via PlatformIO.
- **Location:** inside the PHYTOSPEX hardware folder (user's choice), so all
  PHYTOSPEX artefacts stay together.
- **Theme:** beige "Soil & Sage" palette, thin/extra-light typography (Manrope),
  responsive via WindowSizeClass. See ARCHITECTURE §3.
- **Offline-first:** core connect→calibrate→scan→baseline result works with no
  internet. AI enrichment, weather/soil context, and portal sync are additive.
- **AI:** `SoilAnalyzer` interface; ship `BaselineSoilAnalyzer` (transparent,
  rule-based) now; `ModelSoilAnalyzer` (TFLite/portal) later behind a flag.
- **Portal:** client-side sync only for now; `portalBaseUrl` unset ⇒ no-op.
- **Contract-first:** app & firmware both implement `docs/API_CONTRACT.md`; a
  mock device unblocks app dev without hardware.

## Device facts (from the PCB netlists — ground truth)
Current revision is **`handsolder_v3`** — `~/pcb phytospex/kicad/handsolder_v3`,
generated from `design.py`. See `RESPIN_NOTES.md` there for the full rationale.
The older `combined_v2` is kept untouched for reference.

- MCU/radio: **ESP32-S3-WROOM-1-N16R8** (16 MB flash, 8 MB octal PSRAM; WiFi+BLE
  → hosts SoftAP hotspot). IO33–IO37 are reserved by the PSRAM.
- Power: **18650** cell, **MCP73831** charger, **DW01A/FS8205** protection,
  USB-C, and a **buck-boost module on header J4** (the TPS63001 was leadless).
  Battery level is a **100k/100k divider on ADC1**, not a fuel gauge.
- Optical: 8 LEDs **405/470/530/590/660/740/850/940 nm** on a 10.5 mm ring around
  a **BPW34S** photodiode (both on the board's back face, geometry unchanged from
  v2), **OPA333** TIA, **ADS1220** 24-bit ADC, **74HC595** LED channel driver.
- Analog rail: **MCP1700-3002E/TO** in TO-92 (replaced the 1×1 mm TPS7A2030).
- Thermal: **no dedicated sensor** — the TMP117 was removed. Temperature is the
  ESP32-S3 die sensor: ±2 °C, self-heated, trend only.
- UI: **WS2812B** RGB status LED, user button (SW1), plus **BOOT (SW2)** and
  **RESET (SW3)** — v2 had no way into download mode.
- Mechanics: 3 stacked **70×70 mm** boards joined by **2.54 mm headers and dupont
  jumpers**; board1 UI/charging, board2 core/digital, board3 optical/analog.

## Flow (canonical)
Splash → Login(+Guest) → Home → Connect(WiFi scan) → Device detail
→ Calibrate → Scan → Analyzing(AI) → Result+recommendations → History/Sync.
AI Camera is optional and can run standalone or combine with a soil scan.

## Status
- ✅ Phase 0 (planning docs).
- ✅ Phase 1 (app foundation): Gradle (catalog, AGP 8.7/Kotlin 2.1/compileSdk 35/
  minSdk 26), beige theme system, component library, navigation shell, all 13
  screens (Splash/Login/Home real-ish; rest themed stubs). 28 Kotlin files under
  `android-app/`. Build in Android Studio (JDK 17 bundled; fetches SDK 35).
- ✅ Phase 2: SessionManager (DataStore, guest/account) + Splash session-routing;
  Auth/Home/Splash/Settings ViewModels; **Dotasara Agrotech branding** on login/
  splash; **Manual & help** accordion (15 how-to sections); **Contact us** screen
  (details in strings.xml — placeholders to replace); Settings sign-out. Home has
  a Help & support section. WorkManager deferred to Phase 5.
- ✅ Phase 3: real device connection. `WifiConnector` (WifiNetworkSpecifier SSID-
  prefix → OS picker, WPA2 passphrase from BuildConfig), `NetworkBinder` +
  `BoundSocketFactory` (per-network socket binding; internet stays on default
  net), `DeviceApi` (Retrofit) + `DeviceWebSocket` (OkHttp) per API_CONTRACT,
  `DeviceRepository` (connect/telemetry/events/drop). Real Connect + Device
  screens; Home device card live. DTOs in data/device/dto. DI: NetworkModule
  (Json/OkHttp/Retrofit/DeviceApi). **minSdk raised 26→29** (reliable local-AP
  APIs). Cleartext allowed only for 192.168.4.1 via network_security_config.
  **No demo mode** — real hardware only (user directive).
- ✅ Phase 4: calibration (guided white→dark, live WS progress) + scan (crop
  chooser, live 8-band `SpectrumChart`) flows; `SoilAnalyzer` iface +
  `BaselineSoilAnalyzer` (`SpectralIndices`→transfer functions→7 params w/
  levels+confidence) + `RecommendationEngine` (crop-aware advice); Result screen
  (score ring, param rows, spectrum, ranked recs); Room (`results` table, JSON
  blob) + `ResultsRepository`; live History. DI: DatabaseModule, AnalyzerModule
  (@Binds). Domain result models are `@Serializable`. Unit test (4 cases) for
  analyzer. Scan→Result nav pops to Device. 64 main .kt files.
- ✅ Phase 5: **expanded to the full dossier parameter set** — 10 params with a
  `Capability` tag (Measured/Derived/Estimate/WeakEstimate/ZonalGuidance) +
  confidence bands, per dossier §4 honesty framework (P/K never "measured";
  micronutrients excluded). AI Camera (CameraX + `LeafAnalyzer` colour heuristic,
  standalone or combined via `CaptureSession`). Field info: fused GPS + Open-Meteo
  weather + SoilGrids soil over a separate `@InternetClient` OkHttp (qualifiers
  `@DeviceClient`/`@InternetClient`). `PortalSyncClient` dormant no-op. 74 main
  .kt files.
- ✅ Phase 6: ESP32-S3 firmware (PlatformIO/Arduino) at `firmware/`. SoftAP +
  async HTTP/WS (ESPAsyncWebServer) implementing API_CONTRACT; single-task design
  (async handlers cache-read + queue commands; main loop owns I2C/SPI + WS).
  `Sensors` (MAC serial, MAX17048, TMP117), `Optic` (74HC595 + minimal ADS1220
  SPI driver + white/dark cal + scan + reflectance), WS2812B status. Pin map in
  `firmware/include/config.h` (VERIFY vs board2 schematic before flashing).
  **Node mock** at `firmware/mock/` — VERIFIED end-to-end (calibrate×2, 8-ch
  scan, telemetry, scan/last all correct).
- ✅ ALL SIX BUILD PHASES DONE. App (75 main .kt + tests) + firmware + mock share
  one contract.
- 🚧 Phase 7 (user picked all 4 tracks). **App quick wins DONE**: PDF/CSV export
  + share, sunlight high-contrast + text scaling, plot trends, read-aloud TTS,
  Hindi `values-hi`.
- **AI = Gemini API (user pivot from TFLite).** "Use both": **online → Gemini,
  offline → local analyzer** (auto fallback). `GeminiClient` (data/ai) calls
  `generativelanguage.googleapis.com` over the `@InternetClient`; `isOnline()`
  gates it (device AP isn't the default net, so this stays correct while
  connected). `SoilAdvisor.enrich()` rewrites summary + recommendations in the
  app language when online; offline keeps rule-engine recs. `LeafAnalyzer` =
  Gemini vision online, colour heuristic offline. Measured soil VALUES always
  local (baseline); only ADVICE is AI. **TFLite removed** (SoilModelRunner/
  ModelSoilAnalyzer/LeafClassifier deleted, dep gone).
  - **Gemini config**: key + model in `local.properties` (GEMINI_API_KEY,
    GEMINI_MODEL) → BuildConfig. **Model = `gemini-3-flash-preview`** (2.x models
    404/blocked on this key; verified via curl). Uses `responseMimeType:
    application/json` + `thinkingConfig.thinkingBudget:0`. Empty key ⇒ AI off.
    **Never commit the key** (only in gitignored local.properties).
- **Hindi language toggle DONE**: `util/LocaleHelper` (SharedPreferences) +
  `MainActivity.attachBaseContext` + Settings Language section (System/English/
  हिन्दी) → recreate. Gemini advice generated in the selected language
  (`Locale.getDefault().language`). 82 app .kt files.
- **Connectivity+trust — device health DONE**: `POST /api/selftest` (subsystem
  checks: battery/temp/ADC/LEDs/calibration → pass/warn/fail + overall) + factory-
  cal cert (`factoryCal` in /api/info) added to API_CONTRACT, firmware (ApiServer
  handleSelfTest synchronous cache-safe + Optic::isReady + config FACTORY_CAL_*),
  and mock (**verified via curl**). App: `DeviceHealthScreen` + VM (identity,
  factory-cal, live, run self-test), reachable from Device screen top bar
  (MonitorHeart). 84 app .kt files.
- **Grower portal + real auth DONE** (`phytospex-app/portal/`, Node/Express +
  file store, **verified running + browser-previewed**). Admin panel (Overview/
  Scans/Growers/Fleet/Analytics + CSV export + geo scatter). **Real farmer auth**:
  register/login (scrypt hashes, bearer tokens) at `/api/v1/auth/*`. App now has
  **real login/create-account** (email+password+name, login/signup toggle) via
  `AuthRepository` → portal (`PORTAL_BASE_URL` in local.properties, default
  `http://10.0.2.2:4000` for emulator; empty ⇒ local-only account). Session stores
  `authToken`; `PortalSyncClient` sends it as Bearer so scans tie to the grower.
  85 app .kt files. Portal endpoints all curl-verified.
  TODO tracks: BLE pairing + OTA firmware update (both need hardware to verify),
  SMS delivery, full Hindi externalisation of in-code strings.
- **Portal fleet-learning + staff auth — DONE + VERIFIED (Sprint 0 of the
  commercialization roadmap).** Files written under `portal/`: `staff.js`
  (seed default admin from STAFF_EMAIL/STAFF_PASSWORD env or a printed random pw;
  login/logout/me/password + team CRUD; `requireStaff`/`requireAdmin`),
  `fleet.js` (rebuild-from-scans regional+crop baselines w/ percentiles,
  debounced retrain on ingest, `baselineFor` k-anon floor `FLEET_MIN_SAMPLES`,
  `/api/v1/fleet/{baseline,model,retrain}`), `db.js` (STORE_FILE/DATA_DIR env +
  staff store + fleet-model persistence), `server.js` (TLS via TLS_KEY/TLS_CERT,
  security headers, `/healthz`, all admin GETs now behind `requireStaff`),
  `public/*` (login overlay, Fleet-learning + Team views, token-safe blob CSV).
  **Verified end-to-end** (Node + browser, scratch store): admin endpoints 401
  without token / 200 with; staff login + bad-password 401; role gating (staff
  role → 403 on admin-only team routes); fleet model trains from synced scans
  into geo-cell + crop baselines (percentiles, k-anon floor `FLEET_MIN_SAMPLES`);
  `fleet/baseline` fallback region+crop→region→crop→global; `retrain` + debounced
  retrain-on-ingest (a POSTed grower scan folded into a region live); admin panel
  login overlay → Overview/Fleet-learning/Team views all render. `PortalSyncClient`
  in the app should now consume `fleet/baseline` as the regional reference. Real
  run: `cd portal && STAFF_PASSWORD=… npm start` (empty ⇒ random pw printed once).
- **Phase A · Dose guardrails — DONE (app).** `data/analyzer/DoseGuard.kt`
  (stateless, like [[phytospex-app]]'s SpectrumQuality): parses each
  `Recommendation.dose` to kg/acre-equiv (ranges, kg/g/quintal/t/bag, per-ha→acre)
  and caps amounts above per-product safe ceilings (urea 130, DAP 70, SSP 150, MOP
  60, gypsum 2000, FYM 15000 kg/acre…), appending a "⚠ capped" caution. Uses the
  MAX ceiling among products named in a dose so legit multi-product doses ("DAP … or
  SSP …") aren't false-flagged. Wired into `SoilAdvisor.enrich` (Gemini path — the
  real risk) + `SoilResultAssembler.assemble` (offline, defense-in-depth). Logic
  validated (15 cases ported to Node, all pass) + `DoseGuardTest.kt`. Can't build
  here (Gradle) — verified by logic port. ~89 app .kt files.
- **Phase A · Portal HTTPS + org multi-tenant — DONE + VERIFIED (portal).** Org
  (tenant) model in `portal/`: HQ **superadmin** (sees/manages all orgs) · org
  **admin** (own org) · **staff** (own org, read-only). `db.ensureTenancy()`
  (idempotent migration — seeds HQ + default orgs, backfills org-less
  staff→HQ/users→default/scans→grower-org). Growers+scans stamped `orgId`; grower
  register takes `orgCode` (slug). All admin data endpoints org-scoped via
  `scopedList`/`visibleScans`/`visibleUsers` (superadmin `?org=<slug>`); cross-org
  scan detail → 404. New: `GET/POST /api/v1/orgs`, `requireSuperadmin`. Panel: org
  in top bar, superadmin org filter (auto-appended via `withOrg`), Team Org column
  + Organizations card + create-org + org/role selects. HTTPS already in
  `server.js` (TLS_KEY/CERT + HSTS + trust-proxy + redirect). **Verified here**:
  curl isolation (super sees 9 scans/2 growers/4 orgs; Punjab admin sees only 5/1;
  403 on cross-org org-create/superadmin-mint; 404 cross-org scan; orgCode signup
  routes correctly; fleet stays global 9), DOM UI checks, and a TLS smoke test
  (`healthz tls:true` + HSTS header). Fleet is global by design (data moat).
  Real run: `TLS_KEY=… TLS_CERT=… STAFF_PASSWORD=… npm start`.
- **Phase A · Observability — DONE + VERIFIED (portal).** New **Ops** view +
  `GET /api/v1/ops` (org-scoped). Event log in the store: `db.addEvent`/`logEvent`
  (capped 500, `events:[]` in EMPTY); logged on scan.ingested, grower.registered,
  staff.login/created, org.created. Ops payload = system summary (uptime, counts,
  lastIngestAgo, tls, training status) + fleet health (devices classified
  active<24h / idle<7d / stale from sync recency) + usage (24h/7d + 14-day byDay)
  + recent activity feed. `server.js` helpers: `startedAt`, `humanAgo`, `orgName`,
  `visibleEvents` (scopedList). Frontend: `renderOps` (KPI tiles, health bars +
  device status pills, usage sparkline, icon'd feed) + `.opskpis`/`.evrow` CSS.
  **Verified here** (curl + DOM): a fresh scan flipped `PHX-24-LIVE01` to *active*,
  bumped last24h, and appeared in the feed; Punjab admin sees 0 Shimla devices.
- **Phase A · Privacy/consent baseline (DPDP) — DONE + VERIFIED (portal).** Consent
  recorded at signup (`consent:{given,at,policyVersion}`, `PRIVACY_POLICY_VERSION`).
  Endpoints: public `GET /api/v1/privacy`; grower DSR `GET /me/export` (portability),
  `POST /me/consent` (withdraw/re-grant), `DELETE /me` (erasure → `db.removeUser` +
  `db.anonymizeUserScans` sets userId/lat/lon null, keeps soil data for baselines);
  admin `POST /api/v1/admin/retention/purge` (`RETENTION_DAYS` env, org-scoped,
  `db.deleteScansOlderThan`). Ops payload gained `privacy` (consent coverage +
  retention); Ops UI has a **Privacy & retention** card + purge button. All actions
  logged (consent.granted/withdrawn, account.erased, retention.purge) → audit feed.
  **Verified**: full DSR curl flow (export→withdraw→erase→login 401), node purge
  logic (global 10→1, org-scoped punjab-only), DOM card. *App side still to do:*
  consent notice at signup + export/erase buttons in-app. Legacy seed growers show
  0/2 consent (correct — they predate consent capture; flags re-consent need).
- **Phase A · SMS + Soil-Health-Card report — DONE (app; SMS logic verified).**
  `ReportExporter`: `buildSmsSummary` (score+headline+top issues+action; `toSmsSafe`
  folds ·/–/—/≈/×/₹ so English SMS stays GSM-7, Hindi kept UCS-2) + suspend
  `exportSoilHealthCard` (one-page PdfDocument SHC: rounded border, header, 2-col
  meta grid, rated param table via `ratingColor`, recommendations, disclaimer).
  `ResultViewModel.exportSoilHealthCard`/`smsSummary`; `ResultScreen` ShareMenu now
  4 items + `sendSms` (ACTION_SENDTO smsto: intent, no SEND_SMS perm, +android.net.Uri
  import). Verified SMS via Node port (poor/withDose/healthy = GSM-7 1–2 segs; Hindi
  UCS-2 intact). PDF layout can't render here (no Gradle) — matched existing
  `exportPdf` canvas style; build in Studio to view.
- **Phase A · Consent UI (app) — DONE (closes DPDP loop; builds in Studio).**
  New `data/privacy/PrivacyRepository` (@InternetClient OkHttp + `SessionManager.token()`):
  `fetchNotice` (GET /api/v1/privacy, bundled fallback), `exportData` (GET /me/export),
  `setConsent` (POST /me/consent), `eraseAccount` (DELETE /me → `session.signOut`).
  `PrivacyViewModel` (notice + hasServerAccount + export/erase). Signup
  (`LoginScreen`): consent Checkbox gates `valid`, privacy-notice AlertDialog,
  `register` now takes `consent` → `AuthRepository.register`/`AuthViewModel` thread it
  → payload `consent` bool. Settings: **Privacy & data** card (summary+policy, Export
  → `shareJson` cache file + ACTION_SEND, Delete → confirm → erase → toLoginReplacingSplash);
  guest/local shows "no server data". Matches verified portal DSR contract; can't
  compile here (no Gradle). Unbuilt app changes still pending a Studio build pass.
- **Phase A · app ↔ fleet/baseline wiring — DONE (app; Sprint-0 payoff).** New
  `data/fleet/FleetBaselineRepository` (@InternetClient + `SessionManager.token()`):
  `forScan(lat,lon,crop)` → `GET /api/v1/fleet/baseline?…` (grower token), parses
  `available/basis/samples/parameters[key,unit,mean,p10,p90,deficientPct]/score.note`
  into `FleetBaseline`; null for guest/offline/unavailable (best-effort). `ResultViewModel`
  adds `baseline` to state + fetches after load (`r.hasSoil`, `r.crop.name`).
  `ResultScreen` renders **"Typical soil near you"** card (`RegionalBaselineCard`,
  `baselineDisplay` maps key→ParamKey.display) after the spectrum, labelled aggregate-
  not-measurement. **Grower-token contract curl-verified** (Punjab wheat → region,
  5 samples, full parameters shape). Builds in Studio. This closes the fleet loop:
  scans → portal regional baselines → served back into the app result screen.
- **Phase A · TLS enforcement (app) — DONE.** Real enforcement is already at the OS
  layer: `res/xml/network_security_config.xml` sets `base-config cleartext=false`,
  permitting cleartext only for `192.168.4.1` (device SoftAP), `10.0.2.2`, `localhost`
  — so any production portal must be https. Added `data/net/PortalConfig` (shared
  `baseUrl`/`isConfigured`/`isSecure`, `warnIfInsecure` logs once) so a remote-cleartext
  misconfig is visible instead of failing silently; `init`-wired into `PortalSyncClient`.
  **PHASE A COMPLETE** (dose guardrails · HTTPS+multi-tenant · observability · DPDP ·
  SMS/SHC · consent UI · per-device AP pw · fleet/baseline wiring · TLS). App compiles
  (`assembleDebug` ✅ by user).
- **AP pairing UI (app) — DONE (bridge to per-device-password hardware).** New
  `DevicePairing` + `WifiQr.parse` (parses the label's `WIFI:T:WPA;S:;P:;;`, escape-
  tolerant, verified in Node) + `DevicePairingStore` (DataStore, one-tap reconnect).
  `WifiConnector.connect(ssid, passphrase, exact)` now supports **exact SSID** (was
  prefix-only) — needed since a per-device key must target one unit. `DeviceRepository.connect(pairing?)`:
  pairing → saved pairing → legacy prefix+shared fallback (dev/mock), saves on success;
  `hasPairing()`. `ConnectViewModel.pairAndConnect`/`parseQr`. `ConnectScreen`: "Pair a
  new device" → `PairDialog` (paste QR text auto-fills, or manual network+password).
  (paste/manual path); New DI (DevicePairingStore→DeviceRepository) needs a rebuild.
- **Camera QR scan (pairing) — DONE.** Added dep `com.google.mlkit:barcode-scanning`
  17.3.0 (BUNDLED model → offline, no Play Services; catalog `mlkitBarcode` + build.gradle).
  `ui/screens/connect/QrScanner.kt` `QrScannerView`: accompanist CAMERA permission +
  CameraX `AndroidView`/`ProcessCameraProvider` (matches `CameraScreen`) + `ImageAnalysis`
  (KEEP_ONLY_LATEST) with a `BarcodeScanning` client (FORMAT_QR_CODE); `@OptIn(ExperimentalGetImage)`,
  AtomicBoolean once-guard, ML-Kit Task listeners fire on main so `onResult` is main-safe.
  Wired into `PairDialog` (fullscreen `Dialog`): "Scan QR code" → scanner → `WifiQr.parse`
  auto-fills SSID/pass. CAMERA perm already in manifest. **New dependency (must resolve)
  + camera code — needs a Studio build.** Clears the last Phase-A bridge.
  ✅ build succeeded (user, `assembleDebug`) — ML-Kit dep resolved, pairing + camera compile.
- **Phase B · Field/plot GPS management — DONE (app; first Phase-B item).** Room:
  `domain/model/Plot` + `data/local/PlotEntity`/`PlotDao`/`PlotsRepository`; DB bumped
  **v1→v2** with a hand-written `MIGRATION_1_2` (CREATE TABLE plots — keeps results,
  not destructive; SQL verified in sqlite) + `providePlotDao`. `PlotsViewModel` +
  `ui/screens/plots/PlotsScreen` (list · create dialog with crop chips, area, note,
  **Capture GPS** through existing `LocationProvider` + accompanist FINE_LOCATION perm ·
  delete-confirm). Nav: `Routes.PLOTS` + `AppNavigator.toPlots` + NavHost + Home
  "Fields & plots" ActionCard. Scan integration: `ScanViewModel` exposes `savedPlots`,
  `selectPlot(plot)` (adopts name+crop), `finish` copies the plot's lat/lon onto the
  `SoilResult` (so scans get GPS → portal geo baselines + per-plot history); `ScanScreen`
  IdleBody shows saved-plot FilterChips (LocationOn icon when GPS present). Can't compile
  here — matched existing Room/Compose patterns; **needs a Studio build.** Boundary
  polygons deferred (v1 = captured GPS point + area).
- **Phase B · Fertilizer calculator (v1) — DONE (app; logic verified via Node).** Turns
  "N is low → ≈ 45–55 kg/acre urea" into "buy ≈ 100 kg (2.2 bags) urea ≈ ₹600" for the
  farmer's actual acreage. Pure/stateless like [[phytospex-app]]'s DoseGuard/SpectrumQuality:
  - `data/analyzer/DoseParser` — **extracted the dose-text parser out of `DoseGuard`**
    (regex + kg/g/quintal/tonne/bag units + per-ha→acre) so the calculator costs the *same*
    number the safety net validates (single source of truth). `matches()`/`maxKgPerAcre()`
    (for DoseGuard, max range-high) / `firstKgPerAcreMid()` (for the cost, first-quantity
    midpoint). DoseGuard now delegates to it — **behavior-preserving** (regression re-verified).
  - `data/analyzer/FertilizerCatalog` — static local product table (urea/DAP/SSP/MOP/SOP/
    zinc/borax/gypsum/lime/FYM): match tokens (mirror DoseGuard's), standard **bag size**,
    indicative **₹/kg** (subsidised MRP where one applies), `bulk` flag (manure → tonnes,
    no bag count). `match(hay)` = first product whose token appears (list order = priority).
  - `data/analyzer/FertilizerCalculator.plan(recs, areaAcres)` → `FertilizerPlan` of
    `FertilizerLineItem`s (product, nutrient, perAcreKg, totalKg, bags, ₹) + total. Only
    Fertilizer/Amendment recs that name a catalog product **and** carry a parseable dose
    produce a line — "confirm with a lime-requirement test" / "improve drainage" are skipped
    (nothing costless/non-purchasable shows). `domain/model/FertilizerPlan` (plain data class,
    derived/transient — NOT in the serialized SoilResult blob).
  - Result screen: **"Fertilizer plan · estimated cost"** card after Recommendations —
    a **plot-area stepper** (± 0.5 acre; whole plan rescales live), per-input rows
    (qty · ≈ bags · per-acre rate · ₹) with a running **estimated total**, and an
    indicative-prices caveat. `ResultViewModel` gains `areaAcres`+`plan` state, computes on
    load (default 1 acre), `setArea()` recomputes. `FertilizerCalculatorTest` (10 cases).
  - **Verified here**: 32-case Node port (calculator numbers + DoseGuard ceiling-math
    regression) all pass. Can't compile (no Gradle) — **needs a Studio build.** Plot-area
    prefill (use the tagged plot's `areaAcres` as the default) + live prices/ROI deferred to D.
- **Phase B · Crop-calendar stage-aware advice — DONE (app; logic verified via Node).**
  Advice now varies by crop growth stage (sowing vs tillering vs flowering vs maturity).
  - `domain/model/CropStage` — 4 canonical ordered stages (`Sowing/Vegetative/Reproductive/
    Maturity`) + `CropStageInfo` (crop-specific name, day window, summary, actions).
  - `data/analyzer/CropCalendar` (pure/data-only) — per-crop calendars for all 8 crops
    (wheat/rice/maize/cotton/sugarcane/vegetables/pulses + generic for None): crop-specific
    stage **names** (Wheat Vegetative = "Tillering", Cotton = "Squaring"), timing windows,
    what's-happening, and 2 stage actions each (nutrient timing · irrigation · key op).
    `stages(crop)`, `info(crop,stage)`, `stageForDaysAfterSowing(crop,das)` (day thresholds
    per crop; `<` edges so day==boundary advances). Conservative, widely-accepted agronomy.
  - `RecommendationEngine.recommend(params, crop, stage: CropStage? = null)` — **the "feed
    stage into RecommendationEngine" the roadmap asked for.** Adds a stage-specific nitrogen
    **timing** clause to the N rec's reason (basal at sowing · top-dress at vegetative · hold
    at flowering · none at maturity). **Amounts never change** (still pass DoseGuard) — only
    timing. Default `null` = today's behavior; only caller (`SoilResultAssembler`, 2-arg)
    unchanged. Scan-time stage *capture* not wired yet (see below).
  - Result screen: **"Crop calendar · what to do now"** card after the fertilizer plan —
    FlowRow of stage FilterChips (crop's stage names; tap-again clears), then the selected
    stage's window + summary + bulleted actions; additive (doesn't touch Gemini's enriched
    recs). `ResultViewModel` gains `stage: CropStage?` state + `setStage()` (transient UI
    state, like the plot-area stepper — no schema/migration).
  - Tests: `CropCalendarTest` (every crop has 4 ordered stages w/ actions; DAS→stage
    boundaries for wheat+sugarcane; negative→null) + `RecommendationEngineStageTest` (stage
    tunes N timing, dose unchanged; null = no stage clause). **Verified here**: 62-case Node
    port (boundary math for all crops + stage-note keywords) all pass. **Needs a Studio build.**
    *Follow-up:* capture stage at scan time (sowing-date picker → `stageForDaysAfterSowing`,
    or a stage chip) so the offline engine path is stage-aware on generation, not just the card.
- **Phase B · Full Hindi externalization — BATCH 1 DONE (app; logic verified).** This is an
  L-effort, multi-batch task; done in verifiable slices (can't build/aapt here, so each batch
  is bounded to keep XML/format-arg errors catchable). **Batch 1 = the reusable i18n foundation
  + the offline advice engine.**
  - `util/StringProvider` (interface + `AndroidStringProvider @Inject(@ApplicationContext)`,
    Hilt-bound in `AnalyzerModule`). Resolves resources in the **in-app** language from non-UI
    classes by wrapping the app context via `LocaleHelper.wrap` **on each call** — because the
    app context is never locale-wrapped (only the Activity is), so a plain `appContext.getString`
    would give the *system* locale, not the Settings choice. Key gotcha, documented in the file.
  - `RecommendationEngine` (stays an `object`) now takes `strings: StringProvider`; every
    farmer-facing string (titles/doses/reasons/urea-by-crop/stage notes/level words) → resources.
    `SoilResultAssembler` injects `StringProvider` and passes it. Dropped the minor `" for <crop>"`
    clause from the N reason (it pulls in crop-name localization — that lands with the chips/
    calendar batch). Text is generated in the app language **at scan time** (matches Gemini).
  - Strings: **42 new keys** in `values/strings.xml` + full Hindi in `values-hi/strings.xml`
    (positional `%1$s`/`%2$s`, `%%` for literal `%`; `Don\'t` escaped). Farmer-grade Hindi
    (किग्रा/एकड़, किग्रा/हे॰, टन/एकड़; danda).
  - Tests: `FakeStringProvider` (echoes chosen id+args as `#id#(args)`); `RecommendationEngineStageTest`
    rewritten to assert **which resource** is chosen (not prose); `BaselineSoilAnalyzerTest`
    updated to inject the fake (the no-soil scan-prompt is still a literal — a batch-2 target).
  - **Verified here**: (1) Python XML validator — both files parse, 42 keys match across en/hi,
    format specifiers + `%%` counts consistent, no stray `%`; (2) all 42 `R.string.*` refs resolve,
    no dead keys; (3) 13-case Node port of the engine's *decision* logic (selection, priority
    order, urea-by-crop, stage-note) unchanged by the refactor. **Needs a Studio build.**
  - **Remaining batches for "full":** ~~(B2)~~ ✅ done (below); (B3) `CropCalendar` via
    `@StringRes` on `CropStageInfo` (≈160 strings — big, Compose-resolved) + `Crop.label`/crop
    chips; (B4) `FertilizerCalculator`/plan-card UI strings + `DoseGuard` caption/caution;
    (B5) remaining Compose-screen literals across screens. Each follows the same StringProvider
    (non-Compose) / `stringResource` (Compose) pattern established here.
- **Phase B · Full Hindi externalization — BATCH 2 DONE (app; verified).** Externalized the
  **result-screen headline + all per-parameter notes** in `SoilResultAssembler` (already had
  `StringProvider` injected in B1) so the text right next to the recommendations is Hindi too
  (no more half-translated result screen). Covered: headline bands + no-soil line + `%1$s · watch
  %2$s` issue line, `paramShortName` (10 short param names for the "watch …" list), all `noteFor`
  branches (organic carbon/matter, moisture, CEC, pH, salinity), shared `nutrientNote` (N/P/K,
  name via `nutrient_name_*`), `textureNote` (5 texture classes), and the "Run a soil scan"
  fallback rec (`rec_scan_*`). **48 new keys** in `values/` + full Hindi in `values-hi/`
  (positional args; farmer Hindi — रेतीली दोमट, पोषक-धारण क्षमता, अम्लीय/क्षारीय). Only bare
  **unit symbols** (kg/ha, cmol/kg, dS/m, %) stay literal — not translatable. Tests: new
  `SoilResultAssemblerTest` (no-soil headline/rec, low-N note names the nutrient + headline flags
  it, acidic-pH + sandy-texture note resources) via the fake; `BaselineSoilAnalyzerTest` scan-prompt
  assertion made structural. **Verified here**: Python validator across BOTH batches — **90 keys**
  now, all match en/hi, format specifiers consistent, no stray `%`, all 90 `R.string.*` resolve,
  no dead keys. **Needs a Studio build.** (`ParamKey.display` full labels on the param rows are
  still English — those live in Compose; folded into B3/B5.)
- **Phase B · Full Hindi externalization — BATCH 3 DONE (app; verified).** The **crop-calendar
  card** (the other rich advice block on the result screen) is now fully Hindi — the biggest
  string set.
  - `CropStageInfo` now holds **resource ids** (`@StringRes nameRes/windowRes/summaryRes`,
    `@ArrayRes actionsRes`) instead of literals; the `CropCalendarCard` resolves them via
    `stringResource`/`stringArrayResource` (Compose-idiomatic — no `StringProvider` needed).
  - **Generated from one source of truth**: `scripts/gen_calendar.py` holds the en+hi calendar
    data and emits BOTH `res/values/calendar_strings.xml`, `res/values-hi/calendar_strings.xml`,
    AND `CropCalendar.kt` (the crop→stage→R-id mapping + boundary math) — so keys and refs line up
    by construction. **96 strings + 32 `<string-array>`s** per language (8 crops × 4 stages ×
    name/window/summary + a 2-item actions array). Windows rendered as "X–Y दिन" in Hindi. Edit the
    generator, not the generated files. Boundary math unchanged.
  - Also localized: **crop names** (`crop_name_*`, 8) + a Compose `cropNameRes` helper, used in the
    stage prompt (`stage_prompt`/`stage_prompt_generic`), plus the card's `stage_hint`/`stage_disclaimer`.
    (Other `crop.label` sites — Scan/Trends/History/Plots chips, exports, Gemini prompt — still English:
    Gemini stays English by design; the rest is B5. `ParamKey.display` param-row labels also B5.)
  - `CropCalendarTest` updated to assert res ids (non-zero; wheat/cotton Vegetative → their own
    `cal_*_name`) — boundary tests unchanged.
  - **Verified here**: extended Python validator over ALL value files — calendar en/hi string +
    string-array parity, **array item-counts match**, format-arg parity, and **every `R.string`
    (108) + `R.array` (32) ref in CropCalendar/ResultScreen/tests resolves**, no dead keys. Grand
    total now ~**220 localized keys + 32 arrays**. **Needs a Studio build.**
  - **Remaining**: ~~B4~~ ✅ (below); B5 remaining Compose literals (result SectionHeaders,
    status/level words, `ParamKey.display` rows, other-screen crop chips, export text) +
    Marathi/Punjabi/Telugu once the set stabilizes.
- **Phase B · Full Hindi externalization — BATCH 4 DONE (app; verified).** Localized the
  **fertilizer subsystem + `DoseGuard` safety text**.
  - `FertilizerCatalog.Product` display/nutrient → `@StringRes` ids; `FertilizerLineItem` carries
    `productRes`/`nutrientRes` (dropped `FertilizerPlan.priceNote` — now rendered in the card);
    the plan card resolves product/nutrient via `stringResource` and localizes its own labels
    (Plot area, Estimated total, price note, ± area content-descriptions) + **units** (`unit_kg`/
    `unit_tonnes`, `fert_bags`/`fert_rate`, and a **`unit_acre` `<plurals>`** for acre/acres).
  - `DoseGuard`: `Product.safe` strings + the ⚠ caution → `@StringRes` (`dose_safe_*`, `dose_caution`,
    `dose_safe_generic`); `sanitize(recs, strings)` now takes a `StringProvider` — callers
    `SoilResultAssembler` (had it) + `SoilAdvisor` (now injects it). **Detection logic unchanged**
    (still the real ceiling/parse math).
  - **~40 strings + 1 plural** added (en + hi). Tests: `FertilizerCalculatorTest` asserts product
    res ids; `DoseGuardTest` rewritten to token assertions via the fake (detection cases intact).
  - **Verified here**: validator now also parses `<plurals>` — string+plural en/hi parity, `%2$d`
    arg parity, no stray `%`, all `R.string`/`R.plurals` refs in the changed files resolve. Running
    total **269 en strings + 1 plural (+32 arrays)**. **Needs a Studio build.**
  - **Remaining**: ~~B5~~ ✅ (below) for the result screen; then other-screen crop chips +
    export text; then `values-mr/pa/te`.
- **Phase B · Full Hindi externalization — BATCH 5 DONE → RESULT SCREEN 100% HINDI (app; verified).**
  Externalized every remaining Compose literal on `ResultScreen`: `SectionHeader`s (soil readings /
  leaf check / recommendations / fertilizer plan / crop calendar / spectrum / how-to-read / typical
  soil), the **`ParamKey.display` param-row labels** (new `param_name_*` × 10 + `paramNameRes` helper,
  also used by `baselineDisplay`), the **status chips** (`status_low/fair/good/high`; `levelWord` now
  `@Composable`), ShareMenu items + content-descriptions, "How to read this" body, the disclaimer
  (`result_disclaimer` with the localized crop name), the **TTS speech** (`resultSpeech(r, ctx)` via
  `ctx.getString`; headline/recs already localized), the regional-baseline card (+ a **`baseline_ref`
  `<plurals>`** for scan/scans), score "of 100", "Result"/"Done"/not-found, share chooser title.
  **~34 strings + 1 plural** (en + hi). Now the whole result flow — score, headline, soil-reading
  notes, recommendations, fertilizer plan, crop calendar, baseline, how-to-read, disclaimer — is Hindi.
  **Verified here**: full validator over ALL value files — **307 en strings / 2 plurals / 32 arrays**,
  en/hi parity, format-arg + plural parity, no stray `%`, and **every** `R.string` (289) / `R.array`
  (32) / `R.plurals` (2) ref in the whole `main`+`test` tree resolves. Grep confirms no `.display`/
  `.label`/hardcoded `Text("…")` left in ResultScreen (only symbols: •, —, separators). **Needs a
  Studio build.**
  - **Remaining for "full app"**: other screens' literals (Home/Login/Settings/Connect/Device/
    Calibrate/Scan/Camera/History/Trends/Plots/FieldInfo/Health/Manual/Contact — crop chips there use
    `crop.label`; add a shared `cropNameRes`), `ReportExporter` PDF/CSV + SMS text (non-Compose →
    `StringProvider`), `GeminiClient` prompt stays English by design. Then `values-mr/pa/te`.
- **Phase B · Onboarding + guided first scan — DONE (app; strings/refs verified).** First-run
  walkthrough + a Home nudge into the first scan.
  - **Flag**: `SettingsRepository.onboardingComplete` (DataStore `onboarding_done`, device-level,
    survives sign-out) + `setOnboardingComplete`.
  - **Routing**: `StartDestination` gains `Onboarding`; `SplashViewModel` routes to it first-run
    (`!onboardingComplete` → Onboarding, else signed-in→Home / else Login). `Routes.ONBOARDING` +
    NavHost entry + `AppNavigator.toOnboardingReplacingSplash` / `toLoginReplacingOnboarding` /
    `toHomeReplacingOnboarding` (popUpTo clears it from the back stack).
  - **Screen**: `ui/screens/onboarding/OnboardingScreen` — a `HorizontalPager` (Compose Foundation,
    BOM 2024.12.01 = 1.7.6, stable/no opt-in) of **5 localized slides** (welcome → connect →
    calibrate → scan → results, tied to the real flow), page dots, Skip (marks done) + Next +
    Get started. `OnboardingViewModel.finish{}` sets the flag then hands back the session dest.
  - **Guided first scan**: `HomeViewModel` now also combines `ResultsRepository.observeAll()` →
    `hasResults`; Home shows a **"Ready for your first scan?"** card (→ `toConnect`) only until the
    grower has ≥1 result (`hasResults` defaults true so it never flashes pre-load).
  - **15 new strings** (en + hi) — onboarding ships Hindi from day one. **Verified here**: en/hi
    parity + all **304** `R.string` refs in the tree resolve; theme tokens + pager API confirmed
    present. **Needs a Studio build.** (Rest of Home/other-screen literals still English — i18n B6.)
- **Phase B · Full Hindi B6 (part 1) — scan-journey screens DONE (app; verified).** Externalized
  the **entire guided scan journey**: `ConnectScreen`, `CalibrateScreen`, `AnalyzingScreen`,
  `ScanScreen` — titles, buttons, step guides, dialogs, field labels/placeholders, error/empty
  states, the crop chips (now via a shared `util/cropNameRes` helper that also **dedups** the
  private one in `ResultScreen`). ~**45 new strings** (en + hi), incl. shared `action_try_again`/
  `action_cancel` and a positional `scan_wavelength` ("%1$d of %2$d" → Hindi "%2$d में से %1$d").
  **Verified here**: en/hi parity, format-arg parity (incl. the reorder), no stray `%`, all **352**
  `R.string` refs in `main` resolve; grep confirms no hardcoded `Text("…")` left in the 4 screens.
  **Needs a Studio build.**
  - **B6 remaining screens**: ~~Home · Settings · Device~~ ✅ (part 2); ~~Manual~~ ✅ (part 3, below);
    History, Trends, Plots, FieldInfo, Health, Camera, Auth, Contact; plus `ReportExporter`
    (PDF/CSV/SMS) via `StringProvider`. Then `values-mr/pa/te`.
- **Phase B · Full Hindi B6 (part 2) — Home · Settings · Device DONE (app; verified).** The hub +
  settings + device detail now Hindi.
  - **Home**: `HomeViewModel` injects `StringProvider` for the greeting/subtitle (`home_greeting_named`
    "%1$s", `home_guest_session`); `HomeScreen` — device card (connected/battery `%1$d%%`/none/live),
    section headers, all action cards. Reused pre-existing `home_greeting`/`home_new_scan`/
    `home_ai_camera`/`home_field_info`.
  - **Settings**: title, Language/Display/Help/Privacy/Account sections, sunlight+text-size chips,
    policy+retention (`settings_policy_version`/`settings_retention_days`), export/delete/local-note,
    delete dialog, sign-out. Language endonyms "English"/"हिन्दी" kept literal; "System" localized.
  - **Device**: the tricky one — its non-Compose status extension fns (`batteryText`/`batteryChip`/
    `calText`/`calChip`/`friendlyAge`) made **`@Composable`** so they resolve via `stringResource`
    (battery/temp/calibration chips + "%1$d min ago" ages + `dev_battery_text` "%1$d%%…%2$s V").
    Value-row labels, section headers, disconnected state. Reused `device_calibrate`/`device_scan`/
    `status_low`/`status_good`/`home_device_none_title`/`connect_action`.
  - **~90 new strings** (en + hi). **Verified here**: en/hi parity, format-arg parity (incl. the
    `%1$d%%`/`%2$s` battery line), no stray `%`, **all 432** `R.string` refs resolve, no leftover
    `Text("…")` in the 3 screens (only PHYTOSPEX/—/unit symbols kept). **Needs a Studio build.**
- **Phase B · Full Hindi B6 (part 3) — Manual DONE (app; verified).** The 15-section how-to
  accordion (the biggest prose surface). **Generated from one en+hi source** —
  `scripts/gen_manual.py` (like the calendar) emits `res/values{,-hi}/manual_strings.xml` +
  `ManualScreen.kt` (the `manualSections()` list referencing `R.string.man_*`), so keys and refs
  can't drift. Each section = `man_<id>_title` + `man_<id>_bN` items (ManualText / NumberedStep).
  **78 strings ×2** (full farmer Hindi). Reuses `manual_title` for the screen title. Rephrased
  "battery %" → "battery percentage" to avoid a bare `%` (a no-arg string can't use `%%`).
  **Verified here**: en/hi parity, no stray `%`, **all 510** app `R.string` refs resolve, no dead
  keys, generated Kotlin comment/paren/brace-balanced. **Needs a Studio build.**
  - **B6 still remaining**: History, Trends, Plots, FieldInfo, Health, Camera, Auth, Contact +
    `ReportExporter`; then `values-mr/pa/te`.
- **Phase C · Signed OTA updates — DONE (firmware + portal + mock + signing tool; scheme &
  server fully verified here, firmware needs a board to flash-verify).** THE distribution gate.
  - **Scheme**: **ECDSA P-256 over SHA-256(image)**, DER sig, base64 — supported by both Node
    and ESP32 mbedTLS. Public key committed (safe); private key = offline release secret.
  - **Signing tool** `scripts/sign_firmware.js` (sign/verify/keygen, stdlib-only) → a manifest
    `{version, hwRev, channel, size, sha256, sig, …}`.
  - **Portal** `portal/firmware.js` (`registerFirmwareRoutes`, wired in `server.js`; `db.firmware[]`
    + `firmwareDir`): `POST /api/v1/firmware` (staff **admin**, verifies sha+sig before storing —
    only serves validly-signed images), `GET /api/v1/firmware/latest?hwRev&channel&current` (semver
    gate → available/up_to_date/no_build), `GET /api/v1/firmware/:version/image`, `GET /api/v1/firmware`.
  - **Firmware**: `include/Ota.h`+`src/Ota.cpp` — streaming `begin/write/finish` (mbedTLS SHA-256 +
    `mbedtls_pk_verify` over the hash, `Update.h` to the OTA partition; version gate `OTA_ALLOW_DOWNGRADE=0`),
    boot-confirm/rollback (`pendingVerify`/`confirmHealthy` via `esp_ota_ops`). `ApiServer`:
    `POST /api/ota` (streaming, MB-safe — feeds `Ota`, not `gBodyBuf`; per-request abort guard;
    deferred `ESP.restart()` in `loop()`), `GET /api/ota/status`; scan/cal now refuse while updating.
    `config.h`: `OTA_ENABLED`, `OTA_PUBLIC_KEY_PEM`. `main` confirms a fresh image healthy after the
    optical self-test. Default partition table (app0/app1) is already OTA-capable.
    *Caveat:* automatic rollback needs the bootloader rollback sdkconfig / secure boot (later Phase-C
    items) — `confirmHealthy` is a safe no-op without it; the verify+flash+reboot works regardless.
  - **Mock** `firmware/mock` `POST /api/ota` + `GET /api/ota/status` run the **identical** verify.
  - **Verified here (all pass)**: (1) scheme round-trip (valid ✓ / tampered ✗ / wrong-key ✗);
    (2) tool→portal (committed pub accepts tool-signed manifest, rejects tamper; semver);
    (3) portal integration on a scratch store (publish → latest gate → image sha-match → bad-sig 400
    → 401 unauth); (4) mock OTA (valid applies + bumps version, not_newer/bad_signature refused);
    (5) **full relay E2E**: portal serves → download → relay to device → device applies 0.1.0→0.2.0.
  - **App follow-up (not built here)**: `FirmwareUpdateRepository` (check `fleet`/portal manifest vs
    `/api/info` version over internet, download, relay to device `/api/ota`) + a Device-Health
    "Update available" UI. Contract is proven by the mock.
  - **Remaining Phase C**: ~~BLE pairing/provisioning~~ ✅ · ~~secure boot + flash encryption~~ ~
    documented (below) · power mgmt (deep sleep/battery) · on-device event/error log · EOL mfg test.
- **Phase C · BLE provisioning — DONE (firmware + app parser; parser verified).** Frictionless
  first-connect: the unit advertises a BLE GATT service (advertised **name = AP SSID**) with an
  **identity** char (plaintext JSON: serial/model/hwRev/fw/apSsid) + an **AP-passphrase** char that
  requires an **encrypted/bonded** link; the app reads both over BLE and joins the device WiFi with
  no QR-label scan or password typing. Firmware: `include/BleProvisioning.h` + `src/BleProvisioning.cpp`
  (built-in Bluedroid BLE, "just works" bonding, `ESP_GATT_PERM_READ_ENCRYPTED` on the passphrase),
  UUIDs in `config.h` (svc `6e40fe00-…`, info `…01`, pass `…02`), started from `main` setup with an
  ArduinoJson identity payload. App: `data/device/BleProvisioning.kt` — `parseIdentity(json)` → `BleIdentity`,
  `pairing(id, pass)` → the existing `DevicePairing` (plugs into `DeviceRepository.connect`/`WifiConnector`).
  **Verified here**: Node port — the firmware identity JSON round-trips, missing-apSsid/malformed → null,
  and hwRev agrees with the OTA hwRev; UUIDs match firmware↔app (grep-checked). Partition table bumped
  to `min_spiffs.csv` so WiFi+BLE(Bluedroid)+dual-OTA fit. **Remaining app work:** the Android BLE
  scan/connect (`BluetoothLeScanner`/`BluetoothGatt`) client — unbuildable here — feeds the verified parser.
- **Phase C · Secure boot + flash encryption — DOCUMENTED (`docs/SECURITY_HARDENING.md`).** Not code:
  a procedure guide for **Secure Boot v2** (RSA-3072, eFuse key digest), **Flash Encryption**
  (AES-256-XTS, release mode), and **anti-rollback** (`CONFIG_BOOTLOADER_APP_ROLLBACK_ENABLE` +
  `CONFIG_APP_ANTI_ROLLBACK` + `secure_version` — the config that makes `Ota::pendingVerify/confirmHealthy`
  actually roll back, and refuses downgrades at boot). Explains how app-level ECDSA OTA signing (done)
  layers under hardware Secure Boot, the **PlatformIO/Arduino precompiled-bootloader caveat** (produce
  the secured release via the ESP-IDF path), key custody (all offline/HSM), and an EOL checklist.
  **eFuse burns are irreversible manual hardware steps — not performed here.**
- **Phase C · On-device event/error logging — DONE (firmware + mock; ring logic verified).**
  `EventLog` = a 24-entry ring buffer in **RTC no-init RAM** (`RTC_NOINIT_ATTR` + a magic-word
  validity check), so it **survives a software reset / OTA reboot / crash** (cleared only on cold
  power-up) — for boot-loop + intermittent-fault diagnosis + warranty triage. `include/EventLog.h`
  + `src/EventLog.cpp`: `begin()` (validate/clear), `log(level,code,msg)`/`logf`, `toJson()` (copies
  the ring under a portMUX critical section then serializes OUTSIDE it — no alloc with interrupts
  off). `GET /api/events` → `{capacity,count,dropped,nextSeq,events[oldest→newest]}`, `level`∈
  info/warn/error. Hooked in `main` (boot + `esp_reset_reason`, optic-not-ready, OTA confirm/rollback)
  + `ApiServer` (scan refusal). Mock mirrors it (`/api/events` + boot/ota/optic events). **Verified
  here**: 7-case Node port of the ring logic (5-in order; 30-into-24 → count 24, dropped 6, oldest
  seq 6, newest 29, strictly ascending) + mock integration (boot event present; an `ota` event
  "applied v0.1.0 → v0.2.0" appears after an update). API_CONTRACT gained a `GET /api/events` section.
  *Remaining app work:* surface it in the Device-Health screen (Compose — unbuildable here).
  - **Remaining Phase C**: power mgmt (deep sleep/battery) · EOL manufacturing test mode.
- **Phase A · Per-device AP password — DONE (firmware; needs a board to flash-verify).**
  Replaces shared `phytospex`. `config.h`: `AP_PER_DEVICE_PASSWORD=1`, `AP_KEY_SALT`
  (build-flag secret, placeholder committed — override via `-DAP_KEY_SALT`). `Sensors`
  derives `apPassphrase()` = base32(sha256(salt ‖ 6-byte eFuse MAC))[10] as `XXXXX-XXXXX`
  (alphabet `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, no 0/O/1/I/L), via version-stable
  `mbedtls_md(MBEDTLS_MD_SHA256,…)`. `ApiServer::begin(serial,ssid,passphrase)` →
  `softAP(...passphrase...)`; `main` prints AP SSID + password + WiFi-join QR
  (`WIFI:T:WPA;S:;P:;;`) for the label/EOL tool. Uses FULL MAC so the SSID (low 2
  bytes) doesn't reveal the key; verified via Node port (deterministic; same-SSID
  MACs → different keys; salt-dependent; WPA2-valid 11 chars). **App follow-up:**
  `WifiConnector` must join with the scanned/typed per-device key (QR pairing UI),
  not the fixed `DEVICE_AP_PASSPHRASE`.
- **🛑 Sensor-integrity fix (CRITICAL) — DONE + verified (mock/logic).** Bug: an
  ESP32-S3 with NO optics (no LEDs/photodiode/ADC) passed calibration and produced
  a full fabricated soil report. Root causes: `Optic::begin()` set ready
  unconditionally (SPI has no ACK), calibration always returned true, and the
  analyzer mapped a blank/flat reflectance vector to confident values. Defense in
  depth now:
  - **App backstop** (`data/analyzer/SpectrumQuality.kt`, pure/tested): rejects
    all-zero / flat (range<0.03) / saturated / too-few spectra. `ScanViewModel`
    shows an honest "no optical signal" error instead of a report; analyzer treats
    an invalid spectrum as no-soil so no path can fabricate. Tests updated to
    realistic curves + degeneracy cases (fertile 85 > poor 58, verified by porting
    the transfer functions to Node).
  - **Firmware honesty**: ADS1220 **register read-back** in `begin()`/`probe()`
    (`gReady=adcVerify()`); calibration validates white>noise-floor + white−dark
    dynamic range across ≥`OPTIC_MIN_WORKING_CHANNELS` (else `cal.done ok:false`,
    state stays `none`); `calState`/`reflectance` gated on `gCalValid`; scan emits
    WS `error:"sensor"` (or `500` up front) instead of a result when the path is
    dead; **self-test optical checks are now a live probe** (ADC read-back + LED
    loopback delta), main loop probes every `OPTIC_PROBE_INTERVAL_MS`. Thresholds
    in `config.h` (tune vs hardware). Can't compile here — logic written carefully.
  - **Mock**: `NO_OPTICS=1` (or `SIM_FAULT=optics`) → self-test fail, cal ok:false,
    scan 500 sensor. **Verified end-to-end here** (HTTP + WS): healthy path still
    calibrates + scans a real curve (range 0.502); fault path refuses at every step.
- **UI fix — DONE.** Result screen read-aloud (TTS) + Share buttons overlapped:
  `PhytoTopBar` rendered the `actions` slot in a `Box` (z-stack). Changed to a
  `Row` (spacedBy xs) in `ui/components/ScreenScaffold.kt` — fixes every screen
  with multiple top-bar actions.

## Soil parameters (current — user corrections applied)
10 params, ALL derived from the **8-LED Vis–NIR reflectance only — NO pH/EC
probes** (user directive): organic carbon, moisture, clay, organic matter, CEC,
N, pH, EC/salinity, P, K. Each has a **confidence band** (bandLow/bandHigh).
Model: `SoilParameter{key,value,unit,level,note,bandLow,bandHigh}`.
- **Capability tags REMOVED** (user directive — no Measured/Derived/Estimate/
  Zonal labels in UI). `Capability` enum deleted. Result screen shows value +
  band + status chip + note only; "how to read this" note reworded (all-LED, no
  probes). Analyzer notes no longer suggest probes.
- Micronutrients (Zn/Fe/B/Mn/Cu) still excluded (light can't read them) — noted.
- Device serves only the reflectance vector; the tablet does all inference.

## Requested extras (done in Phase 2)
- Dotasara Agrotech branding at login (brand lockup + byline).
- Contact us section (`contact_*` strings are placeholders — replace with real
  Dotasara Agrotech email/phone/website/address).
- Manual/how-to section covering every feature the device needs.

## Build notes (this machine)
- Local JDK is 11 and there's no standalone Gradle → cannot build from this
  shell. Android SDK present at ~/Library/Android/sdk (has 34 + 36.1, not 35).
  Use Android Studio (bundles JDK 17 + Gradle; installs SDK 35 on first sync).
- Gradle wrapper jar not committed; Studio or `gradle wrapper` generates it.
- **Toolchain is pinned to a coherent set — DO NOT let a generic dependency
  bumper touch these** (one did, and broke the build with `Unable to load class
  com.google.devtools.ksp.gradle.KspTaskJvm`): Gradle 8.9 · AGP 8.7.3 · Kotlin
  2.1.0 · KSP **2.1.0-1.0.29** · Hilt 2.53.1 · Room 2.6.1 · compileSdk 35.
  **KSP's version string MUST be `<kotlin>-<ksp>` (same Kotlin prefix as `kotlin`)**
  — a bare number like `2.3.2` doesn't exist and won't load KspTaskJvm. Kotlin and
  KSP move in lockstep. The bad bump had also injected AGP-9-only flags
  (`android.builtInKotlin`, `android.newDsl`, …) into gradle.properties — removed.

## Portal deployment (Google Cloud) — current state 2026-07-30
Superseding the earlier `phytospex-git` service that was mistakenly created under
**"My First Project"** (id `shaped-totem-503912-k2`). That old project's resources
were identified and are being avoided; the intended production deployment now lives
under the correct **PHYTOSPEX** Google Cloud project, fronted by an external HTTPS
load balancer + custom domain.

**Architecture** (all in region `asia-south1` / Mumbai):
```
User → HTTPS → admin.dotasaraagrotech.in
     → External HTTPS Load Balancer (phytospex-admin-lb, IP 34.120.137.188, Premium tier, :443)
     → Backend service (phytospex-backend, protocol HTTPS, Cloud CDN off, logging on @100%)
     → Serverless NEG (phytospex-neg, endpoint type = Cloud Run)
     → Cloud Run service (phytospex-backend) → PHYTOSPEX portal app
```

**Resources created**
- Cloud Run service: `phytospex-backend` (asia-south1) — serverless, autoscales on requests.
- Serverless NEG: `phytospex-neg` (asia-south1) → Cloud Run `phytospex-backend`.
- External Application Load Balancer: `phytospex-admin-lb` — HTTPS frontend, port 443,
  IP `34.120.137.188`, Premium network tier.
- LB backend service: `phytospex-backend` — backend type Serverless NEG, protocol HTTPS,
  CDN disabled, logging enabled (sample rate 1 = 100%).
- Host/path routing: `admin.dotasaraagrotech.in` `/*` → backend `phytospex-backend`.
- Managed cert (Certificate Manager): `phytospex-admin-cert` — Google-managed, **global**
  scope, hostname `admin.dotasaraagrotech.in`, status **PENDING** (awaiting DNS auth).
  Replaces the old expired/inactive cert `admin-dotasaraagrotech-cert`.
- DNS authorization: `phytospex-admin-dns-auth`, domain `admin.dotasaraagrotech.in`,
  type `FIXED_RECORD`.

**Status:** everything created & wired **except SSL** — cert is PENDING DNS verification.

**REMAINING (do later) — DNS + SSL activation:**
1. At the DNS provider for `dotasaraagrotech.in`, add the ACME-challenge CNAME:
   - Type `CNAME`, Name `_acme-challenge.admin` (FQDN `_acme-challenge.admin.dotasaraagrotech.in`)
   - Value `6f5c7ecd-a922-4e9b-b992-58389d3d55fb.0.authorize.certificatemanager.goog`
2. Wait for `phytospex-admin-cert` to flip PENDING → **ACTIVE**.
3. Attach `phytospex-admin-cert` to the `phytospex-admin-lb` frontend (replacing the old
   `admin-dotasaraagrotech-cert`).
4. Point the site's public DNS `admin.dotasaraagrotech.in` A record at the LB IP
   `34.120.137.188` (separate from the `_acme-challenge` CNAME above).

**Confirmed on `phytospex-backend` (2026-07-30):**
- ✅ GCS persistence mount at `/data` + `DATA_DIR=/data` (db.js file store).
- ✅ Cloud Run **Max instances = 1** (single-writer JSON store).
- ✅ `TRUST_PROXY=true`.
- ✅ Latest deployed code includes the login-CSS fix
  (`[hidden]{display:none!important}` in `portal/public/styles.css`).

**Still to do (housekeeping, not blocking):**
- Superadmin: `admin@dotasara.local` / `STAFF_PASSWORD` (was `admin@2552`) — rotate off the
  plain env var and add a real-email admin.
- PHYTOSPEX project's id/number: not captured yet — record when known.
- Decide fate of the old `phytospex-git` service under "My First Project" (decommission?).
- IAM to re-check if builds/deploys start failing: runtime SA needs `storage.objectAdmin`
  on the bucket; build SA needs `cloudbuild.builds.builder` + `run.admin` +
  `iam.serviceAccountUser`.

## Portal — login hardening + add-staff bug fix (2026-07-30)
- **Bug fixed:** the admin panel's 15 s auto-refresh ticker (`public/app.js`) used
  to re-render the *active* view unconditionally, rebuilding its `innerHTML` — so
  every 15 s it wiped whatever you were typing into the **Add staff** (and Add org)
  form ("clears entry / can't write"). Ticker now calls a guarded `autoRefresh()`
  that **skips the Team view** (admin data isn't live) and **skips any view while a
  form field is focused**. Verified in-browser: old unconditional render → field
  emptied; new `autoRefresh()` → typed value survives; full add-staff flow still
  works end-to-end.
- **Brute-force lockout added:** new `portal/ratelimit.js` — in-memory, **per-email**
  failed-attempt counter (NOT per-IP: behind the Cloud Run LB `trust proxy` is on, so
  `req.ip` is X-Forwarded-For-spoofable; a per-account lock can't be evaded by rotating
  IPs). Default **5 attempts → 15-min lockout**, self-healing, with a "N attempts left"
  warning at ≤2 remaining. Tunable via env `LOGIN_MAX_ATTEMPTS` / `LOGIN_LOCKOUT_MINUTES`
  / `LOGIN_WINDOW_MINUTES` (lockout floored at 1 min). Applied to **both** staff login
  (`staff.js`) and grower login (`server.js`). Returns HTTP **429 + `Retry-After`**.
  Counters are process-local (fine at Max-instances=1) and **never** touch the JSON
  store; a `staff.login_locked` event is persisted **once per lockout only** (avoids
  disk-write amplification on the GCS-mounted store). Logic + HTTP flow verified here
  (Node unit test w/ clock monkeypatch + curl: locks on the 5th fail, blocks even the
  correct password while locked, other accounts unaffected, event written exactly once).
- **OTP** (email/SMS one-time code) considered but deferred — needs an email/SMS
  provider that isn't provisioned yet; rate-limiting is the dependency-free win now.
- Both working copies were in sync for these files; the fix was mirrored to the
  canonical copy too (`~/pcb phytospex/phytospex-app/portal/`).

## Phase D started — advisory grounding / RAG (2026-07-30)
First Phase D slice (☆ the moat): ground soil advice in authoritative sources so
doses are defensible, and hard-stop unsafe doses. Backend-only, fully Node-verified.
- **`portal/knowledge/agronomy.js`** — curated, source-attributed corpus: SHC/ICAR
  nutrient rating bands; per-parameter corrective actions (OC/N/P/K low, acidic +
  alkaline/sodic pH, high salinity) each with a **safe per-acre dose envelope**
  (min/typical/max), method, timing; 8-crop **N-P₂O₅-K₂O per-acre targets**
  (wheat/rice/maize/cotton/sugarcane/soybean/groundnut/potato); product nutrient
  contents (urea/DAP/SSP/MOP/SOP/AS/zinc/borax); citation catalogue (ICAR PoP, SHC,
  ICAR acid/sodic/micronutrient). **Values are representative seeds with source
  *attribution*, not verbatim quotes — to be replaced with page-cited passages / a
  vector index later.** Grounding keys on the qualitative *level* (unit-agnostic).
- **`portal/advisory.js`** — (1) `retrieve(query)` generic retriever (curated matcher
  now, swappable for embeddings) → ranked passages, deficiencies first; (2) `ground()`
  → passages + doseEnvelopes + cropNutrients + citations + a **`promptContext`** block
  the app injects to CONSTRAIN Gemini; (3) `validateRecommendations()` → converts each
  product dose to nutrient kg, sums vs the crop target, and **flags/clamps** anything
  past the safe ceiling (`ADVISORY_SAFE_MAX_FACTOR`×rec, default 1.5); amendments
  checked against their own envelope + clamped. Product-name normalization for loose
  LLM/app strings.
- **Endpoints** (Part E-ADV; grower **or** staff token): `POST /api/v1/advisory/ground`,
  `POST /api/v1/advisory/validate`, `GET /api/v1/advisory/sources`. Wired in `server.js`.
- **Verified here:** unit tests (retrieval ranking, prompt grounding, 500 kg-urea/acre
  over-dose flagged w/ safe max, lime 2000→clamp 800, under-dose "low", unknown product,
  product normalization) + curl E2E (auth gate 401, 400 on bad body, all 3 routes).
  Both portal copies in sync.
- **Remaining Phase D item-1:** app-side wiring (fetch grounding → inject promptContext
  into the Gemini call → clamp final doses via `/advisory/validate`); digitise verbatim
  sourced passages / vector index; state/regional overrides.

**Item 2 — economic optimization ✅ backend (2026-07-30):** `portal/economics.js` +
db `settings` store (`getSetting`/`setSetting`; store gained a `settings:{}` bucket).
- **Price book:** admin-editable ₹/kg per product (defaults for urea/DAP/SSP/MOP/SOP/
  AS/zinc/borax/gypsum/lime/FYM, indicative Indian retail; subsidised urea/DAP), persisted
  under settings key `fertilizerPrices`, merged over defaults with a `source` tag.
- **Ranking:** `evaluateItem`/`rankInputs` → cost/acre, nutrient kg, **₹/kg-nutrient**,
  transparent **benefit weight** (macros & pH 1.0, gypsum .95, micro .9, FYM .5 — Liebig +
  response tiers, NOT fabricated yields) → cost-effectiveness = weight÷₹.
- **Budget optimizer:** `optimizePlan` → greedy fund top-down under `budgetPerAcre`,
  **partial-fund** the cutoff input (divisible), defer the rest, scale by `areaAcres`.
- **Endpoints** (Part E-ECON): `GET /economics/prices` (any), `PUT /economics/prices`
  (staff admin, logs `prices.updated`), `POST /economics/plan` (any). Wired in server.js.
- **Verified:** unit tests (ranking order zinc>urea>mop>dap, ₹/kg-nutrient, greedy+partial
  budget, acreage scaling) + curl E2E (price GET defaults, admin PUT persists override +
  event, plan under ₹1500/ac funds zinc+urea full + MOP 54% partial + defers DAP, 400s).
- **Remaining item-2:** app wiring (cost plan vs `/economics/prices`, show buy order); real
  mandi/retailer price feed; per-crop yield-response coefficients (needs item-3 outcome loop).

**Item 3 — outcome loop ✅ backend (2026-07-30):** `portal/outcomes.js` + db `outcomes`
store (+ `anonymizeUserOutcomes` for DPDP).
- **Capture:** grower `POST /api/v1/outcomes` {crop, yieldValue, yieldUnit?, scanId?,
  plot?, followedAdvice?, inputsApplied?, rating?, note?}. Yield normalized to **kg/acre**
  (kg/quintal/tonne per-acre). If `scanId` is the caller's own scan, snapshots
  scanScore + geo-cell + flagged deficiencies for durable aggregation (survives erasure).
  Triggers a fleet retrain.
- **Model** (`buildOutcomeModel`, k-anon floored by `OUTCOME_MIN_SAMPLES`=3 /
  `OUTCOME_MIN_GROUP`=2): per-crop & per-region yield stats; **adviceEffect** (followed
  vs not, deltaPct); **scoreYieldCorr** (Pearson); **deficiencyResponse** per nutrient
  (corrected vs not — the response coefficient feeding item-2 ROI); adviceEffectOverall.
- **Endpoints** (Part E-OUT): grower `POST /outcomes`, `GET /outcomes/mine`; staff
  `GET /outcomes` + `/outcomes/model` (org-scoped via `visibleOutcomes`); any-auth
  `GET /outcomes/insights?crop=` (PII-free motivation). Fleet model now embeds an
  `outcomes` summary (`outcomes.summaryForModel()`; fleet→outcomes require, no cycle).
- **DPDP:** `DELETE /api/v1/me` also calls `anonymizeUserOutcomes` (drops userId, keeps
  the row for aggregate learning).
- **Verified:** unit tests (unit normalization, +35.5% advice delta, corr 0.99, N
  deficiency response, k-anon floor) + full E2E (grower register→scan→5 outcomes→staff
  model→insights message→fleet embed→erasure retains aggregate=5). Both copies in sync.
- **Remaining item-3:** app "report your harvest" screen + show insights; wire
  `deficiencyResponse` into the economic optimizer's benefit weights.

**Item 4 — disease/pest catalog ✅ backend (2026-07-30):** `portal/knowledge/pests.js`
(curated ~17-entry catalog across the 8 crops — rice blast/BPH/BLB/stem-borer, wheat
yellow-rust/aphid, maize FAW/turcicum, cotton whitefly/pink-bollworm, cane early-shoot-
borer/red-rot, soy YMV, groundnut tikka, potato late/early blight; each with symptoms,
favorable conditions, **cultural/IPM-first**, chemical options w/ active ingredient +
per-acre dose + **PHI** + caution, ICAR/SAU/CIB&RC citations) + `portal/pests.js`
(symptom/finding retriever: phrase + token + name/pathogen scoring, crop bonus applied
separately — a **crop match alone is NOT a match**; safe fallback to the crop's common
problems when no symptom signal; ranked candidates w/ confidence).
- **Grounds the Gemini leaf check** the same way advisory.js grounds soil advice — the
  app posts the AI `findings` and gets a defensible, treatment-linked ID. Advisory only,
  never an autonomous spray instruction; strong safety disclaimer + PHI everywhere.
- **Endpoints** (Part E-PEST, grower or staff): `POST /api/v1/pests/identify`,
  `GET /api/v1/pests/catalog?crop=`, `GET /api/v1/pests/:id`. Route order: catalog before
  `:id` so it isn't shadowed. Wired in server.js.
- **Verified:** unit (potato late-blight from real findings conf 1, cotton/maize/wheat,
  crop disambiguation, name mention, rice fallback ≤0.2 conf, tomato cross-crop shared
  entry) + curl E2E (401 no-token, identify, catalog count, detail, 404, 400). Both copies
  in sync; canonical boots clean.
- **Remaining item-4:** app wiring (camera findings → `/pests/identify` → show plan);
  broaden catalog + verbatim label/PHI; optional pesticide pricing for costed spray plans.

**Other Phase D items not started:** public API + integrations, full DPDP
(residency/retention automation/audit/DSR).

## F10 — grounded advisory wired into the app ✅ (2026-07-31)
The app half of the moat: Phase-D grounding was backend-only until now, so the
farmer still saw ungrounded Gemini advice. Authored in the deploy copy, mirrored
to `~/pcb phytospex/`.
- **`data/advisory/AdvisoryApi.kt`** — Retrofit surface for Part E-ADV
  (`/advisory/ground`, `/advisory/validate`) + DTOs. Field names verified against
  the portal's real wire JSON, not just the contract doc.
- **`data/advisory/AdvisoryRepository.kt`** — `ground()` fetches the source-cited
  `promptContext`; `clamp()` turns each recommendation into `{product, dosePerAcre}`
  (reusing `FertilizerCatalog.match` + `DoseParser.firstKgPerAcreMid`, so the
  costing, the guard and the validator all agree on "how many kg"), posts them, and
  rewrites any dose the portal capped. **Never drops, reorders or invents a
  recommendation**; every failure path returns the input unchanged.
- **Three narrowing layers** in `SoilAdvisor.enrich`: `ground` (constrain the model)
  → `clamp` (portal cuts to the sourced max) → `DoseGuard` (local, unconditional,
  works offline — deliberately still last).
- `GeminiClient.adviseSoil` takes an optional `grounding` block; when absent the
  prompt is byte-identical to before, so the no-portal path is unchanged.
- `SoilResult.advisorySources` (new, defaulted) carries the citations. Results are
  stored as a **JSON blob**, so this needed no Room migration — old rows decode to
  an empty list. Feeds H16 later.
- **Verified:** 11 new unit tests (`AdvisoryRepositoryTest`, mockk; `PortalConfig`
  pinned via `mockkObject` so the suite doesn't depend on `local.properties`) — full
  suite 51/51 green; plus a node script driving the **real** `advisory.js` corpus
  with the app's exact payload, confirming `ParamKey`/`ParamLevel` enum names match
  the corpus keys, all 10 `FertilizerCatalog` ids normalise, lime 5000→800 clamps
  and urea 400 flags N `excessive`.
- **Not yet done:** end-to-end from a running app against a deployed portal (that
  path is blocked on `G02` SSL anyway). Retrofit ser/deser is covered by DTO-vs-wire
  comparison, not a live round trip.

> ⚠ **Fixed a pre-existing compile break** in `data/device/BleProvisioning.kt`: the
> KDoc contained `an *encrypted*/bonded link` — the `*/` closed the comment early
> and the rest parsed as code. **The committed app did not compile before this.**
> Worth knowing that `android-app` had no build verification in CI (`C03`).

## Track K — public website built ✅ (2026-07-31)
New property at `PHYTOSPEX/website/`, mirrored to `~/pcb phytospex/`. **Astro 7,
static, zero client JS, EN + हिन्दी.** Stack was a genuine fork in
PLATFORM_ROADMAP ("Next.js **or** Astro"); Astro chosen because K09's 3G promise
is measurable and Astro ships no JS by default. Hindi built in from day one so
K03 is a content drop, not a routing rebuild.
- **Delivered:** K01 (brand system), K02 (marketing site — home, products,
  how-it-works, about, contact, legal hub, privacy, terms, 404), K04
  (catalog-driven pages). K09 and K14 are partial.
- **Measured, not claimed:** 0 JS files, 4.2 kB gzipped home, 284 kB whole site,
  19 pages. No webfont — platform sans, same reasoning as the app.
- **K09 structured data:** canonical + full hreflang (both locales + x-default) +
  OG on every page; `Organization` sitewide, `Product` + `BreadcrumbList` on
  product pages, locale-aware `HowTo` on how-it-works; sitemap + robots.txt.
  All 25 JSON-LD blocks validated as parseable. **Only open K09 item is
  `og:image`** — needs a 1200×630 raster and there is no SVG→PNG converter or
  `sharp` here; not worth a 30 MB native dep for one image.
- **K14 partial:** `/legal` indexes a DPDP privacy notice + website terms of use,
  both carrying a visible *draft* notice (A01 open, no counsel review per
  P05/P13). Terms are scoped to the **website, not a sale** — no storefront, no
  entity to contract as. Its §2 (agricultural info is not professional advice) is
  the clause A13 should firm up. Refund/shipping/warranty deliberately absent —
  nothing to govern until there is a checkout, and `/legal` says so.
- **`src/data/products.ts` is the catalog.** Every product page, nav entry,
  sitemap URL and schema block generates from it; no template names PHYTOSPEX.
  Commerce fields are shaped like I03's schema so the swap is a change of
  *source*, not templates.
- **i18n:** `/` EN, `/hi/` HI, one template each via a `[...locale]` rest param.
  `hi.ts` is typed against `en.ts` — **a missing translation is a build error.**

> ⚠ **The app palette fails WCAG AA as web text.** Measured across all pages:
> `--ink-muted` #8a8172 gives 2.9–3.3:1 on our beiges, and cream on `--sage` is
> 3.42:1 on the primary button. Since P15 commits to WCAG, the website darkens
> two tokens — `--ink-muted` → #6a6358, button → `--sage-dark` (4.89:1) — plus new
> `--link`/`--link-hover`. `--sage` is unchanged for graphics. **The app has the
> same issue and has not been audited** (it does ship a high-contrast variant).
> Worth an F14 pass.
- Also verified across all 18 routable pages in both locales: AA contrast, no tap
  target under 24 px, no horizontal scroll at 375 px, exactly one `h1`, no
  heading-level skips, canonical + hreflang present. Dark mode renders.
  Tap-target fix worth remembering: a bare `p > a:only-child` / `dd > a:only-child`
  rule gives standalone links a hit area without padding inline prose links.
- **Deliberately not built:** K05 enquiry form — nowhere for a lead to land
  (I22/I04 absent) and PLATFORM_ROADMAP §3 makes Turnstile + phone-OTP mandatory
  before accepting one. Contact page offers direct email; form labels are already
  translated, flip `leadCapture.endpoint`. K06/K07 blocked on Phase 1 + P01/P02.
- **Copy is constrained by two open phases:** H07 (no lab calibration → no
  accuracy claims, limitation stated on home + product) and P01/P02 (uncertified
  → pilots offered, no price, no checkout). `company.ts` keeps CIN/GSTIN/address
  as `null` since A01 is open; templates omit null fields rather than inventing a
  registration number on a privacy policy.

## Track J — HR portal built ✅ (2026-07-31)
New service at `PHYTOSPEX/hr-portal/` (Node + Express, own store, own origin,
port 4200), mirrored to `~/pcb phytospex/`. **52/52 tests green.**
- **Built:** J01 employee master + org chart, J02 onboarding/offboarding, J03
  attendance, J04 leave, J11 assets. Plus working subsets of three dependencies
  that did not exist: **B07** (RBAC matrix), **B09** (hash-chained audit),
  **D08** (PII classification) — all three bumped ⬜→🟡 in MASTER_PROGRAM.
- **Every Track J dependency was unbuilt** (B04/B07/B09/B10/B12/D08/A10/A01), and
  PLATFORM_ROADMAP says the identity spine must precede the HR portal. Resolution:
  build the non-crown-jewel core with the controls baked in, and refuse the rest.
- **The four properties, all test-proven:**
  1. **MFA mandatory** — sessions are two-state (`mfaOk`); a password-only session
     reaches *nothing* but the TOTP routes. Replay-protected via stored step.
  2. **Restricted PII refused, not stored** — Aadhaar/PAN/bank/salary/health hit a
     422 at the boundary, incl. nested + renamed keys (`profile.bank_account_no`).
     Storing them needs J08 + B10; a plaintext JSON file would be a DPDP breach.
     Stored-but-sensitive fields (phone/DOB/address) are masked unless admin/self.
  3. **Offboarding actually revokes** — disables the account + kills all sessions
     immediately; everything outside this service becomes an access checklist item
     and **the workflow cannot close while any access item is open** (B19 hook).
  4. **Reads are audited**, not just writes — "who opened whose record" is the DPDP
     question. Denied attempts logged too.
- **Blocked surfaces return 501 naming their blockers** (not 404): `/api/v1/payroll*`
  → J05/A10/A01/J15, `/api/v1/documents*` → J08/B10/D08. `GET /api/v1/capabilities`
  reports built-vs-blocked + caveats at runtime.
- **Key separation:** this service reads `HR_MFA_KEY`, *not* the grower portal's
  `MFA_KEY` — a tier-T2 compromise must not decrypt tier-T4 second factors.
  `auth.js`/`ratelimit.js`/`totp.js` are copied from `portal/`; B04 unifies them.

> ⚠ **Bug found and fixed while testing:** `verifyTotp()` returns the matched
> **step number**, not an object. The route wrote `hit.step` (undefined) into
> `totpLastStep`, which silently disabled replay protection — `afterStep != null`
> never fired, and a stolen code stayed valid for its whole window. Tests caught
> it; the fix is to store the returned number directly.
> **Checked the grower portal: it is not affected — `portal/totp.js` exists but
> nothing calls `verifyTotp` yet (B02 is 🟡: module written, not wired).** When it
> is wired into `portal/staff.js`, avoid the same trap.

> ⚠ Audit chain is **tamper-evident, not tamper-proof** — anyone who can write the
> store can recompute the chain. B09 proper needs an append-only sink outside the
> trust boundary (Cloud Logging + retention lock). Tests prove edit *and* delete
> are detected, but don't mistake that for prevention.

## Track I — sales portal built ✅ (2026-08-01)
`PHYTOSPEX/sales-portal/` — **zero dependencies** (node:http + node:sqlite, no
Express, no npm packages), port 4300. **58/58 tests green.**
- **Built:** I01 money engine, I02 auth/RBAC/audit, I03 catalog, I04 customers +
  GSTIN, I05 serial lifecycle, I06 bulk import, **I08 GST tax invoice**, I09 PDF,
  I11 payments/aging, I12 dispatch/warranty, I14 partial (GST summary).
- **I01 was already written** (money.js + db.js, 226 lines) and was good —
  integer paise, correct CGST/SGST split, `sequence` table ready. Built on it.
- **Five tested guarantees:** integer paise; gapless numbering allocated *inside*
  the insert transaction (a failed invoice does NOT burn a number — tested);
  invoices immutable (no PATCH route exists — tested that PATCH/PUT/DELETE 404);
  issued documents are snapshots (re-pricing a product does not restate an old
  invoice — tested); duties separated (`sales` can't issue, issuing ≠ collecting).
- **Deliberate refusals:** no company GSTIN → invoicing blocked (A02 gate);
  GSTIN-vs-stateCode conflict → 400; changing customer state after invoicing →
  409; overpayment → 409; **inter-state >₹50,000 without an e-way bill → 409**
  (I17 unbuilt, so dispatch won't silently let a truck leave; `acknowledgeNoEway`
  is audited against the user).
- **PDF is hand-written** (`lib/pdf.js`, ~150 lines, PDF 1.4 + base-14 Helvetica)
  because zero-dep. **WinAnsi cannot encode ₹** → transliterated to "Rs."; a
  Devanagari invoice would need an embedded font.

> ⚠ **No MFA on this portal** — the HR portal enforces TOTP, this one doesn't.
> Wrong for a money system; deliberately blocked on B04 rather than growing a
> third bespoke MFA. **It MUST sit behind IAP until then.**

> ⚠ **I10 credit notes are missing**, so a *paid* invoice cannot be corrected
> in-system. Void works only while unpaid. This is the most important next gap.

Two bugs caught by testing, both worth remembering:
- The UI's PDF link was a plain `<a href>` — it 401'd because a bearer token
  can't ride on a navigation. Fixed by fetching with auth → blob URL.
- The PDF's numeric columns were derived from *left* offsets and the GST% cell
  collided with the taxable amount. Now defined by **right edges**, with a
  regression test that parses the content stream and asserts no two texts on the
  same baseline overlap.

## E08 + E10 — factory test & serial provisioning ✅ (2026-08-01)
Firmware compiles clean (**RAM 20.3%, Flash 75.3%** of 1.9 MB — watch that).
New: `Factory.h/.cpp`, `SerialScheme.h`, `tools/eol.js`, `tools/test_serial.cpp`.
- **Why together:** a unit is only "born" when it has *passed test* AND been
  given an identity recorded off-device. Splitting them lets an untested board
  ship, or a tested one lose its paperwork.
- **The loop is closed and verified end-to-end** against the mock:
  EOL test → serial → provision → `eol-batch.json` → sales-portal `I06` import →
  unit sits in commercial inventory as `in_stock`. That was the whole point of
  building I06 first.
- **E08 walks all 8 channels** (LED-off vs LED-on delta each), so one dead LED
  fails. `Optic::probe()` only tests channel 0 — fine for field health, useless
  for EOL — so I added `Optic::channelProbe()`. EOL is all-or-nothing; field
  health still tolerates `OPTIC_MIN_WORKING_CHANNELS`.
- **Defence in depth:** the *device* refuses to provision without a passing
  self-test on record, not just the tool. Bypassing `eol.js` gets you nothing.
  Provisioning is one-time; reset is logged.
- **Factory endpoints are token-gated** — `sha256(AP_KEY_SALT ‖ "FACTORY" ‖ mac6)`,
  8 chars. Routes are inert in the field and a token for one unit is useless on
  another. Threading respected: self-test drives LEDs/SPI so it goes through the
  command queue; provisioning is a small NVS write done inline (NVS is
  thread-safe) so the jig gets a real error back.
- **Serial: `PHX-<HW>-<YYWW>-<NNNN><C>`** e.g. `PHX-C2-2631-0042F`. Position-
  weighted check char catches **every** adjacent transposition and 376/406
  single-char errors. Lives in `SerialScheme.h` — Arduino-free so it compiles on
  a host, and `eol.js` mirrors it; both assert the *same reference vectors*, so
  firmware and line tool cannot silently disagree about what a serial is.
- Mock device gained the full factory surface (`DEAD_CHANNEL=n`, `NO_OPTICS=1`
  force failures), so this is all testable with no hardware.

> ⚠ **The "no 0/O/1/I/L" comment in `Sensors.cpp` is wrong** — the 32-char
> alphabet *does* contain **L**. The design is still sound (1 and I are both
> absent, so L has no confusable), and it must stay 32 chars for the mod-32
> check character. **Do not "fix" the alphabet** — it is the same one that
> derives AP passphrases, so changing it invalidates passphrases already
> printed on labels.

> ⚠ `FACTORY_TILE_REFLECTANCE` (0.50) and `FACTORY_TILE_TOLERANCE` (0.08) in
> `config.h` are **placeholders**. Measure against the real tile and known-good
> units before `--tile` is used as a pass/fail gate.

## GCP deployment state (2026-08-01)
Project **`shaped-totem-503912-k2`**, all on ONE load balancer at
**34.120.137.188** (host-based routing, not one LB per service).
- DNS is at **Squarespace** (`nsa1-4.squarespacedns.com`), *not* Cloud DNS — the
  API is disabled. Records must be edited there; I cannot change them.
- Certs: `phytospex-admin-cert` (admin), `hr-cert`, `web-cert` (apex + www) —
  **all ACTIVE**. A stray `admin-dotasaraagrotech-cert` is stuck PROVISIONING and
  unattached; harmless, worth deleting.
- LB: url-map `phytospex-admin-lb` → backend `phytospex-backend` → serverless NEG
  `phytospex-neg` → Cloud Run `phytospex-git` (asia-south1). HTTP:80 catch-all
  301s to HTTPS via `https-frontend-redirect`.
- Secrets created: `hr-mfa-key`, `hr-admin-password`. Bucket
  `gs://shaped-totem-503912-k2-hr-data` for the HR store (Cloud Run disk is
  ephemeral — HR data would be lost on every revision without it).
- **gcloud installed via Homebrew** at `/opt/homebrew/share/google-cloud-sdk/bin`
  (not on PATH by default — export it).

## Track C + D — CI/CD, container hardening, cert monitoring, PII registry ✅ (2026-08-01)
**C03, C05, C17, D08, D11 done.** Every gate was negative-tested — a gate that
cannot fail is decoration.

**C03 — CI (4 workflows, `.github/workflows/`).** There was none at all.
- `ci.yml` — portals + website + containers + the D08 gate, path-filtered
- `android.yml` — exists because **the app on `main` did not compile** (the
  `*/`-in-KDoc bug). Compile runs as its own step so that failure is reported
  as itself, not buried in a test log.
- `firmware.yml` — host serial test, pio build, **and a cross-implementation
  check**: C++ and `eol.js` must emit identical serial vectors, else units get
  labelled with numbers the device rejects. Also runs the full EOL flow against
  the mock, including asserting a dead-channel board is refused.
- `endpoints.yml` — daily, see C17.
- Budget gates that will actually bite: website **0 JS files / <12 kB gzipped /
  <800 kB total**, firmware **<96 % of the OTA partition**, sales-portal
  **zero dependencies** (it was a design commitment; now enforced).

> ⚠ **`android-app` had no Gradle wrapper** — that is why the build wasn't
> reproducible and CI couldn't run it. Generated `gradlew` + `gradle-wrapper.jar`
> pinned to 8.13. Do not delete these.

**Grower portal had ZERO tests** despite being the live service. Added
`portal/test/smoke.js` (10 checks: `/healthz`, anonymous access refused on three
endpoints, brute-force lock engages, advisory corpus grounds + clamps, security
headers). To make it testable, `portal/server.js` now guards `listen()` with
`require.main === module` and exports `{ app }` — the pattern the other two
portals already used.

**C05** — all three images ran as **root**; sales-portal had no Dockerfile at
all. All now `USER node`. CI builds each image and asserts `id -u != 0`.
Sales-portal's image pins **node:22** (node:sqlite needs ≥22.5; it fails at
require time on 20).

**C17** — `scripts/ops/check-endpoints.sh`, network-only, **no GCP credentials**.
That is deliberate: a cert can read ACTIVE in the console while the LB serves the
wrong one for a hostname. Daily workflow; exit 1 = expiring, 2 = down.
> ⚠ `timeout` is GNU coreutils and **does not exist on stock macOS** — it silently
> broke the first version (every host read "TLS FAILED"). Script now falls back
> gtimeout → bare. Same trap bit a docker command earlier the same day.

**D08/D11** — `shared/data-classification.json` + `scripts/ops/check-classification.js`.
The registry covers every persisted field in all four services; the gate parses
sales-portal's **actual SQL DDL** so drift is caught exactly (portal/hr are JSON
stores, so collections-only until D01). Verified: adding an `aadhaar_number`
column fails CI.

> **Modelling correction the gate itself surfaced:** I first classified
> `employees.name` as `sensitive`, which contradicted `pii.js`. `pii.js` was
> right. The registry was conflating two different axes — **`class`** governs
> handling (masking/encryption) and **`personalFields`** governs DPDP obligations
> (export/erasure). An employee's name is personal data that must appear in a
> DPDP export but must NOT be masked, or the org chart breaks. Both axes now
> exist separately.

Also captured: `sales-portal.customer.pan` is the **only** field classified
`restricted` anywhere, and it is stored in plaintext — it needs J08+B10. The
registry flags it on every run.

## Track O — analytics: started, but mostly blocked on DATA not tooling (2026-08-01)
All 8 phases nominally need `D03` (BigQuery) ← `D01` (Postgres) ← `C06` (paid
Cloud SQL). **But the real blocker is that there is nothing to analyse**: 0
customers, 0 invoices, 0 farmer outcomes. Eight dashboards over zero data would
be empty shells that look like progress. Did the two pieces with real value:

**O04 🟡 — found and fixed a serious over-claim in the outcome loop.**
`compareGroups()` would emit a yield-lift **percentage from 2 plots vs 2 plots**,
with no interval and no significance test — and `/api/v1/outcomes/insights`
served it to *growers* as "Growers who followed PHYTOSPEX advice yielded about
X% more". This is the same failure mode as the calibration overclaim, in the one
phase whose deliverable is literally "evidence that the product improves yield" —
i.e. the number destined for marketing and pitch decks.
- Added `MIN_EFFECT_N` (12/arm), **separate from** the k-anonymity `MIN_GROUP`
  (2). The privacy floor stops a number identifying one farmer; it does nothing
  to stop it being meaningless. Two different jobs, two different constants.
- Welch's t-test + **95% CI** on the difference; `reportable` is false when the
  interval includes zero. Group means still shown for transparency, delta
  suppressed.
- Everything now carries `observational: true`. Followers **self-select** — more
  engaged, better resourced, better land — so even a large significant delta is
  an association. Proving causation needs a randomised/matched design.
- `portal/test/outcomes.js` — 12 tests, the interesting ones being the refusals:
  2v2 emits no figure however big the gap, and overlapping groups at n=20 are
  refused even though a naive mean difference would look like a result.

**O01 🟡 — `scripts/ops/kpi-snapshot.js` + `shared/metrics.json`.**
Reads the ACTUAL stores (portal JSON, sales SQLite, HR JSON) instead of waiting
for a warehouse — at this volume the whole company fits in three small files.
Metric definitions live in `shared/metrics.json` so the definitions port to SQL
unchanged when D01/D03 land; only `source` changes.
> Design rule enforced in code: **it never invents a number.** Missing store →
> "no data"; uncomputable → "blocked by M01". A dashboard of confident zeros is
> worse than an honest blank, because zeros look like measurements. Verified by
> running it with all three stores absent.

**Genuinely blocked, not skipped:** O02 (needs a CRM, I22 — doesn't exist),
O05 (needs landed unit cost, M01 — no BOM exists), O07 (needs O02), O03 (needs
D04), O06/O08 (need D03). `metrics.json` records `gross_margin_per_unit` and
`lead_conversion_rate` as explicitly uncomputable so nobody quietly estimates them.

**Portal test count is now 22** (10 smoke + 12 outcomes); `npm test` runs both.

## B02/B03/B06 — the money portal finally has a second factor (2026-08-02)

The sales portal held money, issued legal documents and had **no MFA**. Fixed,
along with the reasoning that kept it that way.

**The inverted dependency was the actual bug.** `sales-portal/routes/staff.js`
said MFA was "blocked on `B04` (central identity)", and the README repeated it.
But MASTER_PROGRAM has **B04 depending on B02**, not the reverse. That inversion
is why the one service holding money stayed single-factor the longest, while the
HR portal — which holds no money — had mandatory TOTP from its first commit.
Building the `id.` SSO front door first (L effort, and a new internet-facing
single point of failure for all three portals) would have left the money portal
unprotected for the whole build.

**What was built instead — `shared/identity/`.** One implementation of TOTP,
scrypt passwords, AES-256-GCM secret encryption and the session state machine,
consumed by both T4 portals. That single-implementation property is the
*substance* of central identity; the HTTP front door is a later, smaller job
that will have no auth logic of its own to get wrong.
- Deliberately framework- and storage-agnostic: `session.evaluate()` takes plain
  booleans, not an account row, so an Express service with a camelCase JSON
  store and a zero-dependency `node:http` service with snake_case SQLite share
  it unchanged. Sales portal is still zero-dependency — `shared/identity`
  imports `node:crypto` and nothing else.
- **Keys stay separate**: `HR_MFA_KEY`, `SALES_MFA_KEY`, `MFA_KEY`. Three
  services, three keys — one compromised store must not yield another's factors.
  `createSecretBox({ keyEnv })` refuses to be constructed without a key name, so
  sharing a key by accident isn't possible.
- HR migrated onto it; `hr-portal/lib/totp.js` is now a 20-line binding. Its 52
  checks stayed green throughout, which is what made the migration safe to do.

**Enforcement is at the session layer, not per route.** A password-only session
is `mfa_ok = 0` and `requireAuth` refuses it, so a route added tomorrow is
protected by default. Plus B03 recovery codes (single-use, SHA-256 at rest) and
B06 step-up: invoice void and staff creation demand a factor presented in the
last 5 minutes, which is the control that limits an unattended logged-in laptop.

**Sales portal: 58 → 69 checks.** The ones that matter are refusals: a
password-only token is refused by every endpoint tried; a used TOTP code cannot
be replayed even in a fresh session; a failed enrolment leaves the factor
disabled; a recovery code works exactly once; an hour-old session cannot void an
invoice and a *wrong* step-up code does not restore it. Also added the published
RFC 6238 vectors — the previous tests proved the implementation agreed with
itself, which is compatible with every authenticator app rejecting it.

**Both gates were mutation-tested.** Forcing `mfaOk: true` turned 3 checks red;
forcing the step-up branch to `false` turned 1 red. A gate that cannot fail is
decoration, and neither of these is.

### Three things I got wrong or nearly shipped

**1. I nearly shipped a container that crashes on deploy.** The relative
`require("../../shared/identity/...")` works on this laptop, but all three
Dockerfiles did `COPY . .` with the *service directory* as build context, so
`shared/` would not exist in the image. Every test would have passed and the
service would have died at require time on Cloud Run. Fixed by moving the build
context to the repo root (`docker build -f sales-portal/Dockerfile .`) and
mirroring the repo layout in the image — `/app` is the service, `/shared` is the
repo's `shared/`, so `../../shared/...` resolves identically in both places.
Verified by actually building all three images: uid 1000, `/shared` present in
the two that need it and **not writable by the runtime user**, and the running
container returns `401 mfa_required` for a correct password. Also added
`shared/**` to the sales and HR CI path filters — otherwise the one place where
a bug reaches every staff portal at once would have been the least tested.

**2. The D08 classification gate was blind to migrated columns.** It parses
`CREATE TABLE` blocks out of `db.js`, so the five columns B02 added to `staff`
via `ALTER TABLE` — **including `totp_secret`, the shared secret of the second
factor** — were invisible to it. It reported "staff — all 6 columns classified"
and exited 0. The most sensitive new fields in the change sailed straight
through the check whose entire purpose is catching new persisted fields. A gate
that cannot see the thing it guards is worse than no gate, because it reads
green. `check-classification.js` now parses `addColumns(...)` too; negative-
tested by adding a fake `sneaky_pii` column and confirming exit 1. All 7 new
columns are now classified, with `totp_secret`/`totp_pending`/`recovery_json`
as `credential`.

**3. A stale error message would have sent an operator down a dead end.**
`hr-portal/routes/auth.js` told them to set `HR_TOTP_KEY` when the code reads
`HR_MFA_KEY`. It now interpolates the variable the code actually reads.

### Still missing — do not let these read as done
- **B04 proper does not exist.** Staff still sign in separately to each portal;
  onboarding and offboarding are still three jobs. Kept ⬜ for that reason.
- **B02 is not ✅.** The *grower* portal's staff side is still single-factor.
- **B03 has no admin reset path.** Lose the phone and all ten recovery codes and
  there is no recovery route.
- **Sessions never expire (B08).** No idle timeout, no absolute timeout, no
  device list, no revoke-all. A token is valid until logout or password change.
- **Session tokens are stored raw** in `staff_token`, not hashed. A read of the
  database file yields usable sessions. Cheap to fix; belongs with B08.
- **No IAP in front of either T4 portal (B12).**

## B02 ✅ B03 ✅ B08 ✅ — all three staff portals, same spine (2026-08-02)

Second chunk of the same day. Closed the four gaps the previous section listed
as "do not let these read as done".

**B02 ✅ — the grower portal was the embarrassing one.** It shipped a complete,
correct 168-line RFC-6238 `totp.js` that **nothing imported**. Staff signed in
with a password and got a fully privileged token; the file made the portal look
like it already had a second factor. Dead code that reads as a control is worse
than no code, because it stops anyone looking. It is now a 27-line binding to
`shared/identity` and is actually wired into `staff.js`.
- All three portals now enforce mandatory TOTP at the session layer.
- Closed a **side door**: `server.js` had an `anyAuth` guard accepting a grower
  *or* staff token for fleet reference data. It resolved the staff token
  directly, bypassing the MFA check entirely. A half-authenticated staff token
  would have reached fleet data through it. Now checks `mfaOk`, and there is a
  test that would have caught it.
- **Growers are deliberately excluded.** They are customers, often on a shared
  or feature phone. Forcing an authenticator app on a farmer would lock them out
  of their own soil data. B02 is about staff, who hold other people's records.

**B03 ✅ — audited admin MFA reset on all three.** The recovery path of last
resort, and also the cleanest insider attack there is: reset a colleague's
factor, enrol your own app at their next sign-in, and you are them. So it is
admin-only, org-scoped on the grower portal, **step-up protected** (a fresh
code from the admin doing it), it **kills every session of the target** so a
stolen session cannot outlive the reset meant to recover from it, and it never
sets a factor — enrolment is forced instead, so the admin never holds their
secret.

**B08 ✅ — sessions expire, and tokens are no longer stored raw.**
- Idle 30 min, absolute 12 h, both overridable per service. The absolute limit
  is the one that matters: a continuously-active session was previously
  immortal, and there is a test asserting that constant activity does **not**
  extend one past 12 h.
- `expiryState` **fails closed** — a session whose age cannot be determined is
  expired, not trusted. The permissive reading turns one missing timestamp into
  a credential that never dies.
- Expiry is checked **before** the MFA state, so an expired session is told
  "sign in again", never offered the "just re-verify your factor" shortcut.
- Expired sessions are **deleted**, not merely refused, or the row lingers
  forever.
- Device list + revoke-others on all three. The session id is the token *hash*,
  which is safe to expose and cannot be used to sign in.
- **Token hashing:** SHA-256, not scrypt — a token is 192 bits from a CSPRNG, so
  there is no guessable preimage and a KDF would only add a slow hash to every
  request. The property bought is "reading the store yields no usable sessions",
  and a fast hash gives that in full.
- The pre-existing plaintext stores (`sales_portal.staff_token`, the grower
  portal's `staffTokens` map) were **dropped, not migrated**. Every token they
  held had been sitting readable on disk, so all of them are compromised by
  definition. Everyone signs in again once; that is the cheap half of the trade.

**Also fixed en route:** HR's password change re-created the session under the
**same bearer token**. A password change is what someone does when they think
they have been compromised — precisely the moment the old credential must stop
working. The token is now rotated and returned.

**Test counts: portal 22 → 30, sales 69 → 79, HR 52 → 61.** Every gate was
mutation-tested: disabling expiry turned 1/4/2 checks red across the three
services, making `hashToken` an identity function turned 4 red, and opening the
grower portal's MFA gate turned 4 red.

### What I got wrong this round

**1. I would have shipped a broken grower-portal container — again.** In the
previous chunk I left `portal/Dockerfile` without `COPY shared/`, with a comment
saying to add it "when the grower portal adopts the spine". It adopted the spine
an hour later and I nearly forgot. Caught it, fixed it, and verified by building
all three images and booting the portal container: `/shared/identity` present,
uid 1000, not writable by the runtime user, and a correct superadmin password
returns `401 mfa_required` over HTTP.

**2. I broke a second UI and only found it by looking.** Exactly the same defect
as the sales portal: the admin panel called `startApp()` straight after the
password step, so every staff member would have been locked out of a portal that
was "working". Added the enrol/recovery/verify steps and drove both paths in a
real browser — wrong code refused, right code admitted, returning user routed to
verify rather than enrol.

**3. I used the wrong permission name in HR.** Wrote `rbac.require("staff:manage")`
— the sales portal's vocabulary — where HR uses `account:manage`. It failed
*closed* (HR's `can()` denies unknown permissions by default) so no access was
granted, but the route would have been unusable by everyone including admins.
The deny-by-default is why this was a broken feature rather than a hole.

**4. Two test-authoring bugs, both from the replay guard.** Fixed-offset TOTP
codes are not reliable: two steps ahead falls outside the ±1 window, the same
step is refused as a replay, and consuming a future step burns the window for
the rest of the run. A failed step-up then left a session stale and cascaded
into an unrelated void test. The helpers now roll `totpLastStep` back to
simulate the 30 seconds a real user would have waited — the replay guard itself
is still proven separately, against the live route.

**5. The D08 gate was blind to migrated columns** — carried over from the
previous chunk and fixed there; this round it earned its keep immediately,
catching `staffSessions`, the renamed `staff_token`, and the five new
`staff` TOTP fields in the grower portal.

### Still missing — do not let these read as done
- **B04 does not exist.** Staff sign in separately to three portals; onboarding
  and offboarding are still three jobs.
- **B06 🟡.** Invoice void, staff creation and MFA reset demand a fresh factor.
  Payroll and bank-detail changes do not — because neither exists yet.
- **The three MFA keys are not set in production.** `MFA_KEY`, `SALES_MFA_KEY`,
  `HR_MFA_KEY`. Without them TOTP still works and the secrets are stored in
  **plain text**; each service warns on boot and in `/capabilities`. Wiring them
  into the deploy is **B10** and it is now the highest-value ops task.
- **No IAP in front of either T4 portal (B12).**
- **Sessions are per-service.** Revoking on one portal does nothing to the other
  two — that is B04's job.

## B01 ✅ — the first-run password is no longer permanent (2026-08-02)

Third chunk of the day. B02 was marked ✅ while its own dependency B01 sat 🟡,
which is incoherent, so B01 was the obvious next piece.

**The defect was the same shape as the dead `totp.js`.** The HR portal set
`mustChangePassword: true` on the seeded admin and *returned it in the API* —
and enforced it **nowhere**. The bootstrap password, the one printed to a deploy
log, worked forever. A flag that looks like a control and is checked nowhere is
worse than no flag, because it stops anyone asking the question. The grower and
sales portals did not even have the field.

**Now enforced at the session layer**, next to the MFA check, so it covers every
route by default. Exempt: change-my-password, who-am-I, sign-out — enough to
comply or leave, and nothing else. Applies to admin-created accounts too: if
somebody else chose your password, they know it, so it is a shared credential
until you replace it.

**`shared/identity/password.js` → `loadBootstrapPassword`**, preference order:
1. `*_PASSWORD_HASH` — a scrypt `salt:hash`. The service never sees the
   plaintext. `scripts/ops/hash-password.js` generates it (input never echoed).
2. `*_PASSWORD_FILE` — a mounted secret. Plaintext exists only in the container
   filesystem, not in `--set-env-vars` or `gcloud describe`.
3. `*_PASSWORD` — legacy, and **refused outright when `NODE_ENV=production`**.
4. nothing — generate and print once.

Refusing plaintext in production is what makes the phase's "no plain
`STAFF_PASSWORD`" literally true rather than aspirational, and it costs nothing
in running systems: the bootstrap path only executes when the account store is
empty, so only a *fresh* production deploy is affected. Verified against the
built image: `docker run -e SALES_OWNER_PASSWORD=… ` exits with the error naming
the hash and file alternatives. A malformed hash and an unreadable secret file
both fail loudly too — the dangerous failure mode is quietly generating a random
password while the operator believes their secret is in use.

**Also changed:** the sales and grower portals now ROTATE the session token on a
password change instead of killing every session including the current one.
Killing it forced an immediate re-login, and the TOTP code just used is spent —
locking the operator out for up to 30 seconds at exactly the moment they are
reacting to a suspected compromise. The grower portal previously revoked
*nothing* on a password change.

**Counts: portal 30 → 32, sales 82 → 83, HR 61 → 63.** The gate was
mutation-tested: disabling it turns 1/2/1 checks red across the three services.

### What I got wrong this round

**1. I shipped a stale caveat and wrote a test that protected it.** The sales
portal's `/capabilities` still said *"Sessions do not expire (B08). Sign out on
shared machines."* — false since this morning — and my own test asserted a
caveat matching `/B08|expire/` was present, so the suite was **enforcing the
lie**. Found it by looking at a screenshot of the running UI, not from the
tests. The test now asserts the false claims are *absent*. A stale caveat is the
same failure as an overstated accuracy figure, on the endpoint whose entire job
is honesty.

**2. The D08 gate I wrote last chunk invented a column.** Its
`(\w+)\s*:` key regex matched inside comments, so a comment reading
"Enforced in lib/auth.js: the account…" produced a phantom column named `js`
that had to be classified for CI to go green. Now strips comments first. A gate
that invents fields trains people to ignore it just as fast as one that misses
them.

**3. `hash-password.js` printed nothing when piped.** It created a readline per
prompt, and closing the first destroyed stdin, so the confirmation never
resolved and the script exited silently having produced no hash. Non-TTY input
is now read once, up front.

**4. I referenced a script before writing it.** The "generate it with
scripts/ops/hash-password.js" error message went in before the script existed —
a fabricated pointer that would have sent an operator to a missing file. Caught
it in the same session; the script exists and its four paths are tested.

### Still missing
- **B04** — no SSO; three separate sign-ins.
- **B06 🟡** — payroll and bank-detail changes have no step-up because neither
  exists yet (J05/J08).
- **The three MFA keys are still not set in production** (B10). Unchanged and
  still the highest-value ops task.
- **No IAP in front of either T4 portal (B12).**

## B16 🟡 — CI security scanning, and a real leaked key (2026-08-02)

### ⚠ INCIDENT: a live Gemini API key was committed and pushed

`android-app/app/build/generated/source/buildConfig/debug/com/dotasara/phytospex/BuildConfig.java`
contained a real `GEMINI_API_KEY` (prefix `AQ.Ab8…`). It is in commit **9bc81d6
"INITIAL"**, which is an ancestor of `origin/main` — so it was pushed. The same
value is inside 10 tracked files including a built `app-debug.apk`.

- The GitHub repo is **private** (`api.github.com` returns 404 unauthenticated),
  which limits this a lot. It is not a public-internet exposure.
- It is still readable by anyone with repo access, any future collaborator, any
  integration with repo scope, and anyone holding a clone or backup.
- **The key must be rotated.** Untracking the file does not remove it from
  history, and history is already on the remote. Removing it from history would
  need a force-push rewrite AND the key would still have to be rotated, so
  rotation is the step that actually matters. Rewriting history is optional
  hygiene, not the fix.
- Action for Ronak (I cannot and should not do this): delete the key in Google
  AI Studio / Cloud console, issue a new one, put it in `local.properties`
  (gitignored) and in the `GEMINI_API_KEY` repository secret that
  `.github/workflows/android.yml` already reads.

**Root cause, and it is a one-character-class bug.** `android-app/.gitignore`
said `/build`. The leading slash anchors to `android-app/build`, but the app
module writes to `android-app/app/build` — which was therefore never ignored.
Gradle generates `BuildConfig.java` from `local.properties`, so committing build
output commits every key in it. **4557 build files were tracked.** Now
untracked, with `build/` and `app/build/` added unanchored, plus a root
`.gitignore` — there was none at all before, so anything at the top level was
covered by nothing.

### What was built

Everything is in `scripts/ops/security-scan.sh`, which CI calls rather than
reimplementing the checks in YAML. That is deliberate: **CI cannot run until
this branch is pushed**, so every check had to be validated locally, and a check
you can only run by pushing is a check you will not iterate on.

- **`scripts/ops/check-secrets.js`** — 9 high-confidence rules plus one generic
  one, `--staged` / `--history` / `--ci` modes, and a **`--selftest`** that
  asserts every rule fires on a synthetic credential and stays silent on the
  placeholders this repo legitimately contains (`change-me`, `$(openssl rand …)`,
  `process.env.X`, the documented `phytospex` device passphrase). 20 assertions.
- It also fails on **tracked build output**, which attacks the root cause rather
  than the symptom: no key-format regex would have caught a secret embedded in a
  `.dex`, but "build output must not be in git" does.
- **Dependency audit** (`npm audit`, high/critical blocking), **SBOM**
  (CycloneDX per service, retained 90 days), **zero-dependency gate** for the
  sales portal, **lockfile presence check**.

**The lockfile check earned itself immediately:** `hr-portal` had a dependency
and **no `package-lock.json`**, and its `node_modules/express` was a *symlink
into the grower portal's tree* (the README told you to do that). Nothing about
that install was reproducible, and `npm audit` could not even run — it exits
ENOLOCK. Fixed: real registry install, 69-package lockfile with integrity
hashes, CI switched from `npm install` to `npm ci`, README corrected. HR tests
still pass at 63.

### What I got wrong this round

**1. My first scan reported the repo clean while a live key sat in it.** I
grepped for `AIza[0-9A-Za-z_-]{20,}` — the *old* Google API key format. Current
Gemini keys start with `AQ.`, so the pattern missed it entirely. The key only
surfaced because I went looking at the committed `BuildConfig.java` by hand.
Both formats are now rules, and the near-miss is why the scanner has a
self-test: I would otherwise have shipped a scanner whose green tick meant
nothing.

**2. My own self-test sample was malformed.** The AIza assertion failed on first
run because I wrote a 37-character body where a real key has exactly 35 after
the prefix. I briefly suspected the rule. The rule was right.

**3. First real run produced 19 findings, 18 of them test fixtures.** A suite is
*made* of fake passwords; that signal-to-noise ratio is exactly how a scanner
gets switched off. The generic rule is now suppressed in test/fixture/doc paths
while every high-confidence rule still applies there, so a genuine AWS key
inside a test is still caught (asserted in the self-test).

**4. I mislabelled a failure.** `npm audit` exiting ENOLOCK was reported as
"high or critical advisory", which would send someone hunting a CVE that does
not exist. It now says "could not audit: no lockfile".

**5. My own negative test left the repo dirty.** I planted a key, ran
`git add`, then reverted with `git checkout -- <file>` — which restores from the
*index*, i.e. the planted version. The scan stayed red and I briefly thought the
revert had failed. `git checkout HEAD -- <file>` after unstaging.

### Not done — why B16 is 🟡, not ✅
**SAST.** CodeQL needs GitHub Advanced Security on a private repo (paid).
Semgrep OSS is wired into `.github/workflows/security.yml` but is
`continue-on-error`, because it is the one check I could not run locally before
committing it — semgrep is not installed on this machine. A blocking gate nobody
has watched run is how a pipeline gets bypassed. Make it blocking after it has
passed once and its findings are triaged.

### Three defects found reviewing B16 before it was committed (2026-08-09)

**The scanner reported itself.** Its own self-test fixtures are
credential-shaped by construction, so scanning the tree produced 12 findings in
`check-secrets.js` and the first CI run would have been red on nothing. Fixed
with a line-scoped `// secret-scan: ignore` marker, plus a self-test asserting
the marker silences only the line it sits on — the bypass is tested, not
trusted. 20 → 21 assertions.

**`fetch-depth: ${{ … && 0 || 1 }}` never took the 0 branch.** `0` is falsy in
Actions expressions, so this evaluated to `1` on every event, including the
scheduled run that exists solely to scan all of history. That run would have
cloned one commit and passed on an empty search — the exact "green tick nobody
watched earn itself" this file warns about. The depths are now quoted strings.

**The lockfile guard asked the filesystem instead of git.** It ran `stat()`, so
a lockfile that existed locally but was not tracked reported "present" while CI,
building from a checkout, had no lockfile at all. This is not hypothetical: the
`hr-portal` job on `security/identity-spine-b02-b08` failed at
`actions/setup-node` with *"Some specified paths were not resolved"* because the
workflow was pushed with `cache-dependency-path: hr-portal/package-lock.json`
while the lockfile itself sat staged and uncommitted. The guard now requires
`git ls-files --error-unmatch` to succeed.

Also cleared 2 high advisories in `website` (js-yaml, nanoid via astro) — 
`npm audit fix`, lockfile only.

### Still open after B16
The leaked key is **still in history** — verified, blob `8817ea1b`. With the
fetch-depth bug fixed the Monday scheduled run will go red, correctly, until it
is dealt with. `gcloud` as `admin@dotasaraagrotech.in` shows neither project
with `generativelanguage` enabled and no API keys, but that is *not* an
all-clear: `apikeys.googleapis.com` is disabled in both, so the empty listing
answers nothing. `AQ.` is the AI Studio key format, so the key most likely lives
under a personal Google account this CLI cannot see. **Rotate at
aistudio.google.com first; clean history second.**

## Open questions / to confirm later
- Exact hotspot password policy (default `phytospex` documented; may randomize
  per-device + show on WS2812B pattern or a label).
- Weather/soil providers: default to Open-Meteo (no key) + a soil dataset;
  confirm any India-specific soil-health API to prefer.
- Portal auth scheme + real `portalBaseUrl` (owned by the WeedSpider/portal work).
- Which crops to seed the recommendation rules for first (wheat/rice/maize/…).
- Calibration staleness thresholds (age + temp-delta) — tune with real hardware.

## Conventions
- App package: `com.dotasara.phytospex`.
- Keep files < 500 lines; no secrets committed; strings externalized for i18n.
- Update this file + `ROADMAP.md` at the end of each phase.
