// I12 — dispatch & delivery challan.
//
// Dispatching moves an invoice's serials allocated → dispatched, and delivery
// moves them → delivered. The warranty clock was started at invoice time
// (I08), which is the conservative choice: it can only ever favour the customer
// versus starting it at delivery.
//
// An e-way bill (I17) is legally required for a consignment over ₹50,000 moving
// between states. This portal does not generate one, so it REFUSES to mark such
// a dispatch silently — it returns the threshold breach and makes you
// acknowledge it, rather than letting a truck leave without the paperwork.
const { all, get, run, tx } = require("../lib/db");
const { uid, nowIso, requireAuth } = require("../lib/auth");
const rbac = require("../lib/rbac");
const audit = require("../lib/audit");
const { json, fail } = require("../lib/http");
const money = require("../lib/money");
const { nextNumber } = require("../lib/numbering");
const warrantyCard = require("../lib/warrantyCard");
const { idempotent } = require("../lib/idempotency");

const EWAY_THRESHOLD_PAISE = 50_000_00; // ₹50,000
const clean = (s) => String(s ?? "").trim();

async function register(router) {
  // --- dispatch an invoice's units ---
  router.post("/api/v1/invoices/:id/dispatch", requireAuth, rbac.require("dispatch:write"),
    idempotent("dispatch", async (req, res) => {
    const inv = await get("SELECT * FROM invoice WHERE id = ? OR number = ?", req.params.id, req.params.id);
    if (!inv) return fail(res, 404, "not_found", "No such invoice.");
    if (inv.status === "void") return fail(res, 409, "void", "This invoice is void.");

    const serials = await all("SELECT * FROM serial_unit WHERE invoice_id = ?", inv.id);
    if (!serials.length)
      return fail(res, 409, "no_serials", "No serials are bound to this invoice — nothing to dispatch.");

    const notReady = serials.filter((s) => s.status !== "allocated");
    if (notReady.length)
      return fail(res, 409, "not_allocated",
        `${notReady.length} unit(s) are not in 'allocated' state.`,
        { serials: notReady.map((s) => ({ serial: s.serial_no, status: s.status })) });

    const b = req.body || {};
    // E-way bill check: inter-state consignment above the threshold.
    const needsEway = inv.total_paise > EWAY_THRESHOLD_PAISE && !inv.intra_state;
    if (needsEway && !clean(b.ewayBillNo) && b.acknowledgeNoEway !== true) {
      audit.denied(req, "dispatch.eway_missing", { number: inv.number, totalPaise: inv.total_paise });
      return fail(res, 409, "eway_required",
        `This is an inter-state consignment of ${money.fmtINR(inv.total_paise)}, above the ₹50,000 e-way bill threshold. ` +
        "Generate the e-way bill and pass ewayBillNo, or set acknowledgeNoEway:true to record that you are handling it outside this system.",
        { thresholdInr: 50000, totalInr: money.toRupees(inv.total_paise) });
    }

    const result = await tx(async () => {
      const { number } = await nextNumber("challan", new Date());
      for (const s of serials)
        await run("UPDATE serial_unit SET status='dispatched', location=? WHERE id=?", clean(b.destination) || "in transit", s.id);
      return { challanNo: number };
    });

    await audit.record(req, {
      action: "invoice.dispatched", subjectType: "invoice", subjectId: inv.id,
      meta: {
        number: inv.number, challan: result.challanNo, units: serials.length,
        carrier: clean(b.carrier) || null, awb: clean(b.awb) || null,
        // Recorded because the delivery challan is reconstructed from this
        // entry (see routes/documents.js) and "where did it go" is the one
        // thing a challan must state. It was previously written only onto
        // serial_unit.location, so every reprinted challan said "—".
        destination: clean(b.destination) || null,
        ewayBillNo: clean(b.ewayBillNo) || null,
        ewayAcknowledgedWithout: needsEway && !clean(b.ewayBillNo) ? true : undefined,
      },
    });

    json(res, 200, {
      challanNo: result.challanNo,
      dispatched: serials.length,
      serials: serials.map((s) => s.serial_no),
      ewayBillNo: clean(b.ewayBillNo) || null,
      warning: needsEway && !clean(b.ewayBillNo)
        ? "Dispatched WITHOUT an e-way bill number recorded. This is logged against your name."
        : undefined,
    });
  }));

  // --- confirm delivery ---
  router.post("/api/v1/invoices/:id/deliver", requireAuth, rbac.require("dispatch:write"),
    idempotent("deliver", async (req, res) => {
    const inv = await get("SELECT * FROM invoice WHERE id = ? OR number = ?", req.params.id, req.params.id);
    if (!inv) return fail(res, 404, "not_found", "No such invoice.");
    const serials = await all("SELECT * FROM serial_unit WHERE invoice_id = ? AND status='dispatched'", inv.id);
    if (!serials.length) return fail(res, 409, "not_dispatched", "Nothing on this invoice is in transit.");

    await tx(async () => {
      for (const s of serials)
        await run("UPDATE serial_unit SET status='delivered', location=? WHERE id=?", clean((req.body || {}).destination) || "customer", s.id);
    });
    // K20 — publish each unit's public warranty card at the moment cover becomes
    // a thing the customer holds equipment for. Written from the joined row, so
    // the card states what the certificate states.
    const published = await publishCards(inv.id);

    await audit.record(req, {
      action: "invoice.delivered", subjectType: "invoice", subjectId: inv.id,
      meta: { number: inv.number, units: serials.length, warrantyCards: published.length },
    });
    json(res, 200, {
      delivered: serials.length,
      serials: serials.map((s) => s.serial_no),
      warrantyCards: warrantyCard.enabled() ? published.length : null,
    });
  }));

  /**
   * K20 — render the public cards for every delivered unit on an invoice.
   *
   * Reads the same joined row the warranty certificate is built from, and hands
   * it to warrantyCard.publicFields, which is the only thing that decides what
   * may leave this origin. A failure here must not fail the delivery: the stock
   * has moved whether or not a static file was written, and rolling back a
   * delivery because a disk was full would be the worse outcome. It is reported
   * instead, and republishing is one call away.
   */
  async function publishCards(invoiceId) {
    if (!warrantyCard.enabled()) return [];
    const rows = await all(`SELECT s.*, p.name AS product_name, p.warranty_months
                              FROM serial_unit s LEFT JOIN product p ON p.id = s.product_id
                             WHERE s.invoice_id = ? AND s.status = 'delivered'`, invoiceId);
    const out = [];
    for (const u of rows) {
      try { out.push({ serial: u.serial_no, path: warrantyCard.writeCard(u) }); }
      catch (e) { console.error(`[warranty-card] ${u.serial_no}: ${e.message}`); }
    }
    return out;
  }

  /**
   * Republish, for the units delivered before this existed and for a deployment
   * that has just been given a card directory. Staff-only and idempotent: it
   * rewrites files whose content is a pure function of the row.
   */
  router.post("/api/v1/warranty/cards/publish", requireAuth, rbac.require("dispatch:write"), async (req, res) => {
    if (!warrantyCard.enabled())
      return fail(res, 503, "not_configured",
        "Warranty cards are not being published: set WARRANTY_CARD_SECRET and WARRANTY_CARD_DIR.");
    const one = clean((req.body || {}).serial);
    const rows = await all(`SELECT s.*, p.name AS product_name, p.warranty_months
                              FROM serial_unit s LEFT JOIN product p ON p.id = s.product_id
                             WHERE s.status = 'delivered' ${one ? "AND s.serial_no = ?" : ""}`,
      ...(one ? [one] : []));
    const out = [];
    for (const u of rows) {
      try { out.push({ serial: u.serial_no, path: warrantyCard.writeCard(u) }); }
      catch (e) { out.push({ serial: u.serial_no, error: e.message }); }
    }
    await audit.record(req, {
      action: "warranty.cards_published", subjectType: "serial", subjectId: one || "all",
      meta: { units: out.length },
    });
    json(res, 200, { published: out.length, cards: out });
  });

  // --- warranty lookup by serial (the support desk's question) ---
  router.get("/api/v1/warranty/:serial", requireAuth, rbac.require("serial:read"), async (req, res) => {
    const s = await get(`SELECT s.*, p.name AS product_name, p.warranty_months, c.legal_name AS customer_name,
                          i.number AS invoice_number, i.date AS invoice_date
                   FROM serial_unit s
                   LEFT JOIN product p ON p.id = s.product_id
                   LEFT JOIN customer c ON c.id = s.customer_id
                   LEFT JOIN invoice i ON i.id = s.invoice_id
                   WHERE s.serial_no = ?`, req.params.serial);
    if (!s) return fail(res, 404, "not_found", "No such serial.");

    const today = new Date().toISOString().slice(0, 10);
    const inWarranty = !!(s.warranty_start && s.warranty_end && today >= s.warranty_start && today <= s.warranty_end);
    json(res, 200, {
      serial: s.serial_no, product: s.product_name, status: s.status,
      customer: s.customer_name, invoice: s.invoice_number, invoiceDate: s.invoice_date,
      warrantyStart: s.warranty_start, warrantyEnd: s.warranty_end,
      inWarranty,
      verdict: !s.warranty_start ? "Not yet sold — no warranty has started."
        : inWarranty ? `In warranty until ${s.warranty_end}.`
        : `Warranty expired on ${s.warranty_end}.`,
    });
  });
}

module.exports = { register, EWAY_THRESHOLD_PAISE };
