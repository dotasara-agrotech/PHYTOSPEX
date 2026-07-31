// TOTP two-factor authentication (RFC 6238 / RFC 4226) — zero dependencies,
// built on node:crypto. Keeps the portal's no-dependency posture (a security
// asset in itself: no supply-chain risk in the auth path).
//
// Why TOTP and not SMS OTP for staff: SIM-swap and SS7 interception are common
// in India, so an SMS code is not an acceptable guard on payroll/invoicing.
// TOTP is free, works offline, and every authenticator app supports it.
// (See docs/SECURITY_ARCHITECTURE.md §3.)
//
// Secrets are encrypted at rest with AES-256-GCM when a key is available
// (MFA_KEY / MFA_KEY_FILE), so a leaked store file alone does not yield working
// second factors. Without a key the secret is stored plainly and the server
// warns loudly at startup.

const crypto = require("crypto");
const fs = require("fs");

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
function otpauthUri(secretB32, { account, issuer = "Dotasara Agrotech" } = {}) {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const q = new URLSearchParams({ secret: secretB32, issuer, algorithm: "SHA1", digits: String(DIGITS), period: String(STEP_SEC) });
  return `otpauth://totp/${label}?${q.toString()}`;
}

// --- recovery codes (single-use, hashed at rest) ---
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

// --- secret encryption at rest (AES-256-GCM) ---
// Copied from the grower portal, with ONE deliberate change: this service reads
// HR_MFA_KEY, not MFA_KEY. HR is tier T4 and must not share a key with the
// tier-T2 grower portal — a compromise of that portal's secret should not let an
// attacker decrypt HR second factors. Falls back to MFA_KEY_FILE-style file
// mounting under its own name for Secret Manager.
function loadKey() {
  const file = process.env.HR_MFA_KEY_FILE;   // Secret Manager mounted as a file
  const inline = process.env.HR_MFA_KEY;      // or a base64/hex key
  let raw = null;
  if (file) { try { raw = fs.readFileSync(file, "utf8").trim(); } catch { raw = null; } }
  if (!raw && inline) raw = inline.trim();
  if (!raw) return null;
  // Accept hex/base64 of any length; derive a stable 32-byte key.
  return crypto.createHash("sha256").update(raw).digest();
}
const KEY = loadKey();
const hasKey = () => KEY != null;

function encryptSecret(plain) {
  if (!KEY) return { v: 0, s: plain };              // no key → stored as-is
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", KEY, iv);
  const enc = Buffer.concat([c.update(String(plain), "utf8"), c.final()]);
  return { v: 1, iv: iv.toString("base64"), t: c.getAuthTag().toString("base64"), s: enc.toString("base64") };
}

function decryptSecret(stored) {
  if (!stored) return null;
  if (typeof stored === "string") return stored;    // legacy plain string
  if (stored.v !== 1) return stored.s;
  if (!KEY) return null;                            // encrypted but key missing
  try {
    const d = crypto.createDecipheriv("aes-256-gcm", KEY, Buffer.from(stored.iv, "base64"));
    d.setAuthTag(Buffer.from(stored.t, "base64"));
    return Buffer.concat([d.update(Buffer.from(stored.s, "base64")), d.final()]).toString("utf8");
  } catch { return null; }
}

module.exports = {
  base32Encode, base32Decode, hotp, totp, verifyTotp, stepFor,
  generateSecret, formatSecret, otpauthUri,
  generateRecoveryCodes, hashRecovery, consumeRecoveryCode, normalizeRecovery,
  encryptSecret, decryptSecret, hasKey,
  DIGITS, STEP_SEC, WINDOW,
};
