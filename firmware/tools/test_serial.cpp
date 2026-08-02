// Host test for the E10 serial scheme. Compiles with a plain C++ compiler —
// no Arduino, no device — because a broken check character is a defect you find
// at the support desk six months later, not on the bench.
//
//   c++ -std=c++17 -I../include -o /tmp/test_serial test_serial.cpp && /tmp/test_serial
//
// The same vectors are asserted in tools/eol.js, so the firmware and the
// production-line tool cannot silently disagree about what a valid serial is.
#include <cctype>
#include "SerialScheme.h"
#include <cstdio>
#include <cstring>
#include <string>
#include <set>

static int failures = 0;
static void check(const char* name, bool ok, const std::string& detail = "") {
    printf("  %s %s%s\n", ok ? "PASS" : "FAIL", name, detail.empty() ? "" : ("  " + detail).c_str());
    if (!ok) failures++;
}

int main() {
    char buf[64];

    printf("\nSerial scheme (E10)\n");

    SerialScheme::compose(buf, sizeof(buf), "C2", 2026, 31, 42);
    check("composes the documented format", strcmp(buf, "PHX-C2-2631-0042") == 0 + 0
              ? false : strncmp(buf, "PHX-C2-2631-0042", 16) == 0 && strlen(buf) == 17, buf);

    check("its own output validates", SerialScheme::validate(buf), buf);

    // Every single-character corruption must be caught... except when the
    // corrupted body happens to hash to the same check char (1 in 32).
    {
        std::string s(buf);
        int caught = 0, tried = 0;
        for (size_t i = 0; i < s.size() - 1; i++) {
            if (s[i] == '-') continue;
            for (char c : std::string("ABCDEFGHJKLMNPQRSTUVWXYZ23456789")) {
                if (c == s[i]) continue;
                std::string m = s; m[i] = c; tried++;
                if (!SerialScheme::validate(m.c_str())) caught++;
            }
        }
        double rate = tried ? (double)caught / tried : 0;
        check("catches >90% of single-character errors", rate > 0.90,
              std::to_string(caught) + "/" + std::to_string(tried));
    }

    // Transposition of adjacent characters — the reason for position weighting.
    {
        std::string s(buf);
        int caught = 0, tried = 0;
        for (size_t i = 0; i + 1 < s.size() - 1; i++) {
            if (s[i] == '-' || s[i + 1] == '-' || s[i] == s[i + 1]) continue;
            std::string m = s; std::swap(m[i], m[i + 1]); tried++;
            if (!SerialScheme::validate(m.c_str())) caught++;
        }
        check("catches every adjacent transposition", tried > 0 && caught == tried,
              std::to_string(caught) + "/" + std::to_string(tried));
    }

    check("rejects a foreign prefix", !SerialScheme::validate("XYZ-C2-2631-0042K"));
    check("rejects an empty string", !SerialScheme::validate(""));
    check("rejects a truncated serial", !SerialScheme::validate("PHX-"));

    // Uniqueness across a production run: sequence drives it, so 10k per batch.
    {
        std::set<std::string> seen;
        for (unsigned i = 0; i < 5000; i++) {
            SerialScheme::compose(buf, sizeof(buf), "C2", 2026, 31, i);
            seen.insert(buf);
        }
        check("5000 sequential serials are unique", seen.size() == 5000,
              std::to_string(seen.size()));
    }

    // For each confusable set, exactly one member may survive. L is legitimate
    // precisely because 1 and I are both gone.
    {
        std::string alpha = SerialScheme::alphabet();
        auto has = [&](char c) { return alpha.find(c) != std::string::npos; };
        check("0 and O are both absent", !has('0') && !has('O'));
        check("1 and I are both absent", !has('1') && !has('I'));
        check("L survives (its confusables are gone)", has('L'));
        check("alphabet is exactly 32 chars (checkChar is mod 32)", alpha.size() == 32,
              std::to_string(alpha.size()));
        std::set<char> uniq(alpha.begin(), alpha.end());
        check("alphabet has no duplicates", uniq.size() == alpha.size());
    }

    // hwTagFor
    {
        char tag[4];
        SerialScheme::hwTagFor(tag, sizeof(tag), "combined_v2");
        check("combined_v2 -> C2", strcmp(tag, "C2") == 0, tag);
        SerialScheme::hwTagFor(tag, sizeof(tag), "rev3");
        check("rev3 -> R3", strcmp(tag, "R3") == 0, tag);
    }

    // Reference vectors — tools/eol.js asserts these exact strings.
    printf("\nReference vectors (must match tools/eol.js)\n");
    struct V { const char* hw; int y, w; unsigned seq; };
    const V vs[] = { {"C2", 2026, 31, 1}, {"C2", 2026, 31, 42}, {"C2", 2027, 1, 9999}, {"R3", 2026, 52, 500} };
    for (const auto& v : vs) {
        SerialScheme::compose(buf, sizeof(buf), v.hw, v.y, v.w, v.seq);
        printf("  %s\n", buf);
    }

    printf(failures ? "\n%d CHECK(S) FAILED\n" : "\nALL CHECKS PASSED\n", failures);
    return failures ? 1 : 0;
}
