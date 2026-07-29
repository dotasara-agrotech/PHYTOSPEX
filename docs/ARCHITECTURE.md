# PHYTOSPEX Companion — Architecture

## 1. System overview

```mermaid
flowchart LR
    subgraph Phone[Android app · Kotlin/Compose]
        UI[Compose UI]
        VM[ViewModels]
        Repo[Repositories]
        DevCli[Device client<br/>HTTP + WebSocket]
        NetCli[Internet client<br/>weather/soil]
        AI[SoilAnalyzer]
        DB[(Room · local)]
        Sync[Portal sync outbox]
    end
    subgraph Device[PHYTOSPEX · ESP32-S3]
        AP[SoftAP hotspot]
        Srv[HTTP + WS server]
        Sense[Sensor engine<br/>LEDs·ADC·temp·batt]
    end
    Portal[(Grower portal — later)]
    Weather[(Weather / soil APIs)]

    UI<-->VM<-->Repo
    Repo<-->DevCli<-->|WiFi 192.168.4.1|Srv<-->Sense
    Srv---AP
    Repo<-->NetCli<-->Weather
    Repo<-->AI
    Repo<-->DB
    Repo-->Sync-->Portal
```

## 2. App architecture

**Pattern:** MVVM + a thin repository layer, unidirectional data flow, Kotlin
coroutines/Flow. Single-activity, Compose Navigation.

**Layers**
- `ui/` — Compose screens + components, `theme/` (design tokens), navigation.
- `presentation/` — ViewModels, UI state models (immutable `data class`es),
  events.
- `domain/` — models (`SoilResult`, `DeviceInfo`, `Spectrum`, `Recommendation`),
  the `SoilAnalyzer` interface, use-cases.
- `data/` — repositories, device client (Retrofit/OkHttp + OkHttp WebSocket),
  internet client, Room DAOs, portal sync, DataStore prefs.
- `di/` — Hilt modules.

**Suggested package tree** (`com.dotasara.phytospex`)
```
app/          MainActivity, PhytospexApp (Hilt), navigation
ui/theme/     Color, Type, Shape, Theme, Dimens (responsive)
ui/components/ Reusable: cards, chips, gauges, spectrum chart, buttons
ui/screens/   splash, auth, home, connect, device, calibrate, scan,
              camera, analyzing, result, fieldinfo, history, settings
presentation/ *ViewModel + *UiState per feature
domain/model/ DeviceInfo, Telemetry, Calibration, Spectrum, SoilResult,
              SoilParameter, Recommendation, PlantPhoto, FieldContext
domain/analyzer/ SoilAnalyzer (interface) + result models
data/device/  DeviceApi (Retrofit), DeviceWebSocket, DeviceRepository, dto/
data/internet/ WeatherApi, SoilDataApi, FieldContextRepository
data/analyzer/ BaselineSoilAnalyzer (ships now), ModelSoilAnalyzer (later)
data/local/   Room db, entities, DAOs, converters
data/sync/    PortalApi, SyncOutbox, SyncWorker (WorkManager)
data/prefs/   SettingsDataStore, SessionManager
di/           NetworkModule, DeviceModule, DatabaseModule, AnalyzerModule
util/         wifi, permissions, connectivity, formatting
```

## 3. Design tokens

> These are the source of truth for the Compose `theme/` package.

### Color — "Soil & Sage" (beige)
| Token | Light | Use |
|-------|-------|-----|
| `background` | `#F3ECE0` | app background (warm beige) |
| `backgroundAlt` | `#EAE0CF` | scrims, pressed |
| `surface` | `#FBF7F0` | cards, sheets (cream) |
| `surfaceMuted` | `#F0E8DA` | inset fields |
| `primary` | `#7C8B6A` | sage — primary actions, health-good |
| `onPrimary` | `#FBF7F0` | text on primary |
| `secondary` | `#C08457` | clay — soil, secondary accents |
| `text` | `#3A342B` | warm charcoal (not pure black) |
| `textMuted` | `#8A8172` | captions, hints |
| `outline` | `#D9CDB8` | 1 dp hairlines |
| `statusGood` | `#7C8B6A` | in-range |
| `statusLow` | `#C9A227` | mild deficiency / caution |
| `statusBad` | `#B4573B` | deficient / alert |
| `info` | `#5E7C8B` | internet/reference data |

Optional dark ("night field") variant defined in `Color.kt` but the app
commits to the warm light look by default.

### Typography — thin & airy
- Family: **Manrope** (fallback Inter / system sans). Bundled as font resources.
- Scale (weight / size / tracking):
  - `displayLarge` — ExtraLight 200 / 40 sp / +0.5
  - `headline` — Light 300 / 26 sp / +0.25
  - `title` — Light 300 / 20 sp
  - `body` — Light 300 / 16 sp
  - `bodyStrong` — Regular 400 / 16 sp (only for numbers/data density)
  - `label` — Regular 400 / 13 sp / +0.5 (uppercase chips)
  - `caption` — Light 300 / 12 sp
- Principle: **light weights + whitespace + letter-spacing** carry hierarchy,
  not bold. Bold reserved for critical values (e.g. a deficiency figure).

### Shape / elevation / spacing
- Radii: `sm 12`, `md 16`, `lg 20`, `xl 28`, `pill 999` (dp).
- Elevation: soft — tonal surface + optional 1 dp outline; avoid dark shadows.
- Spacing scale (dp): 4, 8, 12, 16, 20, 24, 32, 40 (`Dimens`).

### Responsive (`Dimens` + `WindowSizeClass`)
- `Compact` (phone) — single column, full-width cards, bottom actions.
- `Medium`/`Expanded` (large phone/tablet/landscape) — content max-width,
  two-pane where useful (device list ↔ detail; result params ↔ spectrum).
- All paddings/gutters/type sizes read from size-class-aware `Dimens` so nothing
  is hard-coded.

## 4. Connectivity (device hotspot vs. internet) — the tricky bit

The PHYTOSPEX hotspot has **no internet**. On modern Android, joining it does
not make it the default network. Strategy:

- Discover + join the device network with `WifiNetworkSpecifier` /
  `WifiNetworkSuggestion` and request it via `ConnectivityManager` with
  `NetworkCapabilities` (no `NET_CAPABILITY_INTERNET` required).
- Pin **device HTTP/WS calls** to that `Network` object (OkHttp
  `socketFactory(network.socketFactory)`), so they reach `192.168.4.1`
  regardless of the default route.
- Leave the **default network** (cellular) for internet calls (weather/soil/AI/
  portal). Do **not** call `bindProcessToNetwork` globally — bind per-request
  via the correct `Network`.
- Result: app can talk to the device **and** the internet at the same time when
  cellular data is on. If only the device network exists, internet features
  degrade gracefully (cached/last-known + "offline" chips).

## 5. Device client contract

Implements [`API_CONTRACT.md`](API_CONTRACT.md):
- `DeviceApi` (Retrofit) — `GET /api/info`, `GET /api/telemetry`,
  `POST /api/calibrate`, `POST /api/scan`, `GET /api/calibration`.
- `DeviceWebSocket` (OkHttp) — `ws://192.168.4.1/ws` streams live telemetry,
  calibration progress, and per-wavelength scan samples.
- Repository maps DTOs → domain models, persists results to Room, emits `Flow`.

## 6. SoilAnalyzer (swappable AI)

```kotlin
interface SoilAnalyzer {
    suspend fun analyze(input: AnalysisInput): SoilResult
}
// AnalysisInput = spectrum? + plantPhotos? + fieldContext? + crop?
```
- **BaselineSoilAnalyzer** (ships now): converts calibrated reflectance to
  spectral indices → estimates pH, moisture, organic matter, N/P/K, EC via
  documented transfer functions, then a rule engine produces ranked
  fertilizer/treatment recommendations (crop- and weather-aware). Fully offline,
  transparent, unit-tested.
- **ModelSoilAnalyzer** (later): calls an on-device TFLite model or the portal's
  inference endpoint; same interface, chosen by DI + a feature flag.
- Leaf photos: baseline does simple color/greenness heuristics; upgradeable to a
  vision model. Never blocks the soil result.

## 7. Local storage

Room: `scan_results`, `spectra`, `plant_photos` (uri + meta), `devices`,
`sync_queue`. DataStore: session, settings, selected crop/plot, calibration
cache. Photos stored in app-scoped storage; only URIs + metadata in DB.

## 8. Portal sync (client only; server later)

- Every saved result → `sync_queue` row (outbox pattern).
- `SyncWorker` (WorkManager, requires network) POSTs to
  `{portalBaseUrl}/api/v1/scans` per [`API_CONTRACT.md`](API_CONTRACT.md).
- `portalBaseUrl` is configurable; **unset = sync disabled (no-op)**, so the app
  is fully functional before the portal exists.
- Payload includes result, spectrum, photo refs, GPS, device serial, timestamps.

## 9. Firmware architecture (summary; detail in firmware/README)

- **Framework:** Arduino on ESP32-S3 via PlatformIO.
- **Modules:** `net` (SoftAP + HTTP/WS server), `power` (MAX17048 fuel gauge),
  `thermal` (TMP117), `optic` (74HC595 → 8 LED channels, ADS1220 read via
  OPA381 TIA), `calib` (white/dark), `scan` (sequence + stream), `identity`
  (serial from eFuse MAC, firmware/HW rev), `ui` (WS2812B status, button).
- **Concurrency:** sensor engine on one core, network on the other (FreeRTOS
  tasks); JSON over ArduinoJson; results streamed on the WebSocket.

## 10. Testing

- Unit: `BaselineSoilAnalyzer` transfer functions + rule engine, DTO mapping,
  connectivity binding logic.
- Instrumented: navigation, permission flows, Room.
- A **mock device server** (documented in API_CONTRACT) lets the app be
  developed/tested with no hardware.
- Firmware: host-side unit tests for the spectral math; on-target smoke tests.
