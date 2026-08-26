# PHYTOSPEX Android App — Improvement & Enhancement Roadmap

### Track F extension (`F18`–`F41`), grounded in a verified audit of the code as it stands

**Prepared:** 10 August 2026 · **Owner:** Ronak Dotasara · **Status:** living document

> This extends **Track F — Farmer App** in [MASTER_PROGRAM.md](MASTER_PROGRAM.md), the way
> [EXPERIENCE_ROADMAP.md](EXPERIENCE_ROADMAP.md) extends Tracks G, I, J and K. `F01`–`F17`
> keep their meaning; this document corrects three of their statuses and adds `F18`–`F41`.
> Build history through Phase 7 stays in [ROADMAP.md](ROADMAP.md).

---

## The verified baseline

Everything below was measured on this checkout, not estimated.

| Measure | Value |
|---|---|
| Kotlin source | 113 files · 11,571 lines · 19 screens · 17 ViewModels · 22 destinations |
| Unit tests | ~~51~~ → ~~59~~ → **63 tests, 0 failures** (`testDebugUnitTest`) across 10 test classes, after `F21`'s outbox suite and the queue-semantics suite that caught its head-of-line defect |
| Instrumented tests | **0** |
| Release build | `assembleRelease` **succeeds** — R8 + resource shrinking work |
| Release APK | **27 MB** unsigned (26 MB before the `F33` library bump) · `lib/` 19.5 MB · `classes.dex` 4.6 MB |
| Release AAB | **17 MB** (`bundleRelease`, added 10 Aug) — Play's per-ABI delivery takes an arm64 install to ~11 MB |
| Largest single artifact | `libbarhopper_v3.so` (bundled ML Kit barcode model) — **19.3 MB across 4 ABIs** |
| Lint | ~~8 errors, 54 warnings, never run in CI~~ → **0 errors**, 60 warnings, gated in CI (`F24`) |
| Hindi coverage | 342/349 `strings.xml` + 78/78 manual + 96/96 calendar. The 7 gaps are brand/contact values that **should not** be translated |
| Residual hardcoded UI strings | ~30 `Text("…")` literals vs 300 `stringResource` calls |
| `TODO`/`FIXME` markers | **0** |

**The honest read:** this is a well-built app. Zero TODOs, a real safety net over LLM output
(`DoseGuard`), an explicit Room migration, DPDP export/erase plumbing, and a sensor-integrity
layer that refuses to fabricate a reading. The gaps below are almost entirely *deliberate
deferrals* that have now come due — not sloppiness.

The original headline risk was that the app could not be listed on Google Play after 31 Aug 2026.
That is fixed (`F18`, `F20`). **What now stands between this and a listing is one thing: a signing
key** (`F19`), which only the owner can create.

### Status corrections to Track F

| ID | `MASTER_PROGRAM.md` says | Reality on this checkout |
|---|---|---|
| **F02** Hindi completion | 🟡 | Effectively **✅** for resources — 342/349, and the 7 "missing" keys are the company name, email, phone, website, address and hours. Mark `translatable="false"` and the lint errors disappear. The real remainder is ~30 in-code literals, now `F26` |
| **F07** BLE scan/connect | ⬜ | 🟡 — `BleProvisioning.kt` has the GATT UUIDs and identity parsing done and documented. Only the `BluetoothLeScanner`/`BluetoothGatt` wiring is missing |
| **F08** Device health screen | ⬜ | **✅** — `DeviceHealthScreen.kt` ships identity, factory-cal certificate, live health and run-self-test, reachable from the Device screen |

---

## The five gaps that matter

*Four were closed on 10 Aug 2026; one remains.*

1. ~~**Play listing expires 31 August 2026.**~~ **Closed** (`F18`, `F20`) — now on `targetSdk 36`, shipping an
   AAB, with three weeks to spare against the
   [Play policy](https://support.google.com/googleplay/android-developer/answer/11926878) date. What
   survives from this item is signing: there is still no `signingConfigs.release`, so no
   *distributable* artifact can be produced. → `F19`, which needs the owner
2. ~~**Scans are silently lost.**~~ **Closed** (`F21`) — the `results` table is now an outbox with a
   retrying worker behind it, the portal deduplicates retries, and the count of waiting scans is on
   screen instead of nowhere. Re-audited 26 Aug: the first cut re-opened the same hole from the other
   side, because a permanently-rejected scan never left the queue and twenty of them would have hidden
   every scan taken afterwards. Fixed, and the fix is guarded by a suite that fails on the old code
3. ~~**The Hindi toggle will break the moment you ship a bundle.**~~ **Closed** (`F20`) — language splitting
   is disabled, and lint's `AppBundleLocaleChanges` check, which fired on `LocaleHelper.kt:34`, is silent
4. ~~**The Gemini key ships inside the APK.**~~ **Closed** (`F23`) — the portal holds the key now, and a
   real key in `local.properties` was verified to appear 0 times in the built APK and AAB.
   ⚠ **Still owed: rotation.** A live key sits in commit `9bc81d6` on `origin/main` (see the incident
   note in [MEMORY.md](MEMORY.md)). `F23` stops the app shipping one; it cannot un-publish that one
5. **17 ViewModels, 0 ViewModel tests.** The 59 passing tests now cover the analyzer maths and the
   sync outbox; the device, persistence and presentation layers remain untested. → `F28`, `F29`

**Now at the top of the list:** `F19` signing and the Gemini key rotation (both owner-gated), then
`F28` ViewModel tests — the largest remaining quality gap now that the data-loss and key-exposure
ones are closed.

**Known limitation from `F21`.** The portal attributes a scan to whichever account uploads it, so
sign-out now cancels the outbox to stop queued scans finishing under the next person to sign in on
the same handset. That is a stop-gap. Properly, a row should remember who captured it, with a
deliberate hand-over when a guest creates an account and adopts their own history — a product
decision about shared phones, tracked as `F35`.

---

## Wave 1 — Ship-blocking (do these before anything else)

*Without this wave there is no app on any farmer's phone, whatever else gets built.*

| ID | Phase | Delivers | Dep | E | St |
|---|---|---|---|---|---|
| **F18** ★ | Target API 36 | `compileSdk`/`targetSdk = 36`. **Done 10 Aug 2026** — ahead of the 31 Aug Play deadline. Edge-to-edge enforcement needed no work: `MainActivity` already calls `enableEdgeToEdge()` and `ScreenScaffold` pads status/nav insets. No orientation lock in the manifest, so the large-screen resizability change is a no-op too | — | S | ✅ |
| **F19** ★ | Release signing & keystore custody | `signingConfigs.release` reading from Secret Manager/CI secrets, upload key backed up off-machine and its recovery documented. Losing this key means losing the listing identity permanently. **Needs the owner** — the keystore and its passwords must not be generated or held by tooling | B10 | S | ⬜ |
| **F20** ★ | AAB + locale-split fix | **Done 10 Aug 2026** — `bundle { language { enableSplit = false } }`, so the in-app Hindi switch survives Play's language splitting. `bundleRelease` verified: **16 MB AAB** vs the 26 MB universal APK, and per-ABI delivery takes an arm64 install to ~11 MB | F18 | S | ✅ |
| **F21** ★ | Sync outbox | **Done 10 Aug 2026.** `syncedAt`/`syncAttempts`/`lastSyncError` on `ResultEntity` (Room v3), `ScanOutbox` + `ScanSyncWorker` with a network constraint and exponential backoff, and a "N scans waiting to upload" card with a manual retry on History. WorkManager had never actually been wired — `hilt-work` was a dependency with no KSP processor and no `Configuration.Provider` — so that went in too. **The portal needed fixing as well:** it created a new record per POST, so client retries would have multiplied one scan into many; ingest is now idempotent on the app's scan id. 8 new app tests + 3 portal tests. **Corrected 26 Aug 2026:** the outbox had no terminal state, so a scan the portal will never accept (400/413/422, or a local record whose JSON will not parse) was recorded as an ordinary failure and stayed pending for ever — the worker asked to be retried indefinitely, and because a batch is the twenty OLDEST unsent rows, twenty such rows would have filled it permanently and hidden every scan taken afterwards from the drain. That is the silent loss this phase exists to end, arriving through a different door. Room v4 adds `syncFailedAt`; a given-up row leaves the QUEUE but never the phone, is counted and named separately on History, and "Try now" reopens it. Two further defects went with it: the manual retry used `ExistingWorkPolicy.KEEP`, which leaves a backing-off run alone, so the button did nothing for hours after the first failures; and the test that was supposed to prove the permanent path stubbed `pendingCount()` to 0 and so asserted its own stub. It is now tested against a fake DAO carrying the real SQL predicates | F01 | M | ✅ |
| **F22** ★ | Crash & ANR reporting | Crashlytics or Sentry with release mapping-file upload, so a field crash on a ₹6,000 phone is diagnosable. Today a crash is invisible | F19 | S | ⬜ |
| **F23** ★ | Move Gemini behind the portal | **Done 10 Aug 2026.** New `portal/ai.js` serves `POST /api/v1/advisory/generate` behind `anyAuth`, holding the key, rate-limiting 60/hour per caller and logging an `ai.generate` event with token counts. `GEMINI_API_KEY`/`GEMINI_MODEL` deleted from `BuildConfig` and from CI. **Prompts are built server-side** — forwarding caller text would make this a free general-purpose LLM gateway for anyone with a grower token. Verified: a real key in `local.properties` now appears **0 times** in both the APK and the AAB. Two consequences, both intended: **guests lose AI** (no token ⇒ on-device rule engine, same as offline), and a build with no `PORTAL_BASE_URL` has no AI at all. 4 new portal tests | G01 | M | ✅ |
| **F24** ★ | Lint gate in CI | **Done 10 Aug 2026** — `lint` and `assembleRelease` steps added to `android.yml` (the release path, and so R8, was never built in CI), an explicit `lint { abortOnError = true }` block, and the HTML report uploaded as an artifact. All **8 errors fixed: 0 remain**. Six brand/contact values became `translatable="false"`; `contact_hours` is prose, so it was translated into Hindi instead of suppressed; the CameraX opt-in is declared in a new `app/lint.xml` — lint could not see the existing `@OptIn` through the `ImageAnalysis.Analyzer` lambda | — | S | ✅ |
| **F25** | Play Console listing | Store entry in EN + HI, screenshots, data-safety form (must match the DPDP notice), content rating, closed test track | F19, F20 | M | ⬜ |

> `F13` (Play release pipeline) in the master program is the umbrella for `F18`–`F20` and `F25`;
> treat it as done only when all four are.

---

## Wave 2 — Trust, correctness and the data you cannot re-collect

| ID | Phase | Delivers | Dep | E | St |
|---|---|---|---|---|---|
| **F26** | Finish i18n | The ~30 remaining `Text("…")` literals into resources and `ReportExporter` output localised. The `translatable="false"` half landed with `F24`, so `MissingTranslation` is clean. Completes `F02` | — | S | 🟡 |
| **F27** ★ | Room safety | `.fallbackToDestructiveMigration()` **removed 10 Aug 2026** — it was armed right next to an explicit migration, so the v2→v3 bump `F21` needed would have been one forgotten `Migration` away from erasing every farmer's scan history. `MIGRATION_2_3` written; a missing migration now crashes in our testing instead of deleting their data. **`exportSchema = true` was attempted on 26 Aug 2026 and does not build.** Room 2.8.4's schema writer is compiled against kotlinx-serialization 1.8; KSP runs inside the Kotlin 2.1.0 compiler, which carries an older core, so `kspDebugKotlin` dies with `AbstractMethodError` on `GeneratedSerializer.typeParametersSerializers` before writing a single file. Aligning the app's own kotlinx-serialization to 1.8.1 changes nothing — the losing copy is the compiler's. This row therefore depends on `F33`'s Kotlin/KSP bump, which is held behind `F28`–`F30` on purpose, rather than being the two-line change it looked like. **What landed instead:** `scripts/ops/check-room-migrations.js` — plain node, no emulator, no Gradle, gated in `android.yml` — guarding what the source alone can show: an unbroken 1 → N chain, and every `MIGRATION_x_y` actually reaching `addMigrations()`. That second one is the likeliest mistake of the two, because the code looks complete and the compiler is happy about it. Both were broken deliberately and shown to fail, and both pass clean. The schema-diff section is written and dormant; it starts working the day exported schemas can be committed. Remaining: that flag behind F33, then `MigrationTestHelper` on `F30`'s instrumented harness, which is still empty | F33 (remainder) | S | 🟡 |
| **F28** ★ | ViewModel test suite | Turbine + MockK state-machine tests for `ScanViewModel`, `ConnectViewModel`, `CalibrateViewModel`, `ResultViewModel` — permission denial, device drop mid-scan, calibration abort, analyzer rejection | — | M | ⬜ |
| **F29** | Device & sync layer tests | `MockWebServer` for `DeviceApi`, a fake WebSocket for telemetry and drop/reconnect, and outbox tests that prove a queued scan survives process death | F21 | M | ⬜ |
| **F30** | Compose UI tests | `createAndroidComposeRule` smoke tests over the critical journey — connect → calibrate → scan → result → share — plus a Hindi-locale pass. First entry in `app/src/androidTest`, which is empty today | F28 | M | ⬜ |
| **F31** ★ | Token & backup hygiene | **Backup half done 26 Aug 2026.** `dataExtractionRules` + `fullBackupContent` (both, because the platform picks by API level and one file would have protected half the install base) now keep two things off Google backup and off device-to-device transfer: the portal bearer token, which restores as a LIVE session onto a handset the account holder never signed in on, and — found while writing this — the spectrometer's WPA2 passphrase, which `DevicePairingStore` caches in cleartext and the row never mentioned. Each costs a farmer one sign-in or one re-pair. **The scan database is deliberately NOT excluded, against this row's original wording.** The row assumed that was free; it is not. The app has no way to re-download a grower's scans — the portal offers only `/api/v1/me/export`, which nothing in the app consumes — so excluding the database means anyone who changes or loses a phone loses every scan they have ever taken. Standing rule 6 says data a farmer cannot re-collect is sacred, and this is that data exactly. The lat/lon risk the row cited is real of OUR systems, which is where the classification registry states it; this is the farmer's own record going to the farmer's own account, end-to-end encrypted under their device lock. Revisit when history can be restored from the portal, at which point the local copy is a cache and excluding it costs nothing. Remaining: the token at rest — `EncryptedSharedPreferences`/DataStore-with-Tink — which is a dependency decision (`androidx.security:security-crypto` has no current stable line) rather than a config change | B08 | S | 🟡 |
| **F32** | Sensor-integrity regression tests | Lock in the anti-fabrication work: `SpectrumQuality` must reject flat/degenerate spectra, and the mock's `NO_OPTICS=1` path must surface an honest error. This is the app's core credibility claim and has no test guarding it | F29 | S | ⬜ |
| **F33** | Toolchain refresh | **AndroidX realigned 10 Aug 2026, forced early.** These libraries ship lint checks *inside* the artifacts, and under the newer lint that arrived with compileSdk 36 the stale ones did not degrade — they crashed the analyzer outright (`SuspiciousModifierThenDetector`, then `UnrememberedGetBackStackEntryDetector`). Incremental builds hid it behind cached analysis; a clean build did not. Now: Compose BOM 2026.06.01, navigation 2.9.8, lifecycle 2.10.0, core-ktx 1.17.0, room 2.8.4, work 2.11.2, camerax 1.6.1, datastore 1.2.1, hilt-nav 1.3.0. Deliberately **not** latest where latest overreaches — core 1.19 wants compileSdk 37 and hilt 1.4 / lifecycle 2.11 want AGP 9.1. **Kotlin 2.1.0 + AGP 8.13.2 remain**, and they gate those ceilings; do that behind the `F28`–`F30` suites | F28 | S | 🟡 |

---

## Wave 3 — Reach: the farmers the app does not serve yet

| ID | Phase | Delivers | Dep | E | St |
|---|---|---|---|---|---|
| **F04** ★ | Voice-first workflow | *(existing)* Spoken prompts + voice input. TTS read-aloud already ships; the input half is the literacy unlock | F26 | L | ⬜ |
| **F14** ★ | Low-literacy & accessibility pass | *(existing)* Sunlight mode and text scaling already ship. Remaining: 33 of 47 `contentDescription`s are `null`, so TalkBack is largely mute; audit touch targets and icon-only affordances | F04 | M | ⬜ |
| **F34** | Numberless result mode | Show the score ring, a colour band and pictograms with the numeric parameter table collapsed by default. Seven values with confidence bands is an agronomist's view, not a smallholder's | F14 | M | ⬜ |
| **F03** | Marathi / Punjabi / Telugu | *(existing)* Regional packs on the now-proven EN/HI scaffolding | F26 | L | ⬜ |
| **F35** | Shared-device mode | One handset serves a village or an FPO field agent: per-farmer profiles under a single install, with plots and history kept apart. Today the session model assumes one owner per phone | F31 | M | ⬜ |
| **F15** | In-app support & feedback | *(existing)* Ticket creation with the device serial, last self-test and app version attached | N01 | M | ⬜ |

---

## Wave 4 — Device depth (needs hardware in hand)

| ID | Phase | Delivers | Dep | E | St |
|---|---|---|---|---|---|
| **F07** | BLE scan/connect client | *(existing, 🟡)* `BleProvisioning.kt` already has the UUIDs and identity parsing. Remaining: `BluetoothLeScanner` + `BluetoothGatt`, bonding, and the Android 12+ `BLUETOOTH_SCAN`/`CONNECT` permissions — none of which are in the manifest yet | E03 | M | 🟡 |
| **F06** | OTA update client UI | *(existing)* No OTA client code exists in the app today. Signed-image download, battery/charge preconditions, resumable transfer, and an honest progress and rollback story | E02 | M | ⬜ |
| **F36** | Connection resilience | Named, recoverable failures for AP drop mid-scan, captive-portal interference and Android dropping the `WifiNetworkSpecifier` on screen-off — with automatic re-request rather than a dead screen | F29 | M | ⬜ |
| **F37** | Multi-device fleet | A field agent carries two or three units: pair many, name them, pick per scan. `DevicePairingStore` assumes one | F36 | M | ⬜ |

---

## Wave 5 — Advisory value

| ID | Phase | Delivers | Dep | E | St |
|---|---|---|---|---|---|
| **F09** | Harvest/outcome reporting | *(existing)* Closes the outcome loop — the only route to proving the advice works | H03 | M | ⬜ |
| **F11** | Pest identification | *(existing)* Camera findings → catalog → treatment plan | H04 | M | ⬜ |
| **F12** | Economic buy-order screen | *(existing)* Budget-ranked purchase plan per plot | H02 | M | ⬜ |
| **F38** | Advisory provenance in-app | Show *why* a recommendation appeared — which measured parameter and which grounding source — and mark clearly when `DoseGuard` has capped an AI dose. The guard fires silently today | H01 | M | ⬜ |
| **F39** | Calibration-aware confidence | When `H07` lands a lab-calibrated model, surface the change honestly: values shift, and a farmer comparing to last season deserves to know why | H08 | M | ⬜ |

---

## Wave 6 — Performance and horizon

| ID | Phase | Delivers | Dep | E | St |
|---|---|---|---|---|---|
| **F16** ★ | Performance & size budget | *(existing)* Baseline Profile (none today) for cold-start; CI budget on APK size and startup, mirroring the website's payload gate. Target: usable on 2 GB RAM / Android 10 | F20 | M | ⬜ |
| **F40** | Barcode model decision | `libbarhopper_v3.so` is 19.3 MB of a 26 MB APK. Per-ABI splits (`F20`) fix most of it; dropping x86/x86_64 removes 11.6 MB of emulator-only payload. Keep the *bundled* model — QR pairing happens in fields with no signal, so the unbundled Play-services scanner is the wrong trade | F20 | S | ⬜ |
| **F41** | Tablet & foldable layouts | `WindowSizeClass` is already plumbed through `Dimens`; the FPO/KVK tablet case is a layout pass, not an architecture change | R06 | M | ⬜ |
| **F17** | iOS app | *(existing)* Second platform once Android is proven | F01 | XL | ⬜ |

---

## Suggested sequence

```
NOW ──► F18 targetSdk 36 ─┬─► F19 signing ─► F20 AAB+locale ─┬─► F25 Play listing ──► LISTED
   (3 weeks to 31 Aug)    │                                   │
                          └─► F24 lint gate                   └─► F16 perf budget
                                                                   F40 size
F21 outbox ★ ─► F29 sync tests ─────────────────► F36 resilience ─► F37 fleet
F23 AI proxy ─► F38 provenance
F27 Room safety ─► F28 VM tests ─► F30 UI tests ─► F33 toolchain refresh ─┐
  ▲                                                                        │
  └──── F27's remaining half (exportSchema) needs F33 first ───────────────┘
F26 i18n ─► F04 voice ─► F14 a11y ─► F34 numberless ─► F03 regional
```

**Three things gate the rest:** the Play deadline (`F18`–`F20`), the sync outbox (`F21`), and a
test suite that covers more than arithmetic (`F28`). Everything else parallelises around them.

**If only one week is available:** `F18`, `F19`, `F20`, `F24`. That is the difference between a
shippable product and an app that cannot be listed.

---

## Standing rules for this track

1. **Never fabricate a reading.** The sensor-integrity work is the product's credibility. Any new
   analyzer path inherits `SpectrumQuality`'s refusal, and `F32` keeps it honest.
2. **Never let an LLM dose reach a farmer unclamped.** `DoseGuard` runs on every AI-substituted
   recommendation, and `F38` makes its interventions visible rather than silent.
3. **Offline is the default, not the fallback.** A farmer in a field has no signal. Every feature
   states what it does with no network; "it fails silently" is not an answer (`F21`).
4. **The device contract is the boundary.** App and firmware both target `API_CONTRACT.md`; changes
   land there first, then in the mock, then in both clients.
5. **Product-agnostic by construction.** PHYTOSPEX is the first device, not a hard-coded one —
   ENTOVE and OJAS should be a pairing record, not a code change.
6. **Data a farmer cannot re-collect is sacred.** No destructive migration, no silent sync loss.
