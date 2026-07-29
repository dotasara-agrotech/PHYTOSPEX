// portal/firmware.js — signed OTA firmware distribution.
//
// The portal stores signed .bin images and serves the newest one to the app,
// which relays it to the offline device over its SoftAP. Every image is signed
// (ECDSA P-256 over SHA-256) with the offline release private key; the portal,
// the firmware and the app all verify against the matching public key, so a
// tampered or unsigned image never reaches a device.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const db = require("./db");

// Release public key (ECDSA P-256, SPKI PEM). Safe to commit — the PRIVATE key is
// the offline release secret (see scripts/sign_firmware.js). Override in prod with
// OTA_PUBLIC_KEY_FILE=/path/pub.pem or OTA_PUBLIC_KEY_PEM="-----BEGIN…".
const DEFAULT_PUB_PEM = `-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE0jisvzoxm1k/BfGjfzFnMljTZPlL
8Bs/Ip8wR9OEWW59mDhHnSNJW9GHIbZEUyu495TnZeBvIyxpsY1yJpB2DQ==
-----END PUBLIC KEY-----`;
const PUB_PEM = process.env.OTA_PUBLIC_KEY_FILE
  ? fs.readFileSync(process.env.OTA_PUBLIC_KEY_FILE, "utf8")
  : process.env.OTA_PUBLIC_KEY_PEM || DEFAULT_PUB_PEM;

// "X.Y.Z" → [X,Y,Z]; compare numerically. Returns -1/0/1.
function semverCmp(a, b) {
  const pa = String(a).split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) < (pb[i] || 0)) return -1;
    if ((pa[i] || 0) > (pb[i] || 0)) return 1;
  }
  return 0;
}

// The exact check the firmware runs: sha256(image) matches, and the ECDSA sig
// over that 32-byte digest verifies against the release public key.
function verifyImage(imageBuf, sha256Hex, sigB64) {
  const digest = crypto.createHash("sha256").update(imageBuf).digest();
  if (digest.toString("hex") !== String(sha256Hex).toLowerCase()) return false;
  try {
    return crypto.verify(null, digest, { key: PUB_PEM, dsaEncoding: "der" }, Buffer.from(sigB64, "base64"));
  } catch {
    return false;
  }
}

const imagePath = (hwRev, version) => path.join(db.firmwareDir(), hwRev, `${version}.bin`);

function latestFor(hwRev, channel) {
  const matches = db.listFirmware().filter((f) => f.hwRev === hwRev && f.channel === channel);
  if (!matches.length) return null;
  return matches.reduce((best, m) => (semverCmp(m.version, best.version) > 0 ? m : best));
}

// Manifest sent to clients — everything they need to verify + fetch (all public).
const manifestPublic = (m) => ({
  version: m.version, hwRev: m.hwRev, channel: m.channel, size: m.size,
  sha256: m.sha256, sig: m.sig, notes: m.notes, createdAt: m.createdAt, imageUrl: m.imageUrl,
});

function registerFirmwareRoutes(app, { requireStaff, requireAdmin, anyAuth, logEvent }) {
  const audit = typeof logEvent === "function" ? logEvent : () => {};

  // Admin: publish a signed image. Body: {version, hwRev, channel?, notes?, sha256, sig, imageBase64}.
  app.post("/api/v1/firmware", requireStaff, requireAdmin, (req, res) => {
    const { version, hwRev, channel = "stable", notes = "", sha256, sig, imageBase64 } = req.body || {};
    if (!version || !hwRev || !sha256 || !sig || !imageBase64)
      return res.status(400).json({ error: "bad_request", message: "version, hwRev, sha256, sig, imageBase64 are required." });
    const image = Buffer.from(imageBase64, "base64");
    if (!verifyImage(image, sha256, sig))
      return res.status(400).json({ error: "bad_signature", message: "sha256/signature did not verify against the release key." });
    fs.mkdirSync(path.join(db.firmwareDir(), hwRev), { recursive: true });
    fs.writeFileSync(imagePath(hwRev, version), image);
    const manifest = {
      version: String(version), hwRev: String(hwRev), channel: String(channel), notes: String(notes),
      size: image.length, sha256: String(sha256).toLowerCase(), sig: String(sig), createdAt: new Date().toISOString(),
      imageUrl: `/api/v1/firmware/${encodeURIComponent(version)}/image?hwRev=${encodeURIComponent(hwRev)}`,
    };
    db.addFirmware(manifest);
    audit("firmware.published", `${manifest.hwRev} v${manifest.version} (${manifest.channel})`, req.staff && req.staff.orgId);
    res.status(201).json(manifestPublic(manifest));
  });

  // App/device: newest image for a hardware rev + channel; `current` gates "is it newer?".
  app.get("/api/v1/firmware/latest", anyAuth, (req, res) => {
    const hwRev = req.query.hwRev;
    const channel = req.query.channel || "stable";
    const current = req.query.current || null;
    if (!hwRev) return res.status(400).json({ error: "bad_request", message: "hwRev is required." });
    const m = latestFor(hwRev, channel);
    if (!m) return res.json({ available: false, reason: "no_build" });
    const isNewer = current ? semverCmp(m.version, current) > 0 : true;
    if (!isNewer) return res.json({ available: false, reason: "up_to_date", latest: m.version, current });
    res.json({ available: true, ...manifestPublic(m) });
  });

  // Stream a signed image (app relays it to the device).
  app.get("/api/v1/firmware/:version/image", anyAuth, (req, res) => {
    const hwRev = req.query.hwRev;
    if (!hwRev) return res.status(400).json({ error: "bad_request", message: "hwRev is required." });
    const p = imagePath(hwRev, req.params.version);
    if (!fs.existsSync(p)) return res.status(404).json({ error: "not_found", message: "No such firmware image." });
    res.type("application/octet-stream");
    fs.createReadStream(p).pipe(res);
  });

  // Staff: list every published manifest (for the admin panel).
  app.get("/api/v1/firmware", requireStaff, (_req, res) => res.json(db.listFirmware().map(manifestPublic)));
}

module.exports = { registerFirmwareRoutes, verifyImage, semverCmp, latestFor };
