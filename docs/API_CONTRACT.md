# PHYTOSPEX — API Contract

The single source of truth shared by the **app** and the **firmware**. Both
sides implement exactly this so they can be built and tested in parallel (the
app against a mock, the device against these shapes).

- Transport to device: **HTTP/1.1** + **WebSocket** over the device SoftAP.
- Device base URL: `http://192.168.4.1` (ESP32-S3 SoftAP default gateway).
- WebSocket: `ws://192.168.4.1/ws`.
- Encoding: JSON, UTF-8. Units: SI unless noted. Time: ms since boot for device
  uptime; ISO-8601 for app/portal.
- Versioning: every payload carries `"apiVersion": 1`.

---

## Part A — Device SoftAP

- SSID: `PHYTOSPEX-XXXX` where `XXXX` = last 2 bytes of MAC (hex, uppercase).
- Security: WPA2 with a **unique per-device passphrase** derived on-device from
  `sha256(factory_salt ‖ full_6-byte_MAC)` → an 11-char key `XXXXX-XXXXX` (base32,
  no ambiguous glyphs). Because it uses the *full* MAC + a secret salt, the SSID
  (which only exposes the low 2 bytes) does **not** reveal it, and a leaked key
  can't open other units. The key is **never sent over the API** — it's printed on
  the unit's **label + WiFi-join QR** (`WIFI:T:WPA;S:<ssid>;P:<pass>;;`), which the
  app scans (or the user types) to join. *(Legacy shared `phytospex` remains only if
  `AP_PER_DEVICE_PASSWORD=0`.)*
- Channel: auto. Gateway/AP IP: `192.168.4.1`.

> **App follow-up:** the app's fixed `DEVICE_AP_PASSPHRASE` is now obsolete — the
> pairing flow must take the per-device key from the scanned QR / label (WifiConnector).

---

## Part B — Device REST API

### `GET /api/info` — identity + static specs
```json
{
  "apiVersion": 1,
  "serialNumber": "PHX-24-0A1B2C",
  "model": "PHYTOSPEX-1",
  "hardwareRev": "combined_v2",
  "firmwareVersion": "0.1.0",
  "mcu": "ESP32-S3",
  "channels": [405,470,530,590,660,740,850,940],
  "features": ["scan","calibrate","telemetry","selftest"],
  "manufactured": "2026-05",
  "factoryCal": { "date": "2026-05-12", "referenceTile": "pass", "serialVerified": true },
  "uptimeMs": 84213
}
```
`factoryCal` is the end-of-line golden-tile record tying the serial to its
pass/fail result (optional; omitted on units without a stored record).

### `GET /api/telemetry` — live device health
```json
{
  "apiVersion": 1,
  "battery": { "percent": 78, "voltage": 3.92, "charging": false,
               "source": "divider", "estimate": true, "usbPresent": false },
  "temperatureC": 27.4,
  "temperatureSource": "tmp117-led-ring",
  "temperatureAtLedRing": true,
  "signalRssi": -47,
  "calibration": { "state": "valid", "ageSec": 640, "tempAtCalC": 27.1 },
  "busy": false,
  "uptimeMs": 84213
}
```
`calibration.state` ∈ `none | valid | stale`. `busy` = a scan/calibration is
running (reject new commands with 409).

**Battery and temperature are estimates on hardware rev `handsolder_v3`, and the
payload says so.** The MAX17048 fuel gauge (leadless TDFN-8) and the TMP117
(leadless WSON-6) were both removed in the hand-solder respin:

| field | rev `combined_v2` | rev `handsolder_v3` |
|---|---|---|
| `battery.source` | `MAX17048` — coulomb-counted | `divider` — a 100k/100k divider on ADC1 |
| `battery.estimate` | absent | `true`; percent comes from a voltage curve and sags under load |
| `battery.usbPresent` | absent | VBUS sense, also on ADC1 |
| `battery.charging` | inferred from charge rate | read from the MCP73831 STAT pin |
| `temperatureSource` | `TMP117` | `tmp117-led-ring` — same part, now explicitly at the LED ring |
| `temperatureAtLedRing` | absent | `true` normally; `false` means the TMP117 did not answer and the value is a die-sensor fallback that must **not** be used to correct a scan |

The **battery** figure must not be presented as an instrument reading. Temperature
is trustworthy again — the TMP117 is fitted at the LED ring, which is the
temperature that actually governs LED flux and peak-wavelength drift — but only
when `temperatureAtLedRing` is `true`. If it is `false` the part or the SDA/SCL
pair of the inter-board link has failed, the reading is the MCU's own die sensor,
and thermal correction of a scan must be skipped rather than applied to it.

### `GET /api/calibration` — current calibration detail
```json
{ "apiVersion": 1, "state": "valid", "white": true, "dark": true,
  "ageSec": 640, "tempAtCalC": 27.1, "channels": 8 }
```

### `POST /api/calibrate` — run a reference capture
Request:
```json
{ "type": "white" }      // "white" | "dark"
```
Response (also streamed on WS): `202 Accepted`
```json
{ "apiVersion": 1, "accepted": true, "type": "white", "op": "cal-8842" }
```
Progress + completion arrive on the WebSocket (see Part C). `409` if `busy`.

**Integrity:** calibration only "takes" when the optical path produced a real
signal. If the white reference reads at the noise floor (no light reaching the
sensor) or white−dark shows no per-channel dynamic range (dead/absent LEDs or
photodiode), the device sends `cal.done` with `"ok": false` and the calibration
state stays `none`. A board with no optics therefore can **not** reach a
`valid` calibration — it can't be tricked into "calibrated".

### `POST /api/scan` — run a soil reflectance scan
Request:
```json
{ "integrationMs": 40, "averages": 4, "note": "plot A" }   // all optional
```
Response: `202 Accepted`
```json
{ "apiVersion": 1, "accepted": true, "op": "scan-1207" }
```
Live per-wavelength samples stream on WS; a final `scan.result` frame (below) is
sent on completion and is also retrievable via `GET /api/scan/last`.

**Integrity:** if the optical ADC isn't responding, the request is rejected up
front with `500 sensor` (never accepted). If the front end passes but the scan
itself yields no real per-channel signal (sensor blocked/faulty mid-scan), the
device emits a WS `error` frame with `"error":"sensor"` **instead of** a
`scan.result` — it never returns a fabricated-looking spectrum. Requires a
`valid` calibration (`412` otherwise).

### `GET /api/scan/last` — last completed scan (for reconnect/retry)
```json
{
  "apiVersion": 1,
  "op": "scan-1207",
  "timestampMs": 84100,
  "integrationMs": 40,
  "averages": 4,
  "temperatureC": 27.5,
  "calibrationApplied": true,
  "channels": [
    { "nm": 405, "raw": 118234, "reflectance": 0.182 },
    { "nm": 470, "raw": 201559, "reflectance": 0.311 },
    { "nm": 530, "raw": 268110, "reflectance": 0.402 },
    { "nm": 590, "raw": 240880, "reflectance": 0.371 },
    { "nm": 660, "raw": 205770, "reflectance": 0.318 },
    { "nm": 740, "raw": 356820, "reflectance": 0.548 },
    { "nm": 850, "raw": 402190, "reflectance": 0.606 },
    { "nm": 940, "raw": 388440, "reflectance": 0.585 }
  ]
}
```
`reflectance` is 0–1, calibration-applied (raw/white after dark subtraction).
`raw` is the 24-bit ADS1220 count for diagnostics.

`temperatureC` here is the LED-ring temperature from the TMP117, captured with
the scan — this is the value thermal correction should use. Check
`temperatureAtLedRing` in telemetry first: when it is `false` the figure is a
die-sensor fallback and correction must be skipped. It is the instrument's
internal temperature either way, never the soil or air temperature.

### `POST /api/selftest` — device self-test (synchronous)
Checks each subsystem and returns the result directly (`409` if busy). The
firmware reads a cached snapshot the main loop keeps fresh — including a **live
optical probe** (ADS1220 config register read-back + an LED-on/off photodiode
delta), so the "Optical ADC" and "LED channels" checks reflect the *real*
hardware state, not just "we called begin()". A board with no photodiode/LEDs/ADC
returns `fail` on those checks (and `overall: "fail"`). The mock simulates the
full set; run it with `NO_OPTICS=1` to emulate a device with no optical front end.
```json
{
  "apiVersion": 1,
  "op": "selftest-970",
  "overall": "warn",
  "checks": [
    { "name": "Battery sense", "status": "pass", "detail": "82%  ·  4.01 V (divider estimate)" },
    { "name": "LED-ring temperature", "status": "pass", "detail": "27.4 °C (TMP117 at LED ring)" },
    { "name": "Optical ADC", "status": "pass", "detail": "initialised" },
    { "name": "LED channels", "status": "pass", "detail": "8 channels" },
    { "name": "Calibration", "status": "warn", "detail": "not calibrated" }
  ]
}
```
`status` ∈ `pass | warn | fail`; `overall` = worst of the checks.

### `GET /api/events` — on-device event/error log
A ring buffer of faults + notable events (boot/reset reason, optical faults, scan
refusals, OTA applied), kept in RTC RAM so it **survives resets/OTA reboots** — for
field diagnostics + warranty triage. Oldest→newest.
```json
{ "apiVersion": 1, "capacity": 24, "count": 2, "dropped": 0, "nextSeq": 2,
  "events": [
    { "seq": 0, "uptimeMs": 40,   "level": "info",  "code": "boot",  "message": "fw 0.1.0 reset=1" },
    { "seq": 1, "uptimeMs": 8200, "level": "error", "code": "scan",  "message": "refused — optical sensor not responding" }
  ] }
```
`level` ∈ `info | warn | error`. `dropped` counts entries overwritten once the ring is full.

### Errors
Standard shape, non-2xx:
```json
{ "apiVersion": 1, "error": "busy", "message": "A scan is in progress" }
```
Codes: `400` bad request, `409` busy, `412` not-calibrated (scan requires
calibration when `requireCalibration` true), `500` sensor fault.

---

## Part C — Device WebSocket (`/ws`)

Server→client frames, each an object with a `type`. Client may send
`{"type":"ping"}`; server replies `{"type":"pong"}`.

- Telemetry tick (~1 Hz):
  ```json
  { "type":"telemetry",
    "battery":{"percent":78,"voltage":3.92,"charging":false,
               "estimate":true,"usbPresent":false},
    "temperatureC":27.4, "temperatureSource":"esp32s3-die", "busy":false }
  ```
- Calibration progress:
  ```json
  { "type":"cal.progress", "op":"cal-8842", "calType":"white", "pct":62 }
  { "type":"cal.done", "op":"cal-8842", "calType":"white", "ok":true }
  ```
- Scan progress — one per wavelength as it's measured:
  ```json
  { "type":"scan.sample", "op":"scan-1207", "index":3, "of":8,
    "nm":590, "raw":240880, "reflectance":0.371 }
  ```
- Scan result — final, same body as `GET /api/scan/last` with `"type":"scan.result"`.
- Faults: `{ "type":"error", "op":"scan-1207", "error":"sensor", "message":"..." }`.

---

## Part C-OTA — Signed firmware update (device)

The device is offline (it hosts the AP), so the **app relays** a signed image it
fetched from the portal. Signature scheme: **ECDSA P-256 over SHA-256(image)**,
DER, base64. The device verifies version + hash + signature against the release
public key baked into firmware before flashing — a tampered/unsigned image is
refused. See `scripts/sign_firmware.js`.

### `GET /api/ota/status`
```json
{ "apiVersion":1, "firmwareVersion":"0.1.0", "hardwareRev":"combined_v2", "updating":false }
```

### `POST /api/ota` — stream a signed image
Body = raw firmware `.bin`. Manifest in headers:
```
X-FW-Version:   0.2.0
X-FW-Sha256:    <hex sha-256 of the body>
X-FW-Signature: <base64 DER ECDSA-P256 sig over the sha-256 digest>
```
- `200 { "ok":true, "applying":true, "to":"0.2.0" }` — verified; device reboots into the new image ~0.8 s later.
- `400 { "error":"not_newer" | "sha_mismatch" | "bad_signature" | "bad_request", "message":… }`.
- `409 { "error":"busy" }` while a scan/calibration/update is in progress.

A freshly-flashed image boots *pending verification*; the firmware confirms it
healthy after a passing optical self-test, else the bootloader rolls back on the
next reset (full anti-rollback needs the rollback sdkconfig / secure boot).

---

## Part C-BLE — BLE provisioning (device)

A frictionless alternative to the QR-label + WiFi-picker first-connect: the unit
advertises a BLE GATT service (advertised **name = AP SSID**); the app reads the
identity and the AP passphrase over an **encrypted (bonded)** link, then joins the
device WiFi automatically. The AP and the HTTP/WS API above are unchanged — BLE
only hands over the credentials.

**GATT service** `6e40fe00-b5a3-f393-e0a9-e50e24dcca9e`

| Characteristic | UUID | Access | Value |
|---|---|---|---|
| Identity | `6e40fe01-…` | read (plaintext) | `{ "apiVersion":1, "serial":"PHX-24-0A1B2C", "model":"PHYTOSPEX-1", "hwRev":"combined_v2", "fw":"0.1.0", "apSsid":"PHYTOSPEX-0A1B2C" }` |
| AP passphrase | `6e40fe02-…` | read (**encrypted** — requires pairing/bond) | the WPA2 passphrase string |

Pairing is ESP32 "just works" bonding (encrypted, no display/keypad) — enough to
defeat a passive sniffer. The app parses the identity with `BleProvisioning.parseIdentity`
and joins via the existing `DevicePairing` flow. The passphrase is the *same*
per-device key the label/QR carries (`Sensors::apPassphrase()`).

---

## Part D — Internet data the app consumes (farmer soil context)

Provider-agnostic; the app defines these interfaces and adapts a real provider
(e.g. Open-Meteo for weather — no key; a soil dataset such as SoilGrids/ISRIC or
a govt soil-health API for regional soil). Shapes the app expects:

### Weather (by GPS)
```json
{ "tempC": 31.2, "humidity": 44, "rainfallMm24h": 0.0,
  "forecast": [ { "date":"2026-07-24", "tMinC":26, "tMaxC":34, "rainMm":2.1 } ],
  "source": "open-meteo" }
```

### Regional soil snapshot (by GPS)
```json
{ "soilType": "sandy loam", "typicalPh": [6.2, 7.1],
  "typicalOrganicCarbonPct": [0.4, 0.8], "source": "soilgrids",
  "note": "General regional reference, not a measurement of your sample." }
```

These are clearly labelled **reference** data in the UI, distinct from the
device's measured values.

---

## Part E — Portal sync (client → portal; server built later)

Configurable `portalBaseUrl`; **unset ⇒ disabled**.

### `POST {portalBaseUrl}/api/v1/scans`
```json
{
  "apiVersion": 1,
  "clientId": "app-uuid",
  "user": { "id": "guest-uuid", "guest": true },
  "device": { "serialNumber": "PHX-24-0A1B2C", "firmwareVersion": "0.1.0" },
  "location": { "lat": 31.10, "lon": 77.17, "accuracyM": 8.0 },
  "capturedAt": "2026-07-23T18:30:00Z",
  "crop": "wheat",
  "spectrum": [ { "nm":405, "reflectance":0.182 }, "…" ],
  "result": {
    "score": 68,
    "parameters": [
      { "key":"ph", "value":6.4, "unit":"", "status":"ok" },
      { "key":"organicMatter", "value":0.9, "unit":"%", "status":"low" },
      { "key":"nitrogen", "value":180, "unit":"kg/ha", "status":"low" }
    ],
    "recommendations": [
      { "kind":"fertilizer", "title":"Urea", "dose":"55 kg/acre",
        "reason":"Low available nitrogen for wheat at tillering." }
    ]
  },
  "photos": [ { "ref":"local://uuid", "kind":"leaf" } ]
}
```
**Idempotency (F21).** The app retries until the portal acknowledges — on a rural
network a lost response is indistinguishable from a lost request — so the same
scan legitimately arrives more than once. The request carries the app's own id
for the scan, as an `Idempotency-Key` header and/or a `clientScanId` body field
(the header wins). The portal deduplicates on that key, scoped to the caller's
account.

- `201 {"id": "<server-id>", "status": "stored"}` — first delivery, now stored.
- `200 {"id": "<server-id>", "status": "duplicate"}` — already had it; the
  original server id is replayed. The app treats this exactly like `201`.

On either, the app stamps `syncedAt` on its local row (the outbox lives in the
`results` table — see `data/local/ResultEntity`). A `4xx` of `400`/`413`/`422`
means the payload will never be accepted, so the app stops retrying but keeps the
scan; anything else, including `401`, is retried, because a scan must never be
lost to an expired token.

> Superseded: the original wording keyed idempotency on `clientId` + `capturedAt`
> + device serial. A single client-assigned scan id is both simpler and safer —
> the triple collides if a device takes two scans inside the same timestamp
> resolution.

---

## Part E-FW — Portal firmware distribution (signed OTA)

The portal stores signed images and serves the newest to the app, which relays
it to the device (Part C-OTA). Same signature scheme; the portal verifies on
upload so it only ever serves validly-signed images.

- `GET /api/v1/firmware/latest?hwRev=combined_v2&channel=stable&current=0.1.0`
  (signed-in) → `{ "available":true, "version":"0.2.0", "size":…, "sha256":…,
  "sig":…, "imageUrl":"/api/v1/firmware/0.2.0/image?hwRev=combined_v2", … }` or
  `{ "available":false, "reason":"up_to_date" | "no_build" }`.
- `GET /api/v1/firmware/:version/image?hwRev=…` (signed-in) → the `.bin` (octet-stream).
- `GET /api/v1/firmware` (staff) → all published manifests.
- `POST /api/v1/firmware` (staff **admin**) → publish `{version, hwRev, channel?,
  notes?, sha256, sig, imageBase64}`; rejected `400 bad_signature` unless the
  sha-256 + signature verify against the release key.

---

## Part E-ADV — Advisory grounding (Phase D · RAG grounding)

The portal serves source-cited agronomic grounding (curated ICAR / Soil Health
Card corpus in `portal/knowledge/agronomy.js`) so the app can **constrain** its
Gemini advice to authoritative facts and **validate** doses against safe,
source-backed envelopes. All endpoints take a grower **or** staff token.

- `POST /api/v1/advisory/ground` — body `{ crop, parameters:[{key, level, value?}] }`
  → `{ passages:[{id, parameter, level, finding, action:{product, ratePerAcre{min,typical,max,unit}, method, timing}, citations:[…]}], doseEnvelopes:[…], cropNutrients:{n,p,k,unit,…}, citations:[…], promptContext:"…", disclaimer }`.
  `promptContext` is a ready-to-inject block for the Gemini prompt; `parameters`
  must be an array (else `400`).
- `POST /api/v1/advisory/validate` — body `{ crop, items:[{product, dosePerAcre}] }`
  → per-item `{kind:"fertilizer"|"amendment"|"unknown", nutrientsSupplied?, envelope?, status, clampedDosePerAcre?}` + `nutrientTotals:{N,P2O5,K2O:{appliedKgPerAcre, recommendedKgPerAcre, safeMaxKgPerAcre, ratio, status}}` + `flags:[…]` + `ok`.
  NPK products are converted to nutrient kg and summed against the crop's
  recommendation (safe ceiling = `ADVISORY_SAFE_MAX_FACTOR`× rec, default 1.5);
  amendments (lime/gypsum/FYM) are checked against their own envelope and clamped
  if over-max. `items` must be an array (else `400`).
- `GET /api/v1/advisory/sources` → `{ corpusVersion, sources:[…], ratings, cropsCovered:[…], disclaimer }` (transparency / citation catalogue).

### `POST /api/v1/advisory/generate` — server-side AI (F23)

The portal, not the app, calls the model. The Gemini key used to ship inside the
APK (`BuildConfig.GEMINI_API_KEY`, sent as `?key=`); it now lives only in this
service's environment. **The app sends structured readings, never prompt text** —
a proxy that forwarded arbitrary prompts would be a general-purpose LLM gateway
for anyone holding a grower token. Requires a grower or staff token (`anyAuth`),
so spend is attributable; rate-limited to 60 requests/hour per caller.

Body, soil:
```json
{ "kind": "soil", "crop": "Wheat", "languageTag": "hi",
  "grounding": "<promptContext from /advisory/ground>",
  "readings": [ { "display": "Nitrogen (N)", "value": 180, "unit": " kg/ha", "level": "low" } ] }
```
→ `200 { "summary": "…", "recommendations": [{ "kind":"fertilizer", "title":"…", "dose":"…", "reason":"…" }] }`

Body, leaf: `{ "kind":"leaf", "languageTag":"hi", "images":[ "<base64 jpeg>" ] }`
(max 3, downscaled to ≤768 px by the app) → `200 { "findings": ["…"] }`

| Status | Meaning | What the app does |
|---|---|---|
| `401` | not signed in | uses the on-device rule engine (guests always do) |
| `429` | rate limited | falls back locally |
| `503 ai_unavailable` | no key configured on the portal | falls back locally |
| `502` | upstream failed or returned nothing usable | falls back locally |

Every non-200 degrades to the local analyzer, so AI is an enrichment layer and
never a dependency. Each success logs an `ai.generate` event with token counts.

---

## Part E-ECON — Economic optimization (Phase D · prices + ROI)

Upgrades the fertilizer calculator with an admin-editable price book and
cost-effectiveness / budget optimization, so a farmer with limited money funds
the highest-return corrections first. Prices persist in the store (db settings);
`₹` throughout (INR).

- `GET /api/v1/economics/prices` (grower or staff) → `{ currency:"INR", prices:{ product:{ pricePerKg, bagKg, label, source:"default"|"override" } } }`.
- `PUT /api/v1/economics/prices` (staff **admin**) → body `{ prices:{ urea:{pricePerKg, bagKg?}, … } }`; persists overrides, logs `prices.updated`. Returns the merged book. Non-object body → `400`.
- `POST /api/v1/economics/plan` (grower or staff) — body `{ crop, items:[{product, dosePerAcre}], areaAcres?, budgetPerAcre? }`
  → `{ fullPlanCostPerAcre, fullPlanCostTotal, fundedCostPerAcre, fundedCostTotal, budgetCoverage, funded:[{priority, label, fundedDosePerAcre, fundedCostPerAcre, costPerKgNutrient, benefitWeight, returnTier, partial?, coverage}], deferred:[{label, reason}], disclaimer }`.
  Items are ranked by cost-effectiveness (benefit weight ÷ ₹/acre); with a
  `budgetPerAcre` cap the plan greedily funds top-down and **partially funds** the
  cutoff input (divisible), deferring the rest. `items` must be an array (else `400`).

---

## Part E-OUT — Outcome loop (Phase D · yield/feedback → learning)

Growers report what happened on a plot; the portal aggregates outcomes (k-anonymity
floored) into a recommendation-effectiveness model and folds a summary into the
fleet model. Yields are normalized to **kg/acre** (accepts `kg/acre`, `quintal/acre`,
`tonne/acre`).

- `POST /api/v1/outcomes` (**grower** token) — body `{ crop, yieldValue, yieldUnit?, scanId?, plot?, followedAdvice?, inputsApplied?:[{product, dosePerAcre}], rating?(1–5), note? }`
  → `{ outcome:{…, yieldKgPerAcre} }` (`201`). If `scanId` belongs to the caller, the
  scan's score / geo-cell / flagged deficiencies are snapshotted for durable
  aggregation. `yieldValue` must be a non-negative number (else `400`). Triggers a
  fleet retrain.
- `GET /api/v1/outcomes/mine` (grower) → the caller's outcomes.
- `GET /api/v1/outcomes` (staff, org-scoped) → outcomes in scope.
- `GET /api/v1/outcomes/model` (staff, org-scoped) → `{ totalOutcomes, crops:[{crop, n, yield:{mean,median,p10,p90}, adviceEffect:{withN,withoutN,withMeanYield,withoutMeanYield,deltaPct}, scoreYieldCorr}], regions:[…], adviceEffectOverall, deficiencyResponse:[{nutrient, flaggedN, deltaPct…}] }`.
- `GET /api/v1/outcomes/insights?crop=Wheat` (grower or staff) → aggregate, PII-free
  motivation `{ available, sampleSize, followedAdviceYieldLiftPct, note }` (withheld
  below the sample floor).
- **DPDP:** account erasure (`DELETE /api/v1/me`) anonymises the grower's outcomes
  (drops `userId`, keeps the aggregate). The fleet model (`GET /api/v1/fleet/model`)
  gains an `outcomes` summary block.

---

## Part E-PEST — Disease/pest catalog (Phase D · grounds the AI leaf check)

Maps a crop + symptoms (typed, or the app's Gemini leaf-check `findings`) to a
curated, treatment-linked catalog (`portal/knowledge/pests.js`) so an
identification comes with a **safety-first** management plan (cultural/IPM first,
then chemical with pre-harvest interval + caution) and citations. Grower or staff
token. **Advisory only — never an autonomous spray instruction.**

- `POST /api/v1/pests/identify` — body `{ crop, text?, findings?:[…], symptoms?:[…] }`
  → `{ matched, fallback, candidates:[{id, type:"disease"|"pest", name, pathogen, severity, matchedSymptoms:[…], confidence, favorableConditions, cultural:[…], chemical:[{product, activeIngredient, dosePerAcre, method, phiDays, caution}], ipmNote, citations:[…]}], safetyFirst:true, disclaimer, note }`.
  `findings`/`symptoms` must be arrays (else `400`). With no symptom signal it
  returns `fallback:true` (the crop's common problems, low confidence).
- `GET /api/v1/pests/catalog?crop=` → `{ count, entries:[…], disclaimer }` (browse, optional crop filter).
- `GET /api/v1/pests/:id` → one entry's full detail (`404` if unknown).

---

## Part F — Mock device (for app dev without hardware)

A tiny Node/Python mock implementing Part B + C (+ Part C-OTA) with canned but
realistic data lets the app be built and demoed before firmware exists. A
reference mock lives at `firmware/mock/` (see roadmap Phase 6) — its `POST
/api/ota` runs the identical signature check. The app's `DeviceApi` base URL is
swappable to the mock's address for development.

---

## Part G — ENTOVE (trap registry, technician install, trap check-in)

Behind `ENTOVE_ENABLED=true`.
* **Staff routes:** the routes, roles and install flow are specified in
  [`ENTOVE_TECHNICIAN_PORTAL.md`](ENTOVE_TECHNICIAN_PORTAL.md).
* **Trap side:** G.1 below, the contract for the firmware team.
* **Still to come:** the farmer read API for the Android app (traps followed, nights, photos,
  advisories, actions).

**Install QR format** (printed inside the trap's e-box):
`https://admin.dotasaraagrotech.in/#/traps/install?s=ENT-NNNNNN&c=XXXXXXXX`
* `s` is the serial, `ENT-` followed by 6 digits.
* `c` is the 8-character install code (Crockford base32).

**Farmer QR format** (outside, on the pole): `https://dotasaraagrotech.in/t/ENT-NNNNNN`. It never
carries the install code.

### G.1 Trap ↔ cloud (slice 2)

**Transport.**
* HTTPS only, TLS 1.2 with SNI (`AT+CSSLCFG="sslversion",…,3` and `"enableSNI",…,1`).
* Load the Google Trust Services roots.
* Set the clock from the network before the first TLS handshake.

**Identity.** Every session carries `Authorization: Bearer <JWT>`. The trap signs the JWT itself
with its ESP32-S3 Digital Signature key: RS256, RSA-3072. ES256 on P-256 is also accepted, for
later chips. TLS ends inside the modem, so the signature is the trap's identity.

| JWT field | Value |
|---|---|
| header `alg` | `RS256` (or `ES256`), matching the registered key |
| `iss` | the serial, `ENT-NNNNNN` |
| `aud` | `entove-session` |
| `iat`, `exp` | seconds; `exp − iat` ≤ 600 |
| `jti` | 8–64 characters `[A-Za-z0-9_-]`, new every session |

**Server checks:**
* `iat` and `exp` are allowed 300 s of clock drift.
* A token is accepted once, so a reused `jti` is refused.
* Every failure answers `401 {"error":"unauthorized","serverTime":…}`, so a trap with a bad clock
  can correct it from `serverTime`.

**Key registration.** HQ registers the public key at the factory:
* `PUT /api/v1/entove/traps/:serial/key` with `{publicKeyPem}`, superadmin only.
* Accepted keys: RSA of 2048 bits or more, or EC P-256.
* A different key is refused with 409 unless the request says `replace: true`, for a swapped
  controller board.

**`POST /v1/entove/session`** body. The body is JSON, under 4 KB; over 8 KB is refused with 413.
Unknown fields are dropped.

```json
{
  "fw": "0.2.0",
  "health": { "batteryMv": 3950, "socPct": 81, "solarWhToday": 42, "powerLevel": "L0",
              "boxTempC": 41.2, "boxRhPct": 40, "rain": false, "rssiDbm": -87, "tiltDeg": 1.5,
              "gridFault": false, "servoFault": false, "lureAgeH": 30, "uptimeS": 86400 },
  "gnss": { "lat": 29.9805, "lon": 75.3902, "accuracyM": 7, "fixAt": "2027-07-10T01:12:00Z" },
  "photos": [ { "ref": "t-78e4bd41", "kind": "test", "commandId": "<uuid>", "bytes": 182344,
                "takenAt": "2027-07-10T01:11:40Z" } ]
}
```

**Field rules:**
* `photos` lists the photos the trap holds, at most 8 per session.
* `ref` is the trap's own file id. It is unique per trap, up to 32 characters `[A-Za-z0-9_.-]`.
* `kind` is `test` or `window`. A `window` photo also carries an opaque `windowId` of up to 16
  characters.

**Response:**

```json
{
  "serverTime": "…",
  "registered": true,
  "config": { "crop": "cotton", "pests": ["pbw", "helicoverpa", "spodoptera"] },
  "commands": [ { "id": "<uuid>", "type": "test_photo" } ],
  "uploads": [ { "ref": "t-78e4bd41", "photoId": "<uuid>", "method": "PUT",
                 "url": "https://admin.dotasaraagrotech.in/v1/entove/photos/ENT-000001/<uuid>?exp=…&sig=…",
                 "headers": { "Content-Type": "image/jpeg" }, "maxBytes": 2097152, "expiresAt": "…" } ],
  "checkInAfterSec": 600
}
```

**What the response means:**
* **`registered`.** `true` once a technician has installed the trap, so its light goes **green**.
  `false` while it is in stock, so the light stays **blue** and `config` is `null`.
* **`commands`.** These are re-sent every session until they are done. A `test_photo` is done
  when a photo with its `commandId` has been uploaded.
* **`uploads`.** One entry for each photo the trap listed.
  * `{"ref","state":"stored"}` means the server already has that photo: delete it locally and
    don't upload again.
  * `{"ref","error":"invalid"}` means the entry broke a field rule.
* **`checkInAfterSec`.** A hint for when to call next: 600 while the trap waits to be installed
  or has open commands, otherwise 3600. The firmware's own night schedule wins.
* **`config`.** Names the crop and target pests only. It never carries a lure, lamp or window
  program; the firmware keeps its built-in program. This is the disclosure rule until the
  patent's complete specification is filed.

**Uploading a photo.** `PUT` the JPEG to the `url` with `Content-Type: image/jpeg`. On the modem,
that is `AT+CFTRANRX` into the modem file system, then `AT+HTTPPOSTFILE` with PUT.
* The URL is signed and expires after 15 minutes. Ask again in the next session if it lapses.
* The body must be a complete JPEG (FFD8 … FFD9) between 512 B and 2 MB.

| Upload answer | Meaning |
|---|---|
| `201` | Stored. The body is `{photoId, bytes, sha256}`. |
| `403` | Bad or expired signature. |
| `409` | Already stored. |
| `415` | Not `image/jpeg`. |
| `422` | Truncated or not a JPEG. |

**Pacing.** Sessions from one trap closer than 5 s get `429` with `retryAfterSec`.

**Mock.** [`firmware/mock-entove/`](../firmware/mock-entove/README.md) implements all of the above.
