// I32 — making a retry safe on a route that moves stock.
//
// THE PROBLEM THIS EXISTS FOR. Dispatch allocates a challan number from a
// gapless sequence and moves every unit on the invoice to `dispatched`. Send it
// twice and you get two challan numbers for one consignment and an audit trail
// that says the same goods left twice. On a warehouse connection that is not a
// hypothetical: the request arrives, the reply does not, and the operator — or
// the offline queue — sends it again because from where they are standing
// nothing happened.
//
// THE KEY IS MINTED BY THE CLIENT, before the request is first attempted, and
// travels with it through however many retries it takes. A server-generated key
// would be useless here: the whole failure mode is that the client never heard
// back, so it cannot have been told what its key was.
//
// WHY THE KEY IS RESERVED BEFORE THE HANDLER RUNS. Two copies of one request can
// be in flight at once — a queue that retries while the original is still
// travelling, or an operator who taps twice. Writing the record only after the
// work is done leaves a window in which both copies pass the "have I seen this?"
// check and both dispatch. So the row is inserted first, in state `running`, and
// the insert itself is the lock: whoever loses the race is told to wait rather
// than being allowed through.
//
// A KEY REUSED FOR A DIFFERENT REQUEST IS REFUSED, not quietly answered with the
// old result. That is a client bug — the same key on a different body means the
// caller has lost track of what it sent — and answering it with somebody else's
// response would be the worst possible outcome on a screen that moves stock.
const crypto = require("crypto");

const { get, run } = require("./db");
const { fail } = require("./http");
const { uid, nowIso } = require("./auth");

/** Keys older than this are somebody's abandoned queue, not a live retry. */
const RETENTION_HOURS = 72;

const clean = (s) => String(s ?? "").trim();
const hashOf = (scope, req) =>
  crypto.createHash("sha256")
    .update(JSON.stringify([scope, req.params || {}, req.body || {}]))
    .digest("hex");

/**
 * Wrap a handler so a repeat of the same request returns the first answer
 * instead of doing the work again.
 *
 * Unkeyed requests pass straight through: this is opt-in per client, and a
 * caller that does not retry does not need a key. Every route it guards is
 * still exactly as safe as it was for those callers.
 */
function idempotent(scope, handler) {
  return async function guarded(req, res, next) {
    const key = clean(req.headers["idempotency-key"]);
    if (!key) return handler(req, res, next);
    if (key.length > 200) return fail(res, 400, "invalid", "Idempotency-Key is too long.");

    const hash = hashOf(scope, req);
    const actorId = (req.actor && req.actor.id) || null;
    const prior = await get("SELECT * FROM idempotency WHERE key = ?", key);

    if (prior) {
      if (prior.request_hash !== hash)
        return fail(res, 409, "key_reused",
          "That Idempotency-Key was already used for a different request. Mint a new key per operation.");
      // One person's key must not replay another person's answer, even if they
      // somehow guessed it.
      if (prior.actor_id && actorId && prior.actor_id !== actorId)
        return fail(res, 409, "key_reused", "That Idempotency-Key belongs to a different session.");
      if (prior.state === "running")
        return fail(res, 409, "in_flight",
          "That request is still being processed. Wait a moment and retry the same key — do not mint a new one.");
      res.writeHead(prior.status_code, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store, private",
        // So a client can tell "this already happened" from "this just
        // happened" — the difference matters when deciding what to show the
        // person holding the scanner.
        "idempotent-replay": "true",
      });
      return res.end(prior.response_json);
    }

    // Reserve the key. A duplicate arriving now loses the primary-key race and
    // is answered above rather than executing.
    try {
      await run(
        "INSERT INTO idempotency(key, scope, actor_id, request_hash, state, created_at) VALUES(?,?,?,?,?,?)",
        key, scope, actorId, hash, "running", nowIso(),
      );
    } catch {
      return fail(res, 409, "in_flight",
        "That request is already being processed. Retry the same key in a moment.");
    }

    // Capture what the handler answers, so the next attempt can be given the
    // same thing. writeHead/end are intercepted rather than the handlers being
    // rewritten to return values: every route in this service responds through
    // lib/http's json()/fail(), which is exactly this pair.
    const origWriteHead = res.writeHead.bind(res);
    const origEnd = res.end.bind(res);
    let status = 200;
    let settled = false;

    res.writeHead = (s, headers) => { status = s; return origWriteHead(s, headers); };
    res.end = (body) => {
      if (settled) return origEnd(body);
      settled = true;
      const text = body == null ? "" : String(body);
      // Fire-and-forget: the response is already correct for THIS caller, and
      // failing to record it must not turn a successful dispatch into an error.
      // The cost of that write failing is a retry that does the work twice,
      // which is the situation before this file existed.
      run(
        "UPDATE idempotency SET state=?, status_code=?, response_json=?, completed_at=? WHERE key=?",
        "done", status, text, nowIso(), key,
      ).catch(() => {});
      return origEnd(text);
    };

    try {
      return await handler(req, res, next);
    } catch (e) {
      // A handler that threw never produced an answer worth replaying. Drop the
      // reservation so the client can genuinely retry rather than being told
      // forever that its request is in flight.
      await run("DELETE FROM idempotency WHERE key = ? AND state = ?", key, "running").catch(() => {});
      throw e;
    }
  };
}

/** Drop reservations older than the retention window. */
async function sweep(now = new Date()) {
  const cutoff = new Date(now.getTime() - RETENTION_HOURS * 3600_000).toISOString();
  const r = await run("DELETE FROM idempotency WHERE created_at < ?", cutoff);
  return (r && r.rowCount) || 0;
}

module.exports = { idempotent, sweep, hashOf, RETENTION_HOURS, uid };
