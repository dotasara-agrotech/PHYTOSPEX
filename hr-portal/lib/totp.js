// B02/B04 — the HR portal's second-factor binding.
//
// The RFC-6238 implementation lives in `shared/identity/totp.js`. This file
// used to supply the one thing that was deliberately NOT shared: HR_MFA_KEY,
// kept distinct because HR is tier T4 (Aadhaar/PAN/bank/salary) and a
// compromise of the tier-T2 grower portal must not yield working HR factors.
//
// That separation is gone. Staff now hold one identity and ONE authenticator
// entry across all three portals (shared/identity/store.js), so the secret is
// sealed with the single IDENTITY_MFA_KEY. shared/identity/mfa.js states the
// trade and what still limits the damage — read it before assuming this file
// was merely tidied up.
//
// The re-export stays so `require("../lib/totp")` keeps working across routes/.

module.exports = require("../../shared/identity/mfa");
