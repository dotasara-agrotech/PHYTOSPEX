# PHYTOSPEX — Companion App & Device Firmware

Software that turns the **PHYTOSPEX** handheld soil spectrometer into a full
field soil-diagnosis tool for farmers.

PHYTOSPEX is a 3-board, 18650-powered NIR/VIS reflectance spectrometer built
around an **ESP32-S3**. It shines 8 wavelengths of light (405 → 940 nm) into a
soil sample, reads the reflected light with a photodiode + 24-bit ADC, and
turns the resulting spectrum into soil health indicators. This repository holds
the two pieces of software that make the instrument usable in the field:

| Folder | What it is | Stack |
|--------|-----------|-------|
| [`android-app/`](android-app/) | The farmer-facing mobile app | **Kotlin + Jetpack Compose** |
| [`firmware/`](firmware/) | On-device software for the ESP32-S3 | **C++ / Arduino (PlatformIO)** |
| [`docs/`](docs/) | Planning, flow, architecture, API contract, memory | Markdown |

## The short version of how it works

1. **Power on the device** → the ESP32-S3 brings up a WiFi hotspot
   (`PHYTOSPEX-XXXX`) and a small HTTP + WebSocket server.
2. **Open the app** → log in (or continue as guest).
3. **Scan for the device** over WiFi → connect to its hotspot.
4. The app pulls **device details** (serial number, firmware, battery %,
   temperature, calibration state) and shows them in a clean dashboard.
5. **Calibrate** (white / dark reference), then **Scan** a soil sample → the
   device streams back an 8-channel spectrum.
6. Optionally **capture plant photos** with the phone camera (AI leaf check).
   Soil scan and photo can be done separately or combined.
7. The app runs the spectrum (± the photos) through the **AI soil model** and
   shows soil health + **recommended fertilizers and treatment**, written for a
   farmer, enriched with **GPS + internet** context (weather, local soil data).
8. Everything is queued to sync to the **grower portal** (wired up later).

## Design language

- **Beige theme** — warm, earthy, low-glare for outdoor use.
- **Thin / light typography** — light and extra-light weights throughout.
- **Responsive** — adapts from small phones to tablets (WindowSizeClass).

## Where to start reading

- New here? → [`docs/PLANNING.md`](docs/PLANNING.md)
- Want the screen-by-screen flow? → [`docs/FLOW.md`](docs/FLOW.md)
- Building it? → [`docs/ROADMAP.md`](docs/ROADMAP.md) (phased plan) and
  [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- App ↔ device ↔ portal contract → [`docs/API_CONTRACT.md`](docs/API_CONTRACT.md)
- Living decisions / state → [`docs/MEMORY.md`](docs/MEMORY.md)

> Status: **Phase 0 complete** (planning). See the roadmap for what's next.
