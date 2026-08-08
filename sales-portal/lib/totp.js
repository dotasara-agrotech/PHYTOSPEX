// B02/B04 — the sales portal's second-factor binding.
//
// The RFC-6238 implementation is `shared/identity/totp.js`. This file used to
// supply the one thing that was deliberately NOT shared: SALES_MFA_KEY, its own
// key distinct from HR's and the grower portal's, because this service moves
// money and should be the last to inherit another tier's blast radius.
//
// That separation is gone. Staff now hold one identity and ONE authenticator
// entry across all three portals (shared/identity/store.js), so the secret is
// sealed with the single IDENTITY_MFA_KEY. shared/identity/mfa.js states the
// trade and what still limits the damage — read it before assuming this file
// was merely tidied up. Of the three services this is the one where that trade
// deserves the most scepticism.
//
// Still zero dependencies — shared/identity imports node:crypto and nothing else.

module.exports = require("../../shared/identity/mfa");
