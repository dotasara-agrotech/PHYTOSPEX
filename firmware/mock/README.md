# PHYTOSPEX mock device

A Node server that speaks the same HTTP + WebSocket API as the firmware
([`../../docs/API_CONTRACT.md`](../../docs/API_CONTRACT.md)) with realistic canned
data — so the Android app can be built, tested, and demoed **before real boards
exist**.

## Run

```bash
cd firmware/mock
npm install
npm start          # listens on http://localhost:8080  (ws://localhost:8080/ws)
```

## Point the app at it

In `android-app/app/build.gradle.kts`, override the debug device URL:

```kotlin
debug {
    buildConfigField("String", "DEVICE_BASE_URL", "\"http://10.0.2.2:8080\"")
}
```

- `10.0.2.2` is the host machine from the Android **emulator**.
- On a **physical phone**, use your computer's LAN IP (same WiFi), e.g.
  `http://192.168.1.20:8080`, and disable the WiFi-join step in the app's connect
  flow (the mock isn't a real AP — you're already on the network).

## What it emulates

- `GET /api/info`, `/api/telemetry`, `/api/calibration`, `/api/scan/last`
- `POST /api/calibrate` (white/dark) with streamed `cal.progress` / `cal.done`
- `POST /api/scan` with streamed per-wavelength `scan.sample` then `scan.result`
- 1 Hz `telemetry` ticks, slow battery drain, `ping`/`pong`
- `409 busy` and `412 not_calibrated` behaviour, matching the firmware
