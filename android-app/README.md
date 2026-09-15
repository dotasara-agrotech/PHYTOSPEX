# PHYTOSPEX — Android app

Kotlin + Jetpack Compose companion app for the PHYTOSPEX soil spectrometer.
Beige "Soil & Sage" theme, thin/light typography, responsive (phone → tablet).

## Build & run

This project targets **JDK 17** and **AGP 8.7** — use **Android Studio**
(Ladybug or newer), which bundles a compatible JDK and Gradle.

1. Open the `android-app/` folder in Android Studio.
2. Let it sync. On first sync it will offer to **create the Gradle wrapper** and
   to **install SDK Platform 35** (this machine has 34 and 36.1 but not 35) —
   accept both.
3. Pick a device/emulator (minSdk 26 / Android 8.0+) and press **Run**.

CLI alternative (needs a local Gradle 8.11+ and JDK 17 on PATH):
```bash
cd android-app
gradle wrapper            # one-time: generates ./gradlew + wrapper jar
./gradlew assembleDebug   # build the debug APK
```

> Note: the binary `gradle/wrapper/gradle-wrapper.jar` is intentionally not
> committed here; Android Studio (or `gradle wrapper`) generates it. Everything
> else — `settings.gradle.kts`, `gradle.properties`, the version catalog, and
> `gradle-wrapper.properties` — is in place.

## Configuration

`app/build.gradle.kts` → `defaultConfig` exposes:

| BuildConfig field | Default | Meaning |
|-------------------|---------|---------|
| `DEVICE_BASE_URL` | `http://192.168.4.1` | PHYTOSPEX SoftAP HTTP/WS gateway |
| `DEVICE_SSID_PREFIX` | `PHYTOSPEX-` | WiFi SSID prefix used to discover devices |
| `PORTAL_BASE_URL` | `""` (empty) | Grower portal base URL; empty ⇒ sync disabled |

To develop against the **mock device** (see `../firmware/mock/`, Phase 6),
uncomment the debug `DEVICE_BASE_URL` override in `build.gradle.kts` and point it
at the mock (e.g. `http://10.0.2.2:8080` from an emulator).

## Layout

```
app/src/main/java/com/dotasara/phytospex/
  PhytospexApp.kt          Hilt Application + WorkManager config
  MainActivity.kt          single activity, WindowSizeClass, splash
  ui/theme/                design tokens: Color, Type, Shape, Dimens, Theme
  ui/components/           ScreenScaffold, Buttons, Cards, Chips, Common
  ui/navigation/           Routes, AppNavigator, PhytospexNavHost
  ui/screens/<feature>/    one package per screen
```

## Sign-in lands on a device chooser

`Login -> DeviceChoice -> Home`. Choosing PHYTOSPEX goes straight through, so
this is a question with one real answer today — which is the kind of screen worth
justifying rather than just adding.

Dotasara Agrotech now sells two instruments and this app is the companion for
one of them. A farmer holding an ENTOVE has no other way to find that out: they
would look for a pairing flow that does not exist, find the WiFi picker offering
nothing, and conclude the device is broken. `EntoveSoonScreen` turns that into a
sentence, and its status wording is copied from the website on purpose — field
validation, certification in progress, pilots open — so somebody who reads both
does not get two different stories.

**The choice is deliberately not remembered.** A returning user with a live
session is routed `Splash -> Home` and never sees the chooser, so it costs a tap
only on the sign-in that already cost several. Persisting a selection that
changes no behaviour would be state to migrate later for nothing today. When
ENTOVE becomes pairable that calculation changes, and the choice should then be
stored in `SettingsRepository`.

Both cards are tappable, ENTOVE included. Greying it out would leave a farmer
tapping a dead rectangle with no explanation; the badge says it is not ready and
the tap says why.

## Brand assets

`res/drawable-nodpi/` holds the real mark (`ic_dotasara_logo.png`, copied from
`shared/ui/brand/mark.png`) and the two device photographs, which are the same
files the website serves. The logo replaced a hand-drawn placeholder vector — a
ring cradling a sprout — that predated the real identity (K01); the resource
name was kept so the three call sites (splash, login, contact) needed no edit.

**Two things here are still placeholders and one of them is visible:**

- `ic_launcher_foreground.xml` is still the placeholder sprout, so the launcher
  icon is not the real mark. Fixing it properly needs an adaptive-icon asset set
  built to the 108dp/72dp safe zone, not a PNG dropped in — and it wants
  checking on a launcher before it ships.
- `contact_address` is coarse (`Dotasara Agrotech Private Limited, India`)
  because no registered address is published yet — the same gap `company.ts` has
  on the website.

`contact_phone` is **empty on purpose** and the Contact screen hides the row when
it is. It held `+91 00000 00000`, a tappable number that dials nothing. Put a
real number in and the row returns with no code change. The email and website
strings pointed at `dotasara-agrotech.com`, a domain we do not own; both now
match what the website publishes.

See [`../docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md) for the full design and
[`../docs/ROADMAP.md`](../docs/ROADMAP.md) for the phased plan. Phase 1 (this
commit) delivers the themed, navigable shell; later phases fill in device
comms, scan/calibration, the AI result, camera, and portal sync.
