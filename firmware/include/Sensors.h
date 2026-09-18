#pragma once
#include <Arduino.h>

// Battery (ADC divider) + temperature (TMP117 at the LED ring) + identity.
//
// The fuel gauge did not come back - the MAX17048 was leadless TDFN-8, and a
// divider is honest enough for a prototype:
//   * battery  - a 100k/100k divider on ADC1, so state of charge is a voltage
//                estimate that sags under load, not a coulomb count.
//   * charging - read straight off the MCP73831 STAT pin instead of inferred.
//
// Temperature DID come back. It is measured by a TMP117 sitting among the LEDs
// on the optical board, because that is the temperature that matters: LED flux
// and peak wavelength drift with it, and uncompensated that is what makes a
// morning calibration disagree with an afternoon one. The MCU's own die sensor
// cannot stand in for it - wrong place, and self-heated.

struct Telemetry {
    int   batteryPercent = 0;
    float batteryVoltage = 0.0f;
    bool  charging       = false;
    bool  batteryValid   = false;
    bool  usbPresent     = false;
    float temperatureC   = 0.0f;
    bool  temperatureValid = false;
    // False for anything that is an estimate rather than a measurement, so the
    // API and the app never dress these up as instrument readings.
    bool  batteryIsEstimate = true;
    // True once the TMP117 has answered; false means the part or the I2C link
    // over the inter-board jumpers is dead, and scans lose thermal correction.
    bool  temperatureAtLedRing = false;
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
