// PHYTOSPEX mock device — speaks the same HTTP + WebSocket API as the firmware
// (docs/API_CONTRACT.md) with realistic canned data, so the Android app can be
// developed and demoed before real boards exist.
//
//   npm install && npm start      # listens on :8080
// Point the app's DEVICE_BASE_URL at http://10.0.2.2:8080 (emulator) or your
// machine's LAN IP (physical phone on the same WiFi).

const http = require("http");
const crypto = require("crypto");
const { WebSocketServer } = require("ws");

const PORT = process.env.PORT || 8080;
const CHANNELS = [405, 470, 530, 590, 660, 740, 850, 940];
const SERIAL = "PHX-24-0A1B2C";
const HW_REV = "combined_v2";
const started = Date.now();
const uptime = () => Date.now() - started;

// Mutable firmware version (a successful OTA "reboots" into the new version).
let fwVersion = "0.1.0";

// Signed-OTA verification — the SAME check the ESP32 firmware runs (ECDSA P-256
// over SHA-256 of the image). This proves the app→device OTA contract + the
// signing scheme end-to-end. Public key matches scripts/sign_firmware.js.
const OTA_PUB_PEM = `-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE0jisvzoxm1k/BfGjfzFnMljTZPlL
8Bs/Ip8wR9OEWW59mDhHnSNJW9GHIbZEUyu495TnZeBvIyxpsY1yJpB2DQ==
-----END PUBLIC KEY-----`;
function semverCmp(a, b) {
  const pa = String(a).split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0) < 0 ? -1 : 1; }
  return 0;
}
function verifyImage(buf, shaHex, sigB64) {
  const digest = crypto.createHash("sha256").update(buf).digest();
  if (digest.toString("hex") !== String(shaHex).toLowerCase()) return false;
  try { return crypto.verify(null, digest, { key: OTA_PUB_PEM, dsaEncoding: "der" }, Buffer.from(sigB64, "base64")); }
  catch { return false; }
}

// Fault simulation: NO_OPTICS=1 (or SIM_FAULT=optics) mimics a board with no
// photodiode/LEDs/ADC — self-test fails the optical checks, calibration reports
// ok:false, and a scan returns a sensor error instead of fabricated data. Mirrors
// the firmware's integrity behaviour so the app's honest-failure path is testable.
const NO_OPTICS = process.env.NO_OPTICS === "1" || process.env.SIM_FAULT === "optics";

// On-device event/error log (ring buffer) — mirrors firmware EventLog.
const EVENTS_CAP = 24;
let events = [];
let eventSeq = 0;
let eventsDropped = 0;
function logEvent(level, code, message) {
  events.push({ seq: eventSeq++, uptimeMs: uptime(), level, code, message });
  if (events.length > EVENTS_CAP) { events.shift(); eventsDropped++; }
}
logEvent("info", "boot", `fw ${"0.1.0"} reset=1`);
if (NO_OPTICS) logEvent("error", "optic", "ADC not responding at boot");

let battery = 82;
let charging = false;
// TMP117 at the LED ring: close to ambient, drifting slightly as the LEDs warm.
let temperatureC = 27.3;
let calibration = { state: "none", ageSec: 0, tempAtCalC: 0, white: false, dark: false, calMs: 0 };
let busy = false;
let lastScan = null;

// A plausible soil reflectance curve (rises into the NIR), with light noise.
function sampleReflectance(nm, i) {
  const base = [0.12, 0.18, 0.26, 0.31, 0.34, 0.52, 0.61, 0.58][i];
  return Math.max(0, Math.min(1, base + (Math.random() - 0.5) * 0.03));
}

function calStr() {
  if (!calibration.white || !calibration.dark) return "none";
  const age = (Date.now() - calibration.calMs) / 1000;
  return age > 1800 ? "stale" : "valid";
}

const ageSec = () => (calibration.calMs ? Math.round((Date.now() - calibration.calMs) / 1000) : 0);

// ── E08/E10 factory surface (mirrors firmware/src/Factory.cpp) ──────────────
// Lets the EOL tool and the sales-portal import be exercised end to end with no
// hardware. NO_OPTICS=1 makes the unit fail test, so the "refuse to provision a
// bad board" path is testable too.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const FACTORY_SALT = process.env.FACTORY_SALT || "PHYTOSPEX-FACTORY-SALT-REPLACE-ME";
const MOCK_MAC = process.env.MOCK_MAC || "0a1b2c3d4e5f";
const factory = { serial: "", batch: "", date: "", report: null };

function factoryToken() {
  const mac6 = Buffer.from(Buffer.from(MOCK_MAC, "hex")).reverse();
  const d = crypto.createHash("sha256")
    .update(Buffer.concat([Buffer.from(FACTORY_SALT, "utf8"), Buffer.from("FACTORY", "utf8"), mac6]))
    .digest();
  let t = ""; for (let i = 0; i < 8; i++) t += ALPHABET[d[i] & 0x1f];
  return t;
}
function checkChar(body) {
  let sum = 0;
  for (let i = 0; i < body.length; i++) { if (body[i] === "-") continue; sum += body.charCodeAt(i) * (i + 2); }
  return ALPHABET[sum % 32];
}
const validSerial = (s) => !!s && s.length >= 6 && s.startsWith("PHX-") && s[s.length - 1] === checkChar(s.slice(0, -1));
const effectiveSerial = () => factory.serial || SERIAL;

function runFactoryTest(mode) {
  const channels = CHANNELS.map((nm, i) => {
    const ok = !NO_OPTICS && !(process.env.DEAD_CHANNEL && Number(process.env.DEAD_CHANNEL) === i);
    const dark = 1200 + i * 7;
    const lit = ok ? dark + 40000 + i * 900 : dark + 100;
    const c = { nm, dark, lit, delta: lit - dark, pass: ok, note: ok ? "ok" : "no LED/photodiode response" };
    if (mode === "golden_tile") { c.tileRefl = ok ? 0.50 + (i - 4) * 0.005 : 0; c.tileError = Math.abs(c.tileRefl - 0.5); }
    return c;
  });
  const passed = channels.filter((c) => c.pass).length;
  const failures = [];
  if (NO_OPTICS) failures.push("optical ADC (ADS1220) not responding");
  if (passed < CHANNELS.length)
    failures.push("channel(s) failed: " + channels.filter((c) => !c.pass).map((c) => c.nm).join(","));
  const rep = {
    apiVersion: 1, pass: failures.length === 0, mode, serial: effectiveSerial(),
    provisioned: !!factory.serial, batch: factory.batch, fw: fwVersion, hwRev: HW_REV,
    atMs: uptime(), mac: MOCK_MAC,
    subsystems: { adc: !NO_OPTICS, batterySense: true, ledRingTemperature: true, wifiAp: true, ble: true,
                  batteryVolts: 3.4 + battery / 100 * 0.75, temperatureC },
    channels, passedChannels: passed, ofChannels: CHANNELS.length,
  };
  if (failures.length) rep.failures = failures.join("; ");
  factory.report = rep;
  return rep;
}

const server = http.createServer((req, res) => {
  const send = (code, obj) => {
    res.writeHead(code, { "Content-Type": "application/json" });
    res.end(JSON.stringify(obj));
  };
  const url = req.url.split("?")[0];

  if (req.method === "GET" && url === "/api/info") {
    return send(200, {
      apiVersion: 1, serialNumber: effectiveSerial(), model: "PHYTOSPEX-1",
      hardwareRev: HW_REV, firmwareVersion: fwVersion, mcu: "ESP32-S3",
      channels: CHANNELS, features: ["scan", "calibrate", "telemetry", "selftest", "ota"], uptimeMs: uptime(),
      factoryCal: { date: "2026-05-12", referenceTile: "pass", serialVerified: true },
    });
  }
  if (req.method === "GET" && url === "/api/telemetry") {
    return send(200, {
      apiVersion: 1,
      battery: { percent: Math.round(battery), voltage: 3.4 + battery / 100 * 0.75, charging,
                 source: "divider", estimate: true, usbPresent: charging },
      temperatureC, temperatureSource: "tmp117-led-ring", temperatureAtLedRing: true,
      calibration: { state: calStr(), ageSec: ageSec(), tempAtCalC: calibration.tempAtCalC },
      busy, uptimeMs: uptime(),
    });
  }
  if (req.method === "GET" && url === "/api/calibration") {
    return send(200, { apiVersion: 1, state: calStr(), white: calibration.white, dark: calibration.dark,
      ageSec: ageSec(), tempAtCalC: calibration.tempAtCalC, channels: 8 });
  }
  if (req.method === "GET" && url === "/api/events") {
    return send(200, { apiVersion: 1, capacity: EVENTS_CAP, count: events.length, dropped: eventsDropped, nextSeq: eventSeq, events });
  }
  if (req.method === "GET" && url === "/api/scan/last") {
    if (!lastScan) return send(404, { apiVersion: 1, error: "no_scan", message: "No scan yet" });
    return send(200, lastScan);
  }
  if (req.method === "POST" && url === "/api/calibrate") {
    return readBody(req, (body) => {
      if (busy) return send(409, { apiVersion: 1, error: "busy", message: "Busy" });
      const type = body.type;
      if (type !== "white" && type !== "dark") return send(400, { apiVersion: 1, error: "bad_request" });
      const op = "cal-" + (uptime() % 100000);
      send(202, { apiVersion: 1, accepted: true, type, op });
      runCalibration(type, op);
    });
  }
  if (req.method === "POST" && url === "/api/scan") {
    return readBody(req, (body) => {
      if (busy) return send(409, { apiVersion: 1, error: "busy", message: "Busy" });
      if (NO_OPTICS) {
        // Optical front end absent/faulty — refuse rather than fabricate a spectrum.
        return send(500, { apiVersion: 1, error: "sensor", message: "Optical sensor not responding — scan refused" });
      }
      if (!calibration.white || !calibration.dark)
        return send(412, { apiVersion: 1, error: "not_calibrated", message: "Calibrate first" });
      const op = "scan-" + (uptime() % 100000);
      send(202, { apiVersion: 1, accepted: true, op });
      runScan(op, body.integrationMs || 40, body.averages || 4);
    });
  }
  if (req.method === "POST" && url === "/api/selftest") {
    return readBody(req, () => {
      if (busy) return send(409, { apiVersion: 1, error: "busy", message: "Busy" });
      const cal = calStr();
      const checks = [
        { name: "Battery sense", status: "pass", detail: `${Math.round(battery)}%  ·  ${(3.4 + battery / 100 * 0.75).toFixed(2)} V (divider estimate)` },
        { name: "LED-ring temperature", status: "pass", detail: `${temperatureC.toFixed(1)} °C (TMP117 at LED ring)` },
        { name: "Optical ADC", status: NO_OPTICS ? "fail" : "pass", detail: NO_OPTICS ? "not responding — check the ADC/wiring" : "ADS1220 responding" },
        { name: "LED channels", status: NO_OPTICS ? "fail" : "pass", detail: NO_OPTICS ? "no photodiode response — LEDs or sensor not working" : "8 / 8 responding" },
        { name: "Calibration", status: cal === "none" ? "warn" : "pass", detail: cal === "none" ? "not calibrated" : cal },
      ];
      const overall = checks.some(c => c.status === "fail") ? "fail" : checks.some(c => c.status === "warn") ? "warn" : "pass";
      send(200, { apiVersion: 1, op: "selftest-" + (uptime() % 100000), overall, checks });
    });
  }
  // ---- factory (token-gated, exactly like the firmware) ----
  {
    const isFactory = url.startsWith("/api/factory/");
    if (isFactory) {
      const tok = req.headers["x-factory-token"] || "";
      if (tok !== factoryToken())
        return send(403, { apiVersion: 1, error: "forbidden", message: "Factory token missing or wrong." });
    }
    if (req.method === "GET" && url === "/api/factory/status") {
      return send(200, {
        apiVersion: 1, provisioned: !!factory.serial, serial: effectiveSerial(),
        assignedSerial: factory.serial, batch: factory.batch, provisionedAt: factory.date,
        hwRev: HW_REV, fw: fwVersion, hasReport: !!factory.report,
        ...(factory.report ? { lastPass: factory.report.pass } : {}),
      });
    }
    if (req.method === "GET" && url === "/api/factory/report") {
      if (!factory.report) return send(404, { apiVersion: 1, error: "no_report", message: "No self-test has been run on this unit." });
      return send(200, factory.report);
    }
    if (req.method === "POST" && url === "/api/factory/selftest") {
      return readBody(req, (body) => {
        const mode = (body && body.mode) === "golden_tile" ? "golden_tile" : "basic";
        setTimeout(() => runFactoryTest(mode), 300);   // async, like the device's main loop
        send(202, { apiVersion: 1, accepted: true, mode, op: "eol-" + (uptime() % 100000), poll: "/api/factory/report" });
      });
    }
    if (req.method === "POST" && url === "/api/factory/provision") {
      return readBody(req, (body) => {
        const serial = (body && body.serial) || "";
        if (factory.serial)
          return send(409, { apiVersion: 1, error: "provision_refused", message: `Already provisioned as ${factory.serial}. Factory reset first.` });
        if (!validSerial(serial))
          return send(409, { apiVersion: 1, error: "provision_refused", message: `Serial '${serial}' failed the check-character test.` });
        if (!factory.report || !factory.report.pass)
          return send(409, { apiVersion: 1, error: "provision_refused", message: "Refusing to provision: no PASSING self-test on record. Run the EOL test first." });
        factory.serial = serial; factory.batch = (body && body.batch) || ""; factory.date = (body && body.date) || "";
        send(200, { apiVersion: 1, ok: true, serial: factory.serial, batch: factory.batch, note: "Identity written to NVS." });
      });
    }
    if (req.method === "POST" && url === "/api/factory/reset") {
      return readBody(req, () => {
        factory.serial = ""; factory.batch = ""; factory.date = "";
        send(200, { apiVersion: 1, ok: true, note: "Identity cleared." });
      });
    }
  }

  if (req.method === "GET" && url === "/api/ota/status") {
    return send(200, { apiVersion: 1, firmwareVersion: fwVersion, hardwareRev: HW_REV, updating: false });
  }
  // Signed OTA: the app streams the .bin here with the manifest in headers. The
  // device verifies sha256 + signature + that it's newer, then "applies" it.
  if (req.method === "POST" && url === "/api/ota") {
    if (busy) return send(409, { apiVersion: 1, error: "busy", message: "Busy — try again after the current operation." });
    const version = req.headers["x-fw-version"];
    const sha = req.headers["x-fw-sha256"];
    const sig = req.headers["x-fw-signature"];
    return readRawBody(req, (buf) => {
      if (!version || !sha || !sig) return send(400, { apiVersion: 1, error: "bad_request", message: "X-FW-Version/Sha256/Signature headers required." });
      if (semverCmp(version, fwVersion) <= 0) return send(400, { apiVersion: 1, error: "not_newer", message: `Image v${version} is not newer than v${fwVersion}.` });
      if (!verifyImage(buf, sha, sig)) return send(400, { apiVersion: 1, error: "bad_signature", message: "Image sha256/signature did not verify — refusing to flash." });
      // Success: a real device writes the OTA partition and reboots; the mock just
      // switches its reported version (after a short "apply" delay).
      const from = fwVersion;
      setTimeout(() => { fwVersion = String(version); }, 300);
      logEvent("info", "ota", `applied v${from} → v${version}`);
      return send(200, { apiVersion: 1, ok: true, applying: true, from, to: version, bytes: buf.length });
    });
  }
  send(404, { apiVersion: 1, error: "not_found" });
});

function readBody(req, cb) {
  let data = "";
  req.on("data", (c) => (data += c));
  req.on("end", () => { try { cb(data ? JSON.parse(data) : {}); } catch { cb({}); } });
}

function readRawBody(req, cb) {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => cb(Buffer.concat(chunks)));
}

const wss = new WebSocketServer({ server, path: "/ws" });
const broadcast = (obj) => wss.clients.forEach((c) => c.readyState === 1 && c.send(JSON.stringify(obj)));
wss.on("connection", (c) => c.on("message", (m) => { if (String(m).includes("ping")) c.send('{"type":"pong"}'); }));

// 1 Hz telemetry + slow battery drain.
setInterval(() => {
  if (!charging) battery = Math.max(3, battery - 0.02);
  temperatureC = 27.3 + Math.sin(Date.now() / 20000) * 0.4;
  broadcast({ type: "telemetry",
              battery: { percent: Math.round(battery), voltage: 3.4 + battery / 100 * 0.75, charging,
                         estimate: true, usbPresent: charging },
              temperatureC, temperatureSource: "tmp117-led-ring", busy });
}, 1000);

function runCalibration(type, op) {
  busy = true;
  let pct = 0;
  const t = setInterval(() => {
    pct += 20;
    broadcast({ type: "cal.progress", op, calType: type, pct: Math.min(pct, 100) });
    if (pct >= 100) {
      clearInterval(t);
      busy = false;
      if (NO_OPTICS) {
        // No optical dynamic range ⇒ calibration must not "take".
        broadcast({ type: "cal.done", op, calType: type, ok: false });
        return;
      }
      calibration[type] = true;
      calibration.calMs = Date.now();
      calibration.tempAtCalC = temperatureC;
      broadcast({ type: "cal.done", op, calType: type, ok: true });
    }
  }, 250);
}

function runScan(op, integrationMs, averages) {
  busy = true;
  let i = 0;
  const t = setInterval(() => {
    const nm = CHANNELS[i];
    const reflectance = sampleReflectance(nm, i);
    const raw = Math.round(reflectance * 400000);
    broadcast({ type: "scan.sample", op, index: i, of: 8, nm, raw, reflectance });
    i++;
    if (i >= 8) {
      clearInterval(t);
      const channels = CHANNELS.map((nm, k) => ({ nm, raw: Math.round(sampleReflectance(nm, k) * 400000), reflectance: sampleReflectance(nm, k) }));
      lastScan = { apiVersion: 1, op, timestampMs: uptime(), integrationMs, averages, temperatureC, calibrationApplied: true, channels };
      busy = false;
      broadcast({ type: "scan.result", ...lastScan });
    }
  }, integrationMs + 60);
}

server.listen(PORT, () => console.log(`PHYTOSPEX mock device on http://localhost:${PORT}  (ws://localhost:${PORT}/ws)`));
