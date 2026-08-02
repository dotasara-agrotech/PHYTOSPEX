#pragma once
#include <stddef.h>
#include <stdio.h>
#include <string.h>

// E10 — the serial-number scheme, deliberately Arduino-free so it can be
// compiled and tested on a host (see tools/test_serial.cpp) and reimplemented
// identically in the EOL tool (tools/eol.js).
//
// FORMAT:  PHX-<HW>-<YYWW>-<NNNN><C>      e.g. PHX-C2-2631-0042K
//   HW    two-character hardware tag (combined_v2 -> C2)
//   YYWW  two-digit year + ISO week of manufacture
//   NNNN  sequence within the batch
//   C     check character
//
// WHY A CHECK CHARACTER: these get read off a label and typed into the sales
// portal, a warranty lookup, or an RMA form. A position-weighted sum catches
// both a single wrong character and — unlike a plain sum — a transposition of
// two adjacent ones, which is the most common human error.

namespace SerialScheme {

// Confusable glyphs are the other common label-reading error, so for each
// ambiguous set exactly ONE member survives:
//   0 / O  → both dropped (digits start at 2)
//   1 / I  → both dropped;  L is KEPT and is unambiguous once they are gone
// That leaves 24 letters + 8 digits = exactly 32, which the mod-32 check
// character depends on. Do not change this without changing checkChar().
// NB: this is the same alphabet Sensors.cpp uses for the AP passphrase —
// altering it would invalidate the passphrase printed on existing labels.
inline const char* alphabet() { return "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; } // 32

inline char checkChar(const char* body) {
    unsigned long sum = 0;
    for (size_t i = 0; body[i]; i++) {
        if (body[i] == '-') continue;              // separators carry no information
        sum += (unsigned long)(unsigned char)body[i] * (unsigned long)(i + 2);
    }
    return alphabet()[sum % 32];
}

/** Write "PHX-<HW>-<YYWW>-<NNNN><C>" into out. Returns out. */
inline const char* compose(char* out, size_t n, const char* hwTag, int year, int week, unsigned seq) {
    char body[40];
    snprintf(body, sizeof(body), "PHX-%s-%02d%02d-%04u", hwTag, year % 100, week % 100, seq % 10000u);
    snprintf(out, n, "%s%c", body, checkChar(body));
    return out;
}

inline bool validate(const char* serial) {
    if (!serial) return false;
    size_t len = strlen(serial);
    if (len < 6) return false;
    if (strncmp(serial, "PHX-", 4) != 0) return false;
    char body[64];
    if (len - 1 >= sizeof(body)) return false;
    memcpy(body, serial, len - 1);
    body[len - 1] = '\0';
    return serial[len - 1] == checkChar(body);
}

/** "combined_v2" -> "C2". Deterministic two-char tag from a hardware rev. */
inline const char* hwTagFor(char* out, size_t n, const char* hwRev) {
    char letter = 'X', digit = '0';
    if (hwRev && hwRev[0]) letter = (char)toupper((unsigned char)hwRev[0]);
    for (size_t i = 0; hwRev && hwRev[i]; i++)
        if (hwRev[i] >= '0' && hwRev[i] <= '9') digit = hwRev[i];   // last digit wins
    snprintf(out, n, "%c%c", letter, digit);
    return out;
}

} // namespace SerialScheme
