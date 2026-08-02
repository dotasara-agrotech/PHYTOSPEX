#pragma once
#include <Arduino.h>
#include "config.h"

// E08 — end-of-line manufacturing test, and E10 — serial provisioning.
//
// WHY BOTH LIVE HERE
// A unit is only "born" when it has passed test AND been given an identity that
// is recorded off-device. Doing those together, in one operation, is what stops
// an untested board reaching a customer or a tested board losing its paperwork.
//
// SECURITY
// These endpoints must never be usable in the field. They are gated by a token
// derived from the factory salt and the chip's own eFuse MAC — so only a jig
// that knows AP_KEY_SALT can drive them, and a token for one unit is useless on
// another. Provisioning is additionally ONE-TIME: once a serial is written to
// NVS it cannot be changed without an explicit, audited factory reset.

namespace Factory {

    enum class TestMode {
        Basic,      // no fixture: rails, sensors, ADC, per-channel LED↔photodiode
        GoldenTile, // Basic + reflectance accuracy against a reference tile
    };

    struct ChannelResult {
        int   nm = 0;
        long  darkRaw = 0;      // LED off
        long  litRaw = 0;       // LED on
        long  delta = 0;        // litRaw - darkRaw; the LED/PD proof of life
        float tileRefl = 0.0f;  // measured reflectance (GoldenTile mode)
        float tileError = 0.0f; // |measured - expected|
        bool  pass = false;
        const char* note = "";
    };

    struct Report {
        bool     pass = false;
        TestMode mode = TestMode::Basic;
        uint32_t atMs = 0;
        String   serial;        // assigned serial, or the provisional MAC-derived one
        String   batch;
        String   fw = FW_VERSION;
        String   hwRev = HW_REV;

        // Subsystems
        bool  adcOk = false;
        bool  gaugeOk = false;
        bool  tempOk = false;
        bool  wifiOk = false;
        bool  bleOk = false;
        float batteryVolts = 0.0f;
        float temperatureC = 0.0f;

        ChannelResult channels[CHANNEL_COUNT];
        int  passedChannels = 0;
        String failures;        // human-readable, semicolon separated
    };

    void begin();

    // --- identity (E10) ---
    bool   isProvisioned();
    String assignedSerial();          // "" when unprovisioned
    String batch();
    String provisionedAt();           // ISO-ish date string recorded at the line
    // Effective serial: the assigned one when provisioned, else MAC-derived.
    String effectiveSerial();

    /** Build a serial: PHX-<HW>-<YYWW>-<seq><check>. Deterministic and checkable. */
    String composeSerial(const String& hwTag, int year, int week, uint32_t seq);
    /** Validate the trailing check character. Catches a mistyped serial. */
    bool   validateSerial(const String& serial);
    char   checkCharFor(const String& body);

    /** One-time write. Fails if already provisioned or the serial is malformed. */
    bool provision(const String& serial, const String& batchNo, const String& dateIso, String& errOut);
    /** Clears NVS identity. Deliberately separate, audited, and refused unless
     *  the caller proves knowledge of the factory salt (same token gate). */
    bool factoryReset();

    // --- test (E08) ---
    Report runSelfTest(TestMode mode);
    Report lastReport();
    bool   hasReport();
    String reportJson(const Report& r);

    // --- gate ---
    /** Token = first FACTORY_TOKEN_CHARS of base32(sha256(salt || "FACTORY" || mac)). */
    String expectedToken();
    bool   authorize(const String& token);
}
