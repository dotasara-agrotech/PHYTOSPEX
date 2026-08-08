// B02 — TOTP two-factor (RFC 6238 / RFC 4226). Zero dependencies, node:crypto only.
//
// This file is the ONE implementation for every staff portal. It was proven in
// the HR portal first; it now lives here so a fix lands everywhere at once
// instead of drifting across three copies. That single-implementation property
// is the substance of B04 (central identity) — the HTTP front door on top is a
// later, smaller job.
//
// Deliberately PURE: no key material, no storage, no HTTP framework. Encryption
// at rest is `secretbox.js` (each service supplies its own key name, so a
// tier-T2 compromise cannot decrypt tier-T4 second factors). Session state is
// `session.js`. Keeping those apart is what lets a zero-dependency node:http
// service and an Express service share this code unchanged.
//
// Why TOTP and not SMS OTP for staff: SIM-swap and SS7 interception are common
// in India, so an SMS code is not an acceptable guard on payroll or invoicing.
// TOTP is free, works offline, and every authenticator app supports it.
// (See docs/SECURITY_ARCHITECTURE.md §3.)

const crypto = require("node:crypto");

const DIGITS = 6;
const STEP_SEC = 30;
const WINDOW = 1; // accept ±1 step (±30s) for clock drift

// --- base32 (RFC 4648, no padding) — the format authenticator apps expect ---
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Encode(buf) {
  let bits = 0, value = 0, out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(str) {
  const clean = String(str || "").toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0, value = 0;
  const out = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 0xff); bits -= 8; }
  }
  return Buffer.from(out);
}

// --- HOTP / TOTP ---
function hotp(keyBuf, counter, digits = DIGITS) {
  const buf = Buffer.alloc(8);
  // 64-bit big-endian counter (BigInt avoids the 2^32 truncation bug).
  buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac("sha1", keyBuf).update(buf).digest();
  const offset = h[h.length - 1] & 0x0f;
  const bin =
    ((h[offset] & 0x7f) << 24) |
    ((h[offset + 1] & 0xff) << 16) |
    ((h[offset + 2] & 0xff) << 8) |
    (h[offset + 3] & 0xff);
  return String(bin % 10 ** digits).padStart(digits, "0");
}

const stepFor = (timeSec = Math.floor(Date.now() / 1000), step = STEP_SEC) => Math.floor(timeSec / step);

function totp(secretB32, { time, digits = DIGITS, step = STEP_SEC } = {}) {
  return hotp(base32Decode(secretB32), stepFor(time ?? Math.floor(Date.now() / 1000), step), digits);
}

// Verify a code, tolerating clock drift. Returns the matched step (for replay
// protection) or null. `afterStep` rejects any step already used — so a code
// observed over someone's shoulder can't be replayed within its own window.
function verifyTotp(secretB32, code, { time, window = WINDOW, afterStep = null, digits = DIGITS, step = STEP_SEC } = {}) {
  const clean = String(code || "").replace(/\D/g, "");
  if (clean.length !== digits) return null;
  const key = base32Decode(secretB32);
  if (!key.length) return null;
  const now = stepFor(time ?? Math.floor(Date.now() / 1000), step);
  for (let d = -window; d <= window; d++) {
    const s = now + d;
    if (afterStep != null && s <= afterStep) continue; // already used → replay
    const expect = hotp(key, s, digits);
    // Constant-time compare (both are fixed-length digit strings).
    const a = Buffer.from(expect), b = Buffer.from(clean);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return s;
  }
  return null;
}

// 160-bit secret — the RFC-recommended size for SHA-1 HMAC.
const generateSecret = () => base32Encode(crypto.randomBytes(20));

// Grouped for easy manual entry in an authenticator app.
const formatSecret = (s) => String(s).replace(/(.{4})/g, "$1 ").trim();

// otpauth:// URI — what a QR code would encode; apps also accept manual entry.
// `issuer` is a parameter, not a constant: the account label a staff member sees
// in their authenticator should name the service, and one person may hold
// factors for several portals.
function otpauthUri(secretB32, { account, issuer = "Dotasara Agrotech" } = {}) {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const q = new URLSearchParams({ secret: secretB32, issuer, algorithm: "SHA1", digits: String(DIGITS), period: String(STEP_SEC) });
  return `otpauth://totp/${label}?${q.toString()}`;
}

// --- recovery codes (B03) — single-use, hashed at rest ---
function generateRecoveryCodes(n = 10) {
  const codes = [];
  for (let i = 0; i < n; i++) {
    // 40 bits of entropy, unambiguous base32, shown as xxxx-xxxx.
    const raw = base32Encode(crypto.randomBytes(5)).slice(0, 8);
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4, 8)}`);
  }
  return codes;
}
const normalizeRecovery = (c) => String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const hashRecovery = (c) => crypto.createHash("sha256").update(normalizeRecovery(c)).digest("hex");

// Consume a recovery code against stored hashes. Returns the remaining hashes, or null.
function consumeRecoveryCode(hashes, code) {
  const h = hashRecovery(code);
  const list = Array.isArray(hashes) ? hashes : [];
  const idx = list.findIndex((x) => x.length === h.length && crypto.timingSafeEqual(Buffer.from(x), Buffer.from(h)));
  if (idx === -1) return null;
  const remaining = list.slice();
  remaining.splice(idx, 1);
  return remaining;
}

module.exports = {
  base32Encode, base32Decode, hotp, totp, verifyTotp, stepFor,
  generateSecret, formatSecret, otpauthUri,
  generateRecoveryCodes, hashRecovery, consumeRecoveryCode, normalizeRecovery,
  DIGITS, STEP_SEC, WINDOW,
};
