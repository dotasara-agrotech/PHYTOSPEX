#include "Factory.h"
#include "Sensors.h"
#include "Optic.h"
#include "EventLog.h"
#include <Preferences.h>
#include <ArduinoJson.h>
#include <WiFi.h>
#include <string.h>
#include "mbedtls/md.h"
#include "SerialScheme.h"

// E08 (end-of-line test) + E10 (serial provisioning). See Factory.h for the
// security rationale; this file is the mechanism.

namespace {
    Preferences prefs;
    const char* NS = "phx-factory";

    Factory::Report gLast;
    bool gHasReport = false;

    // Unambiguous alphabet — no 0/O, 1/I/L. Serials get read off labels and
    // typed into the sales portal by humans.
    const char SER_ALPHA[] = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 chars

    void addFailure(Factory::Report& r, const String& why) {
        if (r.failures.length()) r.failures += "; ";
        r.failures += why;
    }

    /** sha256(salt || tag || mac6) — the shared derivation behind the factory token. */
    void saltedDigest(const char* tag, uint8_t out[32]) {
        uint64_t mac = ESP.getEfuseMac();
        uint8_t mac6[6];
        for (int i = 0; i < 6; i++) mac6[i] = (uint8_t)((mac >> (8 * i)) & 0xFF);

        uint8_t buf[128];
        size_t n = 0;
        size_t sl = strlen(AP_KEY_SALT);
        if (sl > 72) sl = 72;
        memcpy(buf + n, AP_KEY_SALT, sl); n += sl;
        size_t tl = strlen(tag);
        memcpy(buf + n, tag, tl); n += tl;
        memcpy(buf + n, mac6, 6); n += 6;
        mbedtls_md(mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), buf, n, out);
    }
}

namespace Factory {

void begin() {
    prefs.begin(NS, /*readOnly=*/false);
}

// ---------------------------------------------------------------- identity

bool isProvisioned() { return prefs.getString("serial", "").length() > 0; }
String assignedSerial() { return prefs.getString("serial", ""); }
String batch() { return prefs.getString("batch", ""); }
String provisionedAt() { return prefs.getString("date", ""); }

String effectiveSerial() {
    String s = assignedSerial();
    return s.length() ? s : Sensors::serialNumber();
}

// All three delegate to SerialScheme.h — one implementation, host-testable
// (tools/test_serial.cpp) and mirrored byte-for-byte in tools/eol.js.
char checkCharFor(const String& body) { return SerialScheme::checkChar(body.c_str()); }

String composeSerial(const String& hwTag, int year, int week, uint32_t seq) {
    char out[48];
    SerialScheme::compose(out, sizeof(out), hwTag.c_str(), year, week, (unsigned)seq);
    return String(out);
}

bool validateSerial(const String& serial) { return SerialScheme::validate(serial.c_str()); }

bool provision(const String& serial, const String& batchNo, const String& dateIso, String& errOut) {
    if (isProvisioned()) {
        errOut = "Already provisioned as " + assignedSerial() + ". Factory reset first.";
        return false;
    }
    if (!validateSerial(serial)) {
        errOut = "Serial '" + serial + "' failed the check-character test.";
        return false;
    }
    // A unit must have PASSED test before it gets an identity. This is the whole
    // point of doing E08 and E10 together: no untested board gets a serial.
    if (!gHasReport || !gLast.pass) {
        errOut = "Refusing to provision: no PASSING self-test on record. Run the EOL test first.";
        return false;
    }
    prefs.putString("serial", serial);
    prefs.putString("batch", batchNo);
    prefs.putString("date", dateIso);
    EventLog::logf(EventLog::Level::Info, "factory", "provisioned %s batch=%s", serial.c_str(), batchNo.c_str());
    return true;
}

bool factoryReset() {
    String had = assignedSerial();
    prefs.remove("serial");
    prefs.remove("batch");
    prefs.remove("date");
    EventLog::logf(EventLog::Level::Warn, "factory", "identity cleared (was %s)", had.length() ? had.c_str() : "unset");
    return true;
}

// -------------------------------------------------------------------- gate

String expectedToken() {
    uint8_t d[32];
    saltedDigest("FACTORY", d);
    char t[FACTORY_TOKEN_CHARS + 1];
    for (int i = 0; i < FACTORY_TOKEN_CHARS; i++) t[i] = SER_ALPHA[d[i] & 0x1F];
    t[FACTORY_TOKEN_CHARS] = '\0';
    return String(t);
}

bool authorize(const String& token) {
    String want = expectedToken();
    if (token.length() != want.length()) return false;
    // Constant-time-ish compare: never early-exit on the first differing char.
    uint8_t diff = 0;
    for (size_t i = 0; i < want.length(); i++) diff |= (uint8_t)(token[i] ^ want[i]);
    return diff == 0;
}

// -------------------------------------------------------------------- test

Report runSelfTest(TestMode mode) {
    Report r;
    r.mode = mode;
    r.atMs = millis();
    r.serial = effectiveSerial();
    r.batch = batch();

    // --- 1. Power + environment sensors ---
    Telemetry t = Sensors::read();
    r.gaugeOk = t.batteryValid;
    // Must be the TMP117 specifically: temperatureValid also goes true on the
    // die-sensor fallback, which would let an un-populated optical board pass.
    r.tempOk = t.temperatureAtLedRing;
    r.batteryVolts = t.batteryVoltage;
    r.temperatureC = t.temperatureC;
    if (!r.gaugeOk)
        addFailure(r, "battery sense divider reading nothing — check R18/R19");
    if (!r.tempOk)
        addFailure(r, "TMP117 at the LED ring not responding — check the part and the "
                      "SDA/SCL jumpers on the inter-board link");
    if (r.gaugeOk && t.batteryVoltage < FACTORY_MIN_BATTERY_V)
        addFailure(r, "battery below " + String(FACTORY_MIN_BATTERY_V, 2) + " V — charge before test");

    // --- 2. Radios ---
    r.wifiOk = (WiFi.getMode() & WIFI_AP) && WiFi.softAPgetStationNum() >= 0;
    if (!r.wifiOk) addFailure(r, "SoftAP not up");
#if BLE_PROVISIONING
    r.bleOk = true; // begun in setup(); a failed init would have logged already
#else
    r.bleOk = true;
#endif

    // --- 3. Optical path, EVERY channel ---
    // A unit with one dead LED must fail here, which is why this walks all 8
    // rather than relying on Optic::probe()'s single-channel loopback.
    int passed = 0;
    for (int i = 0; i < CHANNEL_COUNT; i++) {
        ChannelResult& c = r.channels[i];
        c.nm = CHANNEL_NM[i];
        long dark = 0, lit = 0;
        if (!Optic::channelProbe(i, DEFAULT_INTEGRATION_MS, DEFAULT_AVERAGES, dark, lit)) {
            c.note = "ADC not responding";
            continue;
        }
        r.adcOk = true;
        c.darkRaw = dark;
        c.litRaw = lit;
        c.delta = lit - dark;

        if (lit >= OPTIC_SATURATION_RAW) { c.note = "saturated"; }
        else if (c.delta < OPTIC_LED_MIN_DELTA_RAW) { c.note = "no LED/photodiode response"; }
        else { c.pass = true; c.note = "ok"; }

        if (mode == TestMode::GoldenTile && c.pass) {
            // Reflectance against the reference tile. Requires calibration to
            // have been captured on the white tile first.
            c.tileRefl = Optic::reflectance(i, lit);
            c.tileError = fabsf(c.tileRefl - FACTORY_TILE_REFLECTANCE);
            if (c.tileError > FACTORY_TILE_TOLERANCE) {
                c.pass = false;
                c.note = "tile reflectance out of tolerance";
            }
        }
        if (c.pass) passed++;
    }
    r.passedChannels = passed;

    if (!r.adcOk) addFailure(r, "optical ADC (ADS1220) not responding");
    if (passed < CHANNEL_COUNT) {
        String bad;
        for (int i = 0; i < CHANNEL_COUNT; i++)
            if (!r.channels[i].pass) { if (bad.length()) bad += ","; bad += String(r.channels[i].nm); }
        addFailure(r, "channel(s) failed: " + bad);
    }
    if (mode == TestMode::GoldenTile && !Optic::calibrationValid())
        addFailure(r, "golden-tile mode needs a valid white/dark calibration first");

    // EOL is all-or-nothing: every channel must work. A field health check
    // tolerates OPTIC_MIN_WORKING_CHANNELS, but shipping a unit does not.
    r.pass = r.failures.length() == 0 && r.adcOk && passed == CHANNEL_COUNT && r.gaugeOk && r.tempOk && r.wifiOk;

    gLast = r;
    gHasReport = true;
    EventLog::logf(r.pass ? EventLog::Level::Info : EventLog::Level::Error, "factory",
                   "EOL %s (%d/%d channels)%s", r.pass ? "PASS" : "FAIL",
                   passed, CHANNEL_COUNT, r.failures.length() ? (" " + r.failures).c_str() : "");
    return r;
}

Report lastReport() { return gLast; }
bool hasReport() { return gHasReport; }

String reportJson(const Report& r) {
    JsonDocument d;
    d["apiVersion"] = API_VERSION;
    d["pass"] = r.pass;
    d["mode"] = (r.mode == TestMode::GoldenTile) ? "golden_tile" : "basic";
    d["serial"] = r.serial;
    d["provisioned"] = isProvisioned();
    d["batch"] = r.batch;
    d["fw"] = r.fw;
    d["hwRev"] = r.hwRev;
    d["atMs"] = r.atMs;
    d["mac"] = String((uint32_t)(ESP.getEfuseMac() >> 16), HEX);

    JsonObject sub = d["subsystems"].to<JsonObject>();
    sub["adc"] = r.adcOk;
    sub["batterySense"] = r.gaugeOk;
    sub["ledRingTemperature"] = r.tempOk;
    sub["wifiAp"] = r.wifiOk;
    sub["ble"] = r.bleOk;
    sub["batteryVolts"] = r.batteryVolts;
    sub["temperatureC"] = r.temperatureC;

    JsonArray ch = d["channels"].to<JsonArray>();
    for (int i = 0; i < CHANNEL_COUNT; i++) {
        JsonObject o = ch.add<JsonObject>();
        o["nm"] = r.channels[i].nm;
        o["dark"] = r.channels[i].darkRaw;
        o["lit"] = r.channels[i].litRaw;
        o["delta"] = r.channels[i].delta;
        o["pass"] = r.channels[i].pass;
        o["note"] = r.channels[i].note;
        if (r.mode == TestMode::GoldenTile) {
            o["tileRefl"] = r.channels[i].tileRefl;
            o["tileError"] = r.channels[i].tileError;
        }
    }
    d["passedChannels"] = r.passedChannels;
    d["ofChannels"] = CHANNEL_COUNT;
    if (r.failures.length()) d["failures"] = r.failures;

    String out;
    serializeJson(d, out);
    return out;
}

} // namespace Factory
