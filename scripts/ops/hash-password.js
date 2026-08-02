#!/usr/bin/env node
// B01/B10 — turn a password into the `salt:hash` form the portals accept as a
// bootstrap credential, so a PLAINTEXT password never has to exist in deploy
// configuration.
//
//   node scripts/ops/hash-password.js                 # prompts, input hidden
//   node scripts/ops/hash-password.js --generate      # invents a strong one
//
// Then set the matching *_PASSWORD_HASH variable from Secret Manager:
//
//   STAFF_PASSWORD_HASH         grower portal   (portal/)
//   SALES_OWNER_PASSWORD_HASH   sales portal    (sales-portal/)
//   HR_ADMIN_PASSWORD_HASH      HR portal       (hr-portal/)
//
// Why this exists: `--set-env-vars STAFF_PASSWORD=hunter2` puts the password in
// the service description, in `gcloud describe` output, in deploy logs, in
// anyone's shell history, and in `ps` on the instance. The hash gives none of
// that away, and the account is flagged `mustChangePassword` regardless of
// source — the bootstrap credential is meant to be replaced, not kept.
//
// The password itself is NEVER echoed back or written anywhere by this script.

const readline = require("node:readline");
const crypto = require("node:crypto");
const { hashPassword } = require("../../shared/identity/password");

const args = process.argv.slice(2);
const wantsHelp = args.includes("--help") || args.includes("-h");
const generate = args.includes("--generate") || args.includes("-g");

if (wantsHelp) {
  console.log(`
Usage: node scripts/ops/hash-password.js [--generate]

  (no flags)   prompt for a password; input is not echoed
  --generate   invent a 24-character password and print it ONCE

Output is a "salt:hash" string for the relevant *_PASSWORD_HASH variable.
`.trim());
  process.exit(0);
}

// Piped input (CI, a test, `printf ... |`) is read ONCE, up front. Creating a
// readline per prompt closed stdin after the first line, so the confirmation
// prompt never resolved and the script exited silently having printed nothing.
let pipedLines = null;
function nextPipedLine() {
  if (pipedLines === null) {
    let raw = "";
    try { raw = require("node:fs").readFileSync(0, "utf8"); } catch { raw = ""; }
    pipedLines = raw.split("\n");
  }
  return pipedLines.length ? pipedLines.shift() : "";
}

/** Read a line without echoing it. Falls back to a visible prompt if not a TTY. */
function promptHidden(question) {
  return new Promise((resolve) => {
    const input = process.stdin;
    if (!input.isTTY) {
      resolve(nextPipedLine());
      return;
    }
    const rl = readline.createInterface({ input, output: process.stdout, terminal: true });
    const onData = (ch) => {
      // Repaint the prompt without the typed characters.
      if (["\n", "\r", ""].includes(ch.toString())) return;
      readline.clearLine(process.stdout, 0);
      readline.cursorTo(process.stdout, 0);
      process.stdout.write(question);
    };
    input.on("data", onData);
    rl.question(question, (a) => {
      input.removeListener("data", onData);
      rl.close();
      process.stdout.write("\n");
      resolve(a);
    });
  });
}

(async () => {
  let password;

  if (generate) {
    password = crypto.randomBytes(18).toString("base64url"); // 24 chars
    console.log("\nGenerated password (shown once — store it in your password manager):");
    console.log(`  ${password}\n`);
  } else {
    password = (await promptHidden("Password: ")).trim();
    if (!password) {
      console.error("No password entered.");
      process.exit(1);
    }
    // 12 is the floor the HR and sales portals enforce on a chosen password;
    // a bootstrap credential should not be weaker than what it will become.
    if (password.length < 12) {
      console.error(`Too short (${password.length} chars). Use at least 12 — this is an admin credential.`);
      process.exit(1);
    }
    const confirm = (await promptHidden("Confirm:  ")).trim();
    if (confirm !== password) {
      console.error("Passwords do not match.");
      process.exit(1);
    }
  }

  console.log(hashPassword(password));
  console.log(`
Set it as one of:
  STAFF_PASSWORD_HASH        (grower portal)
  SALES_OWNER_PASSWORD_HASH  (sales portal)
  HR_ADMIN_PASSWORD_HASH     (HR portal)

Mount it from Secret Manager rather than --set-env-vars, and remember the
account still must change this password at first sign-in.`.trim());
})();
