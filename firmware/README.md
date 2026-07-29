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

## ⚠️ Pin map

The GPIO assignments in [`include/config.h`](include/config.h) are sensible
ESP32-S3 defaults **but must be reconciled with the `board2_core_digital`
schematic before flashing real hardware** — I2C (MAX17048 + TMP117), SPI
(ADS1220), the 74HC595 LED driver, the WS2812B, and the button. There is one
block at the top of `config.h` to edit.

## Architecture

Single-task, cooperative — the async server callbacks only read a cached
snapshot and queue commands; the main loop owns all I2C/SPI and WebSocket
traffic, so there are no bus or socket races.

```
main.cpp        setup + 1 Hz telemetry, command execution, status LED
Sensors.*       identity (eFuse MAC), MAX17048 battery, TMP117 temperature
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
ESPAsyncWebServer + AsyncTCP, ArduinoJson, Adafruit MAX1704X, Adafruit TMP117,
Adafruit NeoPixel, Adafruit BusIO.

## Testing without hardware
`mock/` has a Node server that speaks the same API + WebSocket with realistic
canned data — point the app's `DEVICE_BASE_URL` at it to develop the app before
boards arrive. See [`mock/README.md`](mock/README.md).
