# PHYTOSPEX Companion — Product Plan

## 1. Problem

Smallholder and mid-size farmers rarely get soil tests. Lab testing is slow
(days to weeks), costs money, and needs travel. Decisions about fertilizer and
treatment are made by guesswork, which wastes inputs and hurts yield and soil
health.

PHYTOSPEX is a cheap, handheld, battery-powered soil spectrometer. The hardware
is done; it needs software that a **non-technical farmer standing in a field**
can use to get an answer in minutes: *what is wrong with my soil and what should
I add?*

## 2. Goal

A mobile app + device firmware that together deliver a **complete soil
diagnosis in the field, in under 5 minutes, with no lab and no data connection
required for the core scan** — and that upgrades the answer with AI + internet
data when a connection is available.

## 3. Users / personas

| Persona | Needs | Implication for design |
|---------|-------|------------------------|
| **Farmer (primary)** | Fast, plain-language answers. Low literacy possible. Outdoor sunlight. Older/cheaper Android phone. | Big touch targets, minimal text, iconography, offline-first, high-contrast beige theme, works on small screens. |
| **Agronomist / field officer** | Trustworthy numbers, history, export. Manages many farms. | Access to raw spectrum + values, notes, farm/plot tagging, portal sync. |
| **Guest / first-time user** | Try it before committing to an account. | "Continue as guest" path; local-only, upgrade-to-account later. |

## 4. Scope

### In scope (this repo)
- Android app: auth (+guest), device discovery over WiFi, live device telemetry,
  calibration, soil scan, optional AI camera (plant photos), AI soil result +
  fertilizer/treatment recommendations, farmer dashboard (weather/soil context
  from internet + GPS), queue-to-portal sync layer (stubbed endpoint).
- ESP32-S3 firmware: SoftAP hotspot, HTTP + WebSocket API, battery + temperature
  telemetry, LED-sequenced reflectance scan, calibration handling, device
  identity (serial/firmware).

### Out of scope (later / other repos)
- The grower **portal / cloud backend** itself (we build only the client sync
  layer + a documented contract).
- Production ML training pipeline (app ships a documented, swappable inference
  interface with a working baseline model).
- iOS app.

## 5. Core requirements (from the brief)

1. On launch → **login page** with a **guest** option.
2. **WiFi scan** to find the device; device appears once it has powered on and
   created its hotspot.
3. On connect → receive **all device details** (serial number, battery, temp,
   and everything else needed) shown in a good UI.
4. Options for **Calibration** and **Scan**.
5. **AI camera** option — open the phone camera, capture plant photos.
6. After calibration, run scan → **soil sampling test** → AI shows result +
   **recommended fertilizers and other treatment**.
7. Camera photo is **not compulsory**; soil scan and photo can be done
   **separately or combined**.
8. **Beige theme**, **thin/light fonts**, **responsive** design.
9. Uses phone **GPS + internet**; sends details to **our portal** (later).
10. In-app: show all internet-sourced info a farmer needs for **soil diagnosis**.

## 6. Design system (summary — full tokens in ARCHITECTURE.md)

- **Palette — "Soil & Sage" (beige base):**
  - Background `#F3ECE0` (warm beige), alt `#EAE0CF`
  - Surface / cards `#FBF7F0` (cream)
  - Primary — sage/olive green `#7C8B6A` (plant/health)
  - Secondary — clay/terracotta `#C08457` (warnings, soil)
  - Text — warm charcoal `#3A342B`, muted `#8A8172`
  - Status — good `#7C8B6A`, low `#C9A227`, deficient `#B4573B`
- **Typography:** one geometric sans (Manrope / Inter), used mostly at
  **Light (300)** and **ExtraLight (200)**; regular only for dense data.
  Generous letter spacing on headings for the thin, airy look.
- **Shape:** soft, large radii (16–24 dp), lots of whitespace, hairline (1 dp)
  dividers, no hard shadows — soft elevation only.
- **Responsive:** Compose `WindowSizeClass`. Phone = single column; tablet /
  landscape = two-pane (list + detail). All spacing/typography scales.

## 7. Success criteria

- A guest can go from app-open to a soil result in **≤ 5 taps** after the device
  is connected.
- Core scan + result works **fully offline**; AI enrichment + portal sync are
  additive when online.
- UI is legible in **direct sunlight** and on a **5-inch phone**.
- Firmware API matches [`API_CONTRACT.md`](API_CONTRACT.md) exactly, so app and
  device teams can work in parallel against a mock.

## 8. Key risks & decisions

| Risk / question | Decision |
|-----------------|----------|
| Android app disconnects from internet when joined to a device hotspot with no internet | Use `bindProcessToNetwork` on the device WiFi so device calls route there; do internet enrichment before/after connect, or over cellular using per-network binding. Documented in ARCHITECTURE.md §Connectivity. |
| AI model not ready | Ship a transparent baseline (spectral indices → soil params → rule-based recommendations) behind a `SoilAnalyzer` interface; swap for ML later. |
| Portal not built | Client sync writes to a local outbox and posts to a configurable base URL; no-op if unset. |
| Farmer literacy / language | Iconography + color coding + short strings; strings externalized for i18n (English + Hindi planned). |
