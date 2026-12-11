// ENTOVE — technician work in the grower portal (docs/ENTOVE_TECHNICIAN_PORTAL.md).
//
// Slice 1: the trap registry and zero-touch install.
//   HQ adds traps to STOCK and gets, once, each trap's install code.
//   A technician scans the install QR (inside the trap's e-box), which opens
//   #/traps/install?s=<serial>&c=<code> here, picks the village and crop, records
//   the phone's position and the trap moves to the village's organization.
//   A test photo is QUEUED; the trap collects it at its next cellular session.
// Slice 2 (entove-device.js): the trap's signed check-in and photo upload.
//
// Behind ENTOVE_ENABLED=true. With the flag off none of these routes exist, so
// a probe gets the same 404 as any unknown path.
//
// Disclosure (patent filing target 31 Jan 2027): nothing here returns lure
// codes, lamp windows or carousel state, and neither does the trap config.
const crypto = require("crypto");
const db = require("./db");
const { hashPassword, verifyPassword } = require("./auth");
const guard = require("./ratelimit");
const knowledge = require("./knowledge/entove");
const { requireStaff } = require("./staff");
const device = require("./entove-device");

const enabled = () => process.env.ENTOVE_ENABLED === "true";
const PUBLIC_URL = () => (process.env.PORTAL_PUBLIC_URL || "https://admin.dotasaraagrotech.in").replace(/\/+$/, "");
const FARMER_URL = () => (process.env.ENTOVE_FARMER_URL || "https://dotasaraagrotech.in/t").replace(/\/+$/, "");

const SERIAL_RE = /^ENT-\d{6}$/;
// Crockford base32: no I, L, O or U, so a code read aloud or typed from a label
// survives the usual mistakes (normCode folds O→0 and I/L→1 back).
const CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_LEN = 8; // 40 bits; guessing is capped per serial by the login guard
const MAX_STOCK_BATCH = 50; // each code is scrypt-hashed (~40 ms): keep one request short
const SILENT_AFTER_MS = 2 * 86_400_000; // an installed trap quiet this long needs a visit

const newCode = () => [...crypto.randomBytes(CODE_LEN)].map((b) => CODE_ALPHABET[b & 31]).join("");
const normCode = (c) => String(c || "").toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
const guardKey = (serial) => `entove-install:${serial}`;
const nowIso = () => new Date().toISOString();

const WRITER_ROLES = new Set(["superadmin", "admin", "technician"]);
function requireTrapWriter(req, res, next) {
  if (!WRITER_ROLES.has(req.staff.role))
    return res.status(403).json({ error: "forbidden", message: "Technician or admin role required." });
  next();
}
function requireOrgAdmin(req, res, next) {
  if (req.staff.role !== "admin" && req.staff.role !== "superadmin")
    return res.status(403).json({ error: "forbidden", message: "Admin role required." });
  next();
}
function requireHq(req, res, next) {
  if (req.staff.role !== "superadmin")
    return res.status(403).json({ error: "forbidden", message: "Superadmin (HQ) role required." });
  next();
}

const isSuper = (req) => req.staff.role === "superadmin";
/** Superadmin sees everything (or one org via ?org=); everyone else their own org. */
function orgFilterFor(req) {
  if (!isSuper(req)) return (orgId) => orgId === req.staff.orgId;
  const f = req.query.org;
  if (!f) return () => true;
  const org = db.findOrgBySlug(f) || db.findOrgById(f);
  return org ? (orgId) => orgId === org.id : () => true;
}
/** A trap is visible to a caller when it is in their org; stock (no org) only to HQ. */
const canSee = (req, trap) => (trap.orgId ? orgFilterFor(req)(trap.orgId) : isSuper(req));

/** Where a trap is in its life, derived — never stored, so it cannot go stale. */
function stateOf(t, now = Date.now()) {
  if (t.status === "retired") return "retired";
  if (t.status === "stock") return "stock";
  if (!t.lastReportAt) return "awaiting_first_report";
  return now - Date.parse(t.lastReportAt) > SILENT_AFTER_MS ? "silent" : "reporting";
}

function publicTrap(t) {
  const village = t.villageId ? db.findVillage(t.villageId) : null;
  const org = t.orgId ? db.findOrgById(t.orgId) : null;
  return {
    serial: t.serial,
    name: t.name || null,
    state: stateOf(t),
    orgId: t.orgId || null,
    orgName: org ? org.name : null,
    villageId: t.villageId || null,
    villageName: village ? village.name : null,
    crop: t.crop || null,
    location: t.location || null,
    installedAt: t.installedAt || null,
    installedBy: t.installedBy ? (db.findStaffById(t.installedBy) || {}).name || null : null,
    lastReportAt: t.lastReportAt || null,
    // queued: waiting for the trap's next call; sent: handed over, not done yet.
    pendingCommands: (t.commands || []).filter((c) => c.state === "queued" || c.state === "sent").map(({ id, type, at, state }) => ({ id, type, at, state })),
    hasKey: !!t.deviceKey,
    farmerUrl: `${FARMER_URL()}/${t.serial}`,
    // codeHash is never published.
  };
}

/** India's bounding box: a fix outside it is a typo or a spoofed position. */
function parseLocation(raw) {
  if (!raw || typeof raw !== "object") return null;
  const lat = Number(raw.lat), lon = Number(raw.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < 6 || lat > 37.6 || lon < 68 || lon > 97.5) return null;
  const acc = Number(raw.accuracyM);
  return {
    lat: Math.round(lat * 1e6) / 1e6,
    lon: Math.round(lon * 1e6) / 1e6,
    accuracyM: Number.isFinite(acc) && acc >= 0 && acc <= 5000 ? Math.round(acc) : null,
    source: "phone",
    at: nowIso(),
  };
}

const cleanText = (v, max) => String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f<>]/g, "").trim().slice(0, max);
const note = (t, by, what) => [...(t.history || []), { at: nowIso(), by, what }].slice(-100);

function nextSerials(count) {
  const max = db.allTraps().reduce((m, t) => Math.max(m, Number(t.serial.slice(4)) || 0), 0);
  return Array.from({ length: count }, (_, i) => `ENT-${String(max + 1 + i).padStart(6, "0")}`);
}

function registerEntoveRoutes(app) {
  if (!enabled()) return false;

  app.get("/api/v1/entove/status", requireStaff, (req, res) =>
    res.json({ enabled: true, canInstall: WRITER_ROLES.has(req.staff.role), canAddStock: isSuper(req) }));

  app.get("/api/v1/entove/catalog", requireStaff, (_req, res) => res.json(knowledge.catalog()));

  // ---- villages -----------------------------------------------------------
  app.get("/api/v1/entove/villages", requireStaff, (req, res) => {
    const inScope = orgFilterFor(req);
    const traps = db.allTraps();
    res.json(db.allVillages().filter((v) => inScope(v.orgId)).map((v) => ({
      ...v,
      orgName: (db.findOrgById(v.orgId) || {}).name || null,
      traps: traps.filter((t) => t.villageId === v.id && t.status === "installed").length,
    })));
  });

  app.post("/api/v1/entove/villages", requireStaff, requireTrapWriter, (req, res) => {
    const b = req.body || {};
    const name = cleanText(b.name, 80);
    if (name.length < 2) return res.status(400).json({ error: "invalid", message: "Village name is required." });
    let orgId = req.staff.orgId;
    if (isSuper(req) && b.orgId) {
      if (!db.findOrgById(b.orgId)) return res.status(400).json({ error: "bad_org", message: "Unknown organization." });
      orgId = b.orgId;
    }
    const district = cleanText(b.district, 60);
    const state = cleanText(b.state, 40);
    const key = (s) => s.toLowerCase().replace(/\s+/g, " ");
    if (db.allVillages().some((v) => v.orgId === orgId && key(v.name) === key(name) && key(v.district || "") === key(district)))
      return res.status(409).json({ error: "exists", message: "This village is already listed for the organization." });
    const v = db.addVillage({ id: crypto.randomUUID(), orgId, name, district: district || null, state: state || null, createdAt: nowIso(), createdBy: req.staff.id });
    db.logEvent("entove.village.added", `Village ${name} added`, orgId);
    res.status(201).json(v);
  });

  // ---- traps ---------------------------------------------------------------
  app.get("/api/v1/entove/traps", requireStaff, (req, res) => {
    res.json(db.allTraps().filter((t) => canSee(req, t)).map(publicTrap));
  });

  app.get("/api/v1/entove/traps/:serial", requireStaff, (req, res) => {
    const t = db.findTrap(req.params.serial);
    if (!t || !canSee(req, t)) return res.status(404).json({ error: "not_found" });
    res.json({ ...publicTrap(t), ...device.deviceView(t), history: (t.history || []).slice(-30).reverse() });
  });

  // HQ adds traps to stock. The install codes are returned ONCE, for the label
  // printer; only a scrypt hash is kept, like a password.
  app.post("/api/v1/entove/traps/stock", requireStaff, requireHq, (req, res) => {
    const count = Math.floor(Number((req.body || {}).count));
    if (!(count >= 1 && count <= MAX_STOCK_BATCH))
      return res.status(400).json({ error: "invalid", message: `Count must be 1 to ${MAX_STOCK_BATCH}.` });
    const at = nowIso();
    const made = nextSerials(count).map((serial) => ({ serial, code: newCode() }));
    db.addTraps(made.map(({ serial, code }) => ({
      serial, codeHash: hashPassword(code), status: "stock", createdAt: at, createdBy: req.staff.id,
      orgId: null, villageId: null, crop: null, name: null, location: null, commands: [],
      history: [{ at, by: req.staff.id, what: "added to stock" }],
    })));
    db.logEvent("entove.stock.added", `${count} trap(s) added to stock`, req.staff.orgId);
    res.status(201).json(made.map(({ serial, code }) => ({
      serial,
      code,
      installUrl: `${PUBLIC_URL()}/#/traps/install?s=${serial}&c=${code}`,
      farmerUrl: `${FARMER_URL()}/${serial}`,
    })));
  });

  app.post("/api/v1/entove/traps/:serial/install", requireStaff, requireTrapWriter, (req, res) => {
    const serial = String(req.params.serial || "").toUpperCase();
    const b = req.body || {};
    if (!SERIAL_RE.test(serial)) return res.status(400).json({ error: "invalid", message: "Serial looks like ENT-000123." });

    // The code is the proof of standing at the trap. Cap guesses per serial with
    // the same lockout the staff sign-in uses; a wrong serial and a wrong code
    // answer alike, so the endpoint does not reveal which serials exist.
    const gate = guard.status(guardKey(serial));
    if (gate.locked) return res.status(429).json({ error: "locked", message: "Too many wrong codes. Try again later.", retryAfterSec: gate.retryAfterSec });
    const trap = db.findTrap(serial);
    const code = normCode(b.code);
    if (!trap || code.length !== CODE_LEN || !verifyPassword(code, trap.codeHash)) {
      const r = guard.recordFailure(guardKey(serial));
      return res.status(r.locked ? 429 : 400).json({ error: "bad_code", message: "Serial and code do not match. Check the label inside the trap box." });
    }
    guard.reset(guardKey(serial));
    if (trap.status !== "stock")
      return res.status(409).json({ error: "already_installed", message: "This trap is already installed. An admin must uninstall it first." });

    const village = db.findVillage(String(b.villageId || ""));
    if (!village || (!isSuper(req) && village.orgId !== req.staff.orgId))
      return res.status(400).json({ error: "bad_village", message: "Choose a village from the list." });
    const crop = String(b.crop || "");
    if (!knowledge.isCrop(crop)) return res.status(400).json({ error: "bad_crop", message: "Choose a crop from the list." });
    const location = parseLocation(b.location);
    if (b.location && !location) return res.status(400).json({ error: "bad_location", message: "That position is not in India. Try the location button again." });

    const name = cleanText(b.name, 60) || `${village.name} ${serial.slice(-3)}`;
    const updated = db.updateTrap(serial, (t) => ({
      ...t,
      status: "installed",
      orgId: village.orgId,
      villageId: village.id,
      crop,
      name,
      location: location || t.location,
      installedAt: nowIso(),
      installedBy: req.staff.id,
      history: note(t, req.staff.id, `installed at ${village.name} for ${crop}${location ? "" : " (no phone position)"}`),
    }));
    db.logEvent("entove.trap.installed", `${serial} installed at ${village.name}`, village.orgId);
    res.json(publicTrap(updated));
  });

  // The technician may stand somewhere better than at install time, or the
  // phone had no fix then. Until the trap reports its own GNSS position, this
  // is the position the map uses.
  app.put("/api/v1/entove/traps/:serial/location", requireStaff, requireTrapWriter, (req, res) => {
    const t = db.findTrap(req.params.serial);
    if (!t || t.status !== "installed" || !canSee(req, t)) return res.status(404).json({ error: "not_found" });
    const location = parseLocation(req.body);
    if (!location) return res.status(400).json({ error: "bad_location", message: "That position is not in India." });
    const updated = db.updateTrap(t.serial, (x) => ({ ...x, location, history: note(x, req.staff.id, "position updated from phone") }));
    res.json(publicTrap(updated));
  });

  // Queued, not sent: the trap sleeps and calls in on its own schedule. One
  // queued test photo is enough; a second tap returns the one already waiting.
  app.post("/api/v1/entove/traps/:serial/test-photo", requireStaff, requireTrapWriter, (req, res) => {
    const t = db.findTrap(req.params.serial);
    if (!t || t.status !== "installed" || !canSee(req, t)) return res.status(404).json({ error: "not_found" });
    const waiting = (t.commands || []).find((c) => c.type === "test_photo" && c.state === "queued");
    if (waiting) return res.status(202).json({ id: waiting.id, type: waiting.type, at: waiting.at, alreadyQueued: true });
    const cmd = { id: crypto.randomUUID(), type: "test_photo", at: nowIso(), by: req.staff.id, state: "queued" };
    db.updateTrap(t.serial, (x) => ({ ...x, commands: [...(x.commands || []), cmd].slice(-20), history: note(x, req.staff.id, "test photo requested") }));
    res.status(202).json({ id: cmd.id, type: cmd.type, at: cmd.at, alreadyQueued: false });
  });

  // Back to stock (moved, broken, end of season). Same install code: it is
  // printed inside the box and goes with the trap.
  app.post("/api/v1/entove/traps/:serial/uninstall", requireStaff, requireOrgAdmin, (req, res) => {
    const t = db.findTrap(req.params.serial);
    if (!t || t.status !== "installed" || !canSee(req, t)) return res.status(404).json({ error: "not_found" });
    const reason = cleanText((req.body || {}).reason, 120) || "no reason given";
    const updated = db.updateTrap(t.serial, (x) => ({
      ...x, status: "stock", orgId: null, villageId: null, crop: null, name: null, location: null,
      installedAt: null, installedBy: null, lastReportAt: null, firstReportAt: null, health: null, gnss: null, commands: [],
      history: note(x, req.staff.id, `uninstalled: ${reason}`),
    }));
    db.logEvent("entove.trap.uninstalled", `${t.serial} uninstalled: ${reason}`, t.orgId);
    res.json(publicTrap(updated));
  });

  device.registerDeviceRoutes(app, { SERIAL_RE, PUBLIC_URL, note, parseLocation, requireStaff, requireHq, canSee });
  return true;
}

module.exports = { registerEntoveRoutes, stateOf, normCode, parseLocation, _test: { newCode, CODE_ALPHABET } };
