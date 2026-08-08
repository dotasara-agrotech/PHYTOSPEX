// B02/B10 — encryption at rest for second-factor secrets (AES-256-GCM).
//
// Each service constructs its OWN box with its OWN key env names. That is not
// ceremony: the HR portal (tier T4, Aadhaar/PAN/bank) and the grower portal
// (tier T2) must not share a key, or a compromise of the low tier yields
// working second factors for the high one. Same reasoning puts the sales portal
// — which moves money — on a third key.
//
//   const box = createSecretBox({ keyEnv: "SALES_MFA_KEY", keyFileEnv: "SALES_MFA_KEY_FILE" });
//
// Without a key the secret is stored in plain text and `hasKey()` returns false
// so the service can warn loudly at startup. That degradation is deliberate:
// refusing to boot would leave a portal unreachable over a missing env var,
// while a silent plaintext fallback with no signal would be worse. The caller
// is expected to surface the warning — see sales-portal/server.js.

const crypto = require("node:crypto");
const fs = require("node:fs");

function createSecretBox({ keyEnv, keyFileEnv, env = process.env } = {}) {
  if (!keyEnv) throw new Error("createSecretBox requires keyEnv — services must not share a key by accident.");

  // Loaded lazily and memoised: a service may set the variable after this
  // module is required (test harnesses do), and reading it at require-time
  // silently produced an unencrypted store in that case.
  let cached;
  function key() {
    if (cached !== undefined) return cached;
    let raw = null;
    if (keyFileEnv && env[keyFileEnv]) {
      // Secret Manager mounted as a file.
      try { raw = fs.readFileSync(env[keyFileEnv], "utf8").trim(); } catch { raw = null; }
    }
    if (!raw && env[keyEnv]) raw = String(env[keyEnv]).trim();
    // Accept hex/base64 of any length; derive a stable 32-byte key.
    cached = raw ? crypto.createHash("sha256").update(raw).digest() : null;
    return cached;
  }

  function encrypt(plain) {
    const k = key();
    if (!k) return { v: 0, s: plain };                 // no key → stored as-is
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv("aes-256-gcm", k, iv);
    const enc = Buffer.concat([c.update(String(plain), "utf8"), c.final()]);
    return { v: 1, iv: iv.toString("base64"), t: c.getAuthTag().toString("base64"), s: enc.toString("base64") };
  }

  function decrypt(stored) {
    if (!stored) return null;
    if (typeof stored === "string") return stored;     // legacy plain string
    if (stored.v !== 1) return stored.s;
    const k = key();
    if (!k) return null;                               // encrypted but key missing
    try {
      const d = crypto.createDecipheriv("aes-256-gcm", k, Buffer.from(stored.iv, "base64"));
      d.setAuthTag(Buffer.from(stored.t, "base64"));
      return Buffer.concat([d.update(Buffer.from(stored.s, "base64")), d.final()]).toString("utf8");
    } catch { return null; }                           // wrong key or tampered ciphertext
  }

  return {
    encrypt,
    decrypt,
    hasKey: () => key() != null,
    /** Test hook: forget the memoised key so a changed env is picked up. */
    reset: () => { cached = undefined; },
    keyEnv,
  };
}

module.exports = { createSecretBox };
