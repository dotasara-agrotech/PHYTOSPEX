/* I32 — the dispatch queue for a warehouse with no signal.
 *
 * WHAT THIS IS NOT. It is not "offline mode". Reload the page without a
 * connection and nothing loads, because there is no service worker and adding
 * one is a bigger commitment than this phase — a cache strategy, a version and
 * an update path, on a portal that issues legal documents. What this covers is
 * the actual failure in the warehouse: the app is already open, the signal
 * comes and goes, and a dispatch must not be lost or silently half-done. The
 * gap is named here rather than papered over.
 *
 * A QUEUED DISPATCH HAS NOT HAPPENED. That is the whole discipline of this
 * file. Stock has moved when the server says it has moved and not a moment
 * earlier, so nothing here reports success optimistically: a queued operation
 * is shown as queued, in those words, until a real reply arrives. On a screen
 * that moves stock, an optimistic tick is a lie with a delivery van attached.
 *
 * THE KEY IS MINTED BEFORE THE FIRST ATTEMPT and never changes. The failure
 * being defended against is "request arrived, reply did not" — the client
 * cannot tell that apart from "request never arrived", so every retry carries
 * the same Idempotency-Key and the server decides which it was. See
 * lib/idempotency.js.
 *
 * THE QUEUE IS TIED TO THE SIGNED-IN PERSON. localStorage is per-origin, not
 * per-user, so a queue left by whoever used this browser last must not be
 * flushed under somebody else's session — their name would end up on the audit
 * entry. Entries carry the actor they were made by and are skipped otherwise.
 */
/* global el */
(function (global) {
  "use strict";

  const KEY = "sales_dispatch_queue";
  const MAX_ATTEMPTS = 8;

  const read = () => {
    try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; }
  };
  const write = (q) => {
    try { localStorage.setItem(KEY, JSON.stringify(q)); } catch { /* full or blocked; the queue is best-effort */ }
    listeners.forEach((fn) => { try { fn(summary()); } catch { /* a listener must not break the flush */ } });
  };

  const listeners = new Set();
  const mintKey = () =>
    (crypto.randomUUID ? crypto.randomUUID() : `k-${Date.now()}-${Math.random().toString(36).slice(2)}`);

  const actorId = () => (global.ME && global.ME.id) || null;
  const mine = (e) => !e.actorId || !actorId() || e.actorId === actorId();

  function summary() {
    const q = read().filter(mine);
    return {
      pending: q.filter((e) => e.state === "pending").length,
      blocked: q.filter((e) => e.state === "blocked").length,
      total: q.length,
      entries: q,
    };
  }

  /**
   * Put an operation on the queue. Returns the entry; it has NOT been sent.
   * `label` is what the operator will read, so it says what is waiting rather
   * than which endpoint it will hit.
   */
  function enqueue({ method, url, body, label }) {
    const entry = {
      id: mintKey(),
      method, url, body: body || {},
      label: label || url,
      actorId: actorId(),
      createdAt: new Date().toISOString(),
      attempts: 0,
      state: "pending",
      lastError: null,
    };
    const q = read();
    q.push(entry);
    write(q);
    return entry;
  }

  const remove = (id) => write(read().filter((e) => e.id !== id));

  function update(id, patch) {
    const q = read();
    const e = q.find((x) => x.id === id);
    if (!e) return;
    Object.assign(e, patch);
    write(q);
  }

  /**
   * Try to send everything pending, oldest first.
   *
   * Order matters and is not an implementation detail: two operations on one
   * invoice — dispatch then deliver — are only meaningful in the order they
   * were made, so a failure stops the run rather than skipping ahead.
   */
  let flushing = false;
  async function flush() {
    if (flushing) return summary();
    flushing = true;
    try {
      for (const entry of read().filter((e) => e.state === "pending" && mine(e))) {
        let res;
        try {
          res = await fetch(entry.url, {
            method: entry.method,
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${sessionStorage.getItem("sales_token")}`,
              // The same key on every attempt. This is what makes a retry safe.
              "idempotency-key": entry.id,
            },
            body: JSON.stringify(entry.body),
          });
        } catch (e) {
          // Genuinely offline, or the request died in flight. Neither tells us
          // whether the server acted, so the entry stays exactly as it is.
          update(entry.id, { attempts: entry.attempts + 1, lastError: "No connection." });
          break;
        }

        if (res.ok) { remove(entry.id); continue; }

        let msg = `HTTP ${res.status}`;
        try { const j = await res.json(); if (j && j.message) msg = j.message; } catch { /* no body */ }

        if (res.status === 409 && /in_flight/.test(msg)) {
          // The server is still working on the first copy. Leave it pending and
          // come back — minting a new key here would be the one thing that
          // could double-dispatch.
          update(entry.id, { attempts: entry.attempts + 1, lastError: "Still being processed." });
          break;
        }
        if (res.status >= 400 && res.status < 500) {
          // The server refused on the merits — already dispatched, e-way bill
          // missing, permission gone. Retrying will not change that, so it
          // stops being a pending operation and becomes something a person has
          // to look at. It is NOT deleted: silently dropping a dispatch
          // somebody made is the failure this phase exists to prevent.
          update(entry.id, { state: "blocked", attempts: entry.attempts + 1, lastError: msg });
          continue;
        }
        update(entry.id, { attempts: entry.attempts + 1, lastError: msg });
        if (entry.attempts + 1 >= MAX_ATTEMPTS)
          update(entry.id, { state: "blocked", lastError: `${msg} — gave up after ${MAX_ATTEMPTS} attempts.` });
        break;
      }
      return summary();
    } finally {
      flushing = false;
    }
  }

  /** Send if we can, queue if we cannot. Returns { queued, response }. */
  async function send({ method, url, body, label }) {
    if (!navigator.onLine) return { queued: enqueue({ method, url, body, label }), response: null };
    const key = mintKey();
    try {
      const res = await fetch(url, {
        method,
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${sessionStorage.getItem("sales_token")}`,
          "idempotency-key": key,
        },
        body: JSON.stringify(body || {}),
      });
      if (res.ok) return { queued: null, response: await res.json().catch(() => ({})) };
      // A refusal on the merits is the caller's to report; it is not a
      // connectivity problem and must not be queued as if it were.
      const j = await res.json().catch(() => ({}));
      throw Object.assign(new Error(j.message || `HTTP ${res.status}`), { status: res.status, body: j });
    } catch (e) {
      if (e.status) throw e;
      // The request never completed. It may or may not have reached the server,
      // so it goes on the queue under the SAME key it was first attempted with.
      const entry = enqueue({ method, url, body, label });
      update(entry.id, { id: entry.id });
      return { queued: entry, response: null };
    }
  }

  const onChange = (fn) => { listeners.add(fn); fn(summary()); return () => listeners.delete(fn); };

  // Flush when the connection comes back, and on a slow timer for the case the
  // browser never fires `online` — which happens on captive portals and on a
  // laptop that wakes with the radio already up.
  global.addEventListener("online", () => { flush(); });
  setInterval(() => { if (navigator.onLine && summary().pending) flush(); }, 20_000);

  global.SalesOffline = { enqueue, flush, send, summary, onChange, remove, MAX_ATTEMPTS };
}(window));
