#pragma once
#include <Arduino.h>
#include "Sensors.h"
#include "Optic.h"

// SoftAP + async HTTP + WebSocket, implementing docs/API_CONTRACT.md.
// Threading rule: HTTP handlers (AsyncTCP task) only read a cached snapshot and
// queue commands — they never touch hardware or send WS frames. The main loop
// updates the snapshot, executes commands, and sends all WS frames. This keeps
// I2C/SPI and the WebSocket on a single task.

namespace ApiServer {
    enum class Cmd { None, CalWhite, CalDark, Scan, FactoryTest };

    struct Command {
        Cmd    cmd = Cmd::None;
        String op;
        int    integrationMs = 0;
        int    averages = 0;
        bool   goldenTile = false;   // FactoryTest: run the reference-tile check too
    };

    void begin(const String& serial, const String& ssid, const String& passphrase);
    void loop();

    // Cache: main updates, GET handlers read.
    void updateSnapshot(const Telemetry& t, CalState cal, long calAgeSec, float calTempC, bool busy);
    // Cache the latest optical-path health so the async self-test reads truth.
    void updateOptic(const OpticHealth& h);

    // Command queue: POST enqueues, main consumes.
    bool takeCommand(Command& out);
    void finishCommand();

    // Outbound WebSocket frames — call from the main task only.
    void wsTelemetry(const Telemetry& t, CalState cal, bool busy);
    void wsCalProgress(const String& op, const char* type, int pct);
    void wsCalDone(const String& op, const char* type, bool ok);
    void wsScanSample(const String& op, int index, int of, int nm, long raw, float refl);
    void wsScanResult(const String& op, const String& resultJson);
    void wsError(const String& op, const char* error, const char* message);

    void storeLastScan(const String& json);
    const char* calStateStr(CalState s);
}
