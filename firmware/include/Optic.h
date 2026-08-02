#pragma once
#include <Arduino.h>
#include <functional>

// The optical front end: 8 LED channels via a 74HC595, read through the OPA381
// TIA by an ADS1220 24-bit ADC. Owns calibration (white/dark) and single-channel
// reads. All calls are synchronous and run from the main loop (see main.cpp).

enum class CalState { None, Valid, Stale };

struct ChannelReading {
    int   nm;
    long  raw;          // 24-bit ADС count, dark-subtracted-free (as measured)
    float reflectance;  // 0..1, calibration-applied
};

// Live optical-path health. Populated by Optic::probe() (called from the main
// loop) so the async self-test handler can read a cached, truthful snapshot
// instead of assuming the hardware is present.
struct OpticHealth {
    bool adcResponding   = false; // ADS1220 config registers read back as written
    bool ledResponsive   = false; // photodiode saw an LED-on vs LED-off delta
    bool calibrationValid = false; // white/dark captured with real dynamic range
    int  workingChannels = 0;      // channels showing valid white−dark span
    long lastLedDeltaRaw = 0;      // diagnostics: measured LED loopback delta
    uint32_t checkedMs   = 0;
};

namespace Optic {
    // Progress callback receives 0..100 for the running white/dark capture.
    using ProgressCb = std::function<void(int pct)>;

    void begin();
    bool isReady();        // ADS1220 verified present at begin() (register read-back)

    // --- Health (fault detection) ---
    // Run a live optical probe: verify the ADC responds and that an LED produces
    // a photodiode delta. Safe to call from the main loop when not busy.
    OpticHealth probe();
    OpticHealth health();          // last cached probe result
    bool adcResponding();          // ADS1220 read-back matched (live-updated by probe)
    bool calibrationValid();       // white/dark captured with real dynamic range

    // --- Calibration ---
    // Return false when the captured reference shows no real optical signal
    // (e.g. missing photodiode/LEDs) — calibration must not silently "pass".
    bool calibrateWhite(const ProgressCb& onProgress);
    bool calibrateDark(const ProgressCb& onProgress);
    bool hasWhite();
    bool hasDark();
    CalState calState(float currentTempC);
    long calAgeSec();
    float calTempC();
    void setCalTemp(float t);   // record the temperature at calibration time

    // --- Reads ---
    // Fire channel i's LED, integrate, average, return raw ADC count.
    long readChannelRaw(int index, int integrationMs, int averages);
    // Convert a raw count for channel i to 0..1 reflectance using calibration.
    float reflectance(int index, long raw);
    // Does a freshly measured raw vector show real per-channel signal vs dark?
    // (Guards against the optics failing between calibration and a scan.)
    bool scanSignalValid(const long* raw, int n);

    // Measure ONE channel's LED-off and LED-on levels. probe() only exercises
    // channel 0, which is enough for a health check but not for end-of-line
    // test — a unit with one dead LED would pass. E08 walks every channel with
    // this. Returns false if the ADC is not responding.
    bool channelProbe(int index, int integrationMs, int averages, long& darkOut, long& litOut);
}
