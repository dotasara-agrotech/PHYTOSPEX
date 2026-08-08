// B02/B04 — the grower portal's second-factor binding.
//
// This file used to hold a full copy of the RFC-6238 implementation that
// NOTHING IMPORTED — dead code that made the portal look like it already had a
// second factor while staff were in fact signing in with a password alone. The
// implementation then moved to `shared/identity/totp.js`, and this file kept
// one portal-specific thing: the encryption key, MFA_KEY.
//
// It no longer keeps even that. Staff hold one identity and ONE authenticator
// entry across all three portals (shared/identity/store.js), so the secret is
// sealed with the single IDENTITY_MFA_KEY. The security trade that gave up —
// three keys bought blast-radius separation between tier T2 and tier T4 — is
// spelled out in shared/identity/mfa.js. Read it before assuming this is a
// tidy-up; it is not.
//
// The re-export stays so `require("./totp")` keeps working across this portal.

module.exports = require("../shared/identity/mfa");
