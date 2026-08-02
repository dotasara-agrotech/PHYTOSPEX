// B02 — the grower portal's binding to the shared identity spine.
//
// This file used to hold a full copy of the RFC-6238 implementation that
// NOTHING IMPORTED — dead code that made the portal look like it already had a
// second factor while staff were in fact signing in with a password alone. The
// implementation now lives once, in `shared/identity/totp.js`, shared with the
// HR and sales portals, and it is actually wired into staff.js.
//
// The part that must NOT be shared is the key. This service reads MFA_KEY; the
// HR portal reads HR_MFA_KEY and the sales portal SALES_MFA_KEY. This portal is
// the most exposed of the three, so a compromise of its store must not yield
// working second factors for payroll or invoicing.

const totp = require("../shared/identity/totp");
const { createSecretBox } = require("../shared/identity/secretbox");

const box = createSecretBox({
  keyEnv: "MFA_KEY",
  keyFileEnv: "MFA_KEY_FILE", // Secret Manager mounted as a file (B10)
});

module.exports = {
  ...totp,
  encryptSecret: box.encrypt,
  decryptSecret: box.decrypt,
  hasKey: box.hasKey,
  KEY_ENV: box.keyEnv,
};
