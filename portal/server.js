// PHYTOSPEX grower portal.
//   npm install && npm start          → http://localhost:4000
//   TLS_KEY=… TLS_CERT=… npm start     → https (see README "Run over HTTPS")
// Receives soil scans from the app (matching docs/API_CONTRACT.md Part E),
// handles farmer accounts, serves a staff-protected admin panel, and learns
// regional soil baselines from the fleet (fleet.js).

const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const db = require("./db");
const { hashPassword, verifyPassword, newToken } = require("./auth");
const staff = require("./staff");
const firebaseAuth = require("./firebase-auth");
const fleet = require("./fleet");
const firmware = require("./firmware");
const advisory = require("./advisory");
const economics = require("./economics");
const outcomes = require("./outcomes");
const pests = require("./pests");
const loginGuard = require("./ratelimit");
const { staticMiddleware: staticAssets } = require("../shared/http/static");

const app = express();
app.disable("x-powered-by"); // don't advertise the framework (HR does the same)
const PORT = Number(process.env.PORT || 4000);
const useTls = !!(process.env.TLS_KEY && process.env.TLS_CERT);
const startedAt = Date.now();

// --- privacy / DPDP config ---
const POLICY_VERSION = process.env.PRIVACY_POLICY_VERSION || "1.0";
const RETENTION_DAYS = Number(process.env.RETENTION_DAYS || 0); // 0 = keep indefinitely
const publicConsent = (u) => (u.consent ? { given: !!u.consent.given, at: u.consent.at || null, policyVersion: u.consent.policyVersion || null } : { given: false, at: null, policyVersion: null });

// Behind a TLS-terminating proxy? honour X-Forwarded-* so req.secure is correct.
if (process.env.TRUST_PROXY) app.set("trust proxy", process.env.TRUST_PROXY === "true" ? true : process.env.TRUST_PROXY);

app.use(express.json({ limit: "6mb" }));

// Baseline security headers (no external deps).
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  // Same policy HR and sales send. Every script and stylesheet this portal
  // serves comes from its own origin (no inline <script>, no event-handler
  // attributes, no eval), and Firebase token checks happen server-side, so
  // nothing here needs a third-party origin. The browser APIs below are unused.
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; " +
      "form-action 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
  );
  res.setHeader("Permissions-Policy", "geolocation=(), camera=(), microphone=()");
  if (useTls || req.secure) res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  // API responses carry scan results and grower contact details. HR and sales
  // have said `no-store, private` on theirs since B02; this portal said nothing
  // at all, which leaves the browser and any intermediary free to keep a copy
  // and to hand it back after the session it belongs to has ended. Measured on
  // a running instance: /api/v1/scans, /api/v1/growers and /api/v1/staff/me all
  // answered 200 with no Cache-Control header.
  //
  // Scoped to /api/ deliberately: the shell assets below MUST stay cacheable —
  // sending them no-store is the exact regression shared/http/test/run.js was
  // written to catch, after the sales portal re-downloaded 99 kB per navigation.
  if (req.path.startsWith("/api/")) res.setHeader("Cache-Control", "no-store, private");
  next();
});

// A hash no password matches; see the grower login route.
const GROWER_DUMMY_HASH = hashPassword(crypto.randomBytes(16).toString("hex"));

// --- auth helpers ---
function bearer(req) {
  const h = req.get("authorization") || "";
  return h.startsWith("Bearer ") ? h.slice(7) : null;
}
function optionalAuth(req, _res, next) {
  const t = bearer(req);
  req.userId = t ? db.userIdForToken(t) : null;
  next();
}
function requireAuth(req, res, next) {
  const t = bearer(req);
  const uid = t ? db.userIdForToken(t) : null;
  if (!uid) return res.status(401).json({ error: "unauthorized" });
  req.userId = uid;
  next();
}
// Grower OR staff token (for fleet reference data the app consumes).
function anyAuth(req, res, next) {
  const t = bearer(req);
  const uid = t && db.userIdForToken(t);
  if (uid) { req.userId = uid; return next(); }
  // A staff session only counts once its second factor is cleared (B02) — a
  // password-only session must not reach fleet data through the side door.
  const s = t && db.getStaffSession(t);
  if (s && s.mfaOk) { req.staff = db.findStaffById(s.staffId); return next(); }
  return res.status(401).json({ error: "unauthorized", message: "Sign-in required." });
}
const requireStaff = staff.requireStaff;
const requireAdmin = staff.requireAdmin;
// phoneVerified is published because the app has to know whether password reset
// is available to this account: reset is gated on a proven phone, and an account
// created before phones existed has none.
const publicUser = (u) => ({
  id: u.id, name: u.name, email: u.email,
  phone: u.phone || null, phoneVerified: !!u.phoneVerified,
});

// Scope a list to the signed-in staff's org. Superadmin (HQ) sees everything, or
// a single org via ?org=<slug|id>; org admin/staff see only their own org.
function scopedList(req, list, orgOf) {
  if (req.staff && req.staff.role === "superadmin") {
    const f = req.query.org;
    if (!f) return list;
    const org = db.findOrgBySlug(f) || db.findOrgById(f);
    return org ? list.filter((x) => orgOf(x) === org.id) : list;
  }
  return list.filter((x) => orgOf(x) === (req.staff && req.staff.orgId));
}
const visibleScans = (req) => scopedList(req, db.allScans(), (s) => s.orgId);
const visibleUsers = (req) => scopedList(req, db.allUsers(), (u) => u.orgId);
const visibleEvents = (req) => scopedList(req, db.allEvents(), (e) => e.orgId);

/**
 * G16 — `capturedAt` is polymorphic, and every arithmetic use of it was wrong
 * for one of its two forms.
 *
 * Ingest stores `p.capturedAt || r.createdAtMs || Date.now()` exactly as given.
 * The Android app sends `createdAtMs`, a Long. API_CONTRACT.md documents
 * `"capturedAt": "2026-07-23T18:30:00Z"`, a string. Both are accepted and both
 * are stored raw, so the field is a number for app traffic and a string for
 * anybody who followed the documentation.
 *
 * What that broke, measured on a store of nine scans with ISO timestamps:
 *   • Math.max(0, "2026-07-17T…") is NaN, so `lastSeen` was NaN, `statusOf`
 *     fell through both branches to "stale" and humanAgo printed "—". The ops
 *     fleet summary read active 0 / idle 0 / stale 9 with every device having
 *     scanned that week — the exact signal this phase surfaces as "offline".
 *   • `now - capturedAt < dayMs` is NaN < n, which is false, so last24hScans
 *     and last7dScans both counted zero.
 *   • G11's own date-range filter used Date.parse(), which is NaN for the
 *     NUMERIC form — so on real app traffic it excluded every scan.
 *
 * Coerced on read rather than normalised at ingest, deliberately: read fixes the
 * rows already stored in both forms, and ingest is where F21's idempotency work
 * lives.
 */
function ms(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  const t = Date.parse(v);
  return Number.isNaN(t) ? 0 : t;
}
const visibleOutcomes = (req) => scopedList(req, db.allOutcomes(), (o) => o.orgId);

const orgName = (id) => { const o = id && db.findOrgById(id); return o ? o.name : null; };
function humanAgo(ms) {
  if (ms == null || !isFinite(ms)) return "—";
  const s = Math.floor(ms / 1000);
  if (s < 60) return "just now";
  const m = Math.floor(s / 60); if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60); if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

// --- health check (unauthenticated, for load balancers) ---
app.get("/healthz", (_req, res) => res.json({ ok: true, tls: useTls }));

// --- tenancy + staff auth + team management ---
db.ensureTenancy();
staff.seedStaff();
staff.registerStaffRoutes(app);

// --- grower auth API ---
/**
 * Register a grower: name, email, phone, password.
 *
 * The email is NOT verified and is not meant to be. A farmer signing up at the
 * edge of a field may not have mail on the phone in their hand, and blocking the
 * account on a link they cannot click would lose the sign-up for nothing — it is
 * a contact address, not a credential.
 *
 * The PHONE is verified, because it is the one that has to be. It identifies the
 * account, it is what support asks for, and it is the only thing password reset
 * trusts. Proof arrives as a Firebase ID token: the app completes Phone Auth,
 * Google sends the SMS and signs the result, and firebase-auth.js decides
 * whether to believe it. Nothing here takes the app's word for a phone number.
 */
app.post("/api/v1/auth/register", async (req, res) => {
  const { name, email, password, orgCode, consent, firebaseIdToken } = req.body || {};
  if (!email || !password || password.length < 6)
    return res.status(400).json({ error: "invalid", message: "Email and a 6+ char password are required." });

  // Verified phone, or no account. Degrading to "sign up without a phone" when
  // Firebase is unconfigured would mean the gate silently disappears the moment
  // a deployment forgets an environment variable — so an unconfigured server
  // refuses to register rather than registering more weakly.
  if (!firebaseAuth.isConfigured())
    return res.status(503).json({ error: "phone_unavailable", message: "Phone verification is not configured on this server." });

  let phone;
  try {
    ({ phoneNumber: phone } = await firebaseAuth.verifyIdToken(firebaseIdToken));
  } catch {
    // Deliberately not echoing the verifier's reason. It distinguishes expired
    // from forged from wrong-project, which helps an attacker shape the next
    // attempt and tells an honest user nothing they can act on.
    return res.status(401).json({ error: "phone_unverified", message: "That phone number could not be verified. Request a new code and try again." });
  }

  // Checked only AFTER the phone is proven. Asked first, this route told anyone
  // on the internet whether an email had an account, with no proof of anything.
  if (db.findUserByEmail(email))
    return res.status(409).json({ error: "exists", message: "An account with this email already exists." });

  const existingPhone = db.findUserByPhone(phone);
  if (existingPhone)
    return res.status(409).json({ error: "phone_exists", message: "An account already uses this phone number." });
  // Join an org via its code (slug); otherwise land in the default org.
  const org = (orgCode && db.findOrgBySlug(orgCode)) || db.defaultOrg();
  const user = db.addUser({
    id: crypto.randomUUID(),
    name: (name || String(email).split("@")[0]).trim(),
    email: String(email).trim(),
    orgId: org ? org.id : null,
    phone,
    phoneVerified: true,
    passwordHash: hashPassword(password),
    createdAt: new Date().toISOString(),
    // DPDP: record consent given at signup (the app shows the notice + version).
    consent: { given: consent !== false, at: new Date().toISOString(), policyVersion: POLICY_VERSION },
  });
  const token = newToken();
  db.setToken(token, user.id);
  db.logEvent("grower.registered", `${user.name} registered${org ? " in " + org.name : ""}`, org ? org.id : null);
  res.status(201).json({ token, user: publicUser(user) });
});

/**
 * Sign in with EITHER the email or the mobile number, and a password.
 *
 * Both identify the same account and a farmer should not have to remember which
 * one they typed into a form months ago. The password is still the credential —
 * a number alone signs nobody in; OTP is reserved for the two cases where there
 * is no password to use yet: creating the account, and replacing a forgotten
 * one.
 *
 * The field is still called `email` on the wire so older builds keep working;
 * `identifier` is accepted as the honest name for new ones.
 */
app.post("/api/v1/auth/login", (req, res) => {
  const body = req.body || {};
  const identifier = body.identifier ?? body.email;
  const password = body.password;
  // Brute-force gate keyed on the NORMALISED identifier, so "9876543210" and
  // "+91 98765 43210" share one lockout counter rather than handing an attacker
  // a fresh allowance per spelling of the same account.
  const gateKey = String(identifier || "").includes("@")
    ? String(identifier).trim().toLowerCase()
    : (toE164(identifier) || String(identifier || "").trim().toLowerCase());
  const email = gateKey;
  const gate = loginGuard.status(gateKey);
  if (gate.locked) {
    res.setHeader("Retry-After", String(gate.retryAfterSec));
    const mins = Math.max(1, Math.ceil(gate.retryAfterSec / 60));
    return res.status(429).json({ error: "too_many_attempts", message: `Too many failed sign-in attempts. Try again in ${mins} minute${mins === 1 ? "" : "s"}.`, retryAfterSec: gate.retryAfterSec });
  }
  const user = findByIdentifier(identifier);
  // Always run the password hash, even for an unknown account, so a wrong
  // email or number takes as long as a wrong password and reveals nothing.
  const passwordOk = verifyPassword(String(password || ""), user ? user.passwordHash : GROWER_DUMMY_HASH);
  if (!user || !passwordOk) {
    const after = loginGuard.recordFailure(email);
    if (after.locked) {
      res.setHeader("Retry-After", String(after.retryAfterSec));
      const mins = Math.max(1, Math.ceil(after.retryAfterSec / 60));
      return res.status(429).json({ error: "too_many_attempts", message: `Too many failed sign-in attempts. Try again in ${mins} minute${mins === 1 ? "" : "s"}.`, retryAfterSec: after.retryAfterSec });
    }
    const tail = after.remaining <= 2 ? ` ${after.remaining} attempt${after.remaining === 1 ? "" : "s"} left before a temporary lock.` : "";
    return res.status(401).json({ error: "bad_credentials", message: `Wrong email, mobile number or password.${tail}` });
  }
  loginGuard.reset(email);
  const token = newToken();
  db.setToken(token, user.id);
  res.json({ token, user: publicUser(user) });
});

/**
 * Forgot password: prove the phone, set a new one.
 *
 * No "reset link", no emailed token, no secret question. The grower completes
 * Phone Auth again and the resulting Firebase ID token IS the proof — the same
 * check registration used, so there is one way to prove a phone in this service
 * rather than two that can drift apart.
 *
 * WHAT THIS DELIBERATELY DOES NOT DO: tell an anonymous caller whether a phone
 * number has an account. Both outcomes answer ok, because the alternative turns
 * this endpoint into a way to ask "is this farmer a customer?" of any number in
 * the state. The caller already had to hold the SIM to get this far, so the
 * silence costs a real user nothing — they will find out at sign-in.
 *
 * Every other session is dropped. A password is usually reset because the old
 * one is believed compromised, and leaving the attacker's existing session alive
 * would make the reset theatre.
 */
app.post("/api/v1/auth/password/reset", async (req, res) => {
  const { firebaseIdToken, newPassword } = req.body || {};
  if (!newPassword || newPassword.length < 6)
    return res.status(400).json({ error: "invalid", message: "A 6+ character password is required." });
  if (!firebaseAuth.isConfigured())
    return res.status(503).json({ error: "phone_unavailable", message: "Phone verification is not configured on this server." });

  let phone;
  try {
    ({ phoneNumber: phone } = await firebaseAuth.verifyIdToken(firebaseIdToken));
  } catch {
    return res.status(401).json({ error: "phone_unverified", message: "That phone number could not be verified. Request a new code and try again." });
  }

  const user = db.findUserByPhone(phone);
  if (user) {
    db.updateUser(user.id, { passwordHash: hashPassword(newPassword) });
    db.clearTokensForUser(user.id);
    db.logEvent("grower.password_reset", `${user.name} reset their password by phone`, user.orgId);
  }
  res.json({ ok: true });
});

// Sign out of this device. The app forgets its token, but until now the server
// kept it valid forever, so a copied token outlived every sign-out.
app.post("/api/v1/auth/logout", requireAuth, (req, res) => {
  db.clearToken(bearer(req));
  res.json({ ok: true });
});

app.get("/api/v1/auth/me", requireAuth, (req, res) => {
  const u = db.findUserById(req.userId);
  u ? res.json({ user: publicUser(u), consent: publicConsent(u) }) : res.status(404).json({ error: "not_found" });
});

// --- privacy / DPDP ---
// Public notice so the app can show the policy + record its version with consent.
app.get("/api/v1/privacy", (_req, res) => {
  res.json({
    policyVersion: POLICY_VERSION,
    retentionDays: RETENTION_DAYS, // 0 = retained until the grower erases it
    controller: process.env.ORG_HQ_NAME || "Dotasara Agrotech",
    summary: "Your soil scans and account details are processed to give you soil advice. " +
      "You can export or delete your data any time. Aggregate, anonymised soil data may be " +
      "used to improve regional recommendations.",
  });
});

// Right to access / portability — the grower's full record.
app.get("/api/v1/me/export", requireAuth, (req, res) => {
  const u = db.findUserById(req.userId);
  if (!u) return res.status(404).json({ error: "not_found" });
  const scans = db.allScans().filter((s) => s.userId === u.id);
  res.setHeader("Content-Disposition", 'attachment; filename="phytospex_my_data.json"');
  res.json({
    exportedAt: new Date().toISOString(),
    account: { id: u.id, name: u.name, email: u.email, createdAt: u.createdAt, org: orgName(u.orgId) },
    consent: publicConsent(u),
    scans,
  });
});

// Withdraw / re-grant consent.
app.post("/api/v1/me/consent", requireAuth, (req, res) => {
  const given = !!(req.body || {}).given;
  const u = db.updateUser(req.userId, { consent: { given, at: new Date().toISOString(), policyVersion: POLICY_VERSION } });
  if (!u) return res.status(404).json({ error: "not_found" });
  db.logEvent(given ? "consent.granted" : "consent.withdrawn", `${u.name} ${given ? "granted" : "withdrew"} data consent`, u.orgId);
  res.json({ consent: publicConsent(u) });
});

// Right to erasure — delete the account; anonymise scans so aggregate baselines survive.
app.delete("/api/v1/me", requireAuth, (req, res) => {
  const u = db.findUserById(req.userId);
  if (!u) return res.status(404).json({ error: "not_found" });
  const anonymized = db.anonymizeUserScans(u.id);
  const outcomesAnon = db.anonymizeUserOutcomes(u.id);
  db.removeUser(u.id);
  db.logEvent("account.erased", `A grower account was erased (${anonymized} scans, ${outcomesAnon} outcomes anonymised)`, u.orgId);
  fleet.requestTrain("erasure");
  res.json({ ok: true, scansAnonymized: anonymized });
});

// ── Security phase 4 (#11): a scan is stored in the shape the app sends ──────
//
// This route takes scans without a sign-in (a grower token is optional), and
// every field used to be stored exactly as received: a score could be a string
// of markup, a parameter key could be anything, latitude could be text. Those
// values are later rendered on the staff screens, so a crafted POST from
// anywhere was a way to put HTML in front of staff. The page escapes them too
// now; this is the other half — values are coerced to the types the Android
// app sends (SoilResult.kt) and strings are capped. Nothing is refused for
// being odd: a real scan from an older app version must still sync.
const SCAN_TEXT_RE = /[\u0000-\u0008\u000b-\u001f\u007f<>]/g;
const scanText = (v, max) => (typeof v === "string" ? v.replace(SCAN_TEXT_RE, "").trim().slice(0, max) : "");
const finiteOr = (v, fallback) => { const n = Number(v); return v !== null && v !== "" && Number.isFinite(n) ? n : fallback; };
const WORD_RE = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;

function cleanScanFields(p, r) {
  const lat = finiteOr(r.lat, null), lon = finiteOr(r.lon, null);
  const located = lat != null && lon != null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  const captured = p.capturedAt ?? r.createdAtMs;
  const serial = scanText(String(p.deviceSerial || r.deviceSerial || ""), 64);
  const spectrum = r.spectrum && Array.isArray(r.spectrum.channels)
    ? {
      channels: r.spectrum.channels.slice(0, 16).filter((c) => c && typeof c === "object").map((c) => ({
        nm: Math.round(finiteOr(c.nm, 0)), reflectance: finiteOr(c.reflectance, 0), raw: finiteOr(c.raw, 0),
      })),
      temperatureC: finiteOr(r.spectrum.temperatureC, null),
      calibrationApplied: r.spectrum.calibrationApplied !== false,
    }
    : null;
  return {
    capturedAt: typeof captured === "number" && Number.isFinite(captured) ? captured
      : (typeof captured === "string" && !Number.isNaN(Date.parse(captured)) ? captured.slice(0, 40) : Date.now()),
    deviceSerial: /^[A-Za-z0-9._:-]+$/.test(serial) ? serial : null,
    crop: scanText(String(p.crop || r.crop || ""), 40) || "None",
    score: Math.max(0, Math.min(100, finiteOr(p.score ?? r.score, 0))),
    headline: scanText(r.headline, 300),
    plot: scanText(r.plot, 120) || null,
    lat: located ? lat : null,
    lon: located ? lon : null,
    parameters: (Array.isArray(r.parameters) ? r.parameters : []).slice(0, 24)
      .filter((x) => x && WORD_RE.test(String(x.key)) && Number.isFinite(Number(x.value)))
      .map((x) => ({
        key: String(x.key), value: Number(x.value), unit: scanText(x.unit, 16),
        level: WORD_RE.test(String(x.level)) ? String(x.level) : "Unknown",
        note: scanText(x.note, 300), bandLow: finiteOr(x.bandLow, null), bandHigh: finiteOr(x.bandHigh, null),
      })),
    recommendations: (Array.isArray(r.recommendations) ? r.recommendations : []).slice(0, 12)
      .filter((x) => x && typeof x === "object" && scanText(x.title, 200))
      .map((x) => ({
        kind: WORD_RE.test(String(x.kind)) ? String(x.kind) : "Practice",
        title: scanText(x.title, 200), dose: scanText(x.dose, 120) || null, reason: scanText(x.reason, 500),
        priority: Math.round(finiteOr(x.priority, 99)), fromDiagnosis: x.fromDiagnosis === true,
      })),
    spectrum,
    leafFindings: (Array.isArray(r.leafFindings) ? r.leafFindings : []).map((x) => scanText(x, 300)).filter(Boolean).slice(0, 6),
  };
}

// --- scans: ingest (app → portal, grower token optional) ---
app.post("/api/v1/scans", optionalAuth, (req, res) => {
  const p = req.body || {};
  const r = p.result || {};
  // Idempotent ingest (F21, API_CONTRACT Part D). The app's outbox retries until
  // the portal acknowledges, so the same scan can legitimately arrive several
  // times — a lost response looks exactly like a lost request from the phone.
  // Deduplicate on the id the app assigned, and replay the original 201 answer.
  const clientScanId = String(req.get("Idempotency-Key") || p.clientScanId || "").trim() || null;
  const already = db.findScanByClientId(clientScanId, req.userId || null);
  if (already) {
    return res.status(200).json({ id: already.id, status: "duplicate" });
  }
  // Stamp the scan's org from the grower's account (else the default org).
  const grower = req.userId ? db.findUserById(req.userId) : null;
  const orgId = (grower && grower.orgId) || (db.defaultOrg() && db.defaultOrg().id) || null;
  const record = {
    id: crypto.randomUUID(),
    clientScanId,
    userId: req.userId || null,
    orgId,
    receivedAt: new Date().toISOString(),
    ...cleanScanFields(p, r),
  };
  db.addScan(record);
  db.logEvent("scan.ingested", `${record.crop} scan synced from ${record.deviceSerial || "an unpaired device"}`,
    orgId, { deviceSerial: record.deviceSerial, score: record.score });
  fleet.requestTrain("ingest"); // fold the new scan into the regional baselines
  res.status(201).json({ id: record.id, status: "stored" });
});

const summary = (s) => ({
  id: s.id, capturedAt: s.capturedAt, deviceSerial: s.deviceSerial,
  crop: s.crop, score: s.score, headline: s.headline, plot: s.plot, lat: s.lat, lon: s.lon,
  // G10 — absent means nobody has looked at it yet. See db.reviewScan.
  review: s.review || { state: "unreviewed" },
});

// --- scans: read (staff only, org-scoped) ---
app.get("/api/v1/scans", requireStaff, (req, res) => {
  let rows = visibleScans(req).map(summary);
  // G10 — the triage queue is "everything nobody has vouched for yet", so the
  // filter has to be server-side; a client-side one would only filter the page
  // it happens to be holding.
  const state = String(req.query.review || "").trim();
  if (state) rows = rows.filter((s) => s.review.state === state);
  const crop = String(req.query.crop || "").trim();
  if (crop) rows = rows.filter((s) => (s.crop || "None") === crop);
  // G11 — the other three filters the scan queue is meant to have. Server-side
  // for the same reason `review` is: the client only ever holds the rows it was
  // given, so filtering there would filter the page rather than the queue.
  const device = String(req.query.device || "").trim();
  if (device) rows = rows.filter((s) => (s.deviceSerial || "") === device);
  // Dates are compared as ISO instants, and `to` is inclusive of the whole day
  // a reviewer typed — an end date that silently excluded that day's scans
  // would be a filter that lies about its own bounds.
  const from = Date.parse(String(req.query.from || ""));
  if (!Number.isNaN(from)) rows = rows.filter((s) => ms(s.capturedAt) >= from);
  const to = Date.parse(String(req.query.to || ""));
  if (!Number.isNaN(to)) {
    const end = to + (String(req.query.to).length <= 10 ? 86399999 : 0);
    rows = rows.filter((s) => ms(s.capturedAt) <= end);
  }
  res.json(rows);
});

/**
 * G16 — the notification centre's feed.
 *
 * DERIVED, NOT EMITTED. The obvious build is an events table that every writer
 * appends an alert to. This does not do that, because the three signals worth
 * raising are already computable from what is stored, and a parallel alert
 * stream would be a second source of truth that can disagree with the first.
 * A device is offline if its last scan is old; that is a fact about scans, not
 * an event somebody remembered to emit. Derivation also means alerts are
 * correct for data that predates this phase.
 *
 * WHAT IS DELIBERATELY NOT HERE. The roadmap names four signals. Two of them —
 * calibration due, failed scan batch — have no data behind them anywhere in
 * this service: nothing records a calibration date, and a scan that fails on
 * the phone never reaches the portal to be counted. They are returned as
 * `blocked` entries naming what is missing, rather than omitted, because
 * standing rule 4 is that a missing feature says why instead of looking like an
 * absent menu item.
 */
const OFFLINE_DAYS = 7;          // the "stale" threshold the ops view already uses
const BACKLOG_DAYS = 3;          // an unreviewed scan older than this is a queue that is slipping
const DEFICIENCY_ALERT_PCT = 40; // a parameter low in this share of recent scans is worth a look

app.get("/api/v1/notifications", requireStaff, (req, res) => {
  const now = Date.now();
  const scans = visibleScans(req);
  const items = [];

  // --- devices that have gone quiet ---------------------------------------
  const lastByDevice = new Map();
  scans.forEach((s) => {
    if (!s.deviceSerial) return;
    lastByDevice.set(s.deviceSerial, Math.max(lastByDevice.get(s.deviceSerial) || 0, ms(s.capturedAt)));
  });
  for (const [serial, last] of lastByDevice) {
    const days = Math.floor((now - last) / 86400000);
    if (days >= OFFLINE_DAYS) {
      items.push({
        id: `device.offline:${serial}`, kind: "device.offline", severity: "warn", at: last,
        title: `${serial} has not reported for ${days} days`,
        body: "The unit may be switched off, out of the field, or unable to sync.",
        go: "devices",
      });
    }
  }

  // --- a triage queue that is slipping -------------------------------------
  const stale = scans.filter((s) => ((s.review && s.review.state) || "unreviewed") === "unreviewed"
    && now - ms(s.capturedAt) >= BACKLOG_DAYS * 86400000);
  if (stale.length) {
    items.push({
      id: `scan.backlog:${stale.length}`, kind: "scan.backlog", severity: "info",
      at: Math.max(...stale.map((s) => ms(s.capturedAt))),
      title: `${stale.length} scan(s) unreviewed for more than ${BACKLOG_DAYS} days`,
      body: "Unreviewed readings still feed the regional baselines other growers are compared against.",
      go: "scans?review=unreviewed",
    });
  }

  // --- a soil parameter low across the recent set --------------------------
  const recent = scans.filter((s) => now - ms(s.capturedAt) < 30 * 86400000);
  if (recent.length >= 5) {
    const low = {}, seen = {};
    recent.forEach((s) => (s.parameters || []).forEach((prm) => {
      seen[prm.key] = (seen[prm.key] || 0) + 1;
      if (fleet.isDeficient(prm.key, prm.level)) low[prm.key] = (low[prm.key] || 0) + 1;
    }));
    for (const [key, n] of Object.entries(low)) {
      const pct = Math.round((n / seen[key]) * 100);
      if (pct >= DEFICIENCY_ALERT_PCT) {
        items.push({
          id: `soil.anomaly:${key}:${pct}`, kind: "soil.anomaly", severity: "warn", at: now,
          title: `${key} is low in ${pct}% of the last 30 days of scans`,
          body: `${n} of ${seen[key]} readings. Worth checking the advice being issued for it.`,
          go: "analytics",
        });
      }
    }
  }

  items.sort((a, b) => (b.at || 0) - (a.at || 0));

  // Read state is a watermark, not a per-item flag: "everything up to here has
  // been seen" survives items appearing and disappearing as the data changes,
  // which derived alerts do constantly. Keyed by staff id, never by anything
  // the request sends — same store and same rule as G11's saved views.
  const readAt = Number(db.getSetting(`notificationsReadAt:${req.staff.id}`, 0)) || 0;
  res.json({
    items: items.map((i) => ({ ...i, unread: (i.at || 0) > readAt })),
    unread: items.filter((i) => (i.at || 0) > readAt).length,
    readAt,
    blocked: [
      { kind: "calibration.due", why: "Nothing records a calibration date for a unit yet." },
      { kind: "scan.batch_failed", why: "A scan that fails on the phone never reaches the portal to be counted." },
    ],
  });
});

app.post("/api/v1/notifications/read", requireStaff, (req, res) => {
  const at = Date.now();
  db.setSetting(`notificationsReadAt:${req.staff.id}`, at);
  res.json({ readAt: at });
});

/**
 * G11 — saved views, per staff member.
 *
 * WHERE THEY LIVE. db.setSetting is the existing small key-value store (price
 * book, feature flags), keyed here by staff id. That is deliberate: it needs no
 * new collection, so the D08 registry already covers it — `settings` is
 * classified `internal` with a wildcard — and nothing about the store's shape
 * changes for a feature that is a handful of strings per user.
 *
 * WHOSE VIEWS. The key is built from req.staff.id, never from anything the
 * request sends, so a staff member cannot read or overwrite somebody else's
 * views by asking. The UI hides what a role cannot do; this is the server
 * refusing it.
 */
const viewsKey = (staffId) => `savedViews:${staffId}`;
const MAX_VIEWS = 20;

app.get("/api/v1/staff/views", requireStaff, (req, res) => {
  res.json({ views: db.getSetting(viewsKey(req.staff.id), []) });
});

app.put("/api/v1/staff/views", requireStaff, (req, res) => {
  const incoming = Array.isArray(req.body && req.body.views) ? req.body.views : null;
  if (!incoming) return res.status(400).json({ error: "invalid", message: "views must be an array." });
  if (incoming.length > MAX_VIEWS)
    return res.status(400).json({ error: "too_many", message: `At most ${MAX_VIEWS} saved views.` });

  // Normalised rather than trusted. These strings are echoed back into a URL
  // and rendered as a label, so the shape is pinned here: a name, a view, and a
  // flat map of string filters. Anything else in the payload is dropped.
  const clean = [];
  for (const v of incoming) {
    const name = String((v && v.name) || "").trim().slice(0, 60);
    const view = String((v && v.view) || "").trim().slice(0, 40);
    if (!name || !view) continue;
    const query = {};
    for (const [k, val] of Object.entries((v && v.query) || {})) {
      if (typeof k !== "string" || k.length > 24) continue;
      const sv = String(val == null ? "" : val).slice(0, 120);
      if (sv) query[k] = sv;
    }
    clean.push({ name, view, query });
  }
  db.setSetting(viewsKey(req.staff.id), clean);
  res.json({ views: clean });
});
app.get("/api/v1/scans/:id", requireStaff, (req, res) => {
  const s = db.getScan(req.params.id);
  // Hide cross-org scans (404, not 403, so their existence isn't leaked).
  if (!s || (req.staff.role !== "superadmin" && s.orgId !== req.staff.orgId))
    return res.status(404).json({ error: "not_found" });
  res.json(s);
});

/**
 * G10 — record a review decision on a scan.
 *
 * WHY THIS EXISTS AT ALL. Every scan that arrives is folded into the regional
 * baselines by fleet.js, and those baselines are what the next grower's reading
 * is compared against. A sensor with drift, a probe that never made proper soil
 * contact, a test scan taken on somebody's desk — all of it silently becomes
 * "normal for this region". Until now there was no way to say otherwise.
 *
 * So `excluded` is the state that matters: it is the only one with teeth, and
 * fleet.js honours it. `accepted` and `flagged` are bookkeeping for the humans.
 *
 * WHO MAY DO WHAT. Any staff member may accept or flag — that is the daily job.
 * Excluding is admin-only, because it changes the baseline every other grower's
 * advice is measured against, and one person's opinion of one reading should
 * not quietly move the model for a whole region.
 */
const REVIEW_STATES = ["unreviewed", "accepted", "flagged", "excluded"];
const MODEL_AFFECTING = new Set(["excluded"]);

app.post("/api/v1/scans/:id/review", requireStaff, (req, res) => {
  const s = db.getScan(req.params.id);
  // Same 404-not-403 rule as the read route: a cross-org scan's existence is
  // not something to confirm.
  if (!s || (req.staff.role !== "superadmin" && s.orgId !== req.staff.orgId))
    return res.status(404).json({ error: "not_found" });

  const b = req.body || {};
  const state = String(b.state || "").trim();
  if (!REVIEW_STATES.includes(state))
    return res.status(400).json({ error: "invalid", message: `state must be one of ${REVIEW_STATES.join(", ")}.` });

  const note = String(b.note || "").trim();
  // A flag or an exclusion is a claim that the data is wrong. An unexplained
  // one is not reviewable by the next person and not defensible later.
  if ((state === "flagged" || state === "excluded") && !note)
    return res.status(400).json({
      error: "note_required",
      message: `Marking a scan ${state} needs a reason — the next person has to be able to tell whether the judgement still holds.`,
    });

  const wasExcluded = (s.review || {}).state === "excluded";
  const willExclude = MODEL_AFFECTING.has(state);
  if ((willExclude || wasExcluded) && !["admin", "superadmin"].includes(req.staff.role))
    return res.status(403).json({
      error: "forbidden",
      message: "Excluding a scan from the fleet baselines, or restoring one, is an admin decision — "
        + "it changes the reference every other grower's advice is compared against.",
    });

  const updated = db.reviewScan(s.id, {
    state,
    note: note || null,
    by: req.staff.email || req.staff.id,
    at: new Date().toISOString(),
  });

  db.logEvent("scan.reviewed", `A ${s.crop || "soil"} scan was marked ${state}`, s.orgId,
    { scanId: s.id, state, by: req.staff.email || req.staff.id, deviceSerial: s.deviceSerial });

  // Only retrain when the decision actually changes the training set. Accepting
  // a scan does not move a single number, so it should not spend the cycles.
  if (willExclude !== wasExcluded) fleet.requestTrain("review");

  res.json({ scan: summary(updated), retrained: willExclude !== wasExcluded });
});

app.get("/api/v1/stats", requireStaff, (req, res) => {
  const scans = visibleScans(req);
  const byCrop = {};
  const devices = new Set();
  let sum = 0;
  scans.forEach((s) => {
    byCrop[s.crop] = (byCrop[s.crop] || 0) + 1;
    if (s.deviceSerial) devices.add(s.deviceSerial);
    sum += s.score || 0;
  });
  res.json({
    scans: scans.length,
    users: visibleUsers(req).length,
    devices: devices.size,
    avgScore: scans.length ? Math.round(sum / scans.length) : 0,
    byCrop,
  });
});

app.get("/api/v1/users", requireStaff, (req, res) => res.json(visibleUsers(req).map(publicUser)));

// --- Growers (users enriched with activity) ---
app.get("/api/v1/growers", requireStaff, (req, res) => {
  const scans = visibleScans(req);
  res.json(visibleUsers(req).map((u) => {
    const mine = scans.filter((s) => s.userId === u.id);
    const last = mine[0]; // scans stored newest-first
    return {
      id: u.id, name: u.name, email: u.email, createdAt: u.createdAt,
      // G15 — a roster entry imported from a CSV has no email and no password,
      // so the list has to distinguish it from somebody who signed up. Without
      // this the two are one blank cell apart and look like a data fault.
      phone: u.phone || "",
      registered: !!u.passwordHash,
      scanCount: mine.length,
      lastScanAt: last ? last.capturedAt : null,
      lastScore: last ? last.score : null,
    };
  }));
});

/**
 * G15 — bulk grower import, with the dedupe review the roadmap asks for.
 *
 * ONE ENDPOINT, TWO MODES. `apply: false` returns the plan and writes nothing;
 * `apply: true` writes it. The planner is the same code both times, so what the
 * reviewer approved is what runs — a preview computed by a different path is a
 * preview of nothing.
 *
 * WHY AN IMPORTED ROW NEVER CARRIES ITS EMAIL ADDRESS. Growers create their own
 * accounts through /api/v1/auth/register, which refuses an address that already
 * exists (409). There is no password reset and no invite flow, so a record
 * written here holding somebody's email would lock that farmer out of
 * registering, permanently, with no way back. Imported rows are roster entries,
 * not accounts: they are stored with `email: ""` and no passwordHash, and the
 * farmer's own registration later is what creates their account. The review
 * says this per row rather than dropping the address silently.
 *
 * AND WHY `email: ""` RATHER THAN OMITTING IT. db.findUserByEmail does
 * `u.email.toLowerCase()` over every user, and it runs on every grower register
 * and every grower login. Measured on a scratch store: a record with no email
 * key throws `Cannot read properties of undefined`, and `email: null` throws the
 * same way — so a single imported row would have taken down sign-in for every
 * grower in the org. The empty string is the one shape that survives, and it
 * cannot collide, because register rejects an empty address before it looks.
 */
const phoneKey = (v) => String(v || "").replace(/\D/g, "").slice(-10);
const emailKey = (v) => String(v || "").trim().toLowerCase();
const MAX_IMPORT_ROWS = 2000;

app.post("/api/v1/growers/import", requireStaff, (req, res) => {
  const rows = Array.isArray(req.body && req.body.rows) ? req.body.rows : null;
  if (!rows) return res.status(400).json({ error: "invalid", message: "rows must be an array." });
  if (rows.length > MAX_IMPORT_ROWS)
    return res.status(400).json({ error: "too_many", message: `At most ${MAX_IMPORT_ROWS} rows per import.` });
  const apply = req.body.apply === true;

  // Matching is against what this staff member can already see, so an import
  // cannot discover or edit a grower in another org by guessing a phone number.
  const existing = visibleUsers(req);
  const byEmail = new Map();
  const byPhone = new Map();
  for (const u of existing) {
    const e = emailKey(u.email);
    if (e) byEmail.set(e, (byEmail.get(e) || []).concat(u));
    const p = phoneKey(u.phone);
    if (p) byPhone.set(p, (byPhone.get(p) || []).concat(u));
  }

  const seenEmail = new Map();
  const seenPhone = new Map();
  const plan = rows.map((raw, i) => {
    const name = String((raw && raw.name) || "").trim().slice(0, 120);
    const email = emailKey(raw && raw.email);
    const phone = phoneKey(raw && raw.phone);
    const line = Number(raw && raw.line) || i + 1;
    const base = { line, name, email, phone };

    if (!name) return { ...base, action: "invalid", reason: "No name in this row." };
    if (!email && !phone)
      return { ...base, action: "invalid", reason: "No email or phone, so this row cannot be matched or re-imported." };

    // Duplicates WITHIN the file, before touching the store: a list that names
    // the same farmer twice should not create them twice.
    const dupOf = (email && seenEmail.get(email)) || (phone && seenPhone.get(phone));
    if (dupOf) return { ...base, action: "duplicate", reason: `Same person as row ${dupOf} in this file.` };
    if (email) seenEmail.set(email, line);
    if (phone) seenPhone.set(phone, line);

    const hits = [...new Set([...(byEmail.get(email) || []), ...(byPhone.get(phone) || [])])];
    if (hits.length > 1)
      return { ...base, action: "conflict", reason: `Matches ${hits.length} existing growers — resolve by hand.`,
        matches: hits.map((u) => ({ id: u.id, name: u.name, email: u.email })) };

    if (hits.length === 1) {
      const u = hits[0];
      const fills = [];
      if (phone && !phoneKey(u.phone)) fills.push("phone");
      if (name && !String(u.name || "").trim()) fills.push("name");
      const match = { id: u.id, name: u.name, email: u.email };
      return fills.length
        ? { ...base, action: "merge", match, fills, reason: `Fills in ${fills.join(" and ")} on the existing record.` }
        : { ...base, action: "unchanged", match, reason: "Already on file with nothing new to add." };
    }

    // A create needs something to match on NEXT time. The email cannot be it —
    // it is not stored, for the reason in the header — so without a phone the
    // record would be unmatchable and the same file would create the same
    // person again on every import. Measured: re-running an identical CSV
    // re-created the one row that had an email and no phone.
    if (!phone) {
      return { ...base, action: "invalid",
        reason: "Only an email, and an imported record cannot store one. There would be nothing to "
          + "recognise this farmer by, so re-importing would create them again. Add a phone number." };
    }

    return {
      ...base, action: "create",
      reason: email
        ? "New roster entry. The email is NOT stored — see below — so this farmer can still register in the app."
        : "New roster entry.",
      dropsEmail: !!email,
    };
  });

  const counts = plan.reduce((a, r) => ({ ...a, [r.action]: (a[r.action] || 0) + 1 }), {});
  if (!apply) return res.json({ applied: false, counts, plan });

  // --- write ---------------------------------------------------------------
  const org = req.staff.orgId ? { id: req.staff.orgId } : db.defaultOrg();
  let created = 0, merged = 0;
  for (const r of plan) {
    if (r.action === "create") {
      db.addUser({
        id: crypto.randomUUID(),
        name: r.name,
        email: "",                       // see the header — never the CSV's address
        phone: r.phone || "",
        orgId: org ? org.id : null,
        createdAt: new Date().toISOString(),
        importedAt: new Date().toISOString(),
        // No passwordHash and no consent: this is a roster entry, not an
        // account, and consent is the grower's to give in the app.
      });
      created++;
    } else if (r.action === "merge") {
      const patch = {};
      if (r.fills.includes("phone")) patch.phone = r.phone;
      if (r.fills.includes("name")) patch.name = r.name;
      db.updateUser(r.match.id, patch);
      merged++;
    }
  }
  db.logEvent("growers.imported", `${created} grower(s) imported, ${merged} merged`, org ? org.id : null,
    { created, merged, rows: rows.length });
  res.json({ applied: true, counts, created, merged, plan });
});

// --- Devices / fleet (derived from scans) ---
//
// G05 — the rollup itself is `fleet.deviceRollup`, shared with /api/v1/ops so
// there is one answer to "what is a device" instead of the two that had already
// drifted apart. What these routes add is presentation the API owes a caller:
// the org's NAME rather than its id, and a human "3d ago" beside the timestamp.
/**
 * The grower's own name for an instrument, or null.
 *
 * Devices have no record of their own in this store — they are derived from the
 * scans that carry their serial — so a name has nowhere to live but settings,
 * keyed by serial. That is also why a renamed device with no scans does not
 * appear anywhere: there is no device to appear.
 */
/**
 * Turn what somebody typed into the E.164 form the store holds, or null.
 *
 * Phones are stored exactly as Firebase returned them (+91...), so a lookup has
 * to match exactly. The app normalises before sending; this exists because the
 * server must not depend on a client having done so, and because sign-in now
 * accepts a number where it used to accept only an email.
 *
 * It refuses rather than guesses. A ten-digit Indian mobile cannot start below
 * 6 — prefixing +91 onto a landline range would produce a well-formed number
 * belonging to nobody, and sign-in would fail with "wrong password" for a
 * reason the user could never work out.
 */
function toE164(input) {
  const digits = String(input || "").replace(/[^\d+]/g, "");
  if (digits.startsWith("+") && digits.length >= 11 && digits.length <= 16) return digits;
  if (digits.length === 10 && /^[6-9]/.test(digits)) return `+91${digits}`;
  if (digits.length === 11 && digits.startsWith("0") && /^[6-9]/.test(digits.slice(1))) return `+91${digits.slice(1)}`;
  if (digits.length === 12 && digits.startsWith("91")) return `+${digits}`;
  return null;
}

/** Find a grower by whatever they signed in with. */
function findByIdentifier(raw) {
  const v = String(raw || "").trim();
  if (!v) return undefined;
  // An "@" means they meant an email, even if it somehow parses as digits.
  if (v.includes("@")) return db.findUserByEmail(v);
  const phone = toE164(v);
  return phone ? db.findUserByPhone(phone) : db.findUserByEmail(v);
}

const deviceNameKey = (serial) => `deviceName:${serial}`;
const deviceNameOf = (serial) => db.getSetting(deviceNameKey(serial), null);

const devicePublic = (d, now) => ({
  serial: d.serial,
  // A serial identifies a unit; a name tells you which field it is standing in.
  name: deviceNameOf(d.serial),
  org: orgName(d.orgId),
  scans: d.scans,
  crops: d.crops,
  firstSeen: d.firstSeen,
  lastSeen: d.lastSeen,
  lastSeenAgo: humanAgo(now - d.lastSeen),
  status: d.status,
  avgScore: d.avgScore,
  perWeek: d.perWeek,
  trend: d.trend,
  deficiency: d.deficiency,
  region: d.region,
});

app.get("/api/v1/devices", requireStaff, (req, res) => {
  const now = Date.now();
  res.json(fleet.deviceRollup(visibleScans(req), { now }).map((d) => devicePublic(d, now)));
});

// One device in depth. Everything is derived from that device's own scans — see
// the note in fleet.js for why there is no battery or calibration state here.
/**
 * Name an instrument, or clear the name by sending an empty string.
 *
 * Staff-only and org-scoped by the same visibility rule as everything else: the
 * serial must appear in a scan this caller can already see. Without that check
 * the endpoint would let any signed-in staff member discover whether a serial
 * exists by whether naming it succeeded.
 */
app.put("/api/v1/devices/:serial/name", requireStaff, (req, res) => {
  const serial = String(req.params.serial || "");
  const known = visibleScans(req).some((s) => s.deviceSerial === serial);
  if (!known) return res.status(404).json({ error: "not_found", message: "No device with that serial has synced a scan you can see." });

  const name = String((req.body || {}).name ?? "").trim().slice(0, 60);
  if (name) db.setSetting(deviceNameKey(serial), name);
  else db.setSetting(deviceNameKey(serial), null);
  db.logEvent("device.renamed", name ? `${serial} is now "${name}"` : `${serial} lost its name`, req.staff && req.staff.orgId);
  res.json({ serial, name: name || null });
});

app.get("/api/v1/devices/:serial", requireStaff, (req, res) => {
  const now = Date.now();
  const d = fleet.deviceRollup(visibleScans(req), { now }).find((x) => x.serial === req.params.serial);
  // 404 rather than an empty device: "this serial has never synced to you" and
  // "this device has no scans" are different answers, and only one is true here.
  if (!d) return res.status(404).json({ error: "not_found", message: "No device with that serial has synced a scan you can see." });

  const scans = d.records.slice().sort((a, b) => ms(b.capturedAt) - ms(a.capturedAt));
  const byCrop = {};
  scans.forEach((s) => { const c = s.crop || "None"; byCrop[c] = (byCrop[c] || 0) + 1; });

  res.json({
    ...devicePublic(d, now),
    stats: fleet.statsFor(scans),
    cropBreakdown: Object.keys(byCrop).sort((a, b) => byCrop[b] - byCrop[a]).map((c) => ({ crop: c, scans: byCrop[c] })),
    series: scans.filter((s) => typeof s.score === "number")
      .map((s) => ({ at: ms(s.capturedAt), score: s.score, crop: s.crop }))
      .sort((a, b) => a.at - b.at),
    recent: scans.slice(0, 10).map((s) => ({ id: s.id, at: ms(s.capturedAt), crop: s.crop, score: s.score, headline: s.headline, plot: s.plot })),
    // The same regional baseline the grower's app is served, so staff reading a
    // device see what its growers were told "typical here" is.
    regionBaseline: d.region ? fleet.baselineFor(d.region.lat, d.region.lon, null) : null,
  });
});

// --- Analytics (parameter stats, deficiency prevalence, geo, distributions) ---
app.get("/api/v1/analytics", requireStaff, (req, res) => {
  const scans = visibleScans(req);
  const paramSum = {}, paramCount = {}, low = {}, total = scans.length || 1;
  const geo = [];
  const buckets = { poor: 0, attention: 0, fair: 0, healthy: 0 };
  const byDay = {};

  scans.forEach((s) => {
    (s.parameters || []).forEach((p) => {
      paramSum[p.key] = (paramSum[p.key] || 0) + (p.value || 0);
      paramCount[p.key] = (paramCount[p.key] || 0) + 1;
      if (fleet.isDeficient(p.key, p.level)) low[p.key] = (low[p.key] || 0) + 1;
    });
    if (s.lat != null && s.lon != null) geo.push({ lat: s.lat, lon: s.lon, score: s.score, crop: s.crop });
    const sc = s.score || 0;
    if (sc < 45) buckets.poor++; else if (sc < 60) buckets.attention++; else if (sc < 75) buckets.fair++; else buckets.healthy++;
    const day = new Date(s.capturedAt || Date.now()).toISOString().slice(0, 10);
    byDay[day] = (byDay[day] || 0) + 1;
  });

  const paramAverages = Object.keys(paramSum).map((k) => ({
    key: k, avg: paramSum[k] / paramCount[k], deficientPct: Math.round(((low[k] || 0) / total) * 100), samples: paramCount[k],
  }));
  res.json({
    total: scans.length,
    paramAverages,
    buckets,
    geo,
    timeSeries: Object.keys(byDay).sort().map((d) => ({ date: d, count: byDay[d] })),
  });
});

// --- Observability / ops (staff only, org-scoped) ---
app.get("/api/v1/ops", requireStaff, (req, res) => {
  const scans = visibleScans(req);
  const now = Date.now();
  const dayMs = 86400000;

  // Fleet health, derived from scan-sync recency (the portal only "sees" a device
  // when it syncs). active < 24h · idle < 7d · stale >= 7d. G05 — one derivation,
  // shared with /api/v1/devices; this screen and the Fleet screen can no longer
  // disagree about how many units are stale.
  const devices = fleet.deviceRollup(scans, { now }).map((d) => devicePublic(d, now));
  const summary = { total: devices.length, active: 0, idle: 0, stale: 0 };
  devices.forEach((d) => { summary[d.status]++; });

  // Usage
  const byDay = {};
  scans.forEach((s) => { const day = new Date(s.capturedAt || now).toISOString().slice(0, 10); byDay[day] = (byDay[day] || 0) + 1; });
  const usage = {
    last24hScans: scans.filter((s) => now - ms(s.capturedAt) < dayMs).length,
    last7dScans: scans.filter((s) => now - ms(s.capturedAt) < 7 * dayMs).length,
    byDay: Object.keys(byDay).sort().slice(-14).map((d) => ({ date: d, count: byDay[d] })),
  };

  const lastIngest = scans.map((s) => s.receivedAt).filter(Boolean).sort().slice(-1)[0] || null;
  const events = visibleEvents(req).slice(0, 40);
  const model = db.readFleetModel();
  const usersInScope = visibleUsers(req);
  const consented = usersInScope.filter((u) => u.consent && u.consent.given).length;

  res.json({
    system: {
      uptimeMs: now - startedAt,
      now: new Date(now).toISOString(),
      tls: useTls,
      scans: scans.length,
      growers: visibleUsers(req).length,
      devices: devices.length,
      lastIngestAt: lastIngest,
      lastIngestAgo: lastIngest ? humanAgo(now - Date.parse(lastIngest)) : "—",
      events: db.allEvents().length,
      training: model ? { trainedAt: model.trainedAt, scanCount: model.scanCount, regions: (model.regions || []).length } : null,
    },
    fleet: { summary, devices },
    usage,
    privacy: { policyVersion: POLICY_VERSION, retentionDays: RETENTION_DAYS, consentedGrowers: consented, totalGrowers: usersInScope.length },
    events,
  });
});

// --- Retention purge (admin+, org-scoped): delete scans past the retention window ---
app.post("/api/v1/admin/retention/purge", requireStaff, requireAdmin, (req, res) => {
  if (RETENTION_DAYS <= 0)
    return res.json({ removed: 0, retentionDays: RETENTION_DAYS, message: "Retention is disabled (RETENTION_DAYS=0); nothing purged." });
  const cutoff = Date.now() - RETENTION_DAYS * 86400000;
  // Org admins purge only their own org; superadmin purges all (or ?org=).
  let scopeOrgId = null;
  if (req.staff.role !== "superadmin") scopeOrgId = req.staff.orgId;
  else if (req.query.org) { const o = db.findOrgBySlug(req.query.org) || db.findOrgById(req.query.org); scopeOrgId = o ? o.id : "__none__"; }
  const removed = db.deleteScansOlderThan(cutoff, scopeOrgId);
  if (removed) { db.logEvent("retention.purge", `${removed} scan(s) older than ${RETENTION_DAYS}d purged`, scopeOrgId); fleet.requestTrain("retention"); }
  res.json({ removed, retentionDays: RETENTION_DAYS, cutoff: new Date(cutoff).toISOString() });
});

// --- CSV export (staff only, org-scoped) ---
app.get("/api/v1/export/scans.csv", requireStaff, (req, res) => {
  const scans = visibleScans(req);
  const cols = ["capturedAt", "deviceSerial", "crop", "plot", "score", "lat", "lon",
    "OrganicCarbon", "Moisture", "Clay", "OrganicMatter", "Cec", "Nitrogen", "Ph", "Salinity", "Phosphorus", "Potassium"];
  const rows = [cols.join(",")];
  scans.forEach((s) => {
    const pv = {};
    (s.parameters || []).forEach((p) => { pv[p.key] = p.value; });
    const cell = (k) => {
      if (k === "capturedAt") return new Date(s.capturedAt || 0).toISOString();
      if (["deviceSerial", "crop", "plot", "score", "lat", "lon"].includes(k)) return s[k] ?? "";
      return pv[k] ?? "";
    };
    rows.push(cols.map((k) => `"${String(cell(k)).replace(/"/g, '""')}"`).join(","));
  });
  res.setHeader("Content-Type", "text/csv");
  res.setHeader("Content-Disposition", 'attachment; filename="phytospex_scans.csv"');
  res.send(rows.join("\n"));
});

// --- Fleet-learning routes ---
fleet.registerFleetRoutes(app, { requireStaff, anyAuth });
firmware.registerFirmwareRoutes(app, { requireStaff, requireAdmin, anyAuth, logEvent: db.logEvent });
// --- Advisory grounding (Phase D): source-cited grounding + dose validation ---
advisory.registerAdvisoryRoutes(app, { anyAuth, requireStaff });
// F23 — the Gemini key lives here, not in the APK. See ai.js.
require("./ai").registerAiRoutes(app, { anyAuth, db });
// --- Economic optimization (Phase D): price book + cost-effectiveness + budget plan ---
economics.registerEconomicsRoutes(app, { anyAuth, requireStaff, requireAdmin });
// --- Outcome loop (Phase D): grower yield/feedback capture + effectiveness analytics ---
outcomes.registerOutcomeRoutes(app, { requireAuth, requireStaff, anyAuth, visibleOutcomes, requestTrain: fleet.requestTrain, crypto });
// --- Disease/pest catalog (Phase D): grounds the AI leaf check with curated treatments ---
pests.registerPestRoutes(app, { anyAuth });

// R01 — the shared design tokens and component kit. Served from shared/ui so
// the three portals cannot drift apart again. The path works unchanged in the
// container: the image is /app plus /shared, so __dirname/../shared resolves
// there exactly as it does in the repo.
// R12 — served through shared/http/static, not express.static, because
// express.static does not compress: this portal was shipping 115,684 bytes of
// HTML, CSS and JS that brotli to 31,902. Same module in all three portals, so
// the delivery headers cannot drift the way the palette once did.
app.use(staticAssets([
  { prefix: "/shared/", dir: path.join(__dirname, "..", "shared", "ui") },
  { prefix: "/", dir: path.join(__dirname, "public") },
]));

// --- listen (HTTP or HTTPS) ---
function onListen(scheme) {
  console.log(`PHYTOSPEX portal on ${scheme}://localhost:${PORT}`);
  // Loud, because the failure is otherwise silent: staff MFA works perfectly
  // and the second-factor secrets sit in the JSON store in plain text.
  if (!require("./totp").hasKey())
    console.log("⚠ IDENTITY_MFA_KEY unset — staff TOTP secrets stored UNENCRYPTED. Set it before real use.");
  fleet.scheduleTraining(); // train once now (+ optional interval), then on every ingest
}

// Only bind a port when run directly (`node server.js`). Requiring this file as
// a module — which test/smoke.js does — must NOT start a listener or a training
// timer. Same pattern the sales and HR portals use.
if (require.main === module) {
  if (useTls) {
    const https = require("https");
    const options = { key: fs.readFileSync(process.env.TLS_KEY), cert: fs.readFileSync(process.env.TLS_CERT) };
    https.createServer(options, app).listen(PORT, () => onListen("https"));
    // Optional plain-HTTP → HTTPS redirect helper on a second port.
    const rport = Number(process.env.HTTP_REDIRECT_PORT || 0);
    if (rport) require("http").createServer((req, res) => {
      const host = (req.headers.host || `localhost:${PORT}`).split(":")[0];
      res.writeHead(301, { Location: `https://${host}:${PORT}${req.url}` });
      res.end();
    }).listen(rport, () => console.log(`  ↳ HTTP→HTTPS redirect on :${rport}`));
  } else {
    app.listen(PORT, () => onListen("http"));
  }
}

module.exports = { app };
