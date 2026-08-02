// PHYTOSPEX firmware — ESP32-S3.
// Acquisition-and-serve device: brings up a WiFi SoftAP + HTTP/WebSocket API,
// reads battery/temperature, and on request runs calibration or a LED-sequenced
// reflectance scan, streaming results to the app. All inference happens on the
// tablet (see docs/API_CONTRACT.md and the PHYTOSPEX dossier).

#include <Arduino.h>
#include <Adafruit_NeoPixel.h>
#include <ArduinoJson.h>
#include "config.h"
#include "Sensors.h"
#include "Optic.h"
#include "ApiServer.h"
#include "Ota.h"
#include "BleProvisioning.h"
#include "EventLog.h"
#include "Factory.h"
#include "esp_system.h"

namespace {
    Adafruit_NeoPixel status(1, PIN_STATUS_LED, NEO_GRB + NEO_KHZ800);

    Telemetry gTel;
    float     gLastTempC = 25.0f;
    uint32_t  gLastTelemetry = 0;
    uint32_t  gLastOpticProbe = 0;

    enum class UiState { Ready, Working, Fault };
    UiState gUi = UiState::Ready;

    void setStatus(UiState s) { gUi = s; }

    void tickStatusLed() {
        static uint32_t last = 0;
        static uint8_t phase = 0;
        if (millis() - last < 30) return;
        last = millis();
        phase++;
        uint8_t b = (uint8_t)((sinf(phase * 0.05f) * 0.5f + 0.5f) * 120);
        switch (gUi) {
            case UiState::Ready:   status.setPixelColor(0, status.Color(0, b, b / 3)); break; // sage pulse
            case UiState::Working: status.setPixelColor(0, status.Color(0, b / 2, b)); break; // blue pulse
            case UiState::Fault:   status.setPixelColor(0, status.Color(b, 0, 0)); break;      // red
        }
        status.show();
    }

    CalState currentCal() { return Optic::calState(gLastTempC); }

    void publishTelemetry() {
        gTel = Sensors::read();
        if (gTel.temperatureValid) gLastTempC = gTel.temperatureC;
        CalState cal = currentCal();
        ApiServer::updateSnapshot(gTel, cal, Optic::calAgeSec(), Optic::calTempC(), false);
        ApiServer::wsTelemetry(gTel, cal, false);
    }

    void runCalibration(const ApiServer::Command& c) {
        setStatus(UiState::Working);
        const char* type = (c.cmd == ApiServer::Cmd::CalWhite) ? "white" : "dark";
        String op = c.op;
        auto progress = [op, type](int pct) { ApiServer::wsCalProgress(op, type, pct); };
        bool ok = (c.cmd == ApiServer::Cmd::CalWhite)
            ? Optic::calibrateWhite(progress)
            : Optic::calibrateDark(progress);
        Optic::setCalTemp(gLastTempC);
        ApiServer::wsCalDone(op, type, ok);
        setStatus(ok ? UiState::Ready : UiState::Fault);
    }

    void runFactoryTest(const ApiServer::Command& c) {
        // Drives LEDs + the SPI ADC, so it must run here on the main task —
        // never in an async HTTP handler. The jig polls /api/factory/report.
        setStatus(UiState::Working);
        Factory::Report r = Factory::runSelfTest(
            c.goldenTile ? Factory::TestMode::GoldenTile : Factory::TestMode::Basic);
        Serial.printf("EOL %s (%d/%d channels)\n", r.pass ? "PASS" : "FAIL", r.passedChannels, CHANNEL_COUNT);
        if (!r.pass) Serial.println(r.failures);
        setStatus(r.pass ? UiState::Ready : UiState::Fault);
    }

    void runScan(const ApiServer::Command& c) {
        setStatus(UiState::Working);
        String op = c.op;
        int integ = c.integrationMs > 0 ? c.integrationMs : DEFAULT_INTEGRATION_MS;
        int avg   = c.averages > 0 ? c.averages : DEFAULT_AVERAGES;

        long  raws[CHANNEL_COUNT];
        float refls[CHANNEL_COUNT];
        for (int i = 0; i < CHANNEL_COUNT; i++) {
            raws[i] = Optic::readChannelRaw(i, integ, avg);
            refls[i] = Optic::reflectance(i, raws[i]);
            ApiServer::wsScanSample(op, i, CHANNEL_COUNT, CHANNEL_NM[i], raws[i], refls[i]);
            delay(10);
        }

        // Integrity guard: if the optics produced no real per-channel signal
        // (sensor blocked/faulty/absent), emit a fault instead of a result —
        // never hand the app a fabricated-looking spectrum.
        if (!Optic::scanSignalValid(raws, CHANNEL_COUNT)) {
            ApiServer::wsError(op, "sensor", "No optical signal during scan — sensor may be blocked or faulty");
            setStatus(UiState::Fault);
            return;
        }

        JsonDocument doc;
        doc["type"] = "scan.result";
        doc["apiVersion"] = API_VERSION;
        doc["op"] = op;
        doc["timestampMs"] = (uint32_t)millis();
        doc["integrationMs"] = integ;
        doc["averages"] = avg;
        doc["temperatureC"] = gLastTempC;
        doc["calibrationApplied"] = true;
        JsonArray chans = doc["channels"].to<JsonArray>();
        for (int i = 0; i < CHANNEL_COUNT; i++) {
            JsonObject o = chans.add<JsonObject>();
            o["nm"] = CHANNEL_NM[i];
            o["raw"] = raws[i];
            o["reflectance"] = refls[i];
        }

        String out;
        serializeJson(doc, out);
        ApiServer::storeLastScan(out);
        ApiServer::wsScanResult(op, out);
        setStatus(UiState::Ready);
    }
}

void setup() {
    Serial.begin(115200);
    delay(50);

    // Diagnostics ring (survives resets) — record the boot + why we reset.
    EventLog::begin();
    Factory::begin();
    EventLog::logf(EventLog::Level::Info, "boot", "fw %s reset=%d", FW_VERSION, (int)esp_reset_reason());

    status.begin();
    status.setBrightness(160);
    setStatus(UiState::Ready);

    pinMode(PIN_BUTTON, INPUT_PULLUP);

    Sensors::begin();
    Optic::begin();
    // E10: prefer the serial written at end-of-line test; fall back to the
    // MAC-derived provisional one on an unprovisioned board.
    ApiServer::begin(Factory::effectiveSerial(), Sensors::apSsid(), Sensors::apPassphrase());

    Serial.print("PHYTOSPEX up. AP SSID: ");
    Serial.println(Sensors::apSsid());
    Serial.print("AP password: ");
    Serial.println(Sensors::apPassphrase());
    Serial.print("Serial: ");
    Serial.println(Factory::effectiveSerial());
    Serial.printf("Provisioned: %s\n", Factory::isProvisioned() ? "yes" : "NO (provisional serial)");
    // WiFi-join QR payload — the end-of-line tool renders this onto the unit's label.
    Serial.printf("WiFi QR: WIFI:T:WPA;S:%s;P:%s;;\n",
                  Sensors::apSsid().c_str(), Sensors::apPassphrase().c_str());

    // BLE provisioning: advertise identity + hand the AP passphrase over an
    // encrypted link so the app can join the WiFi without a QR-label scan.
    {
        JsonDocument id;
        id["apiVersion"] = API_VERSION;
        id["serial"] = Factory::effectiveSerial();
        id["model"] = DEVICE_MODEL;
        id["hwRev"] = HW_REV;
        id["fw"] = FW_VERSION;
        id["apSsid"] = Sensors::apSsid();
        String idJson;
        serializeJson(id, idJson);
        BleProvisioning::begin(Sensors::apSsid(), idJson, Sensors::apPassphrase());
    }

    publishTelemetry();
    // Initial optical health probe so the first self-test reports the truth.
    ApiServer::updateOptic(Optic::probe());
    if (!Optic::isReady()) {
        Serial.println("WARNING: optical ADC not responding — check hardware.");
        EventLog::log(EventLog::Level::Error, "optic", "ADC not responding at boot");
    }

    // OTA boot confirmation: if we just booted a freshly-flashed image (pending
    // verification) and the optical front end is alive, mark it valid so the
    // bootloader keeps it. If it never confirmed (e.g. a boot crash), rollback
    // restores the previous image on the next reset.
    if (Ota::pendingVerify()) {
        if (Optic::isReady()) {
            Ota::confirmHealthy();
            Serial.println("OTA: new image confirmed healthy.");
            EventLog::logf(EventLog::Level::Info, "ota", "confirmed v%s healthy", FW_VERSION);
        } else {
            Serial.println("OTA: new image NOT confirmed (optics down) — will roll back on next reset.");
            EventLog::log(EventLog::Level::Warn, "ota", "not confirmed (optics down) — will roll back");
        }
    }
}

void loop() {
    ApiServer::loop();
    tickStatusLed();

    // Telemetry tick ~1 Hz.
    if (millis() - gLastTelemetry >= 1000) {
        gLastTelemetry = millis();
        publishTelemetry();
    }

    // Optical health probe (throttled) — keeps the self-test + scan guard honest
    // even if the sensor is disconnected while running. Runs synchronously in the
    // loop, so it never overlaps a queued scan/calibration command below.
    if (millis() - gLastOpticProbe >= OPTIC_PROBE_INTERVAL_MS) {
        gLastOpticProbe = millis();
        ApiServer::updateOptic(Optic::probe());
    }

    // Execute any queued command from the app.
    ApiServer::Command cmd;
    if (ApiServer::takeCommand(cmd)) {
        switch (cmd.cmd) {
            case ApiServer::Cmd::CalWhite:
            case ApiServer::Cmd::CalDark:
                runCalibration(cmd);
                break;
            case ApiServer::Cmd::Scan:
                runScan(cmd);
                break;
            case ApiServer::Cmd::FactoryTest:
                runFactoryTest(cmd);
                break;
            default:
                break;
        }
        ApiServer::finishCommand();
        publishTelemetry();
    }
}
