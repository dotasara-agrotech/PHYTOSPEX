// B02/B04 — the second-factor binding every staff portal now shares.
//
// This file replaces three near-identical copies (portal/totp.js,
// hr-portal/lib/totp.js, sales-portal/lib/totp.js). Those copies existed to
// supply the ONE thing that was deliberately not shared: the encryption key.
// The grower portal read MFA_KEY, HR read HR_MFA_KEY, sales read SALES_MFA_KEY,
// so that a compromise of the tier-T2 grower portal could not yield working
// second factors for payroll or invoicing.
//
// WHY THAT CHANGED, AND WHAT IT COSTS. Staff now hold ONE identity across all
// three portals and enrol ONE authenticator entry (see store.js). One entry is
// one secret, and one secret cannot be encrypted under three different keys and
// still be readable by all three services. So there is now a single
// IDENTITY_MFA_KEY, and the blast-radius separation that
// SECURITY_ARCHITECTURE §3 bought with three keys is GONE: whatever can read
// the identity file and this key can mint codes for every portal a person
// holds.
//
// That was an explicit trade — one enrolment instead of three — and it is worth
// re-examining if the threat model changes. What still contains the damage:
//   · `access` in store.js — no grant for a service, no sign-in to it, so most
//     grower-portal operators cannot reach HR or sales at all.
//   · Per-service sessions — signing in to one portal issues no session for
//     another.
//   · The key is still separate from the DATA stores, so a leaked grower-portal
//     JSON file alone yields ciphertext and nothing else.
//
// MIGRATION: secrets enrolled before this change were sealed with the old
// per-service keys and CANNOT be read with IDENTITY_MFA_KEY. Run
// scripts/ops/migrate-identity.js, which re-encrypts them; it is the only thing
// that needs the old keys, and it needs them exactly once.

const totp = require("./totp");
const { enrolmentPayload } = require("./enrolment");
const { createSecretBox } = require("./secretbox");

const box = createSecretBox({
  keyEnv: "IDENTITY_MFA_KEY",
  keyFileEnv: "IDENTITY_MFA_KEY_FILE", // Secret Manager mounted as a file (B10)
});

module.exports = {
  ...totp,
  enrolmentPayload,
  encryptSecret: box.encrypt,
  decryptSecret: box.decrypt,
  hasKey: box.hasKey,
  reset: box.reset,
  KEY_ENV: box.keyEnv,
};
