// HR portal's binding to the shared identity spine (shared/identity).
//
// The RFC-6238 implementation that used to live here now lives in
// `shared/identity/totp.js` and is shared with the sales and grower portals —
// one implementation, so a fix lands everywhere instead of drifting across
// three copies. This file is only the HR-specific binding, and the export
// surface is unchanged so routes/ and server.js did not have to move.
//
// The HR-specific part is the KEY, and it is the part that must not be shared:
// this service reads HR_MFA_KEY, never the grower portal's MFA_KEY. HR is tier
// T4 (Aadhaar/PAN/bank/salary) and a compromise of the tier-T2 grower portal
// must not yield working HR second factors.

const totp = require("../../shared/identity/totp");
const { createSecretBox } = require("../../shared/identity/secretbox");

const box = createSecretBox({
  keyEnv: "HR_MFA_KEY",
  keyFileEnv: "HR_MFA_KEY_FILE", // Secret Manager mounted as a file (B10)
});

module.exports = {
  ...totp,
  encryptSecret: box.encrypt,
  decryptSecret: box.decrypt,
  hasKey: box.hasKey,
  KEY_ENV: box.keyEnv,
};
