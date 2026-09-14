#!/usr/bin/env node
/**
 * Check that the HR store is intact, and take a copy of it.
 *
 * WHY THIS EXISTS. The portal has had a tamper-evident audit chain since its
 * first commit and nothing ever checked it. `GET /api/v1/audit/verify` reports
 * a broken chain perfectly well and is only reached by a human who already
 * suspects something — which is the wrong order. A control nobody runs is
 * decoration.
 *
 * WHY IT READS THE FILE RATHER THAN CALLING THE API. Two reasons, and the
 * second is the important one:
 *
 *   1. That endpoint needs an hr_admin session that has passed MFA. A scheduler
 *      cannot hold a TOTP secret, and the alternative — an unauthenticated
 *      "integrity" endpoint on a tier-T4 service — is a new public surface on
 *      the most sensitive thing we run, to save reading a file we already have.
 *
 *   2. The failure this is actually watching for is a TRUNCATED STORE. Every
 *      write rewrites hr-store.json whole, onto a gcsfuse mount, and
 *      writeFileSync there is not atomic — an instance killed mid-write can
 *      leave a half-file. A running service would fail to boot on that, so
 *      asking the service is asking the wrong thing. The bytes on disk are the
 *      subject, so the bytes on disk are what this opens.
 *
 * WHAT IT DOES NOT DO. It does not repair anything, and it cannot prove the
 * chain was never rewritten: anyone who can write the store can recompute every
 * hash in it, which is the standing caveat on B09 and is not softened by
 * checking more often. What it catches is corruption, truncation, and a chain
 * broken by an edit that did not bother to recompute — which is the realistic
 * failure, not a patient forger.
 *
 *   node ops/verify-store.js                          # check only
 *   node ops/verify-store.js --backup gs-mount/backups
 *   node ops/verify-store.js --json                   # one structured line
 *
 * Exit 0 healthy, 1 a problem worth waking somebody for.
 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { verify } = require("../lib/audit");

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? null : args[i + 1] ?? true;
};
const JSON_OUT = args.includes("--json");

const STORE = process.env.HR_STORE_FILE
  || path.join(process.env.HR_DATA_DIR || path.join(__dirname, "..", "data"), "hr-store.json");

/** Collections db.js expects. A store missing one of these is not a store. */
const EXPECTED = [
  "sessions", "employees", "leaveTypes", "leaveRequests", "attendance", "assets",
  "lifecycle", "letterCopy", "holidays", "documents", "careerForm", "applications",
  "audit", "settings",
];

// Two lists, deliberately. A broken chain or a store that will not parse is
// somebody's evening; an application that outlived its résumé is worth knowing
// and is not. Collapsing them would mean either paging on housekeeping or
// burying corruption in it — and the second is how a check stops being read.
const problems = [];
const warnings = [];
const facts = {};
/** The store's bytes, kept from the verification so the backup reuses them. */
let contents = null;

function main() {
  // --- the file is there and readable at all
  let raw;
  try {
    raw = fs.readFileSync(STORE, "utf8");
  } catch (e) {
    problems.push(`The store could not be read: ${e.message}`);
    return;
  }
  facts.bytes = Buffer.byteLength(raw);
  contents = raw;
  facts.sha256 = crypto.createHash("sha256").update(raw).digest("hex");
  facts.modifiedAt = fs.statSync(STORE).mtime.toISOString();

  if (!facts.bytes) {
    problems.push("The store is zero bytes. That is a truncated write, not an empty deployment.");
    return;
  }

  // --- it parses. This is the truncation check, and the whole reason the
  // bytes are read rather than the service asked.
  let store;
  try {
    store = JSON.parse(raw);
  } catch (e) {
    problems.push(
      `The store is not valid JSON — almost certainly a write cut short (${e.message}). ` +
      "Recover the previous generation from object versioning before anything writes again.",
    );
    return;
  }

  // --- it is shaped like a store
  const missing = EXPECTED.filter((k) => store[k] === undefined);
  if (missing.length)
    problems.push(`Collections absent from the store: ${missing.join(", ")}.`);

  facts.employees = (store.employees || []).length;
  facts.applications = (store.applications || []).length;
  facts.documents = (store.documents || []).length;
  facts.auditEntries = (store.audit || []).length;

  // --- the chain
  const chain = verify(store.audit || []);
  facts.chainOk = chain.ok;
  facts.chainLength = chain.length;
  if (!chain.ok) {
    facts.brokenAt = chain.brokenAt;
    const e = (store.audit || [])[chain.brokenAt] || {};
    problems.push(
      `The audit chain breaks at entry ${chain.brokenAt} of ${chain.length} (${chain.reason})` +
      `${e.at ? `, recorded ${e.at}` : ""}${e.action ? `, action "${e.action}"` : ""}. ` +
      "An entry has been edited or removed since it was written.",
    );
  }

  // --- the register's own claim, checked cheaply: a document that says it was
  // issued should carry the hash of what was issued. A register entry with no
  // sha256 cannot answer "did we issue this?", which is the only question it
  // exists to answer.
  const unverifiable = (store.documents || []).filter((d) => !d.sha256 && !d.revokedAt);
  if (unverifiable.length)
    warnings.push(`${unverifiable.length} issued document(s) carry no SHA-256 and cannot be verified later.`);

  // --- résumés the store references but that are not on disk. Not fatal, and
  // worth saying: it means an application outlived its attachment.
  const resumeDir = process.env.HR_RESUME_DIR
    || path.join(process.env.HR_DATA_DIR || path.join(__dirname, "..", "data"), "resumes");
  const withResume = (store.applications || []).filter((a) => a && a.resume && a.resume.storedAs);
  const orphaned = withResume.filter((a) => !fs.existsSync(path.join(resumeDir, a.resume.storedAs)));
  facts.resumes = withResume.length;
  facts.resumesMissing = orphaned.length;
  if (orphaned.length)
    warnings.push(
      `${orphaned.length} application(s) reference a résumé that is not on disk — the record outlived its ` +
      "attachment. Expected after an erasure that was interrupted, or before D01 on ephemeral storage.",
    );
}

/**
 * Copy the store aside, named by the day and its own hash.
 *
 * WRITES THE BYTES RATHER THAN COPYING THE FILE. copyFileSync is the obvious
 * call and fails on gcsfuse with EPERM — it asks for a copy-on-write or a
 * mode-preserving copy that a bucket does not implement. That is invisible on a
 * laptop, where the test passed, and showed up on the first real run. The bytes
 * are already in memory from the verification, so writing them is both correct
 * and one syscall cheaper.
 */
function backup(dir, raw) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const day = new Date().toISOString().slice(0, 10);
    const name = `hr-store-${day}-${String(facts.sha256 || "unknown").slice(0, 12)}.json`;
    const target = path.join(dir, name);
    // Same hash as an existing copy means nothing changed since the last run —
    // writing it again would just churn object versions.
    if (fs.existsSync(target)) return { skipped: "identical copy already taken today" };
    fs.writeFileSync(target, raw);
    return { written: target, bytes: Buffer.byteLength(raw) };
  } catch (e) {
    return { failed: e.message };
  }
}

main();

const dest = flag("--backup");
// A backup of a store that does not parse is a backup of corruption, and would
// push the last good copy further down the retention window.
if (dest && typeof dest === "string" && problems.length === 0) {
  facts.backup = backup(dest, contents);
  // A backup that silently fails is worse than none: it reads as protection
  // that is not there. The first real run failed exactly this way and the job
  // still reported success.
  if (facts.backup.failed)
    problems.push(`The store verified but could not be copied to ${dest}: ${facts.backup.failed}`);
} else if (dest) {
  facts.backup = { skipped: "store did not verify — nothing copied" };
}

const ok = problems.length === 0;
const report = { check: "hr-store-integrity", ok, store: STORE, ...facts, problems, warnings };

if (JSON_OUT) {
  // One line, so Cloud Logging indexes it as structured data and an alert
  // policy can match on jsonPayload.ok.
  console.log(JSON.stringify({ severity: ok ? "INFO" : "ERROR", ...report }));
} else {
  console.log(`HR store integrity — ${ok ? "OK" : "PROBLEM"}`);
  console.log(`  file          ${STORE}`);
  console.log(`  size          ${facts.bytes ?? "?"} bytes, modified ${facts.modifiedAt ?? "?"}`);
  console.log(`  audit chain   ${facts.chainOk ? `intact, ${facts.chainLength} entries` : "BROKEN"}`);
  console.log(`  holds         ${facts.employees ?? 0} employee(s), ${facts.applications ?? 0} application(s), ${facts.documents ?? 0} document(s)`);
  if (facts.resumes !== undefined) console.log(`  résumés       ${facts.resumes} referenced, ${facts.resumesMissing} missing`);
  if (facts.backup) console.log(`  backup        ${JSON.stringify(facts.backup)}`);
  for (const p of problems) console.log(`  PROBLEM       ${p}`);
  for (const w of warnings) console.log(`  note          ${w}`);
}

process.exit(ok ? 0 : 1);
