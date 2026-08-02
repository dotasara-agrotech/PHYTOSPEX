#pragma once
// PHYTOSPEX firmware configuration.
//
// ⚠️ PIN MAP: the GPIO numbers below are sensible ESP32-S3 defaults but MUST be
// checked against the board2_core_digital schematic before flashing hardware.
// They are collected here so there is exactly one place to reconcile.

#include <stdint.h>

// ---- Identity / API ----
#define FW_VERSION      "0.1.0"
#define HW_REV          "combined_v2"
#define DEVICE_MODEL    "PHYTOSPEX-1"
#define API_VERSION     1
#define AP_SSID_PREFIX  "PHYTOSPEX-"
#define AP_PASSPHRASE   "phytospex"       // legacy shared key — used only if AP_PER_DEVICE_PASSWORD == 0
#define AP_CHANNEL      6

// Per-device WiFi AP password (security): each unit derives a UNIQUE WPA2
// passphrase from its eFuse MAC + a factory secret, so one leaked key can't open
// the whole fleet. It's derived from the FULL 6-byte MAC (the SSID only exposes
// the low 2 bytes), so knowing the SSID doesn't reveal the password. The
// end-of-line tool / printed label / QR reproduce it from the same MAC + salt.
#define AP_PER_DEVICE_PASSWORD 1
#ifndef AP_KEY_SALT
// ⚠ PLACEHOLDER — set a real per-factory secret at build time and NEVER commit it:
//     build_flags = -DAP_KEY_SALT='"<your-factory-secret>"'
#define AP_KEY_SALT "PHYTOSPEX-FACTORY-SALT-REPLACE-ME"
#endif

// ---- I2C (MAX17048 fuel gauge + TMP117 temperature) ----
static const int PIN_I2C_SDA = 8;
static const int PIN_I2C_SCL = 9;

// ---- SPI (ADS1220 24-bit ADC reading the TIA output) ----
static const int PIN_ADC_SCLK = 12;
static const int PIN_ADC_MOSI = 11;
static const int PIN_ADC_MISO = 13;
static const int PIN_ADC_CS   = 10;
static const int PIN_ADC_DRDY = 14;   // active-low data-ready

// ---- 74HC595 shift register driving the 8 LED channels ----
static const int PIN_SR_DATA  = 4;    // SER
static const int PIN_SR_CLOCK = 5;    // SRCLK
static const int PIN_SR_LATCH = 6;    // RCLK

// ---- UI ----
static const int PIN_STATUS_LED = 21; // WS2812B (single pixel)
static const int PIN_BUTTON     = 0;  // SW1 (active-low)

// ---- Optical channels: LED illumination wavelengths (nm), scan order ----
static const int CHANNEL_COUNT = 8;
static const int CHANNEL_NM[CHANNEL_COUNT] = {405, 470, 530, 590, 660, 740, 850, 940};

// ---- Scan defaults ----
static const int   DEFAULT_INTEGRATION_MS = 40;
static const int   DEFAULT_AVERAGES       = 4;
static const bool  REQUIRE_CALIBRATION    = true;

// ---- Calibration staleness ----
static const long  CAL_STALE_AFTER_SEC = 30 * 60; // 30 min
static const float CAL_STALE_TEMP_DELTA_C = 5.0f; // or a 5°C swing

// ---- Optical integrity (fault detection: never fabricate readings) ----
// The ADS1220 is 24-bit; single-ended AIN0/AVSS, 2.048 V ref, gain 1 ⇒ counts
// span ~0..8,388,607. These gate "is the optical path actually working?" so a
// board with no photodiode/LEDs/ADC fails calibration + self-test instead of
// producing plausible-looking soil values. Tune against real hardware.
static const long OPTIC_NOISE_FLOOR_RAW      = 2000;     // white read below this ⇒ no light reaching the sensor
static const long OPTIC_SATURATION_RAW       = 8300000;  // at/above ⇒ ADC/TIA railed
static const long OPTIC_MIN_DYNAMIC_RANGE_RAW = 8000;    // white−dark must exceed this per working channel
static const long OPTIC_LED_MIN_DELTA_RAW    = 4000;     // LED-on vs LED-off delta proving photodiode responds
static const int  OPTIC_MIN_WORKING_CHANNELS = 4;        // this many channels must show real dynamic range
static const uint32_t OPTIC_PROBE_INTERVAL_MS = 8000;    // main-loop optical health probe cadence

// ---- Factory calibration record (set per unit at end-of-line test) ----
#define FACTORY_CAL_DATE  "2026-05-12"
#define FACTORY_CAL_TILE  "pass"   // golden reference-tile result

// ---- E08 end-of-line test / E10 provisioning ----
// The factory endpoints are gated by a token derived from AP_KEY_SALT + the
// chip's eFuse MAC, so only a jig holding the factory secret can drive them and
// a token for one unit is useless on another. 8 chars of the unambiguous
// alphabet ≈ 40 bits — ample against an attacker who must also be on the unit's
// own SoftAP, and short enough to pass around a production line.
#define FACTORY_TOKEN_CHARS 8
// Refuse to test a unit that is too flat to trust the analog front end.
static const float FACTORY_MIN_BATTERY_V = 3.60f;
// Golden reference tile: a nominal 50 % diffuse grey, flat across Vis–NIR.
// ⚠ CALIBRATE THESE against the actual tile before production — the tolerance
// below is a placeholder and must come from measuring known-good units.
static const float FACTORY_TILE_REFLECTANCE = 0.50f;
static const float FACTORY_TILE_TOLERANCE   = 0.08f;

// ---- Signed OTA updates ----
// The app streams a signed firmware image to POST /api/ota; the device verifies
// SHA-256 + an ECDSA P-256 signature over that hash against the release PUBLIC
// key below, checks it's newer, then writes the OTA partition and reboots. A
// public key is safe to commit; the matching PRIVATE key is the offline release
// secret (see scripts/sign_firmware.js). Replace this demo key for production.
#define OTA_ENABLED 1
#define OTA_ALLOW_DOWNGRADE 0   // reject images not strictly newer than FW_VERSION
static const char OTA_PUBLIC_KEY_PEM[] =
    "-----BEGIN PUBLIC KEY-----\n"
    "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE0jisvzoxm1k/BfGjfzFnMljTZPlL\n"
    "8Bs/Ip8wR9OEWW59mDhHnSNJW9GHIbZEUyu495TnZeBvIyxpsY1yJpB2DQ==\n"
    "-----END PUBLIC KEY-----\n";

// ---- BLE provisioning (frictionless first-connect) ----
// The app finds the unit over BLE (name = AP SSID), reads its identity, and reads
// the per-device AP passphrase over an ENCRYPTED (bonded) link — then joins the
// device WiFi automatically, with no QR-label scan or password typing. The AP +
// HTTP/WS API are unchanged; BLE just hands over the credentials. GATT:
//   Service  6E40FE00-…  PHYTOSPEX provisioning
//   Char     6E40FE01-…  identity JSON            (read, plaintext)
//   Char     6E40FE02-…  AP passphrase            (read, requires encryption/bond)
#define BLE_PROVISIONING 1
#define BLE_SVC_UUID   "6e40fe00-b5a3-f393-e0a9-e50e24dcca9e"
#define BLE_CHR_INFO   "6e40fe01-b5a3-f393-e0a9-e50e24dcca9e"
#define BLE_CHR_PASS   "6e40fe02-b5a3-f393-e0a9-e50e24dcca9e"
