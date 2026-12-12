// ENTOVE slice 2 — the trap's own side: check-in and photo upload.
// docs/ENTOVE_TECHNICIAN_PORTAL.md ("Trap check-in"), API_CONTRACT.md Part G.
//
// A trap wakes, joins 4G and calls POST /v1/entove/session with a short JWT it
// signs itself (ESP32-S3 Digital Signature peripheral, RSA-3072 → RS256; ES256
// is accepted for later chips). TLS ends inside the A7672S modem, so mutual
// TLS is not available on the AT path: the signature is the trap's identity.
// HQ registers each trap's public key at the factory.
//
// The answer tells the trap whether it is installed (its light turns from blue
// to green), hands it queued commands (a technician's test photo) and gives it
// one signed PUT URL per photo it holds. Photos are PUT with AT+HTTPPOSTFILE
// straight to /v1/entove/photos/..., checked to be a JPEG and written under the
// store directory (a GCS mount in production). The direct-to-bucket V4 signed
// URLs in the plan come with Postgres (D01) and the counting worker.
//
// Disclosure (patent filing target 31 Jan 2027): the config sent to a trap
// names its crop and target pests only. Lure, lamp and carousel programs are
// not served from here; the firmware keeps its built-in program until those
// records exist, and they will be staff-internal when they do.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const express = require("express");
const db = require("./db");
const knowledge = require("./knowledge/entove");

const AUD = "entove-session";
const SKEW_S = 300;            // the trap sets its clock from the network; allow drift
const MAX_JWT_LIFE_S = 600;
const MAX_SESSION_BYTES = 8 * 1024; // the contract says under 4 KB; refuse well past it
const MAX_PHOTO_BYTES = 2 * 1024 * 1024; // OV5640 JPEG of the plate is a few hundred kB
const MIN_PHOTO_BYTES = 512;
const MAX_UPLOADS_PER_SESSION = 8;
const UPLOAD_TTL_S = 15 * 60;
const KEEP_PHOTOS = 60;
const minGapMs = () => Number(process.env.ENTOVE_MIN_SESSION_GAP_MS ?? 5000);

const nowS = () => Math.floor(Date.now() / 1000);
const photoDir = () => process.env.ENTOVE_PHOTO_DIR || path.join(db.storeDir(), "entove-photos");

// ---- device keys -------------------------------------------------------------

/** A PEM public key the trap can sign with, or an error message. */
function parseDeviceKey(pem) {
  let key;
  try { key = crypto.createPublicKey(String(pem || "")); } catch { return { error: "Not a PEM public key." }; }
  const d = key.asymmetricKeyDetails || {};
  let alg;
  if (key.asymmetricKeyType === "rsa" && d.modulusLength >= 2048) alg = "RS256";
  else if (key.asymmetricKeyType === "ec" && d.namedCurve === "prime256v1") alg = "ES256";
  else return { error: "Use an RSA key of 2048 bits or more, or an EC P-256 key." };
  const der = key.export({ type: "spki", format: "der" });
  return {
    alg,
    pem: key.export({ type: "spki", format: "pem" }),
    fingerprint: crypto.createHash("sha256").update(der).digest("hex").slice(0, 16),
  };
}

// ---- the trap's JWT ------------------------------------------------------------

const seenJti = new Map(); // serial → Map(jti → exp): a captured token cannot be replayed
const lastSessionAt = new Map();

function b64json(part) {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
}

/** The trap a bearer JWT proves to be, or null. Every failure looks the same to the caller. */
function verifyTrapToken(auth, SERIAL_RE) {
  const m = /^Bearer ([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(String(auth || ""));
  if (!m) return null;
  let header, claims;
  try { header = b64json(m[1]); claims = b64json(m[2]); } catch { return null; }
  if (!claims || typeof claims.iss !== "string" || !SERIAL_RE.test(claims.iss)) return null;
  const trap = db.findTrap(claims.iss);
  const k = trap && trap.deviceKey;
  if (!k || header.alg !== k.alg) return null;
  let ok = false;
  try {
    const key = crypto.createPublicKey(k.pem);
    ok = crypto.verify("sha256", Buffer.from(`${m[1]}.${m[2]}`),
      k.alg === "ES256" ? { key, dsaEncoding: "ieee-p1363" } : key, Buffer.from(m[3], "base64url"));
  } catch { return null; }
  if (!ok || claims.aud !== AUD) return null;
  const t = nowS(), { iat, exp, jti } = claims;
  if (!Number.isInteger(iat) || !Number.isInteger(exp)) return null;
  if (iat > t + SKEW_S || exp < t - SKEW_S || exp <= iat || exp - iat > MAX_JWT_LIFE_S) return null;
  if (typeof jti !== "string" || !/^[A-Za-z0-9_-]{8,64}$/.test(jti)) return null;
  const seen = seenJti.get(trap.serial) || new Map();
  for (const [j, e] of seen) if (e < t - SKEW_S) seen.delete(j);
  if (seen.has(jti)) return null;
  seen.set(jti, exp);
  seenJti.set(trap.serial, seen);
  return trap;
}

// ---- what a trap reports -------------------------------------------------------------

const num = (v, lo, hi) => (typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? Math.round(v * 10) / 10 : null);
const bool = (v) => (typeof v === "boolean" ? v : null);

/** Whitelisted health fields; anything else in the body is dropped, never stored. */
function parseHealth(h) {
  if (!h || typeof h !== "object") return null;
  return {
    batteryMv: num(h.batteryMv, 2000, 15000),
    socPct: num(h.socPct, 0, 100),
    solarWhToday: num(h.solarWhToday, 0, 1000),
    powerLevel: /^L[0-3]$/.test(h.powerLevel) ? h.powerLevel : null,
    boxTempC: num(h.boxTempC, -20, 90),
    boxRhPct: num(h.boxRhPct, 0, 100),
    rain: bool(h.rain),
    rssiDbm: num(h.rssiDbm, -140, -20),
    tiltDeg: num(h.tiltDeg, 0, 90),
    gridFault: bool(h.gridFault),
    servoFault: bool(h.servoFault),
    lureAgeH: num(h.lureAgeH, 0, 10000), // hours since the pods were changed; drives service rounds
    uptimeS: num(h.uptimeS, 0, 1e9),
    at: new Date().toISOString(),
  };
}

const isoOrNull = (v, maxAgeMs) => {
  const t = Date.parse(v);
  if (!Number.isFinite(t) || t > Date.now() + SKEW_S * 1000 || Date.now() - t > maxAgeMs) return null;
  return new Date(t).toISOString();
};

// ---- signed upload URLs ----------------------------------------------------------

function uploadKey() {
  const secret = process.env.ENTOVE_UPLOAD_KEY || process.env.IDENTITY_MFA_KEY;
  if (!secret) return null; // fail closed: no key, no upload URLs
  return crypto.createHmac("sha256", secret).update("entove-photo-upload-v1").digest();
}
const signUpload = (key, serial, id, exp) =>
  crypto.createHmac("sha256", key).update(`${serial}/${id}/${exp}`).digest("base64url");

function registerDeviceRoutes(app, ctx) {
  const { SERIAL_RE, PUBLIC_URL, note, parseLocation, requireStaff, requireHq, canSee } = ctx;

  // HQ (the factory tool) registers the key the trap signs with. Replacing one
  // is deliberate: a swapped controller board, never a silent overwrite.
  app.put("/api/v1/entove/traps/:serial/key", requireStaff, requireHq, (req, res) => {
    const t = db.findTrap(req.params.serial);
    if (!t) return res.status(404).json({ error: "not_found" });
    const b = req.body || {};
    const k = parseDeviceKey(b.publicKeyPem);
    if (k.error) return res.status(400).json({ error: "bad_key", message: k.error });
    if (t.deviceKey && t.deviceKey.fingerprint !== k.fingerprint && b.replace !== true)
      return res.status(409).json({ error: "has_key", message: "This trap already has a key. Send replace: true to change it." });
    const updated = db.updateTrap(t.serial, (x) => ({
      ...x,
      deviceKey: { ...k, at: new Date().toISOString(), by: req.staff.id },
      history: note(x, req.staff.id, `device key ${x.deviceKey ? "replaced" : "registered"} (${k.alg} ${k.fingerprint})`),
    }));
    db.logEvent("entove.key.registered", `${t.serial} device key ${k.fingerprint}`, req.staff.orgId);
    res.json({ serial: updated.serial, alg: k.alg, fingerprint: k.fingerprint });
  });

  // ---- the trap calls in ------------------------------------------------------
  app.post("/v1/entove/session", (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const serverTime = new Date().toISOString();
    if (Number(req.headers["content-length"] || 0) > MAX_SESSION_BYTES)
      return res.status(413).json({ error: "too_large", serverTime });
    // serverTime on a refusal lets a trap with a bad clock recover; it reveals nothing.
    const trap = verifyTrapToken(req.headers.authorization, SERIAL_RE);
    if (!trap) return res.status(401).json({ error: "unauthorized", serverTime });
    const gap = Date.now() - (lastSessionAt.get(trap.serial) || 0);
    if (gap < minGapMs()) return res.status(429).json({ error: "too_soon", serverTime, retryAfterSec: Math.ceil((minGapMs() - gap) / 1000) });
    lastSessionAt.set(trap.serial, Date.now());

    const b = req.body && typeof req.body === "object" ? req.body : {};
    const fw = typeof b.fw === "string" && /^[0-9A-Za-z._+-]{1,24}$/.test(b.fw) ? b.fw : null;
    const health = parseHealth(b.health);
    let gnss = null;
    if (b.gnss) {
      const p = parseLocation(b.gnss);
      if (p) gnss = { ...p, source: "gnss", fixAt: isoOrNull(b.gnss.fixAt, 7 * 86_400_000) };
    }
    const key = uploadKey();
    const asks = Array.isArray(b.photos) ? b.photos.slice(0, MAX_UPLOADS_PER_SESSION) : [];
    const installed = trap.status === "installed";
    const uploads = [];

    const updated = db.updateTrap(trap.serial, (x) => {
      let history = x.history || [];
      const by = "trap";
      if (!x.firstReportAt) history = note({ history }, by, `first report from the trap${fw ? ` (firmware ${fw})` : ""}`);
      else if (fw && x.fw && fw !== x.fw) history = note({ history }, by, `firmware ${x.fw} → ${fw}`);
      // Commands are handed over now and re-sent each session until done.
      const commands = (x.commands || []).map((c) => (c.state === "queued" ? { ...c, state: "sent", sentAt: serverTime } : c));
      let photos = x.photos || [];
      if (key) for (const a of asks) {
        if (!a || typeof a !== "object") continue;
        const ref = typeof a.ref === "string" && /^[A-Za-z0-9_.-]{1,32}$/.test(a.ref) ? a.ref : null;
        const kind = a.kind === "test" || a.kind === "window" ? a.kind : null;
        const bytes = Number.isInteger(a.bytes) && a.bytes >= MIN_PHOTO_BYTES && a.bytes <= MAX_PHOTO_BYTES ? a.bytes : null;
        if (!ref || !kind || !bytes) { uploads.push({ ref, error: "invalid" }); continue; }
        const known = photos.find((p) => p.ref === ref);
        if (known && known.state === "stored") { uploads.push({ ref, state: "stored" }); continue; }
        const cmd = kind === "test" && typeof a.commandId === "string" ? commands.find((c) => c.id === a.commandId && c.type === "test_photo") : null;
        const rec = known || {
          id: crypto.randomUUID(), ref, kind,
          commandId: cmd ? cmd.id : null,
          windowId: kind === "window" && typeof a.windowId === "string" && /^[A-Za-z0-9_-]{1,16}$/.test(a.windowId) ? a.windowId : null,
          takenAt: isoOrNull(a.takenAt, 30 * 86_400_000),
          requestedAt: serverTime, state: "awaiting_upload", bytes: null,
        };
        if (!known) photos = [...photos, rec].slice(-KEEP_PHOTOS);
        const exp = nowS() + UPLOAD_TTL_S;
        uploads.push({
          ref, photoId: rec.id, method: "PUT",
          url: `${PUBLIC_URL()}/v1/entove/photos/${trap.serial}/${rec.id}?exp=${exp}&sig=${signUpload(key, trap.serial, rec.id, exp)}`,
          headers: { "Content-Type": "image/jpeg" }, maxBytes: MAX_PHOTO_BYTES, expiresAt: new Date(exp * 1000).toISOString(),
        });
      }
      return {
        ...x,
        lastReportAt: serverTime,
        firstReportAt: x.firstReportAt || serverTime,
        fw: fw || x.fw || null,
        health: health || x.health || null,
        gnss: gnss || x.gnss || null,
        commands, photos, history,
      };
    });

    const crop = installed ? knowledge.catalog().crops.find((c) => c.id === updated.crop) : null;
    const open = (updated.commands || []).filter((c) => c.state === "sent");
    res.json({
      serverTime,
      registered: installed,
      config: crop ? { crop: crop.id, pests: crop.pests.map((p) => p.id) } : null,
      commands: open.slice(-5).map(({ id, type }) => ({ id, type })),
      uploads,
      checkInAfterSec: !installed || open.length ? 600 : 3600,
    });
  });

  // ---- the trap PUTs a photo ----------------------------------------------------
  app.put("/v1/entove/photos/:serial/:id", express.raw({ type: () => true, limit: MAX_PHOTO_BYTES }), (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const { serial, id } = req.params;
    const exp = Number(req.query.exp);
    const key = uploadKey();
    const want = key && SERIAL_RE.test(serial) && Number.isInteger(exp) ? signUpload(key, serial, id, exp) : "";
    const got = String(req.query.sig || "");
    if (!want || got.length !== want.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want)))
      return res.status(403).json({ error: "bad_signature" });
    if (exp < nowS()) return res.status(403).json({ error: "expired" });
    const trap = db.findTrap(serial);
    const rec = trap && (trap.photos || []).find((p) => p.id === id);
    if (!rec) return res.status(404).json({ error: "not_found" });
    if (rec.state === "stored") return res.status(409).json({ error: "already_stored" });
    if (!/^image\/jpeg\b/i.test(req.headers["content-type"] || "")) return res.status(415).json({ error: "jpeg_only" });
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    // SOI and EOI markers: a truncated upload (a dropped 4G link mid-file) fails here.
    if (body.length < MIN_PHOTO_BYTES || body[0] !== 0xff || body[1] !== 0xd8 || body[body.length - 2] !== 0xff || body[body.length - 1] !== 0xd9)
      return res.status(422).json({ error: "not_a_complete_jpeg" });

    const dir = path.join(photoDir(), serial);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${id}.jpg`);
    fs.writeFileSync(`${file}.part`, body);
    fs.renameSync(`${file}.part`, file);
    const sha256 = crypto.createHash("sha256").update(body).digest("hex");
    const at = new Date().toISOString();
    db.updateTrap(serial, (x) => {
      const photos = (x.photos || []).map((p) => (p.id === id ? { ...p, state: "stored", bytes: body.length, sha256, storedAt: at } : p));
      const commands = (x.commands || []).map((c) => (rec.commandId && c.id === rec.commandId ? { ...c, state: "done", doneAt: at } : c));
      const history = rec.kind === "test" ? note(x, "trap", "test photo received") : x.history;
      return { ...x, photos, commands, history };
    });
    res.status(201).json({ photoId: id, bytes: body.length, sha256 });
  });

  // ---- staff read a photo --------------------------------------------------------
  app.get("/api/v1/entove/traps/:serial/photos/:id", requireStaff, (req, res) => {
    const t = db.findTrap(req.params.serial);
    if (!t || !canSee(req, t)) return res.status(404).json({ error: "not_found" });
    const rec = (t.photos || []).find((p) => p.id === req.params.id && p.state === "stored");
    const file = rec && path.join(photoDir(), t.serial, `${rec.id}.jpg`);
    if (!file || !fs.existsSync(file)) return res.status(404).json({ error: "not_found" });
    res.type("image/jpeg").send(fs.readFileSync(file));
  });
}

/** What staff see of a trap's device side; the key itself and file paths stay server-side. */
function deviceView(t) {
  return {
    fw: t.fw || null,
    firstReportAt: t.firstReportAt || null,
    health: t.health || null,
    gnss: t.gnss || null,
    deviceKey: t.deviceKey ? { alg: t.deviceKey.alg, fingerprint: t.deviceKey.fingerprint } : null,
    photos: (t.photos || []).slice(-12).reverse().map(({ id, kind, state, takenAt, storedAt, bytes }) => ({ id, kind, state, takenAt, storedAt, bytes })),
  };
}

module.exports = { registerDeviceRoutes, deviceView, parseDeviceKey, _test: { seenJti, lastSessionAt, AUD } };
