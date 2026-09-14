# Dotasara Agrotech — Master Build Program

### A 260-phase plan to take the company from working prototype to a scaled, certified, multi-product agritech platform

**Prepared:** 30 July 2026 · **Owner:** Ronak Dotasara · **Status:** living document

---

## How to read this

Work is organised into **17 parallel tracks** (A–Q). Each track is internally sequential;
tracks run in parallel where dependencies allow. Every phase has a stable ID (e.g. `B02`)
so it can be referenced in tickets, commits and reviews.

| Column | Meaning |
|---|---|
| **ID** | Stable phase identifier — never renumber these |
| **Phase** | The unit of work |
| **Delivers** | The concrete outcome. If you can't demo it, it isn't done |
| **Dep** | Blocking dependencies (phase IDs) |
| **E** | Effort: **S** = days · **M** = 1–2 weeks · **L** = 3–6 weeks · **XL** = 2 months+ |
| **St** | Status: **✅ done** · **🟡 partial/in progress** · **⬜ not started** |

**Priority marker:** ★ = on the critical path or a legal/safety gate. Do not defer these.

> **Track R — Experience & Interface** is specified separately in
> [EXPERIENCE_ROADMAP.md](EXPERIENCE_ROADMAP.md), together with the interface and
> feature-depth phases that extend Tracks G, I, J and K. It is cross-cutting and does
> not alter the authentication flow.

> **Track F — Farmer App** is extended in [APP_ROADMAP.md](APP_ROADMAP.md) (`F18`–`F41`),
> grounded in a measured audit of the Android checkout. Its Play-listing deadline of
> **31 August 2026** was the nearest hard date in this document; `F18`, `F20` and `F24`
> landed on 10 Aug 2026, so the app now targets API 36 and builds a lint-clean AAB.
> `F19` (release signing) is the remaining listing blocker and needs the owner's keystore.

> **Standing design rule — product-agnostic by construction.** PHYTOSPEX is the *first*
> product, never a hard-coded one. Products, HSN codes, GST rates, warranty terms, spec
> sheets and web pages are **data**. Adding ENTOVE, OJAS or any future device must be a
> record insert, never a code change. Every phase below is written to honour this.

---

## Where the company actually stands today

**Built and verified**

- PHYTOSPEX Android app — all 7 build phases complete (74+ Kotlin files, Compose, offline-first core)
- ESP32-S3 firmware — full PlatformIO project; signed OTA, BLE provisioning, on-device event log
- Grower/advisory portal — live on Cloud Run; multi-tenant, HTTPS, DPDP baseline, observability
- Advisory intelligence — RAG grounding, economic optimisation, outcome loop, pest catalog (all Node-verified)
- Hindi localisation — result screen, scan journey, Home/Settings/Device, 15-section manual

**In flight**

- Security spine — TOTP MFA module written; plain-password bootstrap removal underway
- Sales portal — schema + GST money engine written but **not yet tested**
- Portal deployment — everything wired; blocked only on one DNS CNAME for SSL

**The three honest gaps**

1. **Measurement trust.** Soil values come from first-order transfer functions, *not* a
   lab-calibrated model. Every downstream advisory claim is capped by this. → `H07` is the
   single highest-value phase in this document.
2. **No certification yet.** The device cannot legally be sold at scale without WPC/ETA and
   BIS. → Track P.
3. **No commercial system.** No way to invoice, track a serial, or support a warranty claim.
   → Track I.

---

## Critical path

```
A01 Entity ─┬─► P01 WPC/ETA ──┬─► M03 Manufacturing ──► I06 Serial import ──► SHIP
            │  P02 BIS         │
            └─► B01 Secrets ───┴─► B02 MFA ──► I08 GST invoice ──► K06 Storefront ──► REVENUE
                                    │
H07 Lab calibration ────────────────┴─► H08 Model swap ──► credible advisory ──► SCALE
```

**Three things gate everything else:** legal certification (Track P), the security spine
(Track B), and lab calibration (H07). Everything else can be parallelised around them.

## Track A — Company, Legal & Governance Foundation

*Why first: you cannot invoice, hire, or certify a device without these. Cheap to do early, painful to retrofit.*

| ID | Phase | Delivers | Dep | E | St |
|---|---|---|---|---|---|
| **A01** ★ | Entity & statutory registration | Pvt Ltd/LLP incorporated; CIN, PAN, TAN | — | M | 🟡 |
| **A02** ★ | GST registration | GSTIN per operating state; enables legal invoicing | A01 | S | ⬜ |
| **A03** | DPIIT Startup India recognition | Tax benefits, tender eligibility, IPR fee rebates | A01 | S | ⬜ |
| **A04** | Banking & accounting stack | Current account, Tally/Zoho Books, CA engagement | A01 | S | ⬜ |
| **A05** ★ | Trademark filings | Word + logo marks: Dotasara, PHYTOSPEX, ENTOVE, OJAS | A01 | M | ⬜ |
| **A06** ★ | Patent strategy | Provisional filing on the Vis–NIR multi-LED soil method | — | L | ⬜ |
| **A07** | Design registration | Industrial design protection for the device enclosure | A06 | M | ⬜ |
| **A08** | Founders' agreement, cap table, ESOP pool | Clean equity structure before any raise | A01 | M | ⬜ |
| **A09** ★ | Insurance | Product liability, cyber, D&O, property/transit | A01 | M | ⬜ |
| **A10** | Labour registrations | PF, ESI, Professional Tax, Shops & Establishments | A01 | M | ⬜ |
| **A11** | Contract template library | Customer T&C, NDA, MSA, employment, dealer, DPA | A01 | M | ⬜ |
| **A12** | Governance cadence | Board minutes, statutory register, compliance calendar | A01 | S | ⬜ |
| **A13** | Agronomic liability review | Legal opinion on fertilizer/pesticide advice exposure | A11 | M | ⬜ |
| **A14** | Fundraising readiness | Data room, financial model, pitch, due-diligence pack | A08 | L | ⬜ |

## Track B — Security & Identity Spine ★

*Why: this gates the money (Track I) and HR (Track J) portals. Retrofitting auth and audit costs multiples of building them in.*

| ID | Phase | Delivers | Dep | E | St |
|---|---|---|---|---|---|
| **B01** ★ | Kill plaintext credential bootstrap | Secret Manager / hashed bootstrap; forced first-login change; no plain `STAFF_PASSWORD` | — | S | ✅ |
| **B02** ★ | TOTP MFA for all staff | RFC-6238 2FA, enrolment + verification, encrypted secrets at rest | B01 | M | ✅ |
| **B03** | Recovery codes & MFA reset | Single-use hashed codes; audited admin reset path | B02 | S | ✅ |
| **B04** ★ | Central identity service (`id.`) | One SSO front door for every staff portal | B02 | L | 🟡 |
| **B05** | Passkeys / WebAuthn | Phishing-proof auth for HR + finance (tier T4) | B04 | M | ⬜ |
| **B06** ★ | Step-up re-authentication | Re-auth before payroll, invoice void, bank-detail or role change | B02 | M | 🟡 |
| **B07** ★ | RBAC model & permission matrix | Server-enforced least privilege across all portals | B04 | M | 🟡 |
| **B08** | Session hardening | Idle/absolute timeouts, device list, revoke-all-sessions | — | S | ✅ |
| **B09** ★ | Append-only audit log service | Tamper-evident who/what/before/after/when/where | B07 | M | 🟡 |
| **B10** ★ | Secrets management & rotation | Secret Manager + KMS; documented rotation policy | — | S | ⬜ |
| **B11** | Cloud Armor WAF | OWASP rules, rate limits, bot + L7 DDoS protection | C01 | S | ⬜ |
| **B12** ★ | IAP / IP allowlist for T4 | Identity verified before traffic reaches HR/sales | B04 | S | ⬜ |
| **B13** | Security headers & strict CSP | Nonce-based CSP, HSTS, full header set on all properties | — | S | 🟡 |
| **B14** ★ | Email authentication (anti-BEC) | SPF, DKIM, **DMARC p=reject**, CAA, MTA-STS | — | S | ⬜ |
| **B15** | Turnstile CAPTCHA | Bot protection on public forms and OTP endpoints | K02 | S | ⬜ |
| **B16** | CI security scanning | Secret scanning, SAST, dependency audit, SBOM | C03 | M | 🟡 |
| **B17** | Security monitoring & alerting | Impossible travel, anomalous access, privilege-change alerts | B09 | M | ⬜ |
| **B18** | Incident response plan | Named owners, severity model, DPDP breach-notification path | B17 | M | ⬜ |
| **B19** | Joiner–Mover–Leaver automation | Offboarding revokes every account/session/key same-day | J02 | M | ⬜ |
| **B20** | Quarterly access review | Documented recertification of every privileged account | B07 | S | ⬜ |
| **B21** ★ | Penetration test (VAPT) round 1 | Third-party assurance before any significant rollout | B01–B14 | M | ⬜ |
| **B22** | Bug bounty / disclosure policy | `security.txt`, responsible disclosure process | B21 | S | ⬜ |

**B16 🟡 (2026-08-02) — and it found a real leak on its first run.** A live
Gemini API key was committed in `android-app/app/build/.../BuildConfig.java`,
in the repository's INITIAL commit, and pushed. Root cause:
`android-app/.gitignore` said `/build`, which is anchored to `android-app/build`
and therefore never covered the app module's `app/build/` — where Gradle writes
a BuildConfig containing every value from `local.properties`. 4557 build files
were tracked. The key **must be rotated**; untracking does not remove it from
history, and history was already pushed.

Built and verified locally (CI cannot run until the branch is pushed, so every
check was validated by hand first, including by planting a key and watching the
scan go red):
- **Secret scanning** — `scripts/ops/check-secrets.js`, with a `--selftest` that
  asserts each rule fires on a synthetic credential and stays quiet on the
  placeholders this repo legitimately contains. Also fails on *tracked build
  output*, which is the root cause rather than the symptom.
- **Dependency audit** — `npm audit`, high/critical blocking.
- **SBOM** — CycloneDX per service, retained 90 days as a build artifact.
- **Lockfile check** — which caught that `hr-portal` had a dependency and **no
  lockfile**, with `node_modules/express` symlinked into the grower portal's
  tree. Nothing about that install was reproducible. Fixed: real lockfile, and
  CI now uses `npm ci`.

**Not done, which is why this is 🟡: SAST.** CodeQL needs GitHub Advanced
Security on a private repository (paid). Semgrep OSS is wired in but is
`continue-on-error`, because it is the one check that could not be run locally
before being committed — a blocking gate nobody has watched run is how a
pipeline gets bypassed. It becomes blocking once it has passed once and its
findings are triaged.

**B01 ✅ (2026-08-02).** Bootstrap credentials can be supplied as a scrypt hash
(`*_PASSWORD_HASH`, generated by `scripts/ops/hash-password.js`) or a mounted
secret file (`*_PASSWORD_FILE`), so a plaintext password never has to appear in
`--set-env-vars`, `gcloud describe`, a deploy log, or a process listing. The
plaintext env var is **refused outright when `NODE_ENV=production`** — verified
against the built container — and merely warns in dev, where the convenience is
worth more than the exposure. This costs nothing in running systems: the
bootstrap path only executes when the account store is empty.

Every issued password — first-run *and* admin-created — is flagged
`mustChangePassword`, and that flag is now **enforced at the session layer**:
the account reaches nothing but "change my password", "who am I" and "sign out"
until it is replaced. The flag already existed on the HR portal, was returned by
its API, and was checked nowhere, so the first-run password worked forever.

**Where B02–B08 actually stand (2026-08-02).** The RFC-6238 implementation, the
password primitives and the session state machine live once, in
`shared/identity/`, and **all three** staff portals consume it.

- **B02 ✅** — mandatory TOTP on the grower, sales and HR portals. Enforced at
  the session layer, so a route added tomorrow is protected by default. The
  grower portal previously shipped a complete `totp.js` that **nothing
  imported** — it looked done and was dead code.
  *Deploy gate:* `IDENTITY_MFA_KEY` (one shared key since B04 — see
  SECURITY_ARCHITECTURE §3.6) must be set in
  Secret Manager or secrets are stored in plain text. Each service warns on boot
  and in `/capabilities`; wiring them into the deploy is **B10**.
- **B03 ✅** — recovery codes (single-use, SHA-256 at rest) plus an audited
  admin reset on all three. The reset kills the target's sessions and forces
  re-enrolment, so the admin never holds their secret.
- **B06 🟡** — invoice void, staff creation and MFA reset demand a fresh factor.
  Payroll and bank-detail changes do not, because neither exists yet (J05/J08).
- **B08 ✅** — idle (30 min) and absolute (12 h) timeouts, device list and
  revoke-others, on all three. Session tokens are stored as SHA-256, never raw;
  the pre-existing plaintext token stores were **dropped, not migrated**,
  because every token they held had been sitting readable on disk.

**B04 is 🟡 — shared IDENTITY is built, SSO is not.** There is now one account
record per person (`shared/identity/store.js`), read by all three portals: one
email, one password, and **one authenticator entry**, with per-portal roles held
as grants so a service only sees accounts that grant it access. What is still
missing — and why this is not ✅ — is the `id.` front door: a staff member still
signs in **separately to each portal**, because sessions remain per-service on
purpose. Signing in to the grower portal must not mint an HR session.

Two consequences worth reading before extending this:

- **The three MFA keys became one.** One authenticator entry means one secret,
  so `MFA_KEY`/`HR_MFA_KEY`/`SALES_MFA_KEY` collapsed into `IDENTITY_MFA_KEY`.
  That gave up the tier-T2-vs-T4 blast-radius separation on second factors.
  SECURITY_ARCHITECTURE §3.6 states the trade and what still contains it;
  passkeys (B05) are the way to buy it back.
- **Existing deployments must run `scripts/ops/migrate-identity.js` once**, with
  the three old keys available, before the first boot on this code. It merges on
  email, re-seals each surviving factor under the new key, and reports every
  ambiguous merge rather than guessing quietly. Until it runs, staff cannot sign
  in: their accounts are in stores nothing reads any more.

Note also that the dependency runs B02 → B04, not
the reverse: the sales portal's code claimed MFA was "blocked on B04", and that
inverted dependency is the reason the service holding money stayed
single-factor the longest. B08's dependency on B04 was likewise wrong and has
been corrected to "—": session hardening needed no central identity at all.

**Growers are deliberately out of scope for B02.** They are customers, often on
a shared or feature phone; forcing an authenticator app on a farmer would lock
them out of their own soil data. B02 covers *staff*, who hold other people's
records.

<div style="page-break-before: always;"></div>

## Track C — Infrastructure, DevOps & Reliability

| ID | Phase | Delivers | Dep | E | St |
|---|---|---|---|---|---|
| **C01** ★ | GCP org & project structure | dev/staging/prod separation, billing alerts, IAM baseline | — | S | 🟡 |
| **C02** | Infrastructure as Code (Terraform) | Reproducible infra; no console-only resources | C01 | L | ⬜ |
| **C03** ★ | CI/CD pipelines | Automated build/test/deploy with gated promotion | C01 | M | ✅ |
| **C04** | Environment separation | Staging with synthetic data only; never production PII | C01 | M | ⬜ |
| **C05** | Container hardening | Minimal/distroless images, image scanning, non-root | C03 | S | ✅ |
| **C06** ★ | Cloud SQL provisioning | Postgres, private IP, HA, no public endpoint | C01 | M | ⬜ |
| **C07** ★ | Backups, PITR & restore drill | Automated backups **and a quarterly proven restore** | C06 | S | ⬜ |
| **C08** | Observability stack | Structured logs, metrics, traces, dashboards | C01 | M | ⬜ |
| **C09** | Uptime checks & on-call | Alert policies, escalation, runbooks | C08 | S | ⬜ |
| **C10** | Public status page (`status.`) | Independent of the stack it reports on | C09 | S | ⬜ |
| **C11** | CDN & asset pipeline | Cloud CDN, image optimisation, cache policy | K02 | S | ⬜ |
| **C12** | Cost monitoring & optimisation | Budget alerts, rightsizing, committed-use review | C01 | S | ⬜ |
| **C13** | DR plan (RTO/RPO) + failover test | Documented and rehearsed recovery | C07 | M | ⬜ |
| **C14** | Load & performance testing | Known breaking points before customers find them | C03 | M | ⬜ |
| **C15** | Canary / blue-green deploys | Safe progressive rollout with fast rollback | C03 | M | ⬜ |
| **C16** | Feature flag system | Decouple deploy from release; kill-switch risky paths | C03 | S | ⬜ |
| **C17** | Certificate lifecycle automation | Auto-renew + expiry alerting (this has bitten us once) | C01 | S | ✅ |

## Track D — Data Platform

| ID | Phase | Delivers | Dep | E | St |
|---|---|---|---|---|---|
| **D01** ★ | Grower portal JSON → Postgres | Real transactions; removes the single-writer constraint | C06 | L | ⬜ |
| **D02** | Canonical data model | One entity dictionary shared across all portals | D01 | M | ⬜ |
| **D03** | Data warehouse (BigQuery) + ELT | Analytics without touching production databases | D01 | L | ⬜ |
| **D04** | Event & telemetry pipeline | Structured product/device event stream | D03 | M | ⬜ |
| **D05** ★ | Master data management | Single source of truth: products, customers, serials | I03, I05 | M | ⬜ |
| **D06** | Data quality monitoring | Validation rules, anomaly detection, freshness checks | D03 | M | ⬜ |
| **D07** | Data lineage & catalog | Know where every field came from | D03 | M | ⬜ |
| **D08** ★ | PII classification & tagging | Every personal field labelled and access-controlled | D02 | M | ✅ |
| **D09** ★ | Retention automation engine | Policy-driven purge per statutory minimums | D08 | M | 🟡 |
| **D10** | Analytics semantic layer | Consistent metric definitions company-wide | D03 | M | ⬜ |
| **D11** | Data residency controls | Enforced India (`asia-south1`) residency for personal data | D08 | S | ✅ |

## Track E — PHYTOSPEX Device & Firmware

| ID | Phase | Delivers | Dep | E | St |
|---|---|---|---|---|---|
| **E01** | Firmware core (build phases 0–6) | Full ESP32-S3 PlatformIO project | — | XL | ✅ |
| **E02** | Signed OTA updates | ECDSA P-256 verified image delivery, end-to-end | E01 | L | ✅ |
| **E03** | BLE pairing / provisioning | GATT identity + bonded AP-passphrase read | E01 | M | ✅ |
| **E04** | On-device event/error log | RTC ring buffer surviving resets and OTA | E01 | M | ✅ |
| **E05** ★ | Secure Boot v2 + flash encryption | eFuse burn; irreversible hardware security | E02 | M | 🟡 |
| **E06** ★ | Anti-rollback enforcement | Downgrade attacks refused at boot | E05 | S | 🟡 |
| **E07** ★ | Power management | Deep sleep, battery-life target, charge/health reporting | E01 | L | ⬜ |
| **E08** ★ | EOL manufacturing test mode | Factory jig: golden-tile, per-channel LED/PD verify, pass/fail | E01 | L | ✅ |
| **E09** ★ | Factory calibration procedure | Reproducible per-unit calibration written at line | E08 | L | ⬜ |
| **E10** ★ | Serial number scheme & provisioning | Unique serial written and recorded at manufacture | E08 | M | ✅ |
| **E11** | Calibration drift detection | Device warns when recalibration is due | E09 | M | ⬜ |
| **E12** | Temperature compensation | Readings corrected across field temperature range | E09 | M | ⬜ |
| **E13** | Device health telemetry | Remote diagnostics without a site visit | E04 | M | ⬜ |
| **E14** | Hardware rev v3 (cost-down / DFM) | Lower BOM, design-for-manufacture improvements | M01 | XL | ⬜ |
| **E15** | Enclosure & IP rating | Field-rugged, dust/water rated housing | E14 | L | ⬜ |
| **E16** ★ | EMC/EMI pre-compliance testing | De-risks formal certification (P02/P04) | E14 | M | ⬜ |
| **E17** | Multi-variant firmware management | One codebase, many hwRevs/products cleanly | E02 | M | ⬜ |
| **E18** | Battery safety & transport compliance | Li-ion handling, UN38.3 for shipping | E07 | M | ⬜ |

<div style="page-break-before: always;"></div>

## Track F — Farmer App

*Extended by [APP_ROADMAP.md](APP_ROADMAP.md) with `F18`–`F41`. Statuses below were re-verified
against the checkout on 10 Aug 2026.*

| ID | Phase | Delivers | Dep | E | St |
|---|---|---|---|---|---|
| **F01** | Core app (build phases 0–7) | Full Kotlin/Compose app, scan→advice loop | — | XL | ✅ |
| **F02** | Hindi completion | Library screens + `ReportExporter` fully localised. Resources are 342/349 (the 7 gaps are brand/contact values that must not be translated); ~30 in-code literals remain → `F26` | — | M | 🟡 |
| **F03** | Marathi / Punjabi / Telugu | `values-mr/pa/te` regional language packs | F02 | L | ⬜ |
| **F04** ★ | Voice-first workflow | Spoken prompts + voice input — the real literacy unlock | F02 | L | ⬜ |
| **F05** ★ | Offline-first everything | Cached maps, queued sync, offline advice | F01 | L | 🟡 |
| **F06** | OTA update client UI | Farmer can update device firmware safely | E02 | M | ⬜ |
| **F07** | BLE scan/connect client | Android BluetoothGatt pairing flow. `BleProvisioning.kt` has the UUIDs + identity parsing; scanner/GATT wiring and the BLUETOOTH_SCAN/CONNECT manifest permissions remain | E03 | M | 🟡 |
| **F08** | Device health screen | Surfaces the on-device event log — `DeviceHealthScreen.kt` ships identity, factory-cal cert, live health and self-test | E04 | S | ✅ |
| **F09** | Harvest/outcome reporting | Closes the outcome loop from the field | H03 | M | ⬜ |
| **F10** ★ | Grounded advisory integration | Inject grounding into Gemini; clamp doses via validator | H01 | M | ✅ |
| **F11** | Pest identification integration | Camera findings → catalog → treatment plan | H04 | M | ⬜ |
| **F12** | Economic buy-order screen | Budget-ranked purchase plan for the plot | H02 | M | ⬜ |
| **F13** | Play Store release pipeline | Signed builds, staged rollout, crash reporting | C03 | M | ⬜ |
| **F14** ★ | Low-literacy & accessibility pass | Icon-led UX, contrast, large targets, screen-reader | F04 | M | ⬜ |
| **F15** | In-app support & feedback | Ticket creation, vernacular help | N01 | M | ⬜ |
| **F16** | App performance & size budget | Fast on entry-level phones; small APK | F01 | M | ⬜ |
| **F17** | iOS app | Second platform once Android is proven | F01 | XL | ⬜ |

## Track G — Grower / Advisory Portal

| ID | Phase | Delivers | Dep | E | St |
|---|---|---|---|---|---|
| **G01** | Core portal | Multi-tenant staff panel, fleet learning, ops views | — | XL | ✅ |
| **G02** ★ | SSL & custom domain completion | `admin.` live over HTTPS — blocked on one DNS CNAME | — | S | 🟡 |
| **G03** ★ | TOTP MFA integration | No staff access without a second factor | B02 | S | ⬜ |
| **G04** | Postgres migration | Off the JSON file store | D01 | L | ⬜ |
| **G05** | Advanced fleet dashboards | Deeper device and agronomic operational insight. **The D03 dependency was dropped for this half and the row is only partly delivered — both deliberately.** D03 exists so analytics do not touch production databases; the grower store is a 5 kB JSON file with no analytics load to isolate, so a warehouse would have been built to serve a query the store answers in a millisecond. Everything below is derived from scans already held. What landed: the Fleet screen was a flat serial/scans/last-seen table while `/api/v1/ops` had, since G01, computed each device's active/idle/stale status, its owning org and its staleness — the richer view of the fleet lived on the observability screen and the screen named Fleet showed less. There were two derivations of "what is a device"; there is now one (`fleet.deviceRollup`), so the two screens can no longer disagree about how many units are stale. The list gained status, sync recency, average score and a 30-day trend, a status filter that lives in the URL (G11's rule, which client state would have quietly broken), and `#/devices/:serial` opens a per-unit screen: score history, cadence, the parameter it most often finds deficient, and its readings against the regional baseline its own growers are served. Two floors are deliberate — a trend needs 3 scans in each 30-day window and a cadence needs a week of service, because two scans a day apart otherwise divide out to "14 a week", a rate the device never sustained. **What did NOT land, and cannot yet: device health.** The unit reports battery, calibration state and board temperature over its local API to the phone (API_CONTRACT Part A) and nothing forwards it, so the portal knows a device exists only because a scan carries its serial. `status` is scan-sync recency and every screen says so — a shelved, freshly-calibrated unit reads identically to a broken one. Remaining: telemetry ingest, which is the real dependency for the device half and for `G13`, not D03 | D03 (dropped for the delivered half) | M | 🟡 |
| **G06** | Org self-service onboarding | FPO/KVK signs itself up without staff effort | G01 | M | ⬜ |
| **G07** | White-label partner mode | Partner-branded portal instances | G06 | L | ⬜ |
| **G08** | Portal internationalisation | Hindi/regional UI for org admins | F02 | M | ⬜ |
| **G09** | DPDP DSR console | Staff tooling for access/correction/erasure requests | D09 | M | 🟡 |

## Track H — AI & Advisory Intelligence

*The moat. `H07` is the highest-value single phase in this entire document.*

| ID | Phase | Delivers | Dep | E | St |
|---|---|---|---|---|---|
| **H01** | RAG grounding backend | Source-cited corpus + retriever + dose validator | — | L | ✅ |
| **H02** | Economic optimisation | Price book, cost-effectiveness ranking, budget optimiser | H01 | M | ✅ |
| **H03** | Outcome loop | Yield/feedback capture → effectiveness analytics | — | L | ✅ |
| **H04** | Disease/pest catalog | Curated, treatment-linked, safety-first identification | — | L | ✅ |
| **H05** | Verbatim sourced corpus + vector index | Page-cited passages replacing representative seeds | H01 | L | ⬜ |
| **H06** | State/regional recommendation overrides | Advice matches local university guidance | H05 | M | ⬜ |
| **H07** ★★ | **Lab calibration & validation study** | **Lab-validated transfer functions — unlocks every advisory claim** | E09 | XL | ⬜ |
| **H08** ★ | On-device TFLite model swap | `ModelSoilAnalyzer` replaces first-order functions | H07 | L | ⬜ |
| **H09** | Yield prediction model | Quantified expected outcome per plot | H03, D03 | XL | ⬜ |
| **H10** | Dynamic response coefficients | Outcome data re-weights the economic optimiser | H03 | M | ⬜ |
| **H11** | Model versioning & A/B harness | Prove a new model is better before shipping it | D03 | L | ⬜ |
| **H12** ★ | Agronomist review board | Human expert sign-off on advisory changes | H05 | M | ⬜ |
| **H13** | Multilingual LLM advisory | Native-language generation, not translation | F03 | L | ⬜ |
| **H14** | Satellite / remote-sensing fusion | Field-scale context beyond the point sample | D03 | XL | ⬜ |
| **H15** | Weather-integrated advisory | Timing advice against forecast windows | L09 | M | ⬜ |
| **H16** | Explainability & confidence surfacing | Farmer sees *why* and *how sure* | H07 | M | 🟡 |
| **H17** | Advisory QA & regression suite | Advice quality cannot silently degrade | H11 | M | ⬜ |

<div style="page-break-before: always;"></div>

## Track I — Sales & Commerce Portal

*Revenue-critical. Product-agnostic from day one.*

| ID | Phase | Delivers | Dep | E | St |
|---|---|---|---|---|---|
| **I01** | Foundation: DB + GST money engine | Schema, transactions, paise arithmetic, tax computation | — | M | ✅ |
| **I02** ★ | Auth, RBAC & audit | Role-gated access with full audit trail | B02, B09 | M | ✅ |
| **I03** ★ | Product catalog (any device) | SKUs, HSN, GST rate, warranty — as data | I01 | M | ✅ |
| **I04** ★ | Customer master + GSTIN validation | B2B/B2C accounts, state code, org link | I01 | M | ✅ |
| **I05** ★ | Serial inventory & lifecycle | Every unit tracked in_stock → … → warranty/RMA | I03 | L | ✅ |
| **I06** ★ | Bulk serial import from EOL test | Production line feeds inventory automatically | E08, I05 | M | ✅ |
| **I07** | Quotes → sales orders | Quote, proforma, confirmed order, fulfilment | I04 | M | ⬜ |
| **I08** ★★ | **GST tax invoice + gapless numbering** | **Legally compliant invoicing — the revenue gate** | A02, I07 | L | ✅ |
| **I09** ★ | Invoice PDF generation | Letterhead, tax summary, amount in words | I08 | M | ✅ |
| **I10** | Credit notes & proforma | Returns and adjustments without editing invoices | I08 | M | ⬜ |
| **I11** | Payments, receipts & aging | Record payments, receipt PDFs, receivables report | I08 | M | ✅ |
| **I12** | Dispatch & delivery challan | Serials attached to shipment; warranty clock starts | I05, I08 | M | ✅ |
| **I13** | Warranty & RMA workflow | Claim → repair/replace → reship, per serial | I12 | L | ⬜ |
| **I14** | Reports, GST summary & Tally export | GSTR-1-ready output for the CA | I11 | M | 🟡 |
| **I15** ★ | Payment gateway integration | Hosted checkout, signed webhooks, idempotency | I08 | M | ⬜ |
| **I16** | E-invoice (IRN/QR) | Required above the turnover threshold | I08 | L | ⬜ |
| **I17** | E-way bill generation | Required for consignments above ₹50,000 | I12 | M | ⬜ |
| **I18** | Dealer / distributor network | Dealer accounts, margins, allocation, sell-through | I05 | L | ⬜ |
| **I19** | Subscription & AMC billing | Recurring advisory/service revenue | I11 | L | ⬜ |
| **I20** | Multi-currency & export sales | International invoicing and compliance | Q07 | L | ⬜ |
| **I21** | Purchase orders & vendor bills | Procurement side of the ledger | I01 | M | ⬜ |
| **I22** | Sales CRM & pipeline | Lead → opportunity → close tracking | K05 | M | ⬜ |
| **I23** | Commercial document set | Delivery challan, packing/parts list, warranty certificate, statement of account | I09, I12 | M | ✅ |

## Track J — HR Portal

*Highest-sensitivity system in the company: Aadhaar, PAN, bank details, salary.*

| ID | Phase | Delivers | Dep | E | St |
|---|---|---|---|---|---|
| **J01** ★ | Employee master & org chart | Single source of truth for people data | B07 | M | ✅ |
| **J02** ★ | Onboarding / offboarding workflows | Joiner-leaver events drive access provisioning | J01, B19 | L | ✅ |
| **J03** | Attendance & check-in | Daily attendance capture | J01 | M | ✅ |
| **J04** | Leave management | Apply, approve, balances, holiday calendar | J01 | M | ✅ |
| **J05** ★ | Payroll engine | CTC, PF, ESI, PT, TDS computation | J01, A10 | XL | ⬜ |
| **J06** | Payslips & Form 16 | Statutory documents generated and delivered | J05 | M | ⬜ |
| **J07** | Reimbursements & expenses | Claim, approve, reimburse | J05 | M | ⬜ |
| **J08** ★ | Encrypted document vault | Field-level encryption + masking for Aadhaar/PAN/bank | B10, D08 | L | ⬜ |
| **J09** | Recruitment / ATS | Careers page → interview → offer pipeline | K11 | L | ✅ |
| **J10** | Performance reviews & OKRs | Structured review cycles | J01 | M | ⬜ |
| **J11** | Asset assignment | Laptops, phones, **demo device serials** (links to I05) | J01, I05 | M | ✅ |
| **J12** | Statutory reports & filings | PF/ESI/TDS returns support | J05 | M | ⬜ |
| **J13** | Employee self-service | Payslips, leave, documents, declarations | J06 | M | ⬜ |
| **J14** | Training & compliance tracking | Security/POSH/safety training records | J01 | M | ⬜ |
| **J15** ★ | Payroll 4-eyes & step-up controls | Maker-checker before money moves | B06, J05 | M | ⬜ |
| **J16** | Employee DPDP rights handling | Access/correction/erasure for staff data | D09, J08 | M | ⬜ |
| **J17** | Letters & certificates | Offer, appointment, internship, PPO, experience, relieving, NOC, warning — numbered PDFs + issuance register | J01 | M | ✅ |

<div style="page-break-before: always;"></div>

## Track K — Public Website & Growth

| ID | Phase | Delivers | Dep | E | St |
|---|---|---|---|---|---|
| **K01** | Brand system & design language | Logo, palette, typography, tone, asset library | A05 | M | ✅ |
| **K02** ★ | Marketing website | Home, product, pricing, about, contact, legal | K01 | L | ✅ |
| **K03** ★ | Multilingual site (EN/HI + regional) | Reaches the actual customer, not just urban buyers | K02 | M | ⬜ |
| **K04** ★ | Catalog-driven product pages | New device → new page automatically (product-agnostic proof) | I03, K02 | M | ✅ |
| **K05** ★ | Request-a-quote → lead into sales | The FPO/KVK/govt path: enquiry becomes a tracked lead | I22, K02 | M | ⬜ |
| **K06** ★ | Buy-now storefront & checkout | Self-serve purchase → order → auto GST invoice | I08, K02 | L | ⬜ |
| **K07** ★ | Payment gateway (hosted checkout) | Card data never touches our servers (PCI SAQ-A) | I15, K06 | M | ⬜ |
| **K08** | Customer order tracking | Order status, invoice download, warranty lookup | K06, I12 | M | ⬜ |
| **K09** | SEO, schema & rural performance | Discoverable and usable on a 3G phone | K02 | M | 🟡 |
| **K10** | Content engine | Blog, case studies, knowledge base, press | K02 | L | ⬜ |
| **K11** | Careers page → ATS | Applicants flow into the HR pipeline | J09, K02 | S | ✅ |
| **K12** | Privacy-preserving analytics | Conversion insight without PII leakage | K02, D08 | S | ⬜ |
| **K13** | Email/SMS/WhatsApp automation | Lead nurture, order updates, reminders | K05 | M | 🟡 |
| **K14** ★ | Legal pages | Privacy policy, T&C, refund, shipping, warranty (DPDP notice) | A11 | S | 🟡 |
| **K15** | Demo booking & pilot enquiry | Structured pilot pipeline for institutions | K05 | S | ⬜ |
| **K16** | Trust & social proof | Testimonials, certifications, field results | K10 | M | ⬜ |

## Track L — Public API & Partner Ecosystem

| ID | Phase | Delivers | Dep | E | St |
|---|---|---|---|---|---|
| **L01** | API gateway & versioning | Stable, versioned public surface | B07 | M | ⬜ |
| **L02** ★ | API key management & quotas | Hashed keys, scopes, rate limits, instant revoke | L01 | M | ⬜ |
| **L03** | Public API endpoints | Soil, advisory, aggregate fleet data | L02 | L | ⬜ |
| **L04** | Webhooks | Signed event delivery to partners | L03 | M | ⬜ |
| **L05** | Developer docs portal (`docs.`) | Self-serve integration documentation | L03 | M | ⬜ |
| **L06** | Partner sandbox | Test environment with synthetic data | C04, L03 | M | ⬜ |
| **L07** ★ | Soil Health Card / govt integration | Alignment with the national SHC scheme | L03 | L | ⬜ |
| **L08** | Marketplace & FPO/ERP integrations | Agri-input commerce and cooperative systems | L03 | L | ⬜ |
| **L09** | Weather provider integration | Open-Meteo or equivalent, cached offline | — | S | 🟡 |
| **L10** | Partner onboarding & SLA | Contracts, support tiers, uptime commitments | L05 | M | ⬜ |

## Track M — Manufacturing & Supply Chain

| ID | Phase | Delivers | Dep | E | St |
|---|---|---|---|---|---|
| **M01** ★ | BOM management & costing | Accurate unit cost; the basis of pricing | E14 | M | ⬜ |
| **M02** ★ | Vendor qualification & dual sourcing | No single point of supply failure | M01 | L | ⬜ |
| **M03** ★ | PCB fabrication & assembly partner | Contract manufacturer qualified and contracted | M02, P02 | L | ⬜ |
| **M04** | Incoming quality control | Component-level QC before assembly | M03 | M | ⬜ |
| **M05** ★ | Production test jig | Physical EOL fixture implementing `E08` | E08 | L | ⬜ |
| **M06** ★ | Serial & calibration data pipeline | Line output flows to the sales portal (`I06`) | M05, I06 | M | ⬜ |
| **M07** ★ | Packaging & regulatory labeling | Box, manual, BIS/WPC marks, warranty card, QR | P01, P02 | M | ⬜ |
| **M08** | Warehouse & inventory management | Physical stock reconciled with system stock | I05 | M | ⬜ |
| **M09** | Logistics & courier integration | Shipping, tracking, delivery confirmation | I12 | M | ⬜ |
| **M10** | RMA / repair depot process | Physical returns handling matched to `I13` | I13 | M | ⬜ |
| **M11** | Spare parts management | Serviceability without full replacement | M10 | M | ⬜ |
| **M12** | Production scaling & capacity model | Known lead times and volume ceilings | M03 | M | ⬜ |
| **M13** | Component obsolescence monitoring | Early warning on end-of-life parts | M02 | S | ⬜ |
| **M14** | Cost-down programme | Structured BOM reduction per volume tier | M01 | L | ⬜ |

<div style="page-break-before: always;"></div>

## Track N — Field Operations, Support & Customer Success

| ID | Phase | Delivers | Dep | E | St |
|---|---|---|---|---|---|
| **N01** ★ | Support ticketing system | Every issue tracked to resolution | B07 | M | ⬜ |
| **N02** | Knowledge base & FAQ | Deflects repeat questions; vernacular | K10 | M | ⬜ |
| **N03** ★ | WhatsApp/phone support (vernacular) | The channel farmers actually use | N01 | M | ⬜ |
| **N04** | Field agent tooling | Equips extension workers and partners | F01 | L | ⬜ |
| **N05** ★ | Operator training programme | FPO/KVK staff can run devices correctly | N02 | M | ⬜ |
| **N06** ★ | Demo & pilot programme management | Structured pilots that produce evidence | K15 | M | ⬜ |
| **N07** | Customer success metrics & NPS | Measured satisfaction and retention | N01 | M | ⬜ |
| **N08** | Warranty claim SLA | Committed, measured turnaround | I13, M10 | S | ⬜ |
| **N09** | Farmer community forum | Peer learning and retention | N02 | L | ⬜ |
| **N10** | Onsite service network | Regional service coverage | M10 | XL | ⬜ |

## Track O — Analytics & Business Intelligence

| ID | Phase | Delivers | Dep | E | St |
|---|---|---|---|---|---|
| **O01** | Company KPI dashboard | One screen of company truth | D03 | M | 🟡 |
| **O02** | Sales analytics & funnel | Conversion visibility from lead to cash | D03, I22 | M | ⬜ |
| **O03** | Fleet & device analytics | Utilisation, health, failure patterns | D04 | M | ⬜ |
| **O04** ★ | Agronomic impact analytics | Evidence that the product improves yield | H03, D03 | L | 🟡 |
| **O05** | Financial reporting & unit economics | Real margin per unit and per customer | I14, M01 | M | ⬜ |
| **O06** | Cohort & retention analysis | Who keeps using it, and why | D03 | M | ⬜ |
| **O07** | Demand & revenue forecasting | Plan manufacturing against real signal | O02 | M | ⬜ |
| **O08** | Board & investor reporting pack | Automated, consistent reporting | O01 | S | ⬜ |

## Track P — Compliance & Certification ★

*Legal gates. The device cannot be sold at scale without P01 and P02.*

| ID | Phase | Delivers | Dep | E | St |
|---|---|---|---|---|---|
| **P01** ★★ | **WPC / ETA approval** | **Mandatory for any 2.4 GHz Wi-Fi/BLE device in India.** Needs an Authorised Indian Representative + RF test report from an ISO/IEC 17025 lab, filed via the Saral Sanchar portal (typically 10–20 working days with complete documentation) | A01, E14 | L | ⬜ |
| **P02** ★★ | **BIS CRS certification** | **Mandatory safety/quality conformity** for listed electronics; samples tested at BIS-recognised Indian labs | A01, E16 | L | ⬜ |
| **P03** | TEC MTCTE assessment | Determine whether telecom-equipment certification applies | P01 | M | ⬜ |
| **P04** | EMC/EMI formal compliance | Accredited-lab electromagnetic compliance | E16 | M | ⬜ |
| **P05** ★ | DPDP compliance programme | Consent, notice, purpose limitation, minimisation, retention, breach notification. **Full compliance required by mid-May 2027** | D08, D09 | L | 🟡 |
| **P06** ★ | DPO appointment & DPIA process | Named officer; documented impact assessments | P05 | M | ⬜ |
| **P07** | Consent management platform | Auditable consent capture and withdrawal | P05 | M | 🟡 |
| **P08** | Breach response & notification | Board + data-principal notification within timelines | B18, P05 | M | ⬜ |
| **P09** | ISO 27001 certification | Information security management system. Realistic for a 10–100 person Indian company: roughly ₹2–4 lakh all-in, 12–16 weeks | B21 | L | ⬜ |
| **P10** | ISO 9001 quality management | Quality system credibility for institutional buyers | M04 | L | ⬜ |
| **P11** | GST e-invoice threshold monitoring | Detect when IRN/e-way become mandatory | I14 | S | ⬜ |
| **P12** ★ | Product safety & liability documentation | Manuals, warnings, declarations of conformity | A09, P02 | M | ⬜ |
| **P13** ★ | Agronomic advisory legal review | Bounds on fertilizer/pesticide recommendation liability | A13, H12 | M | ⬜ |
| **P14** | Export certifications (CE / FCC) | Prerequisite for international sales | Q07 | XL | ⬜ |
| **P15** | Accessibility compliance | WCAG-aligned web and app accessibility | F14, K02 | M | ⬜ |
| **P16** | Compliance calendar automation | Nothing statutory is ever missed | A12 | S | ⬜ |
| **P17** | Battery/e-waste & EPR registration | E-waste rules and extended producer responsibility | M07 | M | ⬜ |

<div style="page-break-before: always;"></div>

## Track Q — Scale, Expansion & Future Enhancements

| ID | Phase | Delivers | Dep | E | St |
|---|---|---|---|---|---|
| **Q01** | Multi-region deployment | Latency and resilience across geographies | C13 | L | ⬜ |
| **Q02** | Horizontal scale readiness | Autoscaling without the single-writer constraint | D01 | L | ⬜ |
| **Q03** | Multi-tenant isolation hardening | Proven separation at scale | B07, D01 | M | ⬜ |
| **Q04** ★ | New-product onboarding playbook | Proves product-agnosticism: a new device ships without code changes | I03, K04 | M | ⬜ |
| **Q05** | ENTOVE product line integration | Second product onto the same platform | Q04 | L | ⬜ |
| **Q06** | OJAS product line integration | Third product onto the same platform | Q04 | L | ⬜ |
| **Q07** | International expansion | SE Asia / Africa market entry | P14 | XL | ⬜ |
| **Q08** | Multi-currency & international tax | Cross-border commerce compliance | I20 | L | ⬜ |
| **Q09** | Reseller & channel ecosystem | Distribution beyond direct sales | I18 | L | ⬜ |
| **Q10** | Service franchise model | Local service partners at scale | N10 | XL | ⬜ |
| **Q11** | Carbon & sustainability tracking | Soil-carbon MRV; new revenue and impact story | H09 | XL | ⬜ |
| **Q12** | Variable-rate application maps | Precision-ag output for equipped farms | H14 | XL | ⬜ |
| **Q13** | Drone & satellite integration | Field-scale sensing complementing point scans | H14 | XL | ⬜ |
| **Q14** | Continuous IoT soil sensor network | Always-on monitoring product line | E07 | XL | ⬜ |
| **Q15** | Agri-input marketplace | Commerce on top of the recommendation | I18, L08 | XL | ⬜ |
| **Q16** | Credit & insurance products | Soil data as underwriting signal | O04 | XL | ⬜ |
| **Q17** | Government scheme integration at scale | SHC and state programme deployment | L07 | XL | ⬜ |
| **Q18** ★ | ICAR / SAU research partnerships | Scientific credibility and calibration data | H07 | L | ⬜ |
| **Q19** | Open data & publications | Peer-reviewed validation of the method | H07, Q18 | L | ⬜ |
| **Q20** | Platform licensing / M&A readiness | Clean IP, documented systems, audited books | A14, P09 | L | ⬜ |
| **Q21** | AI advisory autonomy (guarded) | Proactive, monitored recommendations | H11, H17 | XL | ⬜ |
| **Q22** | Offline mesh / low-connectivity sync | Operation in genuinely unconnected regions | F05 | XL | ⬜ |

---

## Phase count by track

| Track | Domain | Phases | Done | Partial | Not started |
|---|---|---|---|---|---|
| A | Company, Legal & Governance | 14 | 0 | 0 | 14 |
| B | Security & Identity ★ | 22 | 4 | 5 | 13 |
| C | Infrastructure & DevOps | 17 | 3 | 2 | 12 |
| D | Data Platform | 11 | 2 | 2 | 7 |
| E | Device & Firmware | 18 | 6 | 2 | 10 |
| F | Farmer App | 17 | 2 | 2 | 13 |
| G | Grower/Advisory Portal | 9 | 1 | 3 | 5 |
| H | AI & Advisory Intelligence | 17 | 4 | 1 | 12 |
| I | Sales & Commerce | 22 | 10 | 1 | 11 |
| J | HR Portal | 16 | 5 | 0 | 11 |
| K | Website & Growth | 16 | 3 | 2 | 11 |
| L | Public API & Ecosystem | 10 | 0 | 1 | 9 |
| M | Manufacturing & Supply Chain | 14 | 0 | 0 | 14 |
| N | Field Ops & Support | 10 | 0 | 0 | 10 |
| O | Analytics & BI | 8 | 0 | 2 | 6 |
| P | Compliance & Certification ★ | 17 | 0 | 2 | 15 |
| Q | Scale & Future | 22 | 0 | 0 | 22 |
| | **TOTAL** | **260** | **40** | **25** | **195** |

---

## Suggested execution waves

Tracks run in parallel; these waves group what should be *in flight together*.

**Wave 1 — Legalise & secure (now → 3 months)**
`A01 A02 A05 A06` · `B01 B02 B03 B10 B13 B14` · `C01 C03 C07` · `G02 G03` · `P01 P02` (start early — long lead times)

**Wave 2 — Sell & make (3 → 8 months)**
`I01–I09 I11 I12` · `E07 E08 E09 E10` · `M01 M02 M03 M05 M06 M07` · `A09 A11 A13` · `B04 B06 B07 B09`

**Wave 3 — Reach & support (6 → 12 months)**
`K01–K07 K14` · `N01 N02 N03 N05 N06` · `F02 F04 F05 F09 F10` · `I13 I14 I15` · `D01 D03`

**Wave 4 — Prove & comply (9 → 18 months)**
`H07` ★★ · `H05 H08 H12` · `J01–J08 J15` · `P05 P06 P09 P12 P13` · `B21` · `O01 O04 O05`

**Wave 5 — Scale & extend (18 months +)**
`L01–L08` · `Q01–Q06` · `I16–I19` · `E14 E15` · `H09 H13 H14` · Track Q long-horizon items

---

## Standing principles

1. **Product-agnostic** — a new device is a record, never a release.
2. **Separate origins** — public and staff systems never share a hostname or cookie.
3. **Real database for money and PII** — never a flat file.
4. **Integer paise; gapless invoice numbers issued transactionally.**
5. **Audit everything privileged** — who, what, before/after, when, from where.
6. **Least privilege, and access dies with offboarding.**
7. **Verify before shipping** — if it wasn't tested, it isn't done.
8. **India-first** — vernacular, low-bandwidth, GST and DPDP by construction.
9. **Never overstate measurement confidence** — the calibration gap is disclosed until `H07` closes it.
10. **Safety-first advisory** — IPM before chemicals, doses clamped to sourced envelopes, always confirm-before-spray.

---

### Sources for the regulatory phases

- WPC/ETA certification process — [diligencecertification.com](https://www.diligencecertification.com/wpc-approval-for-iot-devices/) · [sunren.net](https://www.sunren.net/blog/iot-device-certification-india/)
- BIS certification for electronics — [approve-it.net](https://approve-it.net/professional-blog/india-type-approval-wpc-bis-key-steps-for-consumer-electronics-in-2025/)
- DPDP Act 2023 obligations & timeline — [ardentprivacy.ai](https://www.ardentprivacy.ai/blog/data-fiduciary-obligations-under-the-digital-personal-data-protection-act-2023/) · [fisherphillips.com](https://www.fisherphillips.com/en/insights/insights/indias-new-data-privacy-rules-are-here)
- Soil Health Card scheme & testing labs — [pib.gov.in](https://www.pib.gov.in/FactsheetDetails.aspx?Id=148602&reg=48&lang=2)
- ISO 27001 cost & timeline in India — [sprinto.com](https://sprinto.com/iso-27001/certification-cost/) · [tcsa.in](https://www.tcsa.in/resources/iso-27001-cost-india-2026)

*Regulatory details are current as of July 2026 and must be confirmed with a qualified
professional (CA / company secretary / certification consultant) before acting.*
