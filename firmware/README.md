# PHYTOSPEX — device firmware (ESP32-S3)

Arduino/PlatformIO firmware for the PHYTOSPEX optical head. It is an
**acquisition-and-serve** device: it brings up its own WiFi hotspot, exposes the
HTTP + WebSocket API in [`../docs/API_CONTRACT.md`](../docs/API_CONTRACT.md), and
on request calibrates or runs a LED-sequenced reflectance scan — streaming the
raw spectrum to the app. **All soil/AI inference runs on the tablet**, per the
dossier.

## Build & flash

Requires [PlatformIO](https://platformio.org/) (VS Code extension or CLI).

```bash
cd firmware
pio run                 # build
pio run -t upload       # flash over USB
pio device monitor      # serial log @115200
```

On boot the serial log prints the AP SSID (`PHYTOSPEX-XXXX`) and serial number.
The app joins that hotspot (passphrase `phytospex`) and talks to `192.168.4.1`.

## Pin map

The GPIO assignments in [`include/config.h`](include/config.h) now match the
hand-solder respin (`~/pcb phytospex/kicad/handsolder_v3`, board
`b2_core_digital`) pin for pin. Four of them were wrong against the older
`combined_v2` schematic too — DRDY, SCL, the status LED and the button — so a
board built to v2 will not work with this firmware unchanged.

Two constraints shape the map on the fitted **ESP32-S3-WROOM-1-N16R8**:

- **IO33–IO37 are unusable** — the octal PSRAM has them.
- **ADC2 (IO11–IO20) cannot be read while WiFi is up**, and this device runs a
  permanent SoftAP. Both sense inputs therefore live on ADC1. VBUS sense used to
  sit on IO14, which meant it never actually read anything.

## Architecture

Single-task, cooperative — the async server callbacks only read a cached
snapshot and queue commands; the main loop owns all I2C/SPI and WebSocket
traffic, so there are no bus or socket races.

```
main.cpp        setup + 1 Hz telemetry, command execution, status LED
Sensors.*       identity (eFuse MAC), battery divider on ADC1, die temperature
Optic.*         74HC595 LED select, ADS1220 read, white/dark calibration, scan
ApiServer.*     SoftAP + HTTP + WebSocket (implements API_CONTRACT)
config.h        pin map + constants (edit here)
```

### Flow
1. `POST /api/calibrate {type:"white"|"dark"}` → main runs the capture, streams
   `cal.progress` then `cal.done` on the WebSocket.
2. `POST /api/scan` → main fires each of the 8 LEDs in turn, reads the ADS1220
   through the OPA381 TIA, streams a `scan.sample` per wavelength, then a final
   `scan.result` (also cached at `GET /api/scan/last`).
3. `GET /api/info` / `GET /api/telemetry` / `GET /api/calibration` return cached
   identity + health.

Reflectance = (raw − dark) ⁄ (white − dark), clamped to 0…1, per channel.

## Dependencies (auto-installed by PlatformIO)
ESPAsyncWebServer + AsyncTCP, ArduinoJson, Adafruit NeoPixel, Adafruit BusIO.
(The MAX1704X and TMP117 drivers are gone — neither part is fitted any more.)

## Battery and temperature are estimates on this revision

The MAX17048 fuel gauge and the TMP117 were both leadless and were removed for
hand assembly. Battery percent now comes from a 100k/100k divider through a
voltage curve, and temperature from the ESP32-S3 die sensor (±2 °C, self-heated,
not ambient). The telemetry payload flags both — see `docs/API_CONTRACT.md`.

## Testing without hardware
`mock/` has a Node server that speaks the same API + WebSocket with realistic
canned data — point the app's `DEVICE_BASE_URL` at it to develop the app before
boards arrive. See [`mock/README.md`](mock/README.md).

## End-of-line manufacturing test (E08) + serial provisioning (E10)

A unit is only "born" when it has **passed test AND been given an identity that
is recorded off-device**. Doing those together, in one operation, is what stops
an untested board reaching a customer or a tested board losing its paperwork.

```
Factory.*         EOL test suite, NVS identity, token gate
SerialScheme.h    the serial format + check character (Arduino-free, host-testable)
tools/eol.js      production-line driver; writes a batch file
tools/test_serial.cpp  host test for the serial scheme
```

### The line

```bash
cd tools
export FACTORY_SALT='<the factory secret from AP_KEY_SALT>'

node eol.js token --mac <mac>            # the unit prints its MAC at boot
node eol.js run --mac <mac> --seq 42 --tile
# → self-test, then serial assignment, then provisioning; appends to eol-batch.json

node eol.js import --portal https://sales.dotasaraagrotech.in --token <staff-bearer>
# → the whole batch lands in the sales portal's serial registry (I06), in_stock
```

That last step is the point: a unit leaving the line is already in the
commercial system, with no re-keying.

### What the test actually checks

Battery gauge, temperature sensor, SoftAP, and **every one of the 8 optical
channels** — LED-off vs LED-on delta per channel, so a board with a single dead
LED fails. `--tile` additionally verifies reflectance against the golden
reference tile (needs a white/dark calibration first).

EOL is all-or-nothing: a field health check tolerates
`OPTIC_MIN_WORKING_CHANNELS`, but shipping a unit does not.

### Refusals (defence in depth)

- **The device refuses to provision without a passing self-test on record** —
  not just the tool. Bypassing `eol.js` does not get you a serial.
- Provisioning is **one-time**; a second attempt is refused until a factory reset,
  which is written to the event log.
- Malformed serials are rejected by the check character.
- Every factory endpoint is gated by a token derived from `AP_KEY_SALT` + the
  chip's own eFuse MAC — so the routes are inert in the field, and a token for
  one unit is useless on another.

### Serial format

`PHX-<HW>-<YYWW>-<NNNN><C>` — e.g. `PHX-C2-2631-0042F`. The trailing check
character catches every adjacent transposition and >90% of single-character
errors, because these get read off a label and typed into a warranty lookup.

Verify both implementations agree before a production run:

```bash
c++ -std=c++17 -I../include -o /tmp/test_serial test_serial.cpp && /tmp/test_serial
node eol.js selftest-vectors        # must print the same reference vectors
```

⚠ `FACTORY_TILE_REFLECTANCE` / `FACTORY_TILE_TOLERANCE` in `config.h` are
placeholders. Measure them against the actual tile and known-good units before
using `--tile` as a pass/fail gate.
