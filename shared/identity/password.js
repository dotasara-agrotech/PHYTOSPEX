// Password hashing (scrypt) + session token generation. node:crypto only.
//
// scrypt is memory-hard, ships with Node, and needs no native build — which is
// what lets every portal keep its zero-dependency posture in the auth path.
// Stored form is `salt:hash`, both hex.
//
// Minimum length is a POLICY, not a primitive, so it lives with the caller:
// the HR and sales portals both require 12+ because they hold PII and money.

const crypto = require("node:crypto");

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

module.exports = { hashPassword, verifyPassword, newToken, KEYLEN };
