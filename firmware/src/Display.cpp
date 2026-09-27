#include "Display.h"

#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <Wire.h>

#include "config.h"

namespace Display {
namespace {

    const int W = 128;
    const int H = 32;
    const int LINE = 8;         // 6x8 default font

    Adafruit_SSD1306 gPanel(W, H, &Wire, -1);
    bool gPresent = false;

    // Cheap redraw guard. The status line is driven from the 1 Hz telemetry
    // tick, and pushing an unchanged frame over I2C every second is ~1 KB of
    // bus traffic for nothing — on a bus the TMP117 also has to share.
    String gLastFrame;

    void line(int row, const String& s) {
        gPanel.setCursor(0, row * LINE);
        gPanel.print(s);
    }

    // True only if a device ACKs at the OLED address. Adafruit's begin() will
    // happily return true against a stuck bus on some cores, so ask the bus
    // directly first rather than trusting it.
    bool acks() {
        Wire.beginTransmission(OLED_ADDR);
        return Wire.endTransmission() == 0;
    }

}  // namespace

bool begin() {
    gPresent = false;
    if (!acks()) return false;
    if (!gPanel.begin(SSD1306_SWITCHCAPVCC, OLED_ADDR, false, false)) return false;

    gPresent = true;
    gPanel.clearDisplay();
    gPanel.setTextSize(1);
    gPanel.setTextColor(SSD1306_WHITE);
    gPanel.display();
    return true;
}

bool present() { return gPresent; }

void splash(const String& serial, const String& ssid) {
    if (!gPresent) return;
    gPanel.clearDisplay();
    line(0, "PHYTOSPEX");
    line(1, serial);
    line(2, ssid);
    line(3, String("fw ") + FW_VERSION);
    gPanel.display();
    gLastFrame = "";   // force the next status() to draw
}

void status(const Telemetry& t, CalState cal, const char* state, bool opticUp) {
    if (!gPresent) return;

    // Battery: mark it as an estimate, because it is a divider reading that
    // sags under load rather than a coulomb count, and a bare percentage would
    // imply more than we actually know.
    String bat;
    if (!t.batteryValid) {
        bat = "BAT --";
    } else {
        bat = "BAT " + String(t.batteryVoltage, 2) + "V";
        if (t.batteryIsEstimate) bat += "~";
        bat += " " + String(t.batteryPercent) + "%";
    }
    if (t.charging)        bat += " CHG";
    else if (t.usbPresent) bat += " USB";

    String cl;
    if (!opticUp) {
        cl = "OPTICS DOWN";
    } else {
        switch (cal) {
            case CalState::Valid: cl = "CAL OK";    break;
            case CalState::Stale: cl = "CAL STALE"; break;
            default:              cl = "CAL NONE";  break;
        }
        if (t.temperatureValid) cl += "  " + String(t.temperatureC, 1) + "C";
    }

    String frame = String(state) + "\n" + bat + "\n" + cl;
    if (frame == gLastFrame) return;
    gLastFrame = frame;

    gPanel.clearDisplay();
    line(0, state);
    line(1, bat);
    line(2, cl);
    gPanel.display();
}

void message(const char* line1, const char* line2) {
    if (!gPresent) return;
    gPanel.clearDisplay();
    line(0, line1);
    line(1, line2);
    gPanel.display();
    gLastFrame = "";
}

}  // namespace Display
