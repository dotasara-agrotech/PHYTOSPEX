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

const server = http.createServer((req, res) => {
  const send = (code, obj) => {
    res.writeHead(code, { "Content-Type": "application/json" });
    res.end(JSON.stringify(obj));
  };
  const url = req.url.split("?")[0];

  if (req.method === "GET" && url === "/api/info") {
    return send(200, {
      apiVersion: 1, serialNumber: SERIAL, model: "PHYTOSPEX-1",
      hardwareRev: HW_REV, firmwareVersion: fwVersion, mcu: "ESP32-S3",
      channels: CHANNELS, features: ["scan", "calibrate", "telemetry", "selftest", "ota"], uptimeMs: uptime(),
      factoryCal: { date: "2026-05-12", referenceTile: "pass", serialVerified: true },
    });
  }
  if (req.method === "GET" && url === "/api/telemetry") {
    return send(200, {
      apiVersion: 1,
      battery: { percent: Math.round(battery), voltage: 3.4 + battery / 100 * 0.75, charging, source: "MAX17048" },
      temperatureC, temperatureSource: "TMP117",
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
        { name: "Battery gauge", status: "pass", detail: `${Math.round(battery)}%  ·  ${(3.4 + battery / 100 * 0.75).toFixed(2)} V` },
        { name: "Temperature sensor", status: "pass", detail: `${temperatureC.toFixed(1)} °C` },
        { name: "Optical ADC", status: NO_OPTICS ? "fail" : "pass", detail: NO_OPTICS ? "not responding — check the ADC/wiring" : "ADS1220 responding" },
        { name: "LED channels", status: NO_OPTICS ? "fail" : "pass", detail: NO_OPTICS ? "no photodiode response — LEDs or sensor not working" : "8 / 8 responding" },
        { name: "Calibration", status: cal === "none" ? "warn" : "pass", detail: cal === "none" ? "not calibrated" : cal },
      ];
      const overall = checks.some(c => c.status === "fail") ? "fail" : checks.some(c => c.status === "warn") ? "warn" : "pass";
      send(200, { apiVersion: 1, op: "selftest-" + (uptime() % 100000), overall, checks });
    });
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
  broadcast({ type: "telemetry", battery: { percent: Math.round(battery), voltage: 3.4 + battery / 100 * 0.75, charging }, temperatureC, busy });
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
