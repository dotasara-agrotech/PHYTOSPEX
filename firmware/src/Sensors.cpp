#include "Sensors.h"
#include "config.h"
#include <Wire.h>
#include <string.h>
#include <Adafruit_TMP117.h>
#include "mbedtls/md.h" // SHA-256 via the version-stable generic MD API

namespace {
    Adafruit_TMP117 tmp;
    bool tmpOk = false;

    String gSerial;
    String gSsid;
    String gPass;

    // Base32 alphabet without ambiguous glyphs (no 0/O, 1/I/L) for label reads.
    const char PW_ALPHA[] = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

    void derivePassphrase(uint64_t mac) {
#if AP_PER_DEVICE_PASSWORD
        uint8_t mac6[6];
        for (int i = 0; i < 6; i++) mac6[i] = (uint8_t)((mac >> (8 * i)) & 0xFF);
        // sha256(factory_salt || full_mac) — the salt is secret and the derivation
        // uses all 6 MAC bytes, so the SSID (low 2 bytes) doesn't reveal the key.
        uint8_t buf[80];
        size_t sl = strlen(AP_KEY_SALT);
        if (sl > 72) sl = 72;
        memcpy(buf, AP_KEY_SALT, sl);
        memcpy(buf + sl, mac6, 6);
        uint8_t digest[32];
        mbedtls_md(mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), buf, sl + 6, digest);
        // 10 chars (50 bits) grouped as XXXXX-XXXXX. WPA2-valid (8–63 ASCII).
        char pass[13];
        int pi = 0;
        for (int i = 0; i < 10; i++) {
            pass[pi++] = PW_ALPHA[digest[i] & 0x1F];
            if (i == 4) pass[pi++] = '-';
        }
        pass[pi] = '\0';
        gPass = pass;
#else
        (void)mac;
        gPass = AP_PASSPHRASE;
#endif
    }

    void deriveIdentity() {
        uint64_t mac = ESP.getEfuseMac();          // 48-bit unique per chip
        uint8_t b0 = (mac >> 0) & 0xFF;
        uint8_t b1 = (mac >> 8) & 0xFF;
        uint8_t b2 = (mac >> 16) & 0xFF;
        char serial[24];
        // PHX-<yy>-<3 bytes hex>; yy is a fixed production tag for now.
        snprintf(serial, sizeof(serial), "PHX-24-%02X%02X%02X", b2, b1, b0);
        gSerial = serial;
        char ssid[24];
        snprintf(ssid, sizeof(ssid), AP_SSID_PREFIX "%02X%02X", b1, b0);
        gSsid = ssid;
        derivePassphrase(mac);
    }

    // Average a few conversions - the ESP32 SAR ADC is noisy - and undo the
    // on-board resistor divider.
    float railVolts(int pin) {
        uint32_t mv = 0;
        for (int i = 0; i < 8; i++) mv += analogReadMilliVolts(pin);
        return (mv / 8.0f) / 1000.0f * SENSE_DIVIDER;
    }
}

namespace Sensors {

void begin() {
    deriveIdentity();
    Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL);
    Wire.setClock(400000);

    // TMP117 lives on the optical board, so this also proves the I2C pair of
    // the inter-board link is actually connected.
    tmpOk = tmp.begin(TMP117_ADDR, &Wire);

    analogSetPinAttenuation(PIN_VBAT_SENSE, ADC_11db); // full 0..~3.1 V span
    analogSetPinAttenuation(PIN_VBUS_SENSE, ADC_11db);
    analogReadResolution(12);
    pinMode(PIN_CHG_STAT, INPUT_PULLUP);               // STAT is open drain
}

const String& serialNumber() { return gSerial; }
const String& apSsid()       { return gSsid; }
const String& apPassphrase() { return gPass; }

Telemetry read() {
    Telemetry t;

    t.batteryVoltage = railVolts(PIN_VBAT_SENSE);
    // A divider that reads near zero means no cell (or an open joint on the
    // jumper), which is a real condition worth reporting rather than "0%".
    t.batteryValid   = t.batteryVoltage > 2.5f;
    if (t.batteryValid) {
        float frac = (t.batteryVoltage - BATT_EMPTY_V) / (BATT_FULL_V - BATT_EMPTY_V);
        if (frac < 0.0f) frac = 0.0f;
        if (frac > 1.0f) frac = 1.0f;
        t.batteryPercent = (int)roundf(frac * 100.0f);
    }

    t.usbPresent = railVolts(PIN_VBUS_SENSE) > VBUS_PRESENT_V;
    // MCP73831 STAT pulls low while charging and floats (high) when done or
    // idle, so USB has to be present for a low to mean anything.
    t.charging   = t.usbPresent && digitalRead(PIN_CHG_STAT) == LOW;

    if (tmpOk) {
        sensors_event_t e;
        if (tmp.getEvent(&e)) {
            t.temperatureC        = e.temperature;
            t.temperatureValid    = true;
            t.temperatureAtLedRing = true;
        }
    }
    if (!t.temperatureValid) {
        // Fall back to the die sensor so telemetry still reports something, but
        // flag it: it is inside the MCU, self-heated, and must never be used to
        // temperature-correct a scan.
        t.temperatureC     = temperatureRead();
        t.temperatureValid = t.temperatureC > -40.0f && t.temperatureC < 125.0f;
    }
    return t;
}

} // namespace Sensors
