# PHYTOSPEX Companion — Phased Roadmap

Build order is **app first, then firmware** (per brief). Each phase is a
shippable slice. Status legend: ✅ done · 🚧 in progress · ⬜ planned.

> **Productization plan:** for the commercial roadmap (Firmware · App · AI ·
> Backend, phased Sprint 0 → A–D), see [COMMERCIAL_ROADMAP.md](COMMERCIAL_ROADMAP.md).

> **What comes after Phase 7:** this document records how the app was *built*. The
> forward plan — improvements, hardening and future enhancements, as Track F phases
> `F18`–`F41` — lives in [APP_ROADMAP.md](APP_ROADMAP.md). Start there.

---

## Phase 0 — Planning & scaffold ✅
- Folder structure (`android-app/`, `firmware/`, `docs/`).
- Docs: README, PLANNING, FLOW, ARCHITECTURE, API_CONTRACT, ROADMAP, MEMORY.
- Design tokens defined (beige "Soil & Sage", thin type, responsive rules).

## Phase 1 — App foundation & shell ✅
- Gradle project (Kotlin, Compose, Hilt, Navigation, Room, OkHttp/Retrofit) via
  version catalog; AGP 8.7 / Kotlin 2.1 / compileSdk 35 / minSdk 26.
- `theme/` package = the design tokens (Color, Type, Shape, Dimens, Theme) —
  beige "Soil & Sage", thin type, responsive Dimens via WindowSizeClass.
- Reusable components: ScreenScaffold + top bar, buttons, cards, action cards,
  status chips, section headers, dividers, value rows — all beige/thin.
- Single-activity + Compose Navigation graph; all 13 destinations wired.
- Splash → Login (+guest) → Home hub; whole flow walkable via themed stubs.
- **Deliverable:** ✅ themed, navigable shell (28 Kotlin files). Build via
  Android Studio (bundles JDK 17; fetches SDK 35 on first sync).

## Phase 2 — Auth, Home, branding, manual & contact ✅
- `SessionManager` (DataStore) with guest vs. account; Splash routes on session.
- `AuthViewModel` / `HomeViewModel` / `SplashViewModel` / `SettingsViewModel`.
- Login (email/phone) + **Continue as guest**, **Dotasara Agrotech branding**
  (brand lockup + byline; also on splash & settings/contact).
- Home dashboard live greeting + Start / Explore / **Help & support** sections.
- **Manual & help** screen — full how-to accordion (15 sections: setup, connect,
  calibrate, sample, scan, camera, results, fertilizer, care, troubleshooting,
  safety…), grounded in the real hardware.
- **Contact us** screen — Dotasara Agrotech email/phone/web (tap to open),
  details in `strings.xml` (placeholders to replace).
- Settings: manual/contact links + real sign-out.
- **Deliverable:** ✅ launch → (guest/login) → home; branding + manual + contact
  wired throughout.

> Note: WorkManager/HiltWorkerFactory deferred to Phase 5 (portal sync) to keep
> the DI graph minimal until it's actually used.

## Phase 3 — Device discovery & detail ✅
- Connect via `WifiNetworkSpecifier` **SSID-prefix pattern** → the OS device
  picker (no location-scan needed; auto-joins with the shared passphrase).
- **Per-network socket binding** (`NetworkBinder` + `BoundSocketFactory`) so
  device calls hit 192.168.4.1 while the internet stays on the default network
  (no global `bindProcessToNetwork`).
- `DeviceApi` (Retrofit) + `DeviceWebSocket` (OkHttp) implementing the contract;
  `DeviceRepository` owns connect/telemetry/events and drop-handling.
- Live device detail: serial, model, firmware, channels, and **real-time**
  battery / temperature / calibration from the telemetry WebSocket.
- Home device card reflects live connection; `minSdk` raised to 29 for reliable
  local-AP connectivity; cleartext allowed only for the device IP.
- **No demo/simulation** — talks to the real device (firmware = Phase 6).
- **Deliverable:** ✅ connect → live device dashboard against real hardware.

## Phase 4 — Calibration, Scan & baseline result ✅
- Calibration flow (guided white→dark) with live WS progress + step dots.
- Soil scan flow: crop chooser, POST /api/scan, **live 8-channel spectrum**
  (Canvas `SpectrumChart`), then analyze + save + open result.
- `SoilAnalyzer` interface + **BaselineSoilAnalyzer**: `SpectralIndices`
  (brightness/vis/nir/redness/moisture) → transfer functions → 7 soil params
  (pH, moisture, OM, N, P, K, EC) with levels + honest confidence →
  `RecommendationEngine` (crop-aware fertilizer/amendment/irrigation advice).
  **Unit-tested** (4 tests).
- Result screen: score ring + headline, parameter rows w/ status + notes,
  spectrum, ranked recommendation cards, guidance disclaimer.
- Room persistence (`results` table, JSON blob) + `ResultsRepository`; History
  list is live from the DB.
- **Deliverable:** ✅ end-to-end soil diagnosis, fully offline.

## Phase 5 — AI Camera, field context & portal sync ✅
- **Full dossier parameter set** (§4): 10 params — organic carbon, moisture,
  clay (*measured*); organic matter, CEC (*derived*); nitrogen (*estimate*); pH,
  EC (*weak estimate*); P, K (*zonal guidance*) — each with a **capability tag**
  and **confidence band**. Micronutrients honestly excluded (out of reach for
  Vis–NIR). Result screen shows tags/bands + a "how to read this" note.
- **AI Camera** (CameraX): capture leaf photos, `LeafAnalyzer` colour heuristic
  (greenness/yellowing/pale → findings), analyze standalone or **combine** with
  the last soil scan (`CaptureSession`). Coil thumbnails, capture overlay.
- **Field & soil info**: GPS (fused location) + **weather** (Open-Meteo, no key)
  + **regional soil** (SoilGrids), over a separate `@InternetClient` OkHttp so
  device + internet coexist. Permission-gated, graceful degradation.
- **Portal sync**: `PortalSyncClient`, dormant no-op until `PORTAL_BASE_URL` set;
  `ResultsRepository.save` enqueues opportunistically.
- **Deliverable:** ✅ combined AI result, farmer internet context, sync-ready.

## Phase 6 — Firmware (ESP32-S3) ✅
- PlatformIO project (Arduino). SoftAP + **async HTTP + WebSocket** implementing
  API_CONTRACT. Single-task design: async handlers only cache-read + queue; the
  main loop owns all I2C/SPI + WS (no bus/socket races).
- Drivers: `Sensors` (eFuse-MAC identity, MAX17048 battery, TMP117 temp),
  `Optic` (74HC595 LED select, minimal **ADS1220** SPI driver, white/dark
  calibration, LED-sequenced scan, reflectance math), WS2812B status LED.
- 1 Hz telemetry, calibration with streamed progress, scan with per-wavelength
  streaming + `scan.result` cache, 409/412 guards. Pin map centralised in
  `config.h` (flagged to verify vs. schematic).
- Reference **mock device** (Node, `firmware/mock/`) mirroring the contract —
  **verified end-to-end** (calibrate ×2, 8-channel scan, telemetry, scan/last).
- **Deliverable:** ✅ real device serves the exact API the app already speaks.

---

## Status: all six build phases complete ✅
App (Kotlin/Compose, 74 main files + tests) + firmware (ESP32-S3) + mock, all
against one shared contract. Remaining = Phase 7 hardening (i18n, on-device ML
swap, PDF export, OTA) and real-hardware pin/calibration tuning.

## Phase 7 — Enhancements (in progress; user picked all 4 tracks)

### App quick wins ✅ (done)
- **PDF/CSV export + share** — `ReportExporter` (platform `PdfDocument`, no deps)
  + FileProvider + Share menu on Result → WhatsApp/email/Drive.
- **Accessibility** — "Sunlight mode" high-contrast theme + text-size scaling
  (Normal/Large/Larger), DataStore-backed (`SettingsRepository`), applied via the
  theme + `LocalDensity`, toggled in Settings.
- **Plot trends & comparison** — optional plot tag on scan; `TrendsScreen` charts
  soil score over time (filterable by plot) with per-scan deltas; reachable from
  History.
- **Read-aloud (TTS)** — speaks the score + headline + top recommendation for
  low-literacy users.
- **Hindi i18n scaffolding** — `values-hi/strings.xml` (declared strings). Full
  externalisation of in-code strings is the remaining i18n work.

### Edge AI ✅ (Gemini, user pivot)
- **Gemini API** for leaf-photo analysis + soil-result advice, in the app
  language. **Online → Gemini, offline → local analyzer** (auto fallback). Key in
  gitignored `local.properties`. Model `gemini-3-flash-preview`. TFLite dropped.
  See [AI.md](AI.md).

### Connectivity + trust — device health ✅
- `POST /api/selftest` (subsystem pass/warn/fail) + `factoryCal` cert in
  /api/info — in contract, firmware, and mock (mock-verified). App
  `DeviceHealthScreen` (identity, factory-cal, live health, run self-test) from
  the Device screen.
- Remaining: **BLE pairing**, **OTA firmware update** (both need hardware to
  verify), SMS/WhatsApp delivery (share sheet already covers WhatsApp).

### Grower portal + real auth ✅
- `portal/` (Node/Express + file store) — **admin panel** (Overview, Scans,
  Growers, Fleet, Analytics incl. geo scatter + deficiency stats, CSV export) and
  **real farmer auth** (register/login, scrypt + bearer tokens). Verified running
  + browser-previewed.
- App now has **real login / create-account** (`AuthRepository` → portal;
  local-only fallback when `PORTAL_BASE_URL` unset). Session carries the token;
  synced scans tie to the grower.
- Remaining: staff auth on the admin views + HTTPS for deploy; fleet-learning
  training loop.

### Design note (user corrections)
- **No pH/EC probes** — all 10 parameters come from the 8-LED Vis–NIR scan only.
- **Capability tags removed** — results show value + confidence band + status +
  note (no Measured/Derived/Estimate/Zonal labels).

### Sensor integrity ✅ (critical — never fabricate readings)
A board with no optical hardware used to pass calibration and produce a full
(fake) soil report. Fixed with defense in depth: the **app** rejects degenerate
spectra (`SpectrumQuality`) and shows an honest error; the **firmware** verifies
the ADS1220 by register read-back, fails calibration when there's no optical
dynamic range, makes the self-test optical checks a live probe, and emits a
`sensor` error instead of a result when the path is dead; the **mock** gained a
`NO_OPTICS=1` fault mode (verified end to end). See MEMORY + API_CONTRACT.

### UI fix ✅
Result screen's read-aloud + share top-bar buttons no longer overlap
(`PhytoTopBar` actions now lay out in a Row, not a Box).

---

## Parallelization note
Because Phase 3+ code targets the **API_CONTRACT**, the mock device (start of
Phase 6) can be pulled forward so app phases 3–5 are testable without hardware.
