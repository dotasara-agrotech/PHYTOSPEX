// Password hashing (scrypt) + session token generation. node:crypto only.
//
// scrypt is memory-hard, ships with Node, and needs no native build — which is
// what lets every portal keep its zero-dependency posture in the auth path.
// Stored form is `salt:hash`, both hex.
//
// Minimum length is a POLICY, not a primitive, so it lives with the caller:
// the HR and sales portals both require 12+ because they hold PII and money.

const crypto = require("node:crypto");
const fs = require("node:fs");

const KEYLEN = 64;

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, KEYLEN).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || typeof stored !== "string" || !stored.includes(":")) return false;
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const test = crypto.scryptSync(password, salt, KEYLEN).toString("hex");
  const a = Buffer.from(hash, "hex");
  const b = Buffer.from(test, "hex");
  // Length check first: timingSafeEqual throws on a length mismatch.
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** 192-bit opaque session token. */
const newToken = () => crypto.randomBytes(24).toString("hex");

/**
 * B01 — resolve a first-run bootstrap credential without requiring a plaintext
 * password in deploy configuration.
 *
 * Preference order, best first:
 *   1. `hashEnv`  — an already-hashed `salt:hash`. The service never sees, and
 *                   cannot log, the plaintext. This is the one to use in Cloud
 *                   Run; put it in Secret Manager.
 *   2. `fileEnv`  — a path to a mounted secret file. The plaintext exists, but
 *                   only in the container filesystem, not in `--set-env-vars`,
 *                   not in `gcloud describe`, not in a process listing.
 *   3. `plainEnv` — the legacy path. Works, and warns, because a password in an
 *                   env var is visible to anyone who can read the service
 *                   config and to every `ps` on the box.
 *   4. nothing    — generate one and print it exactly once.
 *
 * A hard failure is deliberately NOT the behaviour for (3): refusing to boot
 * over a deprecated-but-working credential would take a portal offline to make
 * a point. It warns loudly instead, and the account is flagged
 * `mustChangePassword` regardless of source — see session.evaluate().
 */
function loadBootstrapPassword({ hashEnv, fileEnv, plainEnv, env = process.env } = {}) {
  if (hashEnv && env[hashEnv]) {
    const stored = String(env[hashEnv]).trim();
    if (!/^[0-9a-f]+:[0-9a-f]+$/i.test(stored))
      throw new Error(`${hashEnv} is not a valid "salt:hash" — generate it with scripts/ops/hash-password.js`);
    return { hash: stored, source: hashEnv, plain: null, generated: false, warn: null };
  }

  if (fileEnv && env[fileEnv]) {
    let raw = null;
    try { raw = fs.readFileSync(env[fileEnv], "utf8").trim(); } catch { raw = null; }
    if (raw)
      return { hash: hashPassword(raw), source: fileEnv, plain: null, generated: false, warn: null };
    // Falling through silently would quietly generate a random password while
    // the operator believes their mounted secret is in use.
    throw new Error(`${fileEnv} points at ${env[fileEnv]}, which could not be read.`);
  }

  if (plainEnv && env[plainEnv]) {
    // In production this is a hard failure, which is what makes "no plain
    // STAFF_PASSWORD" true rather than aspirational. It costs nothing in
    // running systems: the bootstrap path only executes when the account store
    // is EMPTY, so an existing deployment never reaches this line. Only a fresh
    // production deploy is affected, and that is exactly the moment to get the
    // credential right. Dev and test keep the convenient path, with a warning.
    if (String(env.NODE_ENV || "").toLowerCase() === "production")
      throw new Error(
        `${plainEnv} holds a plaintext password and NODE_ENV=production. ` +
        `Use ${hashEnv || "a password hash"} (generate one with scripts/ops/hash-password.js) ` +
        `or ${fileEnv || "a mounted secret file"}, from Secret Manager (B01/B10).`,
      );
    return {
      hash: hashPassword(String(env[plainEnv])),
      source: plainEnv,
      plain: null,
      generated: false,
      warn: `${plainEnv} holds a plaintext password. It is visible in the service config and in process listings — prefer ${hashEnv || "a hash"} or ${fileEnv || "a mounted secret file"} (B01/B10). This is REFUSED when NODE_ENV=production.`,
    };
  }

  const generated = crypto.randomBytes(12).toString("base64url");
  return { hash: hashPassword(generated), source: "generated", plain: generated, generated: true, warn: null };
}

module.exports = { hashPassword, verifyPassword, newToken, loadBootstrapPassword, KEYLEN };
