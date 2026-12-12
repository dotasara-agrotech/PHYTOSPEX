# ENTOVE technician work in the grower portal

*Plan, slices 1 and 2, 11 December 2026. Internal until the patent provisional is filed (target 31 Jan 2027).*

ENTOVE is the solar 4G pest-surveillance trap. The farmer app (inside the PHYTOSPEX Android app) is
for farmers only. **Technicians, village helpers (ENTOVE mitra) and FPO/KVK staff work here**, in the
grower portal at admin.dotasaraagrotech.in. The full product plan lives in the ENTOVE project:
`research/ENTOVE_android_app_plan.md` (§7.2 zero-touch install, §7.8 portal views).

**Naming.** The portal is **Dotasara Agrotech**: the tab title, sign-in and sidebar.

A device switcher under the brand splits it into **PHYTOSPEX** (Overview, Scans, Growers, Fleet,
Analytics, Fleet learning, scan export) and **ENTOVE** (Traps). Ops and Team serve both.
* The choice is remembered on the device. Technicians start on ENTOVE.
* A link to a screen of the other device (an install QR, say) switches to it.
* The Android app follows the same rule: Dotasara Agrotech until the device chooser, the device's
  name after it.

Everything is behind `ENTOVE_ENABLED=true`. With the flag unset the routes are not mounted (the
smoke test checks they answer 404); the Traps entry and the device switcher stay hidden.

## Who does what

| Role | Can |
|---|---|
| `superadmin` (HQ) | Everything below, in every org; **adds traps to stock** and receives their install codes once |
| `admin` (FPO) | Everything a technician can, in their org; **uninstalls** traps; grants the technician role |
| `technician` (new) | Lists traps and villages of their org; adds villages; **installs** traps; corrects positions; queues test photos |
| `staff` | Reads traps and villages of their org |

The technician role keeps the existing staff access (scans, growers). Narrowing that is a follow-up
if technicians should not see grower contact details.

## Zero-touch install (slice 1, built)

1. **Stock (HQ).** *Traps → Add to stock* creates serials `ENT-000001…` and an 8-character install
   code each (Crockford base32, 40 bits). The codes are shown **once** with a CSV for the label
   printer; the store keeps only a scrypt hash.
2. **Labels.** Two QR codes per trap:
   * **Install QR, inside the e-box** (behind the tamper screws):
     `https://admin.dotasaraagrotech.in/#/traps/install?s=<serial>&c=<code>`.
   * **Farmer QR, outside on the pole**: `https://dotasaraagrotech.in/t/<serial>`. It carries no code;
     the farmer app uses it to join a trap.
3. **At the field.** The technician mounts the trap, switches it on and scans the install QR with
   the phone's own camera. The portal opens on the install form, through sign-in if needed, with the
   serial and code filled in. The code is removed from the address bar at once.
4. **Install.** The technician:
   * chooses the village (or adds one) and the crop (from `knowledge/entove.js`);
   * optionally names the trap;
   * taps *Use this phone's location*.

   The trap moves into the village's organization, and its state becomes **Waiting for first report**.
5. **Test photo.** Queued for the trap, which collects it at its next cellular session (slice 2).

**Safety:**
* **Guessing is limited.** Wrong codes are capped per serial with the sign-in lockout (5 tries, then 15 minutes).
* **Serials can't be probed.** An unknown serial answers exactly like a wrong code.
* **Organizations are kept apart.** A technician can't install into another org's village or see its traps.
* **Positions are checked.** A position outside India is refused.
* **Codes forgive typos.** Lower case, spaces and O/0 or I/L/1 mix-ups still match.

## API (slice 1)

All under `requireStaff` (password + TOTP), org-scoped like the rest of the portal.

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/api/v1/entove/status` | staff | `{enabled, canInstall, canAddStock}`; 404 when the flag is off |
| GET | `/api/v1/entove/catalog` | staff | Crops → pests → trap thresholds with sources (no lure or lamp data) |
| GET | `/api/v1/entove/villages` | staff | Org-scoped, with installed-trap counts |
| POST | `/api/v1/entove/villages` | technician+ | `{name, district?, state?, orgId? (HQ only)}`; 409 on a duplicate in the org |
| GET | `/api/v1/entove/traps` | staff | Org-scoped; stock only for HQ |
| GET | `/api/v1/entove/traps/:serial` | staff | Adds `history` (last 30) |
| POST | `/api/v1/entove/traps/stock` | superadmin | `{count: 1-50}` → `[{serial, code, installUrl, farmerUrl}]`, codes shown once |
| POST | `/api/v1/entove/traps/:serial/install` | technician+ | `{code, villageId, crop, name?, location?: {lat, lon, accuracyM}}` |
| PUT | `/api/v1/entove/traps/:serial/location` | technician+ | `{lat, lon, accuracyM}` |
| POST | `/api/v1/entove/traps/:serial/test-photo` | technician+ | 202; one queued at a time |
| POST | `/api/v1/entove/traps/:serial/uninstall` | admin+ | `{reason}`; back to stock, same code |

**Trap state** is derived on every read, never stored:
* `stock`
* `awaiting_first_report`
* `reporting`
* `silent` (no report for over 2 days)
* `retired`

**Storage:** `entoveTraps` and `entoveVillages` in the JSON store (classified in
`shared/data-classification.json`). A pilot fleet is tens of traps. Nightly counts, photos and
telemetry do **not** go here: they wait for Postgres (master program D01).

## Trap check-in (slice 2, built)

The trap's side is specified in `API_CONTRACT.md` Part G.1. In short:

1. **Factory.** HQ registers each trap's **public key** (`PUT …/traps/:serial/key`). The private
   key never leaves the ESP32-S3's Digital Signature peripheral.
2. **Every wake.** The trap calls `POST /v1/entove/session` with a JWT it signs itself. The portal:
   * records the last report, firmware, health and the trap's own GNSS fix;
   * answers `registered` (blue → green light), the crop's target pests and any open commands;
   * gives one signed upload URL per photo the trap holds.
3. **Photos.** The trap `PUT`s each JPEG (`AT+HTTPPOSTFILE`). The portal checks it is a complete
   JPEG and keeps it beside the store; that is the GCS mount in production. A test photo closes
   the technician's request.
4. **The trap screen** gains a "The trap reports" card and a Photos card:
   * **Health:** key, firmware, battery and power level, solar, box temperature and humidity,
     signal, faults, lure pod age.
   * **Position:** the trap's GPS, with its distance from the phone position. A gap over 150 m is
     flagged.
   * **Photos:** the latest photos.

**Security:**
* **Identity:** a trap is known only by a signature from its registered key.
  * A forged, expired, future-dated, wrong-audience, over-long, unsigned or replayed token is
    refused.
  * A key is never replaced silently.
* **Photos:**
  * Upload URLs are HMAC-signed and expire after 15 minutes. The key is `ENTOVE_UPLOAD_KEY`, or,
    when that is unset, one derived from `IDENTITY_MFA_KEY`.
  * Staff read photos only inside their own organisation.
* **What's stored:** only whitelisted health fields reach the store, and the trap is never sent a
  lure, lamp or window program.
* **Tests:** 14 checks in `portal/test/entove.js` cover all of this.

**Limits until Postgres (D01).**
* A trap record keeps only its latest health reading, not a history, and its last 60 photo records.
* Photos go through the portal, not straight to a bucket.
* The `seenJti` replay guard is per instance. On Cloud Run with several instances, a replay could
  reach a second instance within the 10-minute token life. D01 moves it to the database.

**Mock trap:** `firmware/mock-entove/` (README there). It generates its key, registers, checks in
with time-of-day health readings and uploads a synthetic plate photo for a test photo.

## Phones

Technicians work from phones. At 900 px and below:
* The sidebar becomes a slim sticky bar: the brand plus a **Menu** button. The device switcher and
  nav open below it, and close once a screen is chosen.
* The top bar keeps Search, Alerts, Refresh and Sign out on one row. Scan export is desktop only.

Every screen was measured at 375 px with no sideways scroll.

## Next slices

| Slice | What | Needs |
|---|---|---|
| **3. Health board + map** | Health columns on the trap list, a map of traps by state, health history charts | Slice 2 telemetry (built); D01 for history |
| **4. Service rounds (village helper)** | `mitra` role; due tasks per trap (lure pod swap, bin, cleaning, faults); scan the pod QR to confirm a swap so lure hours reset | Slice 3 |
| **5. Review queue + advisories** | Low-confidence photos and farmer "looks wrong" reports; KVK approval of advisory wording | Counting worker, rules engine |

## Run it locally

```bash
cd portal
npm ci
ENTOVE_ENABLED=true IDENTITY_MFA_KEY=$(openssl rand -hex 32) STAFF_PASSWORD=change-me npm start
```

Then, in the portal:
1. Sign in as the seeded superadmin, then *Team → add a member* with the **Technician** role.
2. *Traps → Add to stock*.
3. Open an `installUrl` from the CSV, signed in as the technician.
