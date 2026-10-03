// Verify Firebase ID tokens, with no Firebase SDK.
//
// Growers prove they hold a phone number by completing Firebase Phone Auth in
// the app. Firebase hands them a signed ID token; this file is the server side
// that decides whether to believe it. Google sends the SMS, which is the whole
// reason for using Firebase here: delivering transactional SMS in India needs
// DLT registration with the operators, and Google already has it.
//
// WHY NOT firebase-admin: the portal depends on express and nothing else. The
// Admin SDK would pull in a few hundred packages to check a signature that
// node:crypto can check on its own, and every one of those packages would then
// sit in the supply chain of the service that holds grower accounts.
//
// A Firebase ID token is a plain RS256 JWT signed by Google. Verifying one is:
// fetch Google's public certificates, check the signature, and check the claims
// are the ones we expect. The checks below are not optional decoration — each
// is load-bearing and the file says which attack each refuses.
const crypto = require("crypto");

const CERT_URL =
  "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";

const PROJECT_ID = () => (process.env.FIREBASE_PROJECT_ID || "").trim();

/** Google rotates these; the response's max-age says for how long. */
let certCache = { keys: null, expiresAt: 0 };

async function publicKeys() {
  if (certCache.keys && Date.now() < certCache.expiresAt) return certCache.keys;

  const res = await fetch(CERT_URL);
  if (!res.ok) throw new Error(`could not fetch Google signing certs (${res.status})`);
  const certs = await res.json();

  // Honour the cache header rather than inventing a TTL. Caching too long means
  // rejecting valid tokens after a rotation; not caching means a network round
  // trip on every sign-in.
  const maxAge = /max-age=(\d+)/.exec(res.headers.get("cache-control") || "");
  const ttlMs = (maxAge ? Number(maxAge[1]) : 3600) * 1000;

  const keys = {};
  for (const [kid, pem] of Object.entries(certs)) {
    keys[kid] = new crypto.X509Certificate(pem).publicKey;
  }
  certCache = { keys, expiresAt: Date.now() + ttlMs };
  return keys;
}

const b64url = (s) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");

/**
 * Returns { uid, phoneNumber } for a token we are willing to believe, or throws.
 *
 * Throwing rather than returning null is deliberate: every caller must treat a
 * bad token as a refusal, and a null that someone forgets to check becomes an
 * unauthenticated account creation.
 */
async function verifyIdToken(token) {
  const projectId = PROJECT_ID();
  if (!projectId) throw new Error("FIREBASE_PROJECT_ID is not set");
  if (typeof token !== "string" || token.length > 8192) throw new Error("malformed token");

  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("malformed token");
  const [rawHeader, rawPayload, rawSig] = parts;

  const header = JSON.parse(b64url(rawHeader).toString("utf8"));
  const payload = JSON.parse(b64url(rawPayload).toString("utf8"));

  // ALGORITHM CONFUSION. A token is free to claim alg:"none", or to claim HS256
  // and invite us to verify it with a public key as if that key were a shared
  // secret — which anyone can do, because the key is public. Pin the algorithm
  // from OUR side and never read it from the token as an instruction.
  if (header.alg !== "RS256") throw new Error("unexpected token algorithm");
  if (!header.kid) throw new Error("token has no key id");

  const keys = await publicKeys();
  const key = keys[header.kid];
  // An unknown kid is a token signed by something that is not Google, or one
  // signed before a rotation we have already forgotten. Both are refusals.
  if (!key) throw new Error("token signed by an unknown key");

  const ok = crypto.verify(
    "RSA-SHA256",
    Buffer.from(`${rawHeader}.${rawPayload}`),
    key,
    b64url(rawSig),
  );
  if (!ok) throw new Error("token signature does not verify");

  // CROSS-PROJECT REPLAY. Google signs every Firebase project's tokens with the
  // same keys, so a valid signature proves only "some Firebase project issued
  // this" — not that ours did. Without these two checks, anyone could stand up
  // their own Firebase project, sign in there, and present the result here.
  if (payload.aud !== projectId) throw new Error("token was issued for another project");
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error("token has the wrong issuer");
  }

  const now = Math.floor(Date.now() / 1000);
  const SKEW = 60; // clock drift between Google and this container
  if (typeof payload.exp !== "number" || payload.exp <= now - SKEW) throw new Error("token has expired");
  if (typeof payload.iat !== "number" || payload.iat > now + SKEW) throw new Error("token is from the future");
  if (!payload.sub || typeof payload.sub !== "string") throw new Error("token has no subject");

  // The point of the exercise. A token from any other sign-in method carries no
  // phone_number, and accepting one would let an email sign-in masquerade as a
  // proven phone — which is the single claim this whole file exists to decide.
  if (!payload.phone_number) throw new Error("token does not prove a phone number");

  return { uid: payload.sub, phoneNumber: payload.phone_number };
}

/** Configured means "we can verify at all" — routes degrade rather than crash. */
const isConfigured = () => PROJECT_ID() !== "";

/**
 * Load keys directly, for tests.
 *
 * The alternative is tests that reach Google over the network, which makes the
 * suite fail on a train and quietly depend on a key rotation schedule nobody
 * controls. The refusals this file is really about — algorithm confusion, a
 * token minted by somebody else's Firebase project, a missing phone_number —
 * are all decided after the signature check, and testing them needs a key we
 * hold the private half of.
 */
function _setKeysForTest(keys, ttlMs = 60_000) {
  certCache = { keys, expiresAt: Date.now() + ttlMs };
}

module.exports = { verifyIdToken, isConfigured, _internals: { publicKeys, b64url, _setKeysForTest } };
