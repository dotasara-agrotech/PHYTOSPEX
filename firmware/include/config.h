#pragma once
// PHYTOSPEX firmware configuration.
//
// PIN MAP: these now match the hand-solder respin (kicad/handsolder_v3), board
// b2_core_digital, pin for pin.  Four of them were wrong against the old v2
// schematic as well: DRDY was 14 (board says IO9), SCL was 9 (IO18), the status
// LED was 21 (IO2 then, IO48 now) and the button was 0 (IO1 then, IO21 now).
//
// ESP32-S3-WROOM-1-N16R8 constraints that shaped the map:
//   * IO33..IO37 are taken by the octal PSRAM - never use them.
//   * ADC2 (IO11..IO20) cannot be read while WiFi is up, and this device runs a
//     permanent SoftAP, so both sense inputs have to live on ADC1 (IO1..IO10).
//     VBUS sense used to sit on IO14, which meant it never actually worked.

#include <stdint.h>

// ---- Identity / API ----
#define FW_VERSION      "0.1.0"
#define HW_REV          "handsolder_v3"
#define DEVICE_MODEL    "PHYTOSPEX-1"
#define API_VERSION     1
#define AP_SSID_PREFIX  "PHYTOSPEX-"
#define AP_PASSPHRASE   "phytospex"       // legacy shared key — used only if AP_PER_DEVICE_PASSWORD == 0
#define AP_CHANNEL      6
// Radio transmit power. The default is the 19.5 dBm maximum, and its bursts are
// the biggest current step on the board. The tablet is used at arm's length, so
// 11 dBm keeps far more link margin than the job needs while roughly halving the
// peak draw. Raise it only if range genuinely falls short, and only once the
// supply can take the step (bulk capacitance at J4).
#define AP_TX_POWER     WIFI_POWER_11dBm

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

// ---- I2C ----
// Two devices: the TMP117 at the LED ring on the optical board (reached over the
// inter-board link) and the 0.91" 128x32 OLED on header J6. Pull-ups (R25/R26,
// 4k7) live on the main board, so the bus works whether or not the OLED is
// plugged in.
static const int PIN_I2C_SDA = 8;
static const int PIN_I2C_SCL = 18;
static const uint8_t TMP117_ADDR = 0x48;   // ADD0 tied to GND
static const uint8_t OLED_ADDR   = 0x3C;   // 0.91" 128x32 default

// ---- SPI (ADS1220 24-bit ADC reading the TIA output) ----
static const int PIN_ADC_SCLK = 12;
static const int PIN_ADC_MOSI = 11;
static const int PIN_ADC_MISO = 13;
static const int PIN_ADC_CS   = 10;
static const int PIN_ADC_DRDY = 9;    // active-low data-ready

// ---- 74HC595 driving the 8 LED channels ----
// The 595 shares the ADC's SPI bus: its SER is on MOSI and its shift clock on
// SCLK, so it costs one dedicated wire (the latch) instead of three. ADC traffic
// shifts nonsense through the register harmlessly - the outputs only change when
// RCLK is pulsed, so the selected LED stays lit right through a conversion.
//
// It must be clocked in SPI MODE 0. The ADS1220 runs mode 1, where MOSI changes
// on the rising edge - exactly when the 595 samples it. Shifting the 595 in
// mode 1 is a race that yields intermittently wrong LED patterns.
static const int PIN_SR_LATCH = 6;    // RCLK, the only dedicated 595 pin
static const uint32_t SR_SPI_HZ = 4000000;

// ---- LED current-sink setpoint (PWM -> RC -> OPA333 servo on board 3) ----
// IO7 drives R21/C21 (10k/100n, tau = 1 ms) to make a DC reference; U4 servos
// Q1 so the LED string current is SINK_REF / R22. Nothing drove this pin before,
// which meant the sink was commanded to zero and no LED could ever light.
static const int   PIN_LED_IPWM     = 7;
static const int   LED_PWM_CHANNEL  = 0;      // arduino-esp32 2.x LEDC channel
static const int   LED_PWM_HZ       = 20000;  // >> 1/tau, so the RC sees DC
static const int   LED_PWM_BITS     = 10;
static const float LED_SENSE_OHMS   = 10.0f;  // R22
static const float LED_PWM_VREF     = 3.3f;
// Keep the setpoint modest. The switch FETs (Q2..Q9) sit between the LED
// cathode and the sink, so their gate drive is 3V3 minus the sink voltage: the
// low-Vf infrared channels (850/940 nm) leave the least headroom, and pushing
// the current up starves their Vgs before it starves anything else.
static const float LED_CURRENT_MA   = 30.0f;
static const int   LED_SETTLE_MS    = 6;      // ~5 tau after a setpoint change

// ---- Buzzer (off-board, on the device body; J7 drives its low side) ----
// The part fitted is a 3 V ACTIVE electromagnetic buzzer: it carries its own
// oscillator, so the pin only gates it on and off and any drive frequency is
// meaningless - a PWM tone would just chop the supply and make it quieter and
// rougher. Set BUZZER_ACTIVE false if a passive piezo is fitted instead, and
// BUZZER_TONE_HZ then sets its pitch.
static const int  PIN_BUZZER      = 38;
static const bool BUZZER_ACTIVE   = true;
static const int  BUZZER_PWM_CH   = 1;     // LEDC channel 0 is the LED sink
static const int  BUZZER_PWM_BITS = 10;    // passive only
static const int  BUZZER_TONE_HZ  = 2700;  // passive piezo resonance; ignored when active

// ---- UI ----
static const int PIN_STATUS_LED = 48; // WS2812B (single pixel), via J2
static const int PIN_BUTTON     = 21; // SW1 on board 1 (active-low), via J2
// SW1 is the only control an operator has once the head is in soil and the
// tablet is out of reach, so a debounced short press starts a scan. 40 ms is
// long enough for the PTS645's contact bounce without feeling laggy.
static const uint32_t BUTTON_DEBOUNCE_MS = 40;
// Hold SW1 this long for soft-off (deep sleep, wake on the same button). Long
// enough that it cannot be hit by accident while taking a reading, short enough
// not to feel broken. IO21 is an RTC GPIO on the S3, so it can serve as the
// ext0 wake source.
static const uint32_t BUTTON_LONG_MS = 1500;

// ---- Power sensing (both on ADC1 so they survive WiFi being up) ----
// The MAX17048 fuel gauge was leadless (TDFN-8) and is replaced by a plain
// 100k/100k divider on board 1, so a reading is half the true rail voltage.
static const int   PIN_VBAT_SENSE = 1;   // ADC1_CH0 <- VBAT/2
static const int   PIN_VBUS_SENSE = 2;   // ADC1_CH1 <- VBUS/2
static const int   PIN_CHG_STAT   = 47;  // MCP73831 STAT, open drain, low = charging
static const float SENSE_DIVIDER  = 2.0f;
static const float VBUS_PRESENT_V = 4.0f;

// ---- Battery curve (single 18650 Li-ion, open-circuit approximation) ----
// Without a coulomb counter this is a voltage lookup, which is honest but
// coarse - it sags under load. Reported as an estimate, never as a fuel gauge.
static const float BATT_EMPTY_V = 3.30f;
static const float BATT_FULL_V  = 4.15f;

// ---- Optical channels: LED illumination wavelengths (nm), scan order ----
static const int CHANNEL_COUNT = 8;
static const int CHANNEL_NM[CHANNEL_COUNT] = {405, 470, 530, 590, 660, 740, 850, 940};

// ---- Radio quiet window around a conversion ----
// The dossier (7.3) warns that sharing the analog rail with the digital and RF
// supply is a classic fatal error. On this revision the analog rail is filtered
// (R23 + the 10 uF bulk) rather than regulated, so Wi-Fi bursts matter more than
// they would with the intended LDO.
//
// Be honest about the limit: a SoftAP beacons roughly every 100 ms and that
// cannot be suppressed while serving a client, so a scan can never be fully
// radio-silent. Two things make it tolerable - the ADS1220 runs at 20 SPS, so
// each conversion integrates over several beacon intervals and a burst becomes a
// small common-mode term rather than a per-reading error; and we keep our own
// streaming off the air while a conversion is running.
static const int RADIO_QUIET_MS = 25;   // let a queued WS frame drain before converting

// ---- Scan defaults ----
static const int   DEFAULT_INTEGRATION_MS = 40;
static const int   DEFAULT_AVERAGES       = 4;
static const bool  REQUIRE_CALIBRATION    = true;

// ---- Calibration staleness ----
static const long  CAL_STALE_AFTER_SEC = 30 * 60; // 30 min
// The TMP117 sits at the LED ring, so this is the temperature that actually
// matters: LED flux and peak wavelength drift with it, which is what shifts a
// calibration between a cold morning scan and a hot afternoon one.
static const float CAL_STALE_TEMP_DELTA_C = 5.0f;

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
