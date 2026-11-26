// J08 — the encrypted document vault: Aadhaar, PAN, bank proof, signed offer
// and appointment letters, certificates. The one place this service holds
// restricted data (shared/data-classification.json), and why it was blocked
// until now.
//
// ── THE KEY ────────────────────────────────────────────────────────────────
// HR_VAULT_KEY_FILE (a Secret Manager secret mounted as a file — B10) or
// HR_VAULT_KEY. Its own key, not the MFA key: a leaked second-factor key must
// not also open Aadhaar copies. There is NO plaintext fallback. Without a key
// every vault route refuses with 503 — shared/identity/secretbox.js degrades to
// plaintext on purpose so a portal stays reachable, and that trade is wrong for
// an Aadhaar card.
//
// LOSE THE KEY AND THE VAULT IS GONE. Back the secret up outside the project.
//
// ── ENVELOPE ENCRYPTION ────────────────────────────────────────────────────
// Every file gets its own random 256-bit data key; the file is sealed with
// AES-256-GCM under it, and the data key is sealed under the master key. The
// record's id is bound in as associated data, so a ciphertext copied onto
// another record fails to open instead of opening as the wrong person's card.
// Identifiers (PAN, bank account…) are sealed the same way with the employee
// id and field name bound in.
//
// ── WHAT IS NEVER STORED ───────────────────────────────────────────────────
// The full Aadhaar number. Only its last four digits are kept (sealed), which
// is all HR ever needs to match a card, and it keeps this service out of
// holding a full Aadhaar number in any form. Upload a masked Aadhaar as the copy.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const DIR = process.env.HR_VAULT_DIR
  || path.join(process.env.HR_DATA_DIR || path.join(__dirname, "..", "data"), "vault");

const MAX_BYTES = 10 * 1024 * 1024;

/** What may be uploaded, and the label HR sees. */
const DOC_TYPES = {
  aadhaar_card: "Aadhaar card (masked copy)",
  pan_card: "PAN card",
  signed_offer_letter: "Signed offer letter",
  signed_appointment_letter: "Signed appointment letter",
  bank_proof: "Bank proof (cancelled cheque / passbook)",
  education: "Education certificate",
  experience: "Previous experience / relieving letter",
  photo: "Photograph",
  other: "Other",
};

/** Identifiers kept sealed on the employee, with how each is checked and shown. */
const IDENTIFIERS = {
  pan: {
    label: "PAN",
    normalise: (v) => String(v).toUpperCase().replace(/\s+/g, ""),
    valid: (v) => /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(v),
    hint: "10 characters, like ABCDE1234F.",
    mask: (v) => `${v.slice(0, 2)}•••••${v.slice(7)}`,
  },
  aadhaar: {
    label: "Aadhaar (last 4 digits only)",
    // A full 12-digit number is accepted and cut down to its last four here,
    // before anything is sealed — the full number never reaches the store.
    normalise: (v) => String(v).replace(/\D/g, "").slice(-4),
    valid: (v) => /^\d{4}$/.test(v),
    hint: "The last 4 digits (a full number is cut to its last 4 and the rest discarded).",
    mask: (v) => `XXXX XXXX ${v}`,
  },
  bankAccount: {
    label: "Bank account number",
    normalise: (v) => String(v).replace(/\s+/g, ""),
    valid: (v) => /^\d{9,18}$/.test(v),
    hint: "9 to 18 digits.",
    mask: (v) => `••••${v.slice(-4)}`,
  },
  ifsc: {
    label: "IFSC",
    normalise: (v) => String(v).toUpperCase().replace(/\s+/g, ""),
    valid: (v) => /^[A-Z]{4}0[A-Z0-9]{6}$/.test(v),
    hint: "11 characters, like SBIN0001234.",
    mask: (v) => v, // a branch code, not a secret; sealed only because pii.js lists it
  },
};

class VaultError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

let cachedKey;
function masterKey() {
  if (cachedKey !== undefined) return cachedKey;
  let raw = null;
  if (process.env.HR_VAULT_KEY_FILE) {
    try { raw = fs.readFileSync(process.env.HR_VAULT_KEY_FILE, "utf8").trim(); } catch { raw = null; }
  }
  if (!raw && process.env.HR_VAULT_KEY) raw = String(process.env.HR_VAULT_KEY).trim();
  // A short key is a guessable key. 32 random bytes is `openssl rand -base64 32`.
  cachedKey = raw && raw.length >= 32 ? crypto.createHash("sha256").update(raw).digest() : null;
  return cachedKey;
}

const configured = () => masterKey() != null;

/** A short fingerprint of the key, so a record sealed under a different key is reported as such. */
const keyId = () => crypto.createHash("sha256").update(masterKey()).digest("hex").slice(0, 12);

function requireKey() {
  if (!configured())
    throw new VaultError(503, "vault_unconfigured",
      "The document vault has no encryption key, so it will not store or open anything. "
      + "Set HR_VAULT_KEY_FILE to a Secret Manager secret of at least 32 random characters.");
}

function gcmSeal(key, plain, aad) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(aad));
  const data = Buffer.concat([c.update(plain), c.final()]);
  return { iv, tag: c.getAuthTag(), data };
}

function gcmOpen(key, { iv, tag, data }, aad) {
  const d = crypto.createDecipheriv("aes-256-gcm", key, iv);
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]);
}

const b64 = (b) => b.toString("base64");
const unb64 = (s) => Buffer.from(s, "base64");

/** Seal a short value under the master key, bound to `aad`. */
function sealValue(value, aad) {
  requireKey();
  const s = gcmSeal(masterKey(), Buffer.from(String(value), "utf8"), aad);
  return { kid: keyId(), iv: b64(s.iv), tag: b64(s.tag), data: b64(s.data) };
}

function openValue(sealed, aad) {
  requireKey();
  if (sealed.kid !== keyId())
    throw new VaultError(500, "vault_wrong_key", "This value was sealed under a different vault key.");
  try {
    return gcmOpen(masterKey(), { iv: unb64(sealed.iv), tag: unb64(sealed.tag), data: unb64(sealed.data) }, aad).toString("utf8");
  } catch {
    throw new VaultError(500, "vault_tampered", "A sealed value failed its integrity check.");
  }
}

/** What the file really is, from its first bytes — never from what the browser claimed. */
function sniff(buf) {
  if (buf.subarray(0, 5).toString("latin1") === "%PDF-") return { mime: "application/pdf", ext: "pdf" };
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: "image/png", ext: "png" };
  return null;
}

const blobPath = (id) => {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new VaultError(400, "invalid", "Bad document id.");
  return path.join(DIR, `${id}.bin`);
};

/**
 * Encrypt and write a file. Returns the metadata to keep in the store — which
 * holds the wrapped data key, never the key itself or the bytes.
 */
function sealFile(id, buf) {
  requireKey();
  if (!buf || !buf.length) throw new VaultError(400, "empty", "The file is empty.");
  if (buf.length > MAX_BYTES) throw new VaultError(413, "too_large", `The limit is ${MAX_BYTES / 1024 / 1024} MB.`);
  const kind = sniff(buf);
  if (!kind) throw new VaultError(415, "unsupported", "Only PDF, JPEG and PNG files can be stored.");

  const dek = crypto.randomBytes(32);
  const body = gcmSeal(dek, buf, id);
  const wrapped = gcmSeal(masterKey(), dek, `dek:${id}`);
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(blobPath(id), body.data, { mode: 0o600 });
  return {
    mime: kind.mime,
    ext: kind.ext,
    bytes: buf.length,
    sha256: crypto.createHash("sha256").update(buf).digest("hex"),
    crypto: {
      kid: keyId(),
      iv: b64(body.iv), tag: b64(body.tag),
      dek: { iv: b64(wrapped.iv), tag: b64(wrapped.tag), data: b64(wrapped.data) },
    },
  };
}

/** Decrypt a stored file, checking it is the one that was sealed. */
function openFile(record) {
  requireKey();
  const c = record.crypto;
  if (c.kid !== keyId())
    throw new VaultError(500, "vault_wrong_key", "This file was sealed under a different vault key.");
  let full;
  try { full = fs.readFileSync(blobPath(record.id)); } catch {
    throw new VaultError(410, "missing", "The encrypted file is missing from storage.");
  }
  try {
    const dek = gcmOpen(masterKey(), { iv: unb64(c.dek.iv), tag: unb64(c.dek.tag), data: unb64(c.dek.data) }, `dek:${record.id}`);
    const buf = gcmOpen(dek, { iv: unb64(c.iv), tag: unb64(c.tag), data: full }, record.id);
    if (crypto.createHash("sha256").update(buf).digest("hex") !== record.sha256) throw new Error("hash");
    return buf;
  } catch {
    throw new VaultError(500, "vault_tampered", "The stored file failed its integrity check.");
  }
}

/** Delete the encrypted bytes. The record stays, marked deleted, for the audit trail. */
function destroyFile(id) {
  fs.rmSync(blobPath(id), { force: true });
}

/** Test hook: forget the memoised key so a changed env is picked up. */
const reset = () => { cachedKey = undefined; };

// Security phase 4 (#24): these tables are indexed by values that arrive in a
// request. With Object.prototype behind them, "constructor", "toString" and
// "__proto__" would all look like valid keys. No prototype, no inherited keys.
Object.setPrototypeOf(DOC_TYPES, null);
Object.setPrototypeOf(IDENTIFIERS, null);

module.exports = {
  DIR, MAX_BYTES, DOC_TYPES, IDENTIFIERS, VaultError,
  configured, sealValue, openValue, sealFile, openFile, destroyFile, sniff, reset,
};
