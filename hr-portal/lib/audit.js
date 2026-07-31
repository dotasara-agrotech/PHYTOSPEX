// Append-only audit trail — a working subset of B09 (tamper-evident audit log),
// scoped to the HR portal.
//
// HR is the one system where READS matter as much as writes: "who looked at
// whose personal record" is a DPDP question. So `record()` is called from read
// paths too, not just mutations.
//
// TAMPER EVIDENCE
// Each entry carries `prevHash` and its own `hash` over the canonical entry
// body, forming a chain. Editing or deleting an entry breaks every hash after
// it, and `verify()` reports the first index where that happens. This is
// *evidence*, not prevention — anyone who can write the JSON file can rewrite
// the whole chain. Real protection needs an append-only sink outside the app's
// trust boundary (B09 proper, Cloud Logging with a retention lock). Documented
// so nobody mistakes this for the finished control.

const crypto = require("crypto");

const GENESIS = "0".repeat(64);

const canonical = (e) =>
  JSON.stringify({
    at: e.at, actorId: e.actorId, actorEmail: e.actorEmail, actorRole: e.actorRole,
    action: e.action, subjectType: e.subjectType, subjectId: e.subjectId,
    fields: e.fields || null, outcome: e.outcome, ip: e.ip, detail: e.detail || null,
    prevHash: e.prevHash,
  });

const hashOf = (e) => crypto.createHash("sha256").update(canonical(e)).digest("hex");

function build(prevHash, entry) {
  const e = {
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    actorId: entry.actorId ?? null,
    actorEmail: entry.actorEmail ?? null,
    actorRole: entry.actorRole ?? null,
    action: entry.action,
    subjectType: entry.subjectType ?? null,
    subjectId: entry.subjectId ?? null,
    fields: entry.fields ?? null,
    outcome: entry.outcome ?? "ok",
    ip: entry.ip ?? null,
    detail: entry.detail ?? null,
    prevHash: prevHash || GENESIS,
  };
  e.hash = hashOf(e);
  return e;
}

/**
 * Walk the chain. Returns { ok, length, brokenAt } — `brokenAt` is the index of
 * the first entry whose stored hash or prevHash link does not reconcile.
 */
function verify(entries) {
  let prev = GENESIS;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e.prevHash !== prev) return { ok: false, length: entries.length, brokenAt: i, reason: "prevHash mismatch" };
    if (hashOf(e) !== e.hash) return { ok: false, length: entries.length, brokenAt: i, reason: "hash mismatch" };
    prev = e.hash;
  }
  return { ok: true, length: entries.length, brokenAt: null };
}

/** Bind the log to a store. `store` needs appendAudit(entry) and lastAuditHash(). */
function attach(store) {
  function record(req, entry) {
    const actor = (req && req.actor) || {};
    return store.appendAudit(
      build(store.lastAuditHash(), {
        actorId: actor.id ?? null,
        actorEmail: actor.email ?? null,
        actorRole: actor.role ?? null,
        ip: req && (req.ip || (req.socket && req.socket.remoteAddress)) || null,
        ...entry,
      }),
    );
  }

  /** Log a denied attempt — the entries that matter most in an investigation. */
  function denied(req, action, detail) {
    return record(req, { action, outcome: "denied", detail });
  }

  return { record, denied, verify: () => verify(store.allAudit()), GENESIS };
}

module.exports = { attach, build, verify, GENESIS };
