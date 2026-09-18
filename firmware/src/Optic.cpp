#include "Optic.h"
#include "config.h"
#include <SPI.h>

// ---- Minimal ADS1220 driver (single-shot, single-ended AIN0 vs AVSS) ----
namespace {
    SPISettings adcSpi(2000000, MSBFIRST, SPI_MODE1);
    // The 74HC595 shares this bus but samples SER on the RISING edge, which is
    // when mode 1 changes MOSI. Shifting it needs mode 0, so each 595 update
    // opens its own transaction at a different mode. The ADC must be deselected
    // throughout (CS idles high), or it would read the LED pattern as commands.
    SPISettings srSpi(SR_SPI_HZ, MSBFIRST, SPI_MODE0);

    // ADS1220 command set
    constexpr uint8_t CMD_RESET   = 0x06;
    constexpr uint8_t CMD_START   = 0x08;
    constexpr uint8_t CMD_RDATA   = 0x10;
    constexpr uint8_t CMD_RREG    = 0x20; // | (reg<<2) | (count-1)
    constexpr uint8_t CMD_WREG    = 0x40; // | (reg<<2) | (count-1)

    void adcCmd(uint8_t cmd) {
        SPI.beginTransaction(adcSpi);
        digitalWrite(PIN_ADC_CS, LOW);
        SPI.transfer(cmd);
        digitalWrite(PIN_ADC_CS, HIGH);
        SPI.endTransaction();
    }

    void adcWriteRegs(const uint8_t regs[4]) {
        SPI.beginTransaction(adcSpi);
        digitalWrite(PIN_ADC_CS, LOW);
        SPI.transfer(CMD_WREG | (0 << 2) | (4 - 1)); // write 4 regs from reg0
        for (int i = 0; i < 4; i++) SPI.transfer(regs[i]);
        digitalWrite(PIN_ADC_CS, HIGH);
        SPI.endTransaction();
    }

    void adcReadRegs(uint8_t out[4]) {
        SPI.beginTransaction(adcSpi);
        digitalWrite(PIN_ADC_CS, LOW);
        SPI.transfer(CMD_RREG | (0 << 2) | (4 - 1)); // read 4 regs from reg0
        for (int i = 0; i < 4; i++) out[i] = SPI.transfer(0x00);
        digitalWrite(PIN_ADC_CS, HIGH);
        SPI.endTransaction();
    }

    // Config we program the ADS1220 with; also the value we verify on read-back.
    const uint8_t kAdcRegs[4] = {0x81, 0x00, 0x00, 0x00};

    // Write the config, read it back, and confirm it matches. SPI has no ACK, so
    // a missing/dead ADS1220 leaves MISO floating (all 0x00 or all 0xFF) — the
    // read-back will not match, which is how we detect "no ADC present".
    bool adcVerify() {
        adcWriteRegs(kAdcRegs);
        uint8_t rb[4] = {0xAA, 0xAA, 0xAA, 0xAA};
        adcReadRegs(rb);
        for (int i = 0; i < 4; i++) if (rb[i] != kAdcRegs[i]) return false;
        return true;
    }

    long adcReadOnce() {
        // Trigger a single conversion and wait for DRDY (active low).
        adcCmd(CMD_START);
        uint32_t start = millis();
        while (digitalRead(PIN_ADC_DRDY) == HIGH) {
            if (millis() - start > 200) break; // safety timeout
            delayMicroseconds(50);
        }
        SPI.beginTransaction(adcSpi);
        digitalWrite(PIN_ADC_CS, LOW);
        SPI.transfer(CMD_RDATA);
        uint8_t b2 = SPI.transfer(0x00);
        uint8_t b1 = SPI.transfer(0x00);
        uint8_t b0 = SPI.transfer(0x00);
        digitalWrite(PIN_ADC_CS, HIGH);
        SPI.endTransaction();
        int32_t raw = ((int32_t)b2 << 16) | ((int32_t)b1 << 8) | b0;
        if (raw & 0x800000) raw |= 0xFF000000; // sign-extend 24 -> 32
        return raw;
    }

    // ---- 74HC595 LED channel select ----
    void shiftLeds(uint8_t pattern) {
        SPI.beginTransaction(srSpi);
        SPI.transfer(pattern);
        SPI.endTransaction();
        // Latch on the rising edge of RCLK. Only now do the outputs change, so
        // whatever the ADC shifted through the register earlier is discarded.
        digitalWrite(PIN_SR_LATCH, HIGH);
        delayMicroseconds(1);
        digitalWrite(PIN_SR_LATCH, LOW);
    }
    void ledsOff() { shiftLeds(0x00); }
    void ledOn(int index) { shiftLeds((uint8_t)(1u << index)); }

    // ---- Calibration state ----
    long  gWhite[CHANNEL_COUNT] = {0};
    long  gDark[CHANNEL_COUNT]  = {0};
    bool  gHasWhite = false;
    bool  gHasDark  = false;
    bool  gReady    = false;   // ADS1220 verified present at begin()
    bool  gCalValid = false;   // calibration captured real optical dynamic range
    uint32_t gCalMillis = 0;
    float gCalTemp = 0.0f;

    // ---- Optical health (live-updated by probe()) ----
    OpticHealth gHealth;
    float gLedCurrentMa = LED_CURRENT_MA;

    // Drive the LED current-sink reference: duty = (mA * R22) / VREF.
    void applyLedCurrent(float milliAmps) {
        float volts = (milliAmps / 1000.0f) * LED_SENSE_OHMS;
        if (volts < 0.0f) volts = 0.0f;
        if (volts > LED_PWM_VREF) volts = LED_PWM_VREF;
        uint32_t full = (1u << LED_PWM_BITS) - 1u;
        ledcWrite(LED_PWM_CHANNEL, (uint32_t)((volts / LED_PWM_VREF) * full + 0.5f));
    }

    long readRawInternal(int index, int integrationMs, int averages) {
        ledOn(index);
        delay(integrationMs); // let the LED + TIA settle / integrate
        long acc = 0;
        int n = averages < 1 ? 1 : averages;
        for (int i = 0; i < n; i++) acc += adcReadOnce();
        ledsOff();
        return acc / n;
    }
}

namespace Optic {

void begin() {
    // SPI first: the 595 hangs off the same bus, so nothing can be shifted
    // until the peripheral is up.
    pinMode(PIN_ADC_CS, OUTPUT);
    digitalWrite(PIN_ADC_CS, HIGH);
    SPI.begin(PIN_ADC_SCLK, PIN_ADC_MISO, PIN_ADC_MOSI, PIN_ADC_CS);
    pinMode(PIN_SR_LATCH, OUTPUT);
    digitalWrite(PIN_SR_LATCH, LOW);
    ledsOff();

    // Bring up the current-sink reference before any LED is switched on, and
    // give the 1 ms RC time to settle, or the first read fires into a sink that
    // is still commanding zero.
    ledcSetup(LED_PWM_CHANNEL, LED_PWM_HZ, LED_PWM_BITS);
    ledcAttachPin(PIN_LED_IPWM, LED_PWM_CHANNEL);
    applyLedCurrent(LED_CURRENT_MA);
    delay(LED_SETTLE_MS);

    pinMode(PIN_ADC_DRDY, INPUT_PULLUP);

    adcCmd(CMD_RESET);
    delay(1);
    // REG0: MUX=AIN0/AVSS single-ended, gain 1, PGA bypass.  0x81
    // REG1: 20SPS normal, single-shot.                       0x00
    // REG2: internal 2.048V ref, no filter, IDAC off.        0x00
    // REG3: no IDAC routing, DRDY only on dedicated pin.     0x00
    // Verify the ADC actually answered — do NOT assume it is present.
    gReady = adcVerify();
    gHealth.adcResponding = gReady;
    gHealth.checkedMs = millis();
}

bool isReady() { return gReady; }

long readChannelRaw(int index, int integrationMs, int averages) {
    if (index < 0 || index >= CHANNEL_COUNT) return 0;
    return readRawInternal(index, integrationMs, averages);
}

bool calibrateWhite(const ProgressCb& onProgress) {
    if (!gReady) { gHasWhite = false; gCalValid = false; return false; } // no ADC
    long maxWhite = 0;
    int saturated = 0;
    for (int i = 0; i < CHANNEL_COUNT; i++) {
        gWhite[i] = readRawInternal(i, DEFAULT_INTEGRATION_MS, DEFAULT_AVERAGES);
        if (gWhite[i] > maxWhite) maxWhite = gWhite[i];
        if (gWhite[i] >= OPTIC_SATURATION_RAW) saturated++;
        if (onProgress) onProgress(((i + 1) * 100) / CHANNEL_COUNT);
    }
    // A real white tile under the LEDs reads well above the noise floor and is
    // not fully railed. All-low (no light / no photodiode) or all-saturated ⇒ fail.
    bool ok = (maxWhite > OPTIC_NOISE_FLOOR_RAW) && (saturated < CHANNEL_COUNT);
    gHasWhite = ok;
    gCalValid = false; // not valid until dark confirms per-channel dynamic range
    gCalMillis = millis();
    return ok;
}

bool calibrateDark(const ProgressCb& onProgress) {
    // Dark reference: LEDs stay off; measure the baseline for each channel slot.
    for (int i = 0; i < CHANNEL_COUNT; i++) {
        ledsOff();
        delay(DEFAULT_INTEGRATION_MS);
        long acc = 0;
        for (int a = 0; a < DEFAULT_AVERAGES; a++) acc += adcReadOnce();
        gDark[i] = acc / DEFAULT_AVERAGES;
        if (onProgress) onProgress(((i + 1) * 100) / CHANNEL_COUNT);
    }
    gHasDark = true;
    // Validate the full optical path: each working channel must show a real
    // white−dark span. No spans ⇒ the LEDs/photodiode aren't producing signal,
    // so calibration is NOT valid and a scan must be refused.
    int working = 0;
    for (int i = 0; i < CHANNEL_COUNT; i++)
        if ((gWhite[i] - gDark[i]) >= OPTIC_MIN_DYNAMIC_RANGE_RAW) working++;
    gHealth.workingChannels = working;
    gCalValid = gHasWhite && (working >= OPTIC_MIN_WORKING_CHANNELS);
    gHealth.calibrationValid = gCalValid;
    gCalMillis = millis();
    return gCalValid;
}

bool hasWhite() { return gHasWhite; }
bool hasDark()  { return gHasDark; }

CalState calState(float currentTempC) {
    // Never report a usable calibration unless the optical path actually produced
    // dynamic range — otherwise a no-optics board would look "calibrated".
    if (!gHasWhite || !gHasDark || !gCalValid) return CalState::None;
    long ageSec = calAgeSec();
    bool stale = ageSec > CAL_STALE_AFTER_SEC;
    if (gCalTemp != 0.0f && fabsf(currentTempC - gCalTemp) > CAL_STALE_TEMP_DELTA_C) stale = true;
    return stale ? CalState::Stale : CalState::Valid;
}

long calAgeSec() {
    if (gCalMillis == 0) return 0;
    return (long)((millis() - gCalMillis) / 1000UL);
}

float calTempC() { return gCalTemp; }

void setCalTemp(float t) { gCalTemp = t; }

void setLedCurrentMa(float milliAmps) {
    gLedCurrentMa = milliAmps;
    applyLedCurrent(milliAmps);
    delay(LED_SETTLE_MS);
}

float ledCurrentMa() { return gLedCurrentMa; }

float reflectance(int index, long raw) {
    if (index < 0 || index >= CHANNEL_COUNT) return 0.0f;
    if (!gHasWhite || !gHasDark || !gCalValid) return 0.0f;
    long span = gWhite[index] - gDark[index];
    if (span <= 0) return 0.0f;
    float r = (float)(raw - gDark[index]) / (float)span;
    if (r < 0.0f) r = 0.0f;
    if (r > 1.0f) r = 1.0f;
    return r;
}

// --- Health / fault detection ---

OpticHealth probe() {
    // 1) ADC register read-back (works with or without calibration).
    gHealth.adcResponding = adcVerify();
    gReady = gHealth.adcResponding;

    // 2) LED loopback: a working photodiode reads brighter with an LED on than
    //    off. No delta ⇒ no LED and/or no photodiode.
    long off = 0, on = 0;
    if (gHealth.adcResponding) {
        ledsOff();
        delay(DEFAULT_INTEGRATION_MS);
        for (int a = 0; a < DEFAULT_AVERAGES; a++) off += adcReadOnce();
        off /= DEFAULT_AVERAGES;
        ledOn(0);
        delay(DEFAULT_INTEGRATION_MS);
        for (int a = 0; a < DEFAULT_AVERAGES; a++) on += adcReadOnce();
        on /= DEFAULT_AVERAGES;
        ledsOff();
    }
    long delta = on - off;
    gHealth.lastLedDeltaRaw = delta;
    gHealth.ledResponsive = gHealth.adcResponding && (delta >= OPTIC_LED_MIN_DELTA_RAW) && (on < OPTIC_SATURATION_RAW);
    gHealth.calibrationValid = gCalValid;
    gHealth.checkedMs = millis();
    return gHealth;
}

bool channelProbe(int index, int integrationMs, int averages, long& darkOut, long& litOut) {
    darkOut = litOut = 0;
    if (index < 0 || index >= CHANNEL_COUNT) return false;
    if (!adcVerify()) { gHealth.adcResponding = false; gReady = false; return false; }
    gHealth.adcResponding = true;
    gReady = true;

    const int integ = integrationMs > 0 ? integrationMs : DEFAULT_INTEGRATION_MS;
    const int n = averages > 0 ? averages : DEFAULT_AVERAGES;

    ledsOff();
    delay(integ);
    long off = 0;
    for (int a = 0; a < n; a++) off += adcReadOnce();
    darkOut = off / n;

    ledOn(index);
    delay(integ);
    long on = 0;
    for (int a = 0; a < n; a++) on += adcReadOnce();
    litOut = on / n;
    ledsOff();
    return true;
}

OpticHealth health() { return gHealth; }
bool adcResponding() { return gHealth.adcResponding; }
bool calibrationValid() { return gCalValid; }

bool scanSignalValid(const long* raw, int n) {
    if (!gReady || !gCalValid) return false;
    int working = 0;
    for (int i = 0; i < n && i < CHANNEL_COUNT; i++)
        if ((raw[i] - gDark[i]) >= OPTIC_MIN_DYNAMIC_RANGE_RAW) working++;
    return working >= OPTIC_MIN_WORKING_CHANNELS;
}

} // namespace Optic
