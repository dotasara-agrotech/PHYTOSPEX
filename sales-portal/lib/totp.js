// B02 — the sales portal's binding to the shared identity spine.
//
// The RFC-6238 implementation is `shared/identity/totp.js`, shared with the HR
// and grower portals. This file supplies only what must NOT be shared: the
// encryption key for second-factor secrets at rest.
//
// SALES_MFA_KEY is its own key, distinct from HR_MFA_KEY and the grower
// portal's MFA_KEY. Three services, three keys: a compromise of one store must
// not yield working second factors for another. This service moves money, so
// it is the last one that should inherit another tier's blast radius.
//
// Still zero dependencies — shared/identity imports node:crypto and nothing else.

const totp = require("../../shared/identity/totp");
const { createSecretBox } = require("../../shared/identity/secretbox");

const box = createSecretBox({
  keyEnv: "SALES_MFA_KEY",
  keyFileEnv: "SALES_MFA_KEY_FILE", // Secret Manager mounted as a file (B10)
});

module.exports = {
  ...totp,
  encryptSecret: box.encrypt,
  decryptSecret: box.decrypt,
  hasKey: box.hasKey,
  KEY_ENV: box.keyEnv,
};
