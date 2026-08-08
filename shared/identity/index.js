// B04 (foundation) — the shared staff-identity spine.
//
// One implementation of password hashing, TOTP, secret encryption and the
// session state machine, consumed by every staff portal:
//
//   hr-portal     tier T4, Express,   key HR_MFA_KEY
//   sales-portal  tier T4, node:http, key SALES_MFA_KEY
//   portal        tier T2, Express,   key MFA_KEY
//
// Nothing here imports a web framework or a database, which is why a
// zero-dependency node:http service and an Express service can share it
// unchanged. Each service keeps its own store, its own session namespace and
// its own encryption key (standing principle 2 — separate origins); what they
// stop keeping is their own copy of the crypto.
//
// B04 proper — a single `id.` front door with one sign-in for all three — is
// the HTTP layer on top of this. Doing the shared library first means that
// service, when it exists, has no auth logic of its own to get wrong, and the
// portals are not left single-factor while it is built.

const totp = require("./totp");
const qr = require("./qr");
const password = require("./password");
const session = require("./session");
const { createSecretBox } = require("./secretbox");

module.exports = { totp, qr, password, session, createSecretBox };
