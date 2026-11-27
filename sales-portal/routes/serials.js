// I05 — serial inventory & lifecycle, and I06's import endpoint.
//
// Every physical unit is tracked from the production line to the customer and
// through warranty. This is what lets you answer, years later: "who owns the
// device with this serial, when did its warranty start, and is this RMA claim
// in scope?" — and it is the join key to the grower portal's fleet (a scan
// arrives carrying a device serial) and to the HR portal's demo-device assets.
//
// Lifecycle is a state machine; transitions are enforced, not advisory.
const { all, get, run, tx } = require("../lib/db");
const { uid, nowIso, requireAuth } = require("../lib/auth");
const rbac = require("../lib/rbac");
const audit = require("../lib/audit");
const { json, fail } = require("../lib/http");

// in_stock ──allocate──> allocated ──dispatch──> dispatched ──> delivered
//     ^                      │                                    │
//     └──────release─────────┘                                    ├──> rma_open ──> rma_closed
//                                                                 └──> written_off
const TRANSITIONS = {
  in_stock: ["allocated", "written_off", "quarantine"],
  quarantine: ["in_stock", "written_off"],
  allocated: ["in_stock", "dispatched", "written_off"],
  dispatched: ["delivered", "rma_open"],
  delivered: ["rma_open", "written_off"],
  rma_open: ["rma_closed", "written_off"],
  rma_closed: ["rma_open", "delivered"],
  written_off: [],
};
const STATUSES = Object.keys(TRANSITIONS);

const clean = (s) => String(s ?? "").trim();
const canMove = (from, to) => (TRANSITIONS[from] || []).includes(to);

/**
 * How many units sit in each status, every status present even at zero.
 *
 * Seeding the object from STATUSES first is what makes an empty status report
 * as 0 rather than being absent: a caller reading `counts.rma_open` on a store
 * with no RMAs would otherwise get `undefined`, and `undefined` renders as a
 * blank cell where the true answer is a number.
 */
async function statusTally() {
  const counts = {};
  for (const s of STATUSES) counts[s] = 0;
  // The parentheses are load-bearing. `await all(...).forEach(...)` parses as
  // `await (all(...).forEach(...))` — .forEach called on the Promise, not on
  // the rows — which threw on every request to this endpoint.
  for (const r of await all("SELECT status, COUNT(*) AS n FROM serial_unit GROUP BY status"))
    counts[r.status] = r.n;
  return counts;
}

async function register(router) {
  router.get("/api/v1/serials", requireAuth, rbac.require("serial:read"), async (req, res) => {
    const { status, productId, customerId, q } = req.query;

    // I26 — `?counts=1` answers with the status tally and nothing else.
    //
    // The dashboard's stock-cover panel needs five integers. Measured against a
    // seeded store of 90 units, the full response is 50,044 bytes and the part
    // it uses is 146 — 343x more than it needs, and it scales with the store:
    // ~2.7 MB at 5,000 units, to render "29 in stock". The counts are computed
    // below regardless, so this returns early rather than assembling and
    // serialising every row to throw them away in the browser.
    if (clean(req.query.counts) === "1")
      return json(res, 200, { statusCounts: await statusTally(), countsOnly: true });

    let rows = await all(`SELECT s.*, p.name AS product_name, p.sku AS product_sku,
                           c.legal_name AS customer_name
                    FROM serial_unit s
                    LEFT JOIN product p ON p.id = s.product_id
                    LEFT JOIN customer c ON c.id = s.customer_id
                    ORDER BY s.created_at DESC`);
    if (status) rows = rows.filter((r) => r.status === status);
    if (productId) rows = rows.filter((r) => r.product_id === productId);
    if (customerId) rows = rows.filter((r) => r.customer_id === customerId);
    if (q) rows = rows.filter((r) => (r.serial_no || "").toLowerCase().includes(clean(q).toLowerCase()));

    json(res, 200, { serials: rows, count: rows.length, statusCounts: await statusTally() });
  });

  router.get("/api/v1/serials/:serial", requireAuth, rbac.require("serial:read"), async (req, res) => {
    const s = await get(
      `SELECT s.*, p.name AS product_name, p.warranty_months, c.legal_name AS customer_name
       FROM serial_unit s LEFT JOIN product p ON p.id = s.product_id
       LEFT JOIN customer c ON c.id = s.customer_id
       WHERE s.serial_no = ? OR s.id = ?`, req.params.serial, req.params.serial);
    if (!s) return fail(res, 404, "not_found", "No such serial.");

    // I27 — the history a unit actually has is not all filed under the unit.
    // Measured: a serial invoiced, dispatched and delivered through the normal
    // flow came back with ZERO entries here, because invoice.issued,
    // invoice.dispatched and invoice.delivered are recorded against the INVOICE
    // even though they are the events that moved this serial. Reading the
    // invoice's entries too is what makes this endpoint answer the question its
    // shape implies. It adds no audit rows — writing one per serial per step
    // would multiply the trail by the size of every invoice — and each entry says
    // which subject it was filed under so the UI can be honest about it.
    const own = (await audit.forSubject("serial", s.id)).map((e) => ({ ...e, scope: "serial" }));
    const viaInvoice = s.invoice_id
      ? (await audit.forSubject("invoice", s.invoice_id)).map((e) => ({ ...e, scope: "invoice" }))
      : [];
    const history = [...own, ...viaInvoice].sort((a, b) => String(b.at).localeCompare(String(a.at)));

    json(res, 200, {
      serial: s,
      history,
      allowedTransitions: TRANSITIONS[s.status] || [],
    });
  });

  // --- I06: bulk import from the end-of-line test station ---
  router.post("/api/v1/serials/import", requireAuth, rbac.require("serial:import"), async (req, res) => {
    const b = req.body || {};
    const units = Array.isArray(b.units) ? b.units : null;
    if (!units) return fail(res, 400, "invalid", "units must be an array.");
    if (!units.length) return fail(res, 400, "invalid", "units is empty.");

    const product = await get("SELECT * FROM product WHERE id = ? OR sku = ?", b.productId, b.productId);
    if (!product) return fail(res, 400, "invalid", "productId does not match a product.");

    // All-or-nothing: a partial import leaves the line's records disagreeing
    // with stock, which is worse than a clean failure.
    const result = await tx(async () => {
      const created = [];
      for (const u of units) {
        const serialNo = clean(u.serialNo || u.serial);
        if (!serialNo) throw Object.assign(new Error("Every unit needs a serialNo."), { status: 400 });
        if (await get("SELECT id FROM serial_unit WHERE serial_no = ?", serialNo))
          throw Object.assign(new Error(`Serial ${serialNo} already exists.`), { status: 409 });

        const row = {
          id: uid(), serial_no: serialNo, product_id: product.id,
          hw_rev: clean(u.hwRev) || product.hw_rev, batch_no: clean(b.batchNo) || null,
          mfg_date: clean(u.mfgDate || b.mfgDate) || null,
          factory_cal_ref: clean(u.factoryCalRef) || null,
          mac: clean(u.mac) || null, ap_ssid: clean(u.apSsid) || null,
          status: "in_stock", customer_id: null, invoice_id: null,
          warranty_start: null, warranty_end: null,
          location: clean(b.location) || "factory", notes: null, created_at: nowIso(),
        };
        await run(`INSERT INTO serial_unit(id, serial_no, product_id, hw_rev, batch_no, mfg_date, factory_cal_ref, mac, ap_ssid, status, customer_id, invoice_id, warranty_start, warranty_end, location, notes, created_at)
             VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          row.id, row.serial_no, row.product_id, row.hw_rev, row.batch_no, row.mfg_date,
          row.factory_cal_ref, row.mac, row.ap_ssid, row.status, row.customer_id,
          row.invoice_id, row.warranty_start, row.warranty_end, row.location, row.notes, row.created_at);
        created.push(row);
      }
      return created;
    });

    await audit.record(req, {
      action: "serial.imported", subjectType: "product", subjectId: product.id,
      meta: { count: result.length, batchNo: b.batchNo || null, sku: product.sku },
    });
    json(res, 201, { imported: result.length, serials: result.map((r) => r.serial_no) });
  });

  // --- lifecycle transition ---
  router.post("/api/v1/serials/:serial/status", requireAuth, rbac.require("serial:write"), async (req, res) => {
    const s = await get("SELECT * FROM serial_unit WHERE serial_no = ? OR id = ?", req.params.serial, req.params.serial);
    if (!s) return fail(res, 404, "not_found", "No such serial.");
    const to = clean((req.body || {}).status);
    if (!STATUSES.includes(to))
      return fail(res, 400, "invalid", `status must be one of ${STATUSES.join(", ")}.`);
    if (!canMove(s.status, to)) {
      audit.denied(req, "serial.invalid_transition", { serial: s.serial_no, from: s.status, to });
      return fail(res, 409, "invalid_transition",
        `A serial cannot move from ${s.status} to ${to}.`, { allowed: TRANSITIONS[s.status] });
    }
    await run("UPDATE serial_unit SET status = ?, notes = ? WHERE id = ?",
      to, clean((req.body || {}).notes) || s.notes, s.id);
    await audit.record(req, {
      action: "serial.status_changed", subjectType: "serial", subjectId: s.id,
      meta: { serial: s.serial_no, from: s.status, to },
    });
    json(res, 200, { serial: await get("SELECT * FROM serial_unit WHERE id = ?", s.id) });
  });

  router.get("/api/v1/meta/serial-statuses", requireAuth, (req, res) =>
    json(res, 200, { statuses: STATUSES, transitions: TRANSITIONS }));
}

// Security phase 4 (#24): this table is indexed by values that arrive in a
// request. With Object.prototype behind it, "constructor" or "toString" would
// pass as valid keys. No prototype, no inherited keys.
Object.setPrototypeOf(TRANSITIONS, null);

module.exports = { register, STATUSES, TRANSITIONS, canMove };
