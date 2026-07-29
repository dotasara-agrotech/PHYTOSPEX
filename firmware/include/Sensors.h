#pragma once
#include <Arduino.h>

// Battery (MAX17048) + temperature (TMP117) + device identity (eFuse MAC).

struct Telemetry {
    int   batteryPercent = 0;
    float batteryVoltage = 0.0f;
    bool  charging       = false;
    bool  batteryValid   = false;
    float temperatureC   = 0.0f;
    bool  temperatureValid = false;
};

namespace Sensors {
    void begin();
    // Stable per-unit identity derived from the eFuse MAC.
    const String& serialNumber();
    const String& apSsid();
    // Unique per-device WiFi AP passphrase (derived from MAC + factory salt).
    const String& apPassphrase();
    Telemetry read();
}
