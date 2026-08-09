// I02 — audit trail for the sales portal.
//
// Money systems need an answer to "who issued this invoice, and when did the
// number get allocated". Every state change that touches a document, a serial
// or a payment is recorded here, inside the same transaction as the change
// itself where one is open — so an audit row cannot be lost while the write
// succeeds.
//
// Unlike the HR portal this is not hash-chained. The tamper-evidence there
// exists because HR holds personal data under DPDP; here the stronger control
// is that invoices are **immutable once issued** (see routes/invoices.js) —
// corrections happen via credit notes, never by editing history.
const { run, all, get } = require("./db");
const crypto = require("node:crypto");

async function record(req, entry) {
  const actor = (req && req.actor) || {};
  const id = crypto.randomUUID();
  await run(
    `INSERT INTO audit(id, at, actor_type, actor_id, actor_email, action, subject_type, subject_id, ip, meta_json)
     VALUES(?,?,?,?,?,?,?,?,?,?)`,
    id,
    new Date().toISOString(),
    entry.actorType || "staff",
    actor.id || null,
    actor.email || null,
    entry.action,
    entry.subjectType || null,
    entry.subjectId || null,
    (req && (req.headers?.["x-forwarded-for"] || req.socket?.remoteAddress)) || null,
    entry.meta ? JSON.stringify(entry.meta) : null,
  );
  return id;
}

const denied = async (req, action, meta) => record(req, { action, subjectType: "denied", meta });

const list = async (limit = 100) =>
  await all("SELECT * FROM audit ORDER BY at DESC LIMIT ?", Math.min(500, Math.max(1, limit)));

const forSubject = async (subjectType, subjectId) =>
  await all("SELECT * FROM audit WHERE subject_type = ? AND subject_id = ? ORDER BY at DESC", subjectType, subjectId);

const count = async () => (await get("SELECT COUNT(*) AS n FROM audit")).n;

module.exports = { record, denied, list, forSubject, count };
