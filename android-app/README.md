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

See [`../docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md) for the full design and
[`../docs/ROADMAP.md`](../docs/ROADMAP.md) for the phased plan. Phase 1 (this
commit) delivers the themed, navigable shell; later phases fill in device
comms, scan/calibration, the AI result, camera, and portal sync.
