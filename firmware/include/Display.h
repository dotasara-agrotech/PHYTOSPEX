#pragma once
#include <Arduino.h>
#include "Optic.h"
#include "Sensors.h"

// 0.91" 128x32 SSD1306 on header J6, sharing the I2C bus with the TMP117.
//
// The panel is optional: it mounts on the device body, not the PCB, and a unit
// on the bench often has nothing plugged into J6. Every call is safe with no
// display attached — begin() probes for it and everything else becomes a no-op,
// so the firmware never blocks or faults waiting on a screen that isn't there.
//
// The operator works with the head pressed into soil and the tablet out of
// reach, so this screen answers the three questions they cannot otherwise
// check: which unit is this, has it got power, and is its calibration good.
namespace Display {

    // Probes OLED_ADDR on the I2C bus. Returns false (and disables every
    // subsequent call) when nothing answers. Wire.begin() must already be done.
    bool begin();
    bool present();

    // Identity, shown once at boot and while nothing else has happened yet.
    void splash(const String& serial, const String& ssid);

    // The running view. `state` is the short UI word ("READY" / "WORKING" /
    // "FAULT"); `opticUp` dims the calibration line when the optical board is
    // not answering, because a cal figure means nothing without it.
    void status(const Telemetry& t, CalState cal, const char* state, bool opticUp);

    // Two free-text lines, for progress and errors during a long operation.
    void message(const char* line1, const char* line2);

}  // namespace Display
