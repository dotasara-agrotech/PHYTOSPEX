# PHYTOSPEX Companion — User & Screen Flow

## 1. Top-level navigation graph

```mermaid
flowchart TD
    Splash[Splash / branding] --> Auth{Signed in?}
    Auth -- No --> Login[Login screen<br/>email · phone · Guest]
    Auth -- Yes --> Home
    Login -- Login / Guest --> Home[Home dashboard]

    Home --> Connect[Connect device<br/>WiFi scan]
    Home --> Camera[AI Camera<br/>plant photos]
    Home --> History[Scan history]
    Home --> FarmerInfo[Field & soil info<br/>GPS + internet]

    Connect --> Device[Device detail<br/>serial · battery · temp]
    Device --> Calibrate[Calibration]
    Device --> Scan[Soil scan]
    Calibrate --> Scan
    Scan --> Analyzing[Analyzing…<br/>AI]
    Camera --> Analyzing
    Analyzing --> Result[Result & recommendations]
    Result --> History
    Result --> Sync[Queue → portal]
```

## 2. The three ways to get a result

The soil scan and the plant photo are **independent** and can be combined:

```mermaid
flowchart LR
    subgraph A[Soil only]
        a1[Connect] --> a2[Calibrate] --> a3[Scan] --> a4[Result]
    end
    subgraph B[Photo only]
        b1[AI Camera] --> b2[Capture leaves] --> b3[Result]
    end
    subgraph C[Combined]
        c1[Scan soil] --> c3[Result++]
        c2[Capture leaves] --> c3
    end
```

- **Soil only** — spectrometer scan → soil chemistry + fertilizer plan.
- **Photo only** — leaf/plant images → visual deficiency & disease hints (no
  device needed; works anywhere).
- **Combined** — both inputs fused → highest-confidence diagnosis.

## 3. Screen-by-screen

### S0 · Splash
Branded beige screen, logo, thin wordmark. Checks session + permissions, routes
to Login or Home. ~1s.

### S1 · Login
- Fields: email or phone. Buttons: **Log in**, **Sign up**, and a prominent
  **Continue as guest** (secondary, always available).
- Guest = local-only profile; a persistent, dismissible banner offers
  "Create an account to sync & back up."
- No credentials are entered by anyone but the user; app never stores raw
  passwords (token-based; portal auth wired later).

### S2 · Home dashboard
Cards, single column on phone:
1. **Device** — connection status; "Connect device" or live battery/temp chip.
2. **New scan** — big primary CTA → connect/scan flow.
3. **AI camera** — capture plant photos.
4. **Field & soil info** — GPS location, weather, local soil snapshot (internet).
5. **Recent results** — last scans.

### S3 · Connect device (WiFi)
- Explains: "Turn on your PHYTOSPEX. Wait for the light to pulse, then connect."
- One tap → `WifiNetworkSpecifier` with an SSID **prefix** pattern (`PHYTOSPEX-`)
  opens the OS device picker; the app auto-joins with the shared passphrase and
  binds sockets to that network. (Chosen over a custom scan list: no location
  scanning, and it's the reliable, Google-recommended local-AP path on API 29+.)
- On success → pull `GET /api/info` → device detail. States: idle, connecting,
  connected, failed (retry).

### S4 · Device detail
Shown right after connect, pulls `GET /api/info`:
- Serial number, model, firmware version, hardware revision.
- **Battery**: % (MAX17048), voltage, charging state.
- **Temperature** (TMP117), device internal temp.
- Calibration state (needs calibration? last calibrated when).
- Storage / last scan, signal, uptime.
- Actions: **Calibrate**, **Scan**, Rename, Forget.

### S5 · Calibration
- Guided: "Place the white reference cap" → **Run white** → "Cover the sensor
  (dark)" → **Run dark**. Progress ring; reads streamed over WebSocket.
- Stores calibration on device + app; blocks Scan if never calibrated, warns if
  stale (> configurable age or big temp delta).

### S6 · Soil scan
- Guided: "Press sensor flat against soil sample." → **Start scan**.
- Live: fires 8 LEDs in sequence; per-wavelength reflectance animates in
  (405→940 nm). Progress + live spectrum chart.
- On done → Analyzing.

### S7 · AI Camera (optional, entry from Home or Result)
- CameraX preview, capture button, guidance overlay ("fill frame with a leaf").
- Multi-capture (several leaves/areas), review & retake, attach GPS + timestamp.
- Can be launched standalone (photo-only result) or to enrich a soil scan.

### S8 · Analyzing
- Fuses available inputs (spectrum ± photos ± location/weather) through the
  `SoilAnalyzer`. Calm progress animation. Fully offline-capable baseline.

### S9 · Result & recommendations
- **Soil health summary** — overall score + one-line verdict.
- **Parameters** — pH, moisture, organic matter, N / P / K, EC — each with
  value, status chip (low/ok/high), and a plain-language note.
- **Spectrum** — the raw 8-channel curve (expandable, for agronomists).
- **Leaf findings** — if photos provided.
- **Recommendations** — ranked: fertilizer (type + dose/area), amendments
  (lime/gypsum/compost), irrigation/treatment, and *why*.
- **Context** — crop-aware if a crop is selected; weather-aware advice.
- Actions: Save, Share/export (PDF/CSV), **Sync to portal**, Re-scan.

### S10 · Field & soil info (internet + GPS)
Farmer-useful reference, independent of a scan:
- Current location (GPS), weather now + forecast, rainfall.
- Regional soil type / typical characteristics.
- Growing-degree / planting-window hints, seasonal advisories.
- All clearly labelled as general reference vs. measured device data.

### S11 · History
List of past results (local + synced), searchable by date/plot/crop, tap →
Result. Export all.

## 4. Connectivity states (important)

| State | Device | Internet | What works |
|-------|--------|----------|-----------|
| Field, offline | Hotspot | None | Connect, telemetry, calibrate, scan, baseline result, save local. |
| Field, dual | Hotspot + cellular | Yes | Above **+** AI enrichment, weather/soil context, live portal sync. |
| Home, no device | — | Yes | History, field info, photo-only AI, review/export, sync outbox. |

See ARCHITECTURE.md §Connectivity for how the app routes device vs. internet
traffic when joined to a no-internet device hotspot.

## 5. Permissions (requested just-in-time, with rationale)

- **Location (fine)** — required by Android to scan/associate WiFi + for field
  GPS context. Asked before device scan.
- **Camera** — asked when entering AI Camera.
- **Nearby WiFi devices** (Android 13+) — for device discovery.
- **Notifications** (Android 13+) — scan-done / sync status.
