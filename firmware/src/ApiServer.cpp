#include "ApiServer.h"
#include "config.h"
#include "Ota.h"
#include "EventLog.h"
#include <WiFi.h>
#include <ESPAsyncWebServer.h>
#include "Factory.h"
#include <ArduinoJson.h>

namespace {
    AsyncWebServer server(80);
    AsyncWebSocket ws("/ws");

    String gSerial, gSsid;

    // Cached snapshot (updated by main loop).
    portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;
    Telemetry gTel;
    CalState  gCal = CalState::None;
    long      gCalAge = 0;
    float     gCalTemp = 0.0f;
    volatile bool gBusy = false;
    OpticHealth gOptic;   // latest optical-path health (from Optic::probe)

    // Command queue (single slot; single client).
    volatile bool  gHasCommand = false;
    ApiServer::Command gCommand;

    String gLastScan;       // GET /api/scan/last
    String gBodyBuf;        // POST body accumulator (single client)

    // Deferred reboot after a successful OTA (let the HTTP response flush first).
    volatile bool     gRebootPending = false;
    volatile uint32_t gRebootAtMs = 0;
    bool gOtaAborted = false;   // this OTA request already got an error response (single client)

    const char* calStr(CalState s) {
        switch (s) {
            case CalState::Valid: return "valid";
            case CalState::Stale: return "stale";
            default: return "none";
        }
    }

    void sendJson(AsyncWebServerRequest* req, int code, JsonDocument& doc) {
        String out;
        serializeJson(doc, out);
        req->send(code, "application/json", out);
    }

    void sendError(AsyncWebServerRequest* req, int code, const char* err, const char* msg) {
        JsonDocument doc;
        doc["apiVersion"] = API_VERSION;
        doc["error"] = err;
        doc["message"] = msg;
        sendJson(req, code, doc);
    }

    // ---- GET handlers (read cache only) ----
    void handleInfo(AsyncWebServerRequest* req) {
        JsonDocument doc;
        doc["apiVersion"] = API_VERSION;
        doc["serialNumber"] = gSerial;
        doc["model"] = DEVICE_MODEL;
        doc["hardwareRev"] = HW_REV;
        doc["firmwareVersion"] = FW_VERSION;
        doc["mcu"] = "ESP32-S3";
        JsonArray ch = doc["channels"].to<JsonArray>();
        for (int i = 0; i < CHANNEL_COUNT; i++) ch.add(CHANNEL_NM[i]);
        JsonArray ft = doc["features"].to<JsonArray>();
        ft.add("scan"); ft.add("calibrate"); ft.add("telemetry"); ft.add("selftest");
        JsonObject fc = doc["factoryCal"].to<JsonObject>();
        fc["date"] = FACTORY_CAL_DATE;
        fc["referenceTile"] = FACTORY_CAL_TILE;
        fc["serialVerified"] = true;
        doc["uptimeMs"] = (uint32_t)millis();
        sendJson(req, 200, doc);
    }

    // Lightweight self-test from the cached snapshot + subsystem-init flags
    // (no live I2C/SPI here — that stays on the main loop). Synchronous.
    void handleSelfTest(AsyncWebServerRequest* req) {
        Telemetry t; CalState cal; bool busy; OpticHealth optic;
        portENTER_CRITICAL(&mux);
        t = gTel; cal = gCal; busy = gBusy; optic = gOptic;
        portEXIT_CRITICAL(&mux);
        if (busy) { sendError(req, 409, "busy", "A scan or calibration is in progress"); return; }

        JsonDocument doc;
        doc["apiVersion"] = API_VERSION;
        doc["op"] = String("selftest-") + (uint32_t)(millis() % 100000);
        JsonArray checks = doc["checks"].to<JsonArray>();
        bool anyFail = false, anyWarn = false;

        auto addCheck = [&](const char* name, bool pass, bool warn, const String& detail) {
            JsonObject c = checks.add<JsonObject>();
            c["name"] = name;
            c["status"] = pass ? "pass" : (warn ? "warn" : "fail");
            c["detail"] = detail;
            if (!pass && !warn) anyFail = true;
            if (warn) anyWarn = true;
        };

        addCheck("Battery sense", t.batteryValid, false,
                 t.batteryValid ? (String(t.batteryPercent) + "%  ·  " + String(t.batteryVoltage, 2) + " V (divider estimate)")
                                : "no reading — check the cell and the J12 VBATS jumper");
        // A real fault: no TMP117 means no thermal correction, and it also
        // implicates the SDA/SCL pair of the inter-board jumper link.
        addCheck("LED-ring temperature", t.temperatureAtLedRing, false,
                 t.temperatureAtLedRing
                     ? (String(t.temperatureC, 1) + " C (TMP117 at LED ring)")
                     : "TMP117 not responding - check it and the J3/J1 SDA+SCL jumpers");
        // Real checks from the live optical probe — a board with no photodiode/
        // LEDs/ADC now FAILS here instead of falsely passing.
        addCheck("Optical ADC", optic.adcResponding, false,
                 optic.adcResponding ? "ADS1220 responding" : "not responding — check the ADC/wiring");
        addCheck("LED channels", optic.ledResponsive, false,
                 optic.ledResponsive ? (String(optic.workingChannels > 0 ? optic.workingChannels : CHANNEL_COUNT) + " channels responding")
                                     : "no photodiode response — LEDs or sensor not working");
        bool calOk = (cal == CalState::Valid);
        addCheck("Calibration", calOk, !calOk, calStr(cal));

        doc["overall"] = anyFail ? "fail" : (anyWarn ? "warn" : "pass");
        sendJson(req, 200, doc);
    }

    void handleTelemetry(AsyncWebServerRequest* req) {
        Telemetry t; CalState cal; long age; bool busy;
        portENTER_CRITICAL(&mux);
        t = gTel; cal = gCal; age = gCalAge; busy = gBusy;
        portEXIT_CRITICAL(&mux);

        JsonDocument doc;
        doc["apiVersion"] = API_VERSION;
        JsonObject b = doc["battery"].to<JsonObject>();
        b["percent"] = t.batteryPercent;
        b["voltage"] = t.batteryVoltage;
        b["charging"] = t.charging;
        b["source"] = "divider";       // 100k/100k on ADC1, not a fuel gauge
        b["estimate"] = t.batteryIsEstimate;
        b["usbPresent"] = t.usbPresent;
        doc["temperatureC"] = t.temperatureC;
        doc["temperatureSource"] = t.temperatureAtLedRing ? "tmp117-led-ring" : "esp32s3-die";
        doc["temperatureAtLedRing"] = t.temperatureAtLedRing;
        JsonObject c = doc["calibration"].to<JsonObject>();
        c["state"] = calStr(cal);
        c["ageSec"] = age;
        doc["busy"] = busy;
        doc["uptimeMs"] = (uint32_t)millis();
        sendJson(req, 200, doc);
    }

    void handleCalibrationGet(AsyncWebServerRequest* req) {
        CalState cal; long age; float temp;
        portENTER_CRITICAL(&mux);
        cal = gCal; age = gCalAge; temp = gCalTemp;
        portEXIT_CRITICAL(&mux);
        JsonDocument doc;
        doc["apiVersion"] = API_VERSION;
        doc["state"] = calStr(cal);
        doc["white"] = Optic::hasWhite();
        doc["dark"] = Optic::hasDark();
        doc["ageSec"] = age;
        doc["tempAtCalC"] = temp;
        doc["channels"] = CHANNEL_COUNT;
        sendJson(req, 200, doc);
    }

    void handleLastScan(AsyncWebServerRequest* req) {
        if (gLastScan.isEmpty()) {
            sendError(req, 404, "no_scan", "No scan has completed yet");
            return;
        }
        req->send(200, "application/json", gLastScan);
    }

    // ---- POST body handlers ----
    bool accumulate(uint8_t* data, size_t len, size_t index, size_t total) {
        if (index == 0) gBodyBuf = "";
        gBodyBuf.reserve(total + 1);
        for (size_t i = 0; i < len; i++) gBodyBuf += (char)data[i];
        return (index + len) >= total;
    }

    void queueCommand(const ApiServer::Command& c) {
        portENTER_CRITICAL(&mux);
        gCommand = c;
        gHasCommand = true;
        gBusy = true;
        portEXIT_CRITICAL(&mux);
    }

    void handleCalibrateBody(AsyncWebServerRequest* req, uint8_t* data, size_t len, size_t index, size_t total) {
        if (!accumulate(data, len, index, total)) return;
        if (gBusy || Ota::inProgress()) { sendError(req, 409, "busy", "A scan, calibration or update is in progress"); return; }

        JsonDocument body;
        if (deserializeJson(body, gBodyBuf)) { sendError(req, 400, "bad_request", "Invalid JSON"); return; }
        const char* type = body["type"] | "";
        bool white = strcmp(type, "white") == 0;
        bool dark  = strcmp(type, "dark") == 0;
        if (!white && !dark) { sendError(req, 400, "bad_request", "type must be white or dark"); return; }

        ApiServer::Command c;
        c.cmd = white ? ApiServer::Cmd::CalWhite : ApiServer::Cmd::CalDark;
        c.op = String("cal-") + (uint32_t)(millis() % 100000);
        queueCommand(c);

        JsonDocument doc;
        doc["apiVersion"] = API_VERSION;
        doc["accepted"] = true;
        doc["type"] = type;
        doc["op"] = c.op;
        sendJson(req, 202, doc);
    }

    void handleScanBody(AsyncWebServerRequest* req, uint8_t* data, size_t len, size_t index, size_t total) {
        if (!accumulate(data, len, index, total)) return;
        if (gBusy || Ota::inProgress()) { sendError(req, 409, "busy", "A scan, calibration or update is in progress"); return; }
        // Refuse to scan if the optical front end isn't responding — otherwise a
        // faulty/absent sensor would return a fabricated-looking spectrum.
        OpticHealth optic;
        portENTER_CRITICAL(&mux);
        optic = gOptic;
        portEXIT_CRITICAL(&mux);
        if (!optic.adcResponding) {
            EventLog::log(EventLog::Level::Error, "scan", "refused — optical sensor not responding");
            sendError(req, 500, "sensor", "Optical sensor not responding — scan refused");
            return;
        }
        if (REQUIRE_CALIBRATION && !(Optic::hasWhite() && Optic::hasDark())) {
            sendError(req, 412, "not_calibrated", "Calibrate white and dark before scanning");
            return;
        }
        JsonDocument body;
        // Body is optional; ignore parse errors and use defaults.
        deserializeJson(body, gBodyBuf);

        ApiServer::Command c;
        c.cmd = ApiServer::Cmd::Scan;
        c.op = String("scan-") + (uint32_t)(millis() % 100000);
        c.integrationMs = body["integrationMs"] | DEFAULT_INTEGRATION_MS;
        c.averages = body["averages"] | DEFAULT_AVERAGES;
        queueCommand(c);

        JsonDocument doc;
        doc["apiVersion"] = API_VERSION;
        doc["accepted"] = true;
        doc["op"] = c.op;
        sendJson(req, 202, doc);
    }

    // ---- E08/E10 factory endpoints ----
    //
    // Gated by a token derived from the factory salt + this chip's MAC, so they
    // are inert in the field even though the routes exist. See Factory.h.
    //
    // THREADING: the self-test drives LEDs and the SPI ADC, so it goes through
    // the command queue like a scan — the handler only enqueues. Provisioning is
    // a small NVS write with no bus contention and ESP-IDF's NVS is thread-safe,
    // so it runs inline in order to return a meaningful error to the jig.
    bool factoryAuthed(AsyncWebServerRequest* req) {
        String tok;
        if (req->hasHeader("X-Factory-Token")) tok = req->header("X-Factory-Token");
        else if (req->hasParam("token")) tok = req->getParam("token")->value();
        if (Factory::authorize(tok)) return true;
        sendError(req, 403, "forbidden", "Factory token missing or wrong.");
        return false;
    }

    void handleFactoryStatus(AsyncWebServerRequest* req) {
        if (!factoryAuthed(req)) return;
        JsonDocument doc;
        doc["apiVersion"] = API_VERSION;
        doc["provisioned"] = Factory::isProvisioned();
        doc["serial"] = Factory::effectiveSerial();
        doc["assignedSerial"] = Factory::assignedSerial();
        doc["batch"] = Factory::batch();
        doc["provisionedAt"] = Factory::provisionedAt();
        doc["hwRev"] = HW_REV;
        doc["fw"] = FW_VERSION;
        doc["hasReport"] = Factory::hasReport();
        if (Factory::hasReport()) doc["lastPass"] = Factory::lastReport().pass;
        sendJson(req, 200, doc);
    }

    void handleFactoryReport(AsyncWebServerRequest* req) {
        if (!factoryAuthed(req)) return;
        if (!Factory::hasReport()) { sendError(req, 404, "no_report", "No self-test has been run on this unit."); return; }
        req->send(200, "application/json", Factory::reportJson(Factory::lastReport()));
    }

    void handleFactoryTestBody(AsyncWebServerRequest* req, uint8_t* data, size_t len, size_t index, size_t total) {
        if (!accumulate(data, len, index, total)) return;
        if (!factoryAuthed(req)) return;
        if (gBusy || Ota::inProgress()) { sendError(req, 409, "busy", "A scan, calibration or update is in progress"); return; }

        JsonDocument body;
        if (gBodyBuf.length() && deserializeJson(body, gBodyBuf)) { sendError(req, 400, "bad_request", "Invalid JSON"); return; }
        const char* mode = body["mode"] | "basic";

        ApiServer::Command c;
        c.cmd = ApiServer::Cmd::FactoryTest;
        c.goldenTile = (strcmp(mode, "golden_tile") == 0);
        c.op = String("eol-") + (uint32_t)(millis() % 100000);
        queueCommand(c);

        JsonDocument doc;
        doc["apiVersion"] = API_VERSION;
        doc["accepted"] = true;
        doc["mode"] = mode;
        doc["op"] = c.op;
        doc["poll"] = "/api/factory/report";
        sendJson(req, 202, doc);
    }

    void handleFactoryProvisionBody(AsyncWebServerRequest* req, uint8_t* data, size_t len, size_t index, size_t total) {
        if (!accumulate(data, len, index, total)) return;
        if (!factoryAuthed(req)) return;

        JsonDocument body;
        if (deserializeJson(body, gBodyBuf)) { sendError(req, 400, "bad_request", "Invalid JSON"); return; }
        String serial = String((const char*)(body["serial"] | ""));
        String batch  = String((const char*)(body["batch"] | ""));
        String date   = String((const char*)(body["date"] | ""));
        if (!serial.length()) { sendError(req, 400, "bad_request", "serial is required"); return; }

        String err;
        if (!Factory::provision(serial, batch, date, err)) {
            JsonDocument doc;
            doc["apiVersion"] = API_VERSION;
            doc["error"] = "provision_refused";
            doc["message"] = err;
            sendJson(req, 409, doc);
            return;
        }
        JsonDocument doc;
        doc["apiVersion"] = API_VERSION;
        doc["ok"] = true;
        doc["serial"] = Factory::assignedSerial();
        doc["batch"] = Factory::batch();
        doc["note"] = "Identity written to NVS. Reboot for it to appear in /api/info.";
        sendJson(req, 200, doc);
    }

    void handleFactoryResetBody(AsyncWebServerRequest* req, uint8_t* data, size_t len, size_t index, size_t total) {
        if (!accumulate(data, len, index, total)) return;
        if (!factoryAuthed(req)) return;
        Factory::factoryReset();
        JsonDocument doc;
        doc["apiVersion"] = API_VERSION;
        doc["ok"] = true;
        doc["note"] = "Identity cleared. This is audited in the event log.";
        sendJson(req, 200, doc);
    }

    void handleEvents(AsyncWebServerRequest* req) {
        // EventLog serializes its own JSON (it copies the ring under a lock first).
        req->send(200, "application/json", EventLog::toJson());
    }

    void handleOtaStatus(AsyncWebServerRequest* req) {
        JsonDocument doc;
        doc["apiVersion"] = API_VERSION;
        doc["firmwareVersion"] = FW_VERSION;
        doc["hardwareRev"] = HW_REV;
        doc["updating"] = Ota::inProgress();
        sendJson(req, 200, doc);
    }

    // Streaming OTA. The image can be MB-sized, so we feed each chunk straight to
    // Ota (hash + flash) rather than buffering. Errors respond once and swallow the
    // rest of the body; success responds then schedules a reboot.
    void handleOtaBody(AsyncWebServerRequest* req, uint8_t* data, size_t len, size_t index, size_t total) {
#if !OTA_ENABLED
        sendError(req, 404, "not_found", "OTA is disabled in this build");
#else
        if (index == 0) {
            gOtaAborted = false;
            if (gBusy || Ota::inProgress()) { sendError(req, 409, "busy", "Busy — try again after the current operation"); gOtaAborted = true; return; }
            String version = req->hasHeader("X-FW-Version") ? req->header("X-FW-Version") : "";
            String sha = req->hasHeader("X-FW-Sha256") ? req->header("X-FW-Sha256") : "";
            String sig = req->hasHeader("X-FW-Signature") ? req->header("X-FW-Signature") : "";
            if (version.isEmpty() || sha.isEmpty() || sig.isEmpty()) {
                sendError(req, 400, "bad_request", "X-FW-Version, X-FW-Sha256 and X-FW-Signature headers are required");
                gOtaAborted = true; return;
            }
            Ota::Result r = Ota::begin(version, sha, sig, total);
            if (!r.ok) { sendError(req, 400, r.error.c_str(), r.message.c_str()); gOtaAborted = true; return; }
        }
        if (gOtaAborted) return;  // already responded with an error; drain the rest quietly

        if (!Ota::write(data, len)) { Ota::abort(); sendError(req, 500, "flash", "Flash write failed"); gOtaAborted = true; return; }

        if (index + len == total) {
            Ota::Result r = Ota::finish();
            if (!r.ok) { sendError(req, 400, r.error.c_str(), r.message.c_str()); gOtaAborted = true; return; }
            JsonDocument doc;
            doc["apiVersion"] = API_VERSION;
            doc["ok"] = true;
            doc["applying"] = true;
            doc["to"] = req->hasHeader("X-FW-Version") ? req->header("X-FW-Version") : "";
            sendJson(req, 200, doc);
            gRebootAtMs = millis() + 800;  // reboot into the new image after the reply flushes
            gRebootPending = true;
        }
#endif
    }

    void onWsEvent(AsyncWebSocket* s, AsyncWebSocketClient* client, AwsEventType type,
                   void* arg, uint8_t* data, size_t len) {
        if (type == WS_EVT_DATA) {
            // Respond to a simple {"type":"ping"} with a pong.
            if (len >= 4 && strstr((const char*)data, "ping")) {
                client->text("{\"type\":\"pong\"}");
            }
        }
    }
}

namespace ApiServer {

void begin(const String& serial, const String& ssid, const String& passphrase) {
    gSerial = serial;
    gSsid = ssid;

    WiFi.mode(WIFI_AP);
    WiFi.softAP(ssid.c_str(), passphrase.c_str(), AP_CHANNEL);

    // The radio defaults to full power (19.5 dBm), whose transmit bursts are the
    // largest current step anything on this board makes - several hundred mA in
    // a few hundred microseconds. On a rail fed through jumper wire from an
    // off-board converter, that step is what drags 3V3 under the brownout
    // threshold during a scan, when frames go out back to back per channel.
    // The tablet sits next to the instrument, so the range this gives up costs
    // nothing and the peak current roughly halves.
    WiFi.setTxPower(AP_TX_POWER);

    ws.onEvent(onWsEvent);
    server.addHandler(&ws);

    server.on("/api/info", HTTP_GET, handleInfo);
    server.on("/api/telemetry", HTTP_GET, handleTelemetry);
    server.on("/api/calibration", HTTP_GET, handleCalibrationGet);
    server.on("/api/scan/last", HTTP_GET, handleLastScan);
    server.on("/api/calibrate", HTTP_POST, [](AsyncWebServerRequest*) {}, NULL, handleCalibrateBody);
    server.on("/api/scan", HTTP_POST, [](AsyncWebServerRequest*) {}, NULL, handleScanBody);
    server.on("/api/selftest", HTTP_POST, handleSelfTest);
    server.on("/api/events", HTTP_GET, handleEvents);
    server.on("/api/ota/status", HTTP_GET, handleOtaStatus);
    server.on("/api/ota", HTTP_POST, [](AsyncWebServerRequest*) {}, NULL, handleOtaBody);

    // E08/E10 — factory jig only; every one of these is token-gated.
    server.on("/api/factory/status", HTTP_GET, handleFactoryStatus);
    server.on("/api/factory/report", HTTP_GET, handleFactoryReport);
    server.on("/api/factory/selftest", HTTP_POST, [](AsyncWebServerRequest*) {}, NULL, handleFactoryTestBody);
    server.on("/api/factory/provision", HTTP_POST, [](AsyncWebServerRequest*) {}, NULL, handleFactoryProvisionBody);
    server.on("/api/factory/reset", HTTP_POST, [](AsyncWebServerRequest*) {}, NULL, handleFactoryResetBody);

    server.onNotFound([](AsyncWebServerRequest* req) {
        sendError(req, 404, "not_found", "Unknown endpoint");
    });

    server.begin();
}

void loop() {
    ws.cleanupClients();
    if (gRebootPending && (int32_t)(millis() - gRebootAtMs) >= 0) {
        gRebootPending = false;
        ESP.restart();
    }
}

void updateSnapshot(const Telemetry& t, CalState cal, long calAgeSec, float calTempC, bool busy) {
    portENTER_CRITICAL(&mux);
    gTel = t; gCal = cal; gCalAge = calAgeSec; gCalTemp = calTempC; gBusy = busy;
    portEXIT_CRITICAL(&mux);
}

void updateOptic(const OpticHealth& h) {
    portENTER_CRITICAL(&mux);
    gOptic = h;
    portEXIT_CRITICAL(&mux);
}

bool takeCommand(Command& out) {
    bool has;
    portENTER_CRITICAL(&mux);
    has = gHasCommand;
    if (has) { out = gCommand; gHasCommand = false; }
    portEXIT_CRITICAL(&mux);
    return has;
}

void finishCommand() {
    portENTER_CRITICAL(&mux);
    gBusy = false;
    portEXIT_CRITICAL(&mux);
}

const char* calStateStr(CalState s) { return calStr(s); }

void wsTelemetry(const Telemetry& t, CalState cal, bool busy) {
    JsonDocument doc;
    doc["type"] = "telemetry";
    JsonObject b = doc["battery"].to<JsonObject>();
    b["percent"] = t.batteryPercent;
    b["voltage"] = t.batteryVoltage;
    b["charging"] = t.charging;
    b["estimate"] = t.batteryIsEstimate;
    b["usbPresent"] = t.usbPresent;
    doc["temperatureC"] = t.temperatureC;
    doc["temperatureSource"] = t.temperatureAtLedRing ? "tmp117-led-ring" : "esp32s3-die";
    doc["busy"] = busy;
    String out; serializeJson(doc, out);
    ws.textAll(out);
}

void wsCalProgress(const String& op, const char* type, int pct) {
    JsonDocument doc;
    doc["type"] = "cal.progress";
    doc["op"] = op;
    doc["calType"] = type;
    doc["pct"] = pct;
    String out; serializeJson(doc, out);
    ws.textAll(out);
}

void wsCalDone(const String& op, const char* type, bool ok) {
    JsonDocument doc;
    doc["type"] = "cal.done";
    doc["op"] = op;
    doc["calType"] = type;
    doc["ok"] = ok;
    String out; serializeJson(doc, out);
    ws.textAll(out);
}

void wsScanSample(const String& op, int index, int of, int nm, long raw, float refl) {
    JsonDocument doc;
    doc["type"] = "scan.sample";
    doc["op"] = op;
    doc["index"] = index;
    doc["of"] = of;
    doc["nm"] = nm;
    doc["raw"] = raw;
    doc["reflectance"] = refl;
    String out; serializeJson(doc, out);
    ws.textAll(out);
}

void wsScanResult(const String& op, const String& resultJson) {
    ws.textAll(resultJson);
}

void wsError(const String& op, const char* error, const char* message) {
    JsonDocument doc;
    doc["type"] = "error";
    doc["op"] = op;
    doc["error"] = error;
    doc["message"] = message;
    String out; serializeJson(doc, out);
    ws.textAll(out);
}

void storeLastScan(const String& json) { gLastScan = json; }

} // namespace ApiServer
