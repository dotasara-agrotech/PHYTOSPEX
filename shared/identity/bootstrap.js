// B01/B04/B07 — seed ONE superadmin for the whole platform.
//
// Each portal used to seed its own first account from its own env vars
// (STAFF_PASSWORD / HR_ADMIN_PASSWORD / SALES_OWNER_PASSWORD), which produced
// three accounts, three passwords and three separate authenticator enrolments
// before anyone had done any work. Now the FIRST portal to boot creates a
// single superadmin and grants it every portal; the other two find it already
// there and leave it alone.
//
// So: set the email and password once, sign in once, enrol one authenticator,
// and that identity reaches all three portals. Everyone else is created from
// the accounts screen afterwards — see hr-portal/routes/accounts.js.
//
// The credential precedence is unchanged from B01 and still matters:
//   1. SUPERADMIN_PASSWORD_HASH  — a `salt:hash`; the plaintext never exists here
//   2. SUPERADMIN_PASSWORD_FILE  — a mounted Secret Manager file
//   3. SUPERADMIN_PASSWORD       — legacy plaintext env var; warns
//   4. nothing                   — a random password, printed ONCE to the log
//
// Whatever the source, the account is flagged `mustChangePassword`: a bootstrap
// credential is something somebody else chose, and it stays a shared secret
// until the holder replaces it.

const { loadBootstrapPassword } = require("./password");
const { LEVELS } = require("./levels");

const ALL_SERVICES = ["portal", "hr", "sales"];

/**
 * @param store    an identity store (any service — this writes across all of them)
 * @param service  the portal calling, used only for the log banner
 * @param legacy   that portal's old env var names, still honoured so an existing
 *                 deployment's configuration does not silently stop working
 */
function seedSuperadmin({ store, service, legacy = {}, log = console.log } = {}) {
  // Seed on an EMPTY STORE only. Not "no account for this service" — that would
  // mint a second superadmin the first time the sales portal booted after HR,
  // which is exactly the three-accounts problem this replaces.
  if (store._rawAccounts().length > 0) return { seeded: false };

  const email = (process.env.SUPERADMIN_EMAIL || process.env[legacy.emailEnv] || "admin@dotasaraagrotech.in").trim();

  const boot = loadBootstrapPassword({
    hashEnv: process.env.SUPERADMIN_PASSWORD_HASH ? "SUPERADMIN_PASSWORD_HASH" : legacy.hashEnv,
    fileEnv: process.env.SUPERADMIN_PASSWORD_FILE ? "SUPERADMIN_PASSWORD_FILE" : legacy.fileEnv,
    plainEnv: process.env.SUPERADMIN_PASSWORD ? "SUPERADMIN_PASSWORD" : legacy.plainEnv,
  });

  const { account } = store.create({
    email,
    name: process.env.SUPERADMIN_NAME || "Superadmin",
    passwordHash: boot.hash,
    mustChangePassword: true,
    level: "superadmin",
  });

  // Grant every portal. A superadmin who could only sign in to whichever service
  // happened to boot first would be a coin toss, not a design.
  for (const svc of ALL_SERVICES) store.setGrant(account.id, svc, { level: "superadmin" });

  log("\n────────────── PLATFORM FIRST RUN ──────────────");
  log(`  superadmin: ${email}`);
  log(`  credential source: ${boot.source}`);
  if (boot.generated) {
    log(`  password (shown once): ${boot.plain}`);
    log("  ↑ set SUPERADMIN_PASSWORD_HASH to choose your own.");
  }
  if (boot.warn) log(`  ⚠ ${boot.warn}`);
  log("  Reaches ALL THREE portals with this one login.");
  log("  It must be changed at first sign-in, and an authenticator enrolled.");
  log(`  (seeded by the ${service} portal — whichever booted first)`);
  log("────────────────────────────────────────────────\n");

  return { seeded: true, email, id: account.id };
}

module.exports = { seedSuperadmin, ALL_SERVICES, LEVELS };
