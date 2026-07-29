#include "EventLog.h"
#include "config.h"
#include <ArduinoJson.h>
#include <stdarg.h>
#include <string.h>

namespace EventLog {
namespace {

    constexpr uint32_t CAPACITY = 24;
    constexpr size_t   CODE_LEN = 12;
    constexpr size_t   MSG_LEN  = 48;
    constexpr uint32_t MAGIC    = 0x50484C32;  // "PHL2" — bump if the layout changes

    struct Entry {
        uint32_t seq;
        uint32_t uptimeMs;
        uint8_t  level;
        char     code[CODE_LEN];
        char     msg[MSG_LEN];
    };

    // RTC "no-init" RAM: retained across a software reset / deep sleep (cleared
    // only on a cold power-up or when the magic doesn't match).
    RTC_NOINIT_ATTR uint32_t gMagic;
    RTC_NOINIT_ATTR uint32_t gNextSeq;
    RTC_NOINIT_ATTR uint32_t gHead;     // index of the next slot to write
    RTC_NOINIT_ATTR uint32_t gStored;   // valid entries, ≤ CAPACITY
    RTC_NOINIT_ATTR uint32_t gDropped;  // total entries overwritten (lost)
    RTC_NOINIT_ATTR Entry    gRing[CAPACITY];

    portMUX_TYPE gMux = portMUX_INITIALIZER_UNLOCKED;

    const char* levelStr(uint8_t l) {
        switch (l) { case 1: return "warn"; case 2: return "error"; default: return "info"; }
    }
}  // namespace

void begin() {
    if (gMagic != MAGIC) {  // cold boot or a layout change: start fresh
        gMagic = MAGIC;
        gNextSeq = 0;
        gHead = 0;
        gStored = 0;
        gDropped = 0;
        memset(gRing, 0, sizeof(gRing));
    }
}

void log(Level level, const char* code, const String& message) {
    portENTER_CRITICAL(&gMux);
    Entry& e = gRing[gHead];
    e.seq = gNextSeq++;
    e.uptimeMs = millis();
    e.level = (uint8_t)level;
    strncpy(e.code, code ? code : "", CODE_LEN - 1); e.code[CODE_LEN - 1] = '\0';
    strncpy(e.msg, message.c_str(), MSG_LEN - 1);    e.msg[MSG_LEN - 1] = '\0';
    gHead = (gHead + 1) % CAPACITY;
    if (gStored < CAPACITY) gStored++;
    else gDropped++;  // overwrote the oldest
    portEXIT_CRITICAL(&gMux);
}

void logf(Level level, const char* code, const char* fmt, ...) {
    char buf[MSG_LEN];
    va_list ap;
    va_start(ap, fmt);
    vsnprintf(buf, sizeof(buf), fmt, ap);
    va_end(ap);
    log(level, code, String(buf));
}

size_t count() { return gStored; }

String toJson() {
    // Copy out under the lock (no allocation while interrupts are disabled), then
    // serialize on the caller's stack.
    Entry local[CAPACITY];
    uint32_t stored, head, dropped, nextSeq;
    portENTER_CRITICAL(&gMux);
    stored = gStored; head = gHead; dropped = gDropped; nextSeq = gNextSeq;
    memcpy(local, gRing, sizeof(local));
    portEXIT_CRITICAL(&gMux);

    JsonDocument doc;
    doc["apiVersion"] = API_VERSION;
    doc["capacity"] = (uint32_t)CAPACITY;
    doc["count"] = stored;
    doc["dropped"] = dropped;
    doc["nextSeq"] = nextSeq;
    JsonArray arr = doc["events"].to<JsonArray>();
    // Oldest → newest. When full, the oldest is at head; otherwise at 0.
    uint32_t start = (stored < CAPACITY) ? 0 : head;
    for (uint32_t i = 0; i < stored; i++) {
        const Entry& e = local[(start + i) % CAPACITY];
        JsonObject o = arr.add<JsonObject>();
        o["seq"] = e.seq;
        o["uptimeMs"] = e.uptimeMs;
        o["level"] = levelStr(e.level);
        o["code"] = e.code;
        o["message"] = e.msg;
    }
    String out;
    serializeJson(doc, out);
    return out;
}

}  // namespace EventLog
