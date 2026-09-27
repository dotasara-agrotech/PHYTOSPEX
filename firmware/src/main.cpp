// PHYTOSPEX firmware — ESP32-S3.
// Acquisition-and-serve device: brings up a WiFi SoftAP + HTTP/WebSocket API,
// reads battery/temperature, and on request runs calibration or a LED-sequenced
// reflectance scan, streaming results to the app. All inference happens on the
// tablet (see docs/API_CONTRACT.md and the PHYTOSPEX dossier).

#include <Arduino.h>
#include <Adafruit_NeoPixel.h>
#include <ArduinoJson.h>
#include "config.h"
#include "Sensors.h"
#include "Optic.h"
#include "ApiServer.h"
#include "Ota.h"
#include "BleProvisioning.h"
#include "EventLog.h"
#include "Factory.h"
#include "Display.h"
#include "esp_system.h"
#include "esp_sleep.h"
#include "driver/rtc_io.h"

namespace {
    Adafruit_NeoPixel status(1, PIN_STATUS_LED, NEO_GRB + NEO_KHZ800);

    Telemetry gTel;
    float     gLastTempC = 25.0f;
    uint32_t  gLastTelemetry = 0;
    uint32_t  gLastOpticProbe = 0;

    enum class UiState { Ready, Working, Fault };
    UiState gUi = UiState::Ready;

    void setStatus(UiState s) { gUi = s; }

    // Why the chip last restarted. The event log records this, but the log is
    // only readable over WiFi — and an unexplained reboot is exactly the case
    // where WiFi is the thing that just went away. So say it on the cable too.
    const char* resetWord(esp_reset_reason_t r) {
        switch (r) {
            case ESP_RST_POWERON:  return "power-on";
            case ESP_RST_EXT:      return "external reset (SW3)";
            case ESP_RST_SW:       return "software restart";
            case ESP_RST_PANIC:    return "PANIC — firmware crashed";
            case ESP_RST_INT_WDT:  return "interrupt watchdog";
            case ESP_RST_TASK_WDT: return "task watchdog";
            case ESP_RST_WDT:      return "watchdog";
            case ESP_RST_DEEPSLEEP:return "deep-sleep wake";
            case ESP_RST_BROWNOUT: return "BROWNOUT — supply sagged";
            case ESP_RST_SDIO:     return "sdio";
            default:               return "unknown";
        }
    }

    const char* uiWord() {
        switch (gUi) {
            case UiState::Working: return "WORKING";
            case UiState::Fault:   return "FAULT";
            default:               return "READY";
        }
    }

    // ---- Buzzer (off-board, wired to J7; FET low side on IO38) ----
    // The operator works with the head pressed into soil and often cannot see
    // the status LED, so state changes are also audible.
    //
    // The fitted buzzer is active - it makes its own tone - so the pin is a
    // plain on/off switch and pitch is not ours to choose. The three signals
    // are therefore told apart by rhythm alone: one short, two short, one long.
    // The passive-piezo path is kept compiled (not #ifdef'd out) so it cannot
    // rot; it drives a tone on a second LEDC channel, channel 0 belonging to
    // the LED current sink.
    void buzzerBegin() {
        if (BUZZER_ACTIVE) {
            pinMode(PIN_BUZZER, OUTPUT);
            digitalWrite(PIN_BUZZER, LOW);
        } else {
            ledcSetup(BUZZER_PWM_CH, BUZZER_TONE_HZ, BUZZER_PWM_BITS);
            ledcAttachPin(PIN_BUZZER, BUZZER_PWM_CH);
            ledcWrite(BUZZER_PWM_CH, 0);
        }
    }

    // Blocking, and deliberately so: every call site is already between
    // conversions, never during one, so the buzzer can never sit on the rail
    // while the ADC is integrating.
    void beep(int ms) {
        if (BUZZER_ACTIVE) {
            digitalWrite(PIN_BUZZER, HIGH);
            delay(ms);
            digitalWrite(PIN_BUZZER, LOW);
        } else {
            ledcWriteTone(BUZZER_PWM_CH, BUZZER_TONE_HZ);
            delay(ms);
            ledcWriteTone(BUZZER_PWM_CH, 0);
            ledcWrite(BUZZER_PWM_CH, 0);
        }
    }

    // An electromagnetic buzzer drives a diaphragm with real mass, and it takes
    // roughly 30-50 ms to reach full amplitude. A 60 ms beep is therefore mostly
    // ramp-up and sounds weak no matter how well the electronics drive it, so
    // these are long enough for it to actually get loud before stopping.
    void beepOk()    { beep(120); }
    void beepDone()  { beep(120); delay(80); beep(120); }
    void beepFault() { beep(400); }

    uint8_t breathe(uint16_t phase, float rate, uint8_t peak) {
        return (uint8_t)((sinf(phase * rate) * 0.5f + 0.5f) * peak);
    }

    // One pixel has to carry every state the operator can see, so the states are
    // separated by hue AND by rhythm - a single lit pixel read at arm's length in
    // daylight is much easier to tell apart by how it moves than by shade.
    //
    // The previous version used teal for Ready and blue for Working, which are
    // the same colour through a diffuser, and never showed charge at all.
    void tickStatusLed() {
        static uint32_t last = 0;
        static uint16_t phase = 0;
        if (millis() - last < 30) return;
        last = millis();
        phase++;

        uint8_t r = 0, g = 0, b = 0;
        switch (gUi) {
            case UiState::Fault:
                // Hard blink, not a breathe: a fault must not be mistaken for
                // the idle animation when it is only glanced at.
                r = (phase % 20 < 10) ? 150 : 8;
                break;

            case UiState::Working: {
                // Fast blue breathe - the instrument is mid-measurement and must
                // not be moved.
                uint8_t v = breathe(phase, 0.16f, 150);
                b = v; g = v / 8;
                break;
            }

            default: {
                // Idle: slow breathe, and the hue now carries power state, which
                // is the thing an operator in a field actually wants to know.
                uint8_t v = breathe(phase, 0.05f, 110);
                if (gTel.charging)                   { r = v; g = (uint8_t)(v * 0.40f); }        // amber
                else if (gTel.usbPresent)            { g = v; b = v / 5; }                        // green: on USB, charged
                else if (gTel.batteryValid &&
                         gTel.batteryPercent <= 15)  { r = v; g = v / 10; }                       // low battery
                else                                 { g = v; b = v / 3; }                        // sage: running on cell
                break;
            }
        }
        status.setPixelColor(0, status.Color(r, g, b));
        status.show();
    }

    // Red, green, blue at boot. It proves the pixel and its data line work, and
    // it is the only way to confirm the channel order of the part actually
    // fitted - if these come out in the wrong order the NEO_GRB flag is wrong
    // for this WS2812B and every other colour will be misleading.
    void statusLedSelfTest() {
        const uint32_t seq[3] = { status.Color(120, 0, 0),
                                  status.Color(0, 120, 0),
                                  status.Color(0, 0, 120) };
        for (int i = 0; i < 3; i++) {
            status.setPixelColor(0, seq[i]);
            status.show();
            delay(280);
        }
        status.setPixelColor(0, 0);
        status.show();
    }

    CalState currentCal() { return Optic::calState(gLastTempC); }

    void publishTelemetry() {
        gTel = Sensors::read();
        if (gTel.temperatureValid) gLastTempC = gTel.temperatureC;
        CalState cal = currentCal();
        ApiServer::updateSnapshot(gTel, cal, Optic::calAgeSec(), Optic::calTempC(), false);
        ApiServer::wsTelemetry(gTel, cal, false);
        Display::status(gTel, cal, uiWord(), Optic::isReady());
    }

    void runCalibration(const ApiServer::Command& c) {
        setStatus(UiState::Working);
        const char* type = (c.cmd == ApiServer::Cmd::CalWhite) ? "white" : "dark";
        String op = c.op;
        auto progress = [op, type](int pct) { ApiServer::wsCalProgress(op, type, pct); };
        bool ok = (c.cmd == ApiServer::Cmd::CalWhite)
            ? Optic::calibrateWhite(progress)
            : Optic::calibrateDark(progress);
        Optic::setCalTemp(gLastTempC);
        ApiServer::wsCalDone(op, type, ok);
        setStatus(ok ? UiState::Ready : UiState::Fault);
        if (ok) beepOk(); else beepFault();
    }

    void runFactoryTest(const ApiServer::Command& c) {
        // Drives LEDs + the SPI ADC, so it must run here on the main task —
        // never in an async HTTP handler. The jig polls /api/factory/report.
        setStatus(UiState::Working);
        Factory::Report r = Factory::runSelfTest(
            c.goldenTile ? Factory::TestMode::GoldenTile : Factory::TestMode::Basic);
        Serial.printf("EOL %s (%d/%d channels)\n", r.pass ? "PASS" : "FAIL", r.passedChannels, CHANNEL_COUNT);
        if (!r.pass) Serial.println(r.failures);
        setStatus(r.pass ? UiState::Ready : UiState::Fault);
        if (r.pass) beepOk(); else beepFault();
    }

    void runScan(const ApiServer::Command& c) {
        setStatus(UiState::Working);
        String op = c.op;
        int integ = c.integrationMs > 0 ? c.integrationMs : DEFAULT_INTEGRATION_MS;
        int avg   = c.averages > 0 ? c.averages : DEFAULT_AVERAGES;

        long  raws[CHANNEL_COUNT];
        float refls[CHANNEL_COUNT];
        for (int i = 0; i < CHANNEL_COUNT; i++) {
            // Convert first, transmit second, then hold off long enough for the
            // queued frame to actually leave the radio before the next channel
            // starts integrating. Sending mid-conversion puts a Wi-Fi burst on
            // the shared rail during a sub-microvolt measurement.
            raws[i] = Optic::readChannelRaw(i, integ, avg);
            refls[i] = Optic::reflectance(i, raws[i]);
            ApiServer::wsScanSample(op, i, CHANNEL_COUNT, CHANNEL_NM[i], raws[i], refls[i]);
            delay(RADIO_QUIET_MS);
        }

        // Integrity guard: if the optics produced no real per-channel signal
        // (sensor blocked/faulty/absent), emit a fault instead of a result —
        // never hand the app a fabricated-looking spectrum.
        if (!Optic::scanSignalValid(raws, CHANNEL_COUNT)) {
            ApiServer::wsError(op, "sensor", "No optical signal during scan — sensor may be blocked or faulty");
            setStatus(UiState::Fault);
            beepFault();
            return;
        }

        JsonDocument doc;
        doc["type"] = "scan.result";
        doc["apiVersion"] = API_VERSION;
        doc["op"] = op;
        doc["timestampMs"] = (uint32_t)millis();
        doc["integrationMs"] = integ;
        doc["averages"] = avg;
        doc["temperatureC"] = gLastTempC;
        doc["temperatureAtLedRing"] = gTel.temperatureAtLedRing;
        doc["calibrationApplied"] = true;
        // How far the calibration has drifted, so the tablet can weight or
        // reject the scan instead of trusting it blindly.
        doc["calAgeSec"] = Optic::calAgeSec();
        float calT = Optic::calTempC();
        if (calT != 0.0f) doc["calTempDeltaC"] = gLastTempC - calT;
        JsonArray chans = doc["channels"].to<JsonArray>();
        for (int i = 0; i < CHANNEL_COUNT; i++) {
            JsonObject o = chans.add<JsonObject>();
            o["nm"] = CHANNEL_NM[i];
            o["raw"] = raws[i];
            o["reflectance"] = refls[i];
        }

        String out;
        serializeJson(doc, out);
        ApiServer::storeLastScan(out);
        ApiServer::wsScanResult(op, out);
        setStatus(UiState::Ready);
        beepDone();
    }

    // SW1. Active-low against an internal pull-up, debounced, and acted on at
    // the falling edge so the scan starts while the operator still has the head
    // pressed into the soil rather than as they lift it.
    //
    // A scan with the optical board absent would spend seconds reading nothing
    // and then report noise as data, so refuse it and say so audibly instead.
    void scanFromButton() {
        if (!Optic::isReady()) {
            EventLog::log(EventLog::Level::Warn, "btn", "scan refused — optics down");
            Display::message("SCAN REFUSED", "optics down");
            setStatus(UiState::Fault);
            beepFault();
            return;
        }
        ApiServer::Command c;
        c.cmd = ApiServer::Cmd::Scan;
        c.op  = "btn-" + String(millis());
        EventLog::logf(EventLog::Level::Info, "btn", "scan started op=%s", c.op.c_str());
        runScan(c);
        publishTelemetry();
    }

    // Soft-off. This is NOT a real power-down: it sleeps the ESP32, but the
    // buck-boost module, the ADS1220 and the op-amps keep running, so the board
    // still draws several mA. Only a switch on the module's EN (J4 pin 4) truly
    // powers the instrument down. This exists so an operator can silence and
    // blank a unit mid-session without unplugging the cell.
    void enterSoftOff() {
        EventLog::log(EventLog::Level::Info, "power", "soft-off by long press");
        Serial.println("Soft-off: deep sleep. Press SW1 to wake.");
        Serial.flush();

        Display::message("POWERED DOWN", "press SW1 to wake");
        beep(90); delay(70); beep(90);      // two descending ticks: going down

        status.setPixelColor(0, 0);
        status.show();

        // The wake trigger is this pin going low, so sleeping while it is still
        // held would wake the chip the instant it slept. Wait for release.
        while (digitalRead(PIN_BUTTON) == LOW) delay(10);
        delay(80);                           // let contact bounce finish

        esp_sleep_enable_ext0_wakeup((gpio_num_t)PIN_BUTTON, 0);
        rtc_gpio_pullup_en((gpio_num_t)PIN_BUTTON);
        rtc_gpio_pulldown_dis((gpio_num_t)PIN_BUTTON);
        esp_deep_sleep_start();              // never returns; wake re-runs setup()
    }

    // Short press starts a scan, a long hold sleeps the unit. The scan fires on
    // release rather than on press, because the two cannot be told apart until
    // the button has been held long enough to rule a long press out.
    void tickButton() {
        static int      lastRaw   = HIGH;
        static int      stable    = HIGH;
        static uint32_t changedAt = 0;
        static uint32_t pressedAt = 0;
        static bool     longFired = false;

        int raw = digitalRead(PIN_BUTTON);
        if (raw != lastRaw) {
            lastRaw   = raw;
            changedAt = millis();
        }

        if (millis() - changedAt >= BUTTON_DEBOUNCE_MS && raw != stable) {
            stable = raw;
            if (stable == LOW) {
                pressedAt = millis();
                longFired = false;
            } else if (!longFired) {
                scanFromButton();
            }
        }

        if (stable == LOW && !longFired &&
            millis() - pressedAt >= BUTTON_LONG_MS) {
            longFired = true;                // fires once, while still held
            enterSoftOff();
        }
    }
}

void setup() {
    Serial.begin(115200);
    delay(50);

    // First, before anything slow: IO38 comes out of reset as a high-Z input,
    // which leaves Q11's gate floating through R24 and can chirp the buzzer.
    // Driving it low here costs nothing and keeps boot silent.
    buzzerBegin();

    // Diagnostics ring (survives resets) — record the boot + why we reset.
    EventLog::begin();
    Factory::begin();
    esp_reset_reason_t rr = esp_reset_reason();
    EventLog::logf(EventLog::Level::Info, "boot", "fw %s reset=%d", FW_VERSION, (int)rr);
    Serial.printf("\n=== PHYTOSPEX boot — fw %s — last reset: %s (%d) ===\n",
                  FW_VERSION, resetWord(rr), (int)rr);

    status.begin();
    status.setBrightness(160);
    statusLedSelfTest();
    setStatus(UiState::Ready);

    pinMode(PIN_BUTTON, INPUT_PULLUP);
    delay(5);   // let the pull-up settle before the first read

    // Hold SW1 while powering on for a 3 s continuous tone. A normal beep is far
    // too short to get a meter reading, and this is the one measurement that
    // says whether a quiet buzzer is the transducer or Q11 failing to saturate:
    // probe J7 pin 2 (BUZZ_N) to GND during the tone. Under ~0.2 V means the FET
    // is fine; 0.5 V or more and it is eating the drive.
    if (digitalRead(PIN_BUTTON) == LOW) {
        Serial.println("SW1 held at boot — 3 s buzzer test tone.");
        beep(3000);
    }

    Sensors::begin();
    Optic::begin();
    // E10: prefer the serial written at end-of-line test; fall back to the
    // MAC-derived provisional one on an unprovisioned board.
    ApiServer::begin(Factory::effectiveSerial(), Sensors::apSsid(), Sensors::apPassphrase());

    // OLED on J6. It mounts on the device body rather than the PCB, so a bench
    // unit usually has nothing plugged in — absence is normal, not a fault.
    if (Display::begin()) {
        Display::splash(Factory::effectiveSerial(), Sensors::apSsid());
    } else {
        Serial.println("OLED: nothing answering on J6 (optional display).");
    }

    Serial.print("PHYTOSPEX up. AP SSID: ");
    Serial.println(Sensors::apSsid());
    Serial.print("AP password: ");
    Serial.println(Sensors::apPassphrase());
    Serial.print("Serial: ");
    Serial.println(Factory::effectiveSerial());
    Serial.printf("Provisioned: %s\n", Factory::isProvisioned() ? "yes" : "NO (provisional serial)");
    // WiFi-join QR payload — the end-of-line tool renders this onto the unit's label.
    Serial.printf("WiFi QR: WIFI:T:WPA;S:%s;P:%s;;\n",
                  Sensors::apSsid().c_str(), Sensors::apPassphrase().c_str());

    // BLE provisioning: advertise identity + hand the AP passphrase over an
    // encrypted link so the app can join the WiFi without a QR-label scan.
    {
        JsonDocument id;
        id["apiVersion"] = API_VERSION;
        id["serial"] = Factory::effectiveSerial();
        id["model"] = DEVICE_MODEL;
        id["hwRev"] = HW_REV;
        id["fw"] = FW_VERSION;
        id["apSsid"] = Sensors::apSsid();
        String idJson;
        serializeJson(id, idJson);
        BleProvisioning::begin(Sensors::apSsid(), idJson, Sensors::apPassphrase());
    }

    publishTelemetry();
    // Initial optical health probe so the first self-test reports the truth.
    ApiServer::updateOptic(Optic::probe());
    if (!Optic::isReady()) {
        Serial.println("WARNING: optical ADC not responding — check hardware.");
        EventLog::log(EventLog::Level::Error, "optic", "ADC not responding at boot");
    }

    // OTA boot confirmation: if we just booted a freshly-flashed image (pending
    // verification) and the optical front end is alive, mark it valid so the
    // bootloader keeps it. If it never confirmed (e.g. a boot crash), rollback
    // restores the previous image on the next reset.
    if (Ota::pendingVerify()) {
        if (Optic::isReady()) {
            Ota::confirmHealthy();
            Serial.println("OTA: new image confirmed healthy.");
            EventLog::logf(EventLog::Level::Info, "ota", "confirmed v%s healthy", FW_VERSION);
        } else {
            Serial.println("OTA: new image NOT confirmed (optics down) — will roll back on next reset.");
            EventLog::log(EventLog::Level::Warn, "ota", "not confirmed (optics down) — will roll back");
        }
    }

    // Audible boot result, last of all. With the head in soil the status LED is
    // usually out of sight, and this is the one signal that says the whole chain
    // came up: a short chirp when the optical front end answered, the long fault
    // tone when it did not. It also proves the buzzer itself on a fresh build.
    if (Optic::isReady()) {
        beepOk();
    } else {
        setStatus(UiState::Fault);
        beepFault();
    }
}

void loop() {
    ApiServer::loop();
    tickStatusLed();
    tickButton();

    // Heartbeat on the cable. Uptime is the cheap, unambiguous answer to "is it
    // rebooting?" — if this counter keeps returning to zero the board is
    // restarting, and the boot banner above then says why. Free heap catches the
    // other classic cause of a device that dies after a few minutes.
    {
        static uint32_t lastBeat = 0;
        if (millis() - lastBeat >= 10000) {
            lastBeat = millis();
            Serial.printf("[hb] up=%lus heap=%u state=%s optics=%s\n",
                          (unsigned long)(millis() / 1000),
                          (unsigned)ESP.getFreeHeap(),
                          uiWord(),
                          Optic::isReady() ? "ok" : "DOWN");
        }
    }

    // Telemetry tick ~1 Hz.
    if (millis() - gLastTelemetry >= 1000) {
        gLastTelemetry = millis();
        publishTelemetry();
    }

    // Optical health probe (throttled) — keeps the self-test + scan guard honest
    // even if the sensor is disconnected while running. Runs synchronously in the
    // loop, so it never overlaps a queued scan/calibration command below.
    if (millis() - gLastOpticProbe >= OPTIC_PROBE_INTERVAL_MS) {
        gLastOpticProbe = millis();
        ApiServer::updateOptic(Optic::probe());
    }

    // Execute any queued command from the app.
    ApiServer::Command cmd;
    if (ApiServer::takeCommand(cmd)) {
        switch (cmd.cmd) {
            case ApiServer::Cmd::CalWhite:
            case ApiServer::Cmd::CalDark:
                runCalibration(cmd);
                break;
            case ApiServer::Cmd::Scan:
                runScan(cmd);
                break;
            case ApiServer::Cmd::FactoryTest:
                runFactoryTest(cmd);
                break;
            default:
                break;
        }
        ApiServer::finishCommand();
        publishTelemetry();
    }
}
