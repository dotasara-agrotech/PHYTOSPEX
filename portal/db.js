// Tiny file-backed JSON store (no native deps). Fine for a starter portal;
// swap for Postgres/SQLite when the fleet grows.
//
// Storage location is configurable so the store can live outside the repo in
// production and so tests can point at a scratch file:
//   DATA_DIR=/var/lib/phytospex   → <DATA_DIR>/store.json + fleet-model.json
//   STORE_FILE=/path/store.json   → explicit store path (fleet model sits beside it)
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const FILE = process.env.STORE_FILE || path.join(DATA_DIR, "store.json");
const FLEET_FILE = path.join(path.dirname(FILE), "fleet-model.json");

// B02/B08 — session tokens are stored hashed, using the same policy as the HR
// and sales portals.
const { hashToken, shouldTouch } = require("../shared/identity/session");

// Grower app sign-ins last this long, then the farmer signs in again. Long on
// purpose: the app is used in the field, offline for days, by people who should
// not be asked for a password every week.
const GROWER_SESSION_MS = Math.max(1, Number(process.env.GROWER_SESSION_DAYS || 90)) * 86_400_000;
/** Who a stored token belongs to, for both the old (string) and new (object) shapes. */
const tokenOwner = (v) => (v && typeof v === "object" ? v.userId : v);

// B04 — staff IDENTITY (email, password, second factor) is no longer kept in
// this file. It lives in the shared store below, so one person has one account
// and ONE authenticator entry across the grower, HR and sales portals. What
// stays here is everything this portal alone owns: growers, scans, orgs, and
// this portal's own SESSIONS — signing in here must not mint an HR session.
//
// `role` and `orgId` are this service's grant, not shared identity: the store
// hoists them onto the record it returns, so `member.role` still reads the
// same way it did when staff lived in this file.
const { createIdentityStore } = require("../shared/identity/store");

const IDENTITY_FILE = process.env.IDENTITY_STORE_FILE
  || path.join(process.env.IDENTITY_DATA_DIR || path.dirname(FILE), "identity.json");

const identity = createIdentityStore({ file: IDENTITY_FILE, service: "portal" });

const nowIso = () => new Date().toISOString();

// `staff` is deliberately absent: staff IDENTITY moved to the shared identity
// store (B04). `staffSessions` stays — sessions are this portal's own.
const EMPTY = { orgs: [], users: [], scans: [], tokens: {}, staffSessions: {}, events: [], firmware: [], settings: {}, outcomes: [], audit: [], dsr: [], entoveTraps: [], entoveVillages: [] };

const AUDIT_CAP = 20000; // durable-ish compliance trail (bounded so the JSON store can't grow forever)

const FIRMWARE_DIR = path.join(path.dirname(FILE), "firmware"); // signed .bin images live beside the store

const EVENT_CAP = 500; // ring-buffer the activity log so the store can't grow unbounded

const slugify = (n) => String(n).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function ensure() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  if (!fs.existsSync(FILE)) fs.writeFileSync(FILE, JSON.stringify(EMPTY, null, 2));
}

function read() {
  ensure();
  // Merge onto EMPTY so stores written by older versions gain new keys.
  const d = { ...EMPTY, ...JSON.parse(fs.readFileSync(FILE, "utf8")) };
  // B08 migration: `staffTokens` mapped a PLAINTEXT bearer token to a staff id.
  // Every token it held must be treated as compromised, so it is dropped rather
  // than converted — everyone signs in again once, which is the cheap half of
  // that trade. Deleting it here means it disappears on the next write.
  if (d.staffTokens) delete d.staffTokens;
  return d;
}

function write(data) {
  ensure();
  fs.writeFileSync(FILE, JSON.stringify(data, null, 2));
}

module.exports = {
  storePath: () => FILE,
  // --- firmware (signed OTA images) ---
  firmwareDir: () => FIRMWARE_DIR,
  listFirmware() {
    return read().firmware;
  },
  addFirmware(manifest) {
    const d = read();
    // Replace any existing manifest for the same version+hwRev, then append.
    d.firmware = d.firmware.filter((f) => !(f.version === manifest.version && f.hwRev === manifest.hwRev));
    d.firmware.push(manifest);
    write(d);
    return manifest;
  },
  // --- users (growers) ---
  findUserByEmail(email) {
    return read().users.find((u) => u.email.toLowerCase() === String(email).toLowerCase());
  },
  // Phone numbers are stored E.164 (+91...), which Firebase already normalises
  // to, so an exact match is a correct match. Comparing loosely here — stripping
  // spaces, ignoring the country code — would let two growers collide on one
  // number, and a number is what password reset trusts.
  findUserByPhone(phone) {
    const p = String(phone || "").trim();
    if (!p) return undefined;
    return read().users.find((u) => u.phone === p);
  },
  findUserById(id) {
    return read().users.find((u) => u.id === id);
  },
  addUser(user) {
    const d = read();
    d.users.push(user);
    write(d);
    return user;
  },
  updateUser(id, patch) {
    const d = read();
    const u = d.users.find((x) => x.id === id);
    if (!u) return null;
    Object.assign(u, patch);
    write(d);
    return u;
  },
  // DPDP erasure: remove the account + its tokens. Scans are handled separately
  // (detached/anonymised) so aggregate fleet baselines survive without PII.
  removeUser(id) {
    const d = read();
    const before = d.users.length;
    d.users = d.users.filter((u) => u.id !== id);
    Object.keys(d.tokens).forEach((t) => { if (tokenOwner(d.tokens[t]) === id) delete d.tokens[t]; });
    write(d);
    return before !== d.users.length;
  },
  // --- grower tokens ---
  //
  // Stored under the token's SHA-256, never the token itself, so a copy of the
  // store holds no usable sign-ins (staff sessions have worked this way since
  // B08; grower tokens were missed). Each one carries its creation time and
  // stops working after GROWER_SESSION_DAYS.
  //
  // Tokens issued before this change sit under their raw value. They are moved
  // under their hash the first time they are used, and given a fresh clock, so
  // nobody already signed in on the app is thrown out by the upgrade.
  setToken(token, userId) {
    const d = read();
    d.tokens[hashToken(token)] = { userId, createdAt: new Date().toISOString() };
    write(d);
  },
  userIdForToken(token) {
    if (!token) return null;
    const d = read();
    const key = hashToken(token);
    let rec = d.tokens[key];
    if (!rec && typeof d.tokens[token] === "string") {
      rec = { userId: d.tokens[token], createdAt: new Date().toISOString() };
      delete d.tokens[token];
      d.tokens[key] = rec;
      write(d);
    }
    if (!rec || typeof rec !== "object") return null;
    if (Date.now() - Date.parse(rec.createdAt) > GROWER_SESSION_MS) {
      delete d.tokens[key];
      write(d);
      return null;
    }
    return rec.userId;
  },
  clearToken(token) {
    const d = read();
    delete d.tokens[hashToken(token)];
    delete d.tokens[token];
    write(d);
  },
  /**
   * Drop every session a user holds. Used after a password reset, where leaving
   * the old sessions alive would make the reset theatre: a password is reset
   * because it is believed compromised, and whoever had it is still signed in.
   * Returns how many went, so the event log can say.
   */
  clearTokensForUser(userId) {
    const d = read();
    let n = 0;
    Object.keys(d.tokens).forEach((t) => { if (tokenOwner(d.tokens[t]) === userId) { delete d.tokens[t]; n++; } });
    if (n) write(d);
    return n;
  },
  // --- staff (portal operators) — B04, backed by the SHARED identity store ---
  // The function names and shapes are unchanged on purpose: staff.js and the
  // smoke tests call these exactly as before. Only the storage moved.
  identityPath: () => identity.path(),
  /** B07 — cross-portal reads for the shared bootstrap; routes authorise. */
  identityStore: identity,
  /** Does this account exist in ANOTHER portal? Used before creating one. */
  findAnyStaffByEmail: (email) => identity.findAnyByEmail(email),

  findStaffByEmail(email) {
    return identity.byEmail(email) || undefined;
  },
  findStaffById(id) {
    return identity.byId(id) || undefined;
  },
  addStaff(member) {
    // `role`/`orgId` land in this portal's grant; the rest is shared identity.
    // If the person already has an HR or sales account, this GRANTS them access
    // rather than creating a second identity — and their existing password and
    // authenticator keep working, which is the whole point of the shared store.
    const { account } = identity.create(member);
    return account;
  },
  updateStaff(id, patch) {
    return identity.update(id, patch);
  },
  removeStaff(id) {
    // Drops this portal's grant (and the account itself if no other portal
    // grants it). Sessions are this portal's own, so they are revoked here.
    if (!identity.remove(id)) return false;
    const d = read();
    Object.keys(d.staffSessions).forEach((t) => { if (d.staffSessions[t].staffId === id) delete d.staffSessions[t]; });
    write(d);
    return true;
  },
  allStaff() {
    return identity.all();
  },
  // --- staff sessions (B02/B08) ---
  // Was a flat `token -> staffId` map holding LIVE BEARER TOKENS IN PLAIN TEXT
  // in a JSON file on disk. Now keyed by SHA-256 of the token, with the state a
  // session needs: mfaOk (a password-only session must reach nothing),
  // createdAt/lastSeenAt for the absolute and idle timeouts, and device
  // metadata so a person recognises their own sessions.
  createStaffSession(token, staffId, mfaOk = false, meta = {}) {
    const d = read();
    const at = nowIso();
    d.staffSessions[hashToken(token)] = {
      staffId, mfaOk, createdAt: at, lastSeenAt: at,
      mfaAt: mfaOk ? at : null,
      ip: meta.ip || null,
      userAgent: meta.userAgent || null,
    };
    write(d);
  },
  getStaffSession(token) {
    return read().staffSessions[hashToken(token)] || null;
  },
  markStaffSessionMfa(token) {
    const d = read();
    const k = hashToken(token);
    if (!d.staffSessions[k]) return null;
    const at = nowIso();
    d.staffSessions[k].mfaOk = true;
    d.staffSessions[k].mfaAt = at;
    d.staffSessions[k].lastSeenAt = at;
    write(d);
    return d.staffSessions[k];
  },
  touchStaffSession(token, session) {
    if (!shouldTouch({ lastSeenAt: session.lastSeenAt })) return;
    const d = read();
    const k = hashToken(token);
    if (!d.staffSessions[k]) return;
    d.staffSessions[k].lastSeenAt = nowIso();
    write(d);
  },
  clearStaffToken(token) {
    const d = read();
    delete d.staffSessions[hashToken(token)];
    write(d);
  },
  clearStaffSessionsFor(staffId) {
    const d = read();
    let n = 0;
    for (const t of Object.keys(d.staffSessions))
      if (d.staffSessions[t].staffId === staffId) { delete d.staffSessions[t]; n++; }
    if (n) write(d);
    return n;
  },
  clearOtherStaffSessions(staffId, keepToken) {
    const d = read();
    const keep = hashToken(keepToken);
    let n = 0;
    for (const t of Object.keys(d.staffSessions))
      if (d.staffSessions[t].staffId === staffId && t !== keep) { delete d.staffSessions[t]; n++; }
    if (n) write(d);
    return n;
  },
  listStaffSessions(staffId) {
    const d = read();
    return Object.entries(d.staffSessions)
      .filter(([, s]) => s.staffId === staffId)
      .map(([id, s]) => ({ id, ...s }))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  },
  revokeStaffSessionById(staffId, id) {
    const d = read();
    const s = d.staffSessions[id];
    if (!s || s.staffId !== staffId) return false;
    delete d.staffSessions[id];
    write(d);
    return true;
  },
  // --- scans ---
  addScan(scan) {
    const d = read();
    d.scans.unshift(scan);
    write(d);
    return scan;
  },
  /**
   * Look up a scan by the id the *app* gave it, for idempotent ingest (F21).
   * The app retries uploads over flaky rural networks — a farmer's backlog
   * draining as they ride back into signal must not turn one scan into six.
   * Scoped by owner so two accounts cannot collide or read each other's rows.
   */
  findScanByClientId(clientScanId, userId) {
    if (!clientScanId) return null;
    return read().scans.find(
      (s) => s.clientScanId === clientScanId && (s.userId || null) === (userId || null),
    ) || null;
  },
  allScans() {
    return read().scans;
  },
  scansForUser(userId) {
    return read().scans.filter((s) => s.userId === userId);
  },
  getScan(id) {
    return read().scans.find((s) => s.id === id);
  },
  /**
   * G10 — record a staff review decision on a scan.
   *
   * `review` is absent on every scan captured before this existed, and absent
   * means "not yet looked at". That is deliberate: back-filling them to
   * `accepted` would claim a human had checked thousands of readings nobody has
   * ever seen, and the whole point of the state is to be honest about which
   * data has been vouched for.
   */
  reviewScan(id, review) {
    const d = read();
    const s = d.scans.find((x) => x.id === id);
    if (!s) return null;
    s.review = { ...(s.review || {}), ...review };
    write(d);
    return s;
  },
  // Detach a grower's scans from their identity (erasure keeps the soil data for
  // aggregate baselines but drops the personal link + geolocation).
  anonymizeUserScans(userId) {
    const d = read();
    let n = 0;
    d.scans.forEach((s) => { if (s.userId === userId) { s.userId = null; s.lat = null; s.lon = null; n++; } });
    if (n) write(d);
    return n;
  },
  // Retention purge: drop scans captured before cutoffMs (optionally one org). Returns count.
  deleteScansOlderThan(cutoffMs, orgId = null) {
    const d = read();
    const before = d.scans.length;
    d.scans = d.scans.filter((s) => {
      const old = (s.capturedAt || 0) < cutoffMs;
      const inScope = !orgId || s.orgId === orgId;
      return !(old && inScope);
    });
    const removed = before - d.scans.length;
    if (removed) write(d);
    return removed;
  },
  allUsers() {
    return read().users;
  },
  // --- outcomes (yield / feedback per plot — Phase D outcome loop) ---
  addOutcome(o) {
    const d = read();
    d.outcomes.unshift(o);
    write(d);
    return o;
  },
  allOutcomes() {
    return read().outcomes;
  },
  getOutcome(id) {
    return read().outcomes.find((o) => o.id === id);
  },
  outcomesForUser(userId) {
    return read().outcomes.filter((o) => o.userId === userId);
  },
  // DPDP erasure: keep the outcome for aggregate learning but drop the personal link.
  anonymizeUserOutcomes(userId) {
    const d = read();
    let n = 0;
    d.outcomes.forEach((o) => { if (o.userId === userId) { o.userId = null; n++; } });
    if (n) write(d);
    return n;
  },
  // --- ENTOVE traps + villages (technician install, docs/ENTOVE_TECHNICIAN_PORTAL.md) ---
  // A pilot fleet is tens of traps, so the registry lives here for now. Nightly
  // counts and telemetry history do NOT: they go to Postgres with D01. Until
  // then a trap record keeps its latest health and its last 60 photo records;
  // the photo bytes are files under storeDir()/entove-photos.
  storeDir() {
    return path.dirname(FILE);
  },
  allTraps() {
    return read().entoveTraps;
  },
  findTrap(serial) {
    return read().entoveTraps.find((t) => t.serial === serial) || null;
  },
  addTraps(list) {
    const d = read();
    const have = new Set(d.entoveTraps.map((t) => t.serial));
    const added = list.filter((t) => !have.has(t.serial));
    d.entoveTraps.push(...added);
    write(d);
    return added;
  },
  /** Read-modify-write one trap in a single store write; `fn` returns the new record. */
  updateTrap(serial, fn) {
    const d = read();
    const i = d.entoveTraps.findIndex((t) => t.serial === serial);
    if (i < 0) return null;
    d.entoveTraps[i] = fn(d.entoveTraps[i]);
    write(d);
    return d.entoveTraps[i];
  },
  allVillages() {
    return read().entoveVillages;
  },
  findVillage(id) {
    return read().entoveVillages.find((v) => v.id === id) || null;
  },
  addVillage(v) {
    const d = read();
    d.entoveVillages.push(v);
    write(d);
    return v;
  },
  // --- observability: append-only activity/event log (capped) ---
  addEvent(evt) {
    const d = read();
    d.events.unshift(evt);
    if (d.events.length > EVENT_CAP) d.events.length = EVENT_CAP;
    write(d);
    return evt;
  },
  allEvents() {
    return read().events;
  },
  logEvent(type, message, orgId = null, extra = {}) {
    return module.exports.addEvent({ id: crypto.randomUUID(), at: new Date().toISOString(), type, message, orgId, ...extra });
  },
  // --- generic settings (small key-value: price book, feature flags, …) ---
  getSetting(key, fallback = null) {
    const v = read().settings[key];
    return v === undefined ? fallback : v;
  },
  setSetting(key, value) {
    const d = read();
    d.settings[key] = value;
    write(d);
    return value;
  },
  // --- organizations (tenants) ---
  allOrgs() {
    return read().orgs;
  },
  findOrgById(id) {
    return read().orgs.find((o) => o.id === id) || null;
  },
  findOrgBySlug(slug) {
    const s = String(slug || "").toLowerCase();
    return read().orgs.find((o) => o.slug === s) || null;
  },
  addOrg(org) {
    const d = read();
    d.orgs.push(org);
    write(d);
    return org;
  },
  hqOrg() {
    return read().orgs.find((o) => o.kind === "hq") || null;
  },
  defaultOrg() {
    return read().orgs.find((o) => o.slug === "default") || null;
  },
  // Ensure the tenant model exists and backfill any org-less legacy records.
  // Idempotent — safe to call on every boot. Returns { hq, def }.
  ensureTenancy() {
    const d = read();
    let changed = false;
    let hq = d.orgs.find((o) => o.kind === "hq");
    if (!hq) {
      hq = { id: crypto.randomUUID(), name: process.env.ORG_HQ_NAME || "Dotasara Agrotech", slug: "hq", kind: "hq", createdAt: new Date().toISOString() };
      d.orgs.push(hq); changed = true;
    }
    let def = d.orgs.find((o) => o.slug === "default");
    if (!def) {
      def = { id: crypto.randomUUID(), name: "Unassigned", slug: "default", kind: "tenant", createdAt: new Date().toISOString() };
      d.orgs.push(def); changed = true;
    }
    // Backfill: growers → default, scans → their grower's org (else default).
    d.users.forEach((u) => { if (!u.orgId) { u.orgId = def.id; changed = true; } });
    const userOrg = Object.fromEntries(d.users.map((u) => [u.id, u.orgId]));
    d.scans.forEach((s) => { if (!s.orgId) { s.orgId = (s.userId && userOrg[s.userId]) || def.id; changed = true; } });
    if (changed) write(d);
    // Staff → HQ. Their orgId is this portal's GRANT in the shared identity
    // store (B04), not a field in this file, so the backfill goes through the
    // store — which also means it only ever touches accounts granted access
    // here, never an HR-only or sales-only colleague.
    for (const s of identity.all()) if (!s.orgId) identity.update(s.id, { orgId: hq.id });
    return { hq, def };
  },
  slugify,
  // --- fleet-learning model (separate file; rebuilt from scans) ---
  fleetModelPath: () => FLEET_FILE,
  readFleetModel() {
    try {
      return JSON.parse(fs.readFileSync(FLEET_FILE, "utf8"));
    } catch {
      return null;
    }
  },
  writeFleetModel(model) {
    fs.mkdirSync(path.dirname(FLEET_FILE), { recursive: true });
    fs.writeFileSync(FLEET_FILE, JSON.stringify(model, null, 2));
    return model;
  },
};
