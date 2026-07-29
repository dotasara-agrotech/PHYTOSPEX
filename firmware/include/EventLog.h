#pragma once
#include <Arduino.h>

// On-device event/error log: a small ring buffer of faults + notable events for
// field diagnostics and warranty triage. It lives in RTC "no-init" RAM, so it
// SURVIVES a software reset / OTA reboot / brown-out-free crash (not a full power
// loss) — which is exactly what you want to diagnose a boot loop or an
// intermittent optical fault. Exposed over GET /api/events.
namespace EventLog {

    enum class Level : uint8_t { Info = 0, Warn = 1, Error = 2 };

    // Validate the RTC ring on boot: keep it if it survived a reset, else clear.
    // Call once, early in setup(), before the first log().
    void begin();

    void log(Level level, const char* code, const String& message);
    void logf(Level level, const char* code, const char* fmt, ...);

    // Snapshot as JSON: { apiVersion, capacity, count, dropped, events:[oldest…newest] }.
    // Safe to call from the async HTTP task (copies under a lock, serializes outside).
    String toJson();

    size_t count();
}
