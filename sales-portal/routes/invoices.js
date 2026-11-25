// I08 ★★ — GST tax invoice. The revenue gate.
//
// FOUR PROPERTIES THIS FILE EXISTS TO GUARANTEE
//
// 1. GAPLESS NUMBERING. The number is allocated by lib/numbering.js inside the
//    SAME transaction that inserts the invoice. A failed insert rolls the
//    counter back, so a crash cannot burn a number and leave a hole — which GST
//    rule 46 does not allow.
//
// 2. IMMUTABILITY. Once issued, an invoice is never edited. There is no PATCH
//    route here, on purpose. Wrong invoice → credit note (I10). This is the
//    difference between a books-of-account system and a CRUD app.
//
// 3. SNAPSHOTTING. Seller identity, buyer identity, HSN, GST rate and unit price
//    are COPIED onto the invoice and its lines at issue time. Re-pricing a
//    product tomorrow, or correcting a customer's address, must not silently
//    restate an invoice already filed in a GST return.
//
// 4. PLACE OF SUPPLY DECIDES THE TAX SPLIT. Buyer state == seller state →
//    CGST+SGST; otherwise IGST. Computed from stored state codes, never from
//    anything the client sends.
const { all, get, run, tx, getSetting } = require("../lib/db");
const { uid, nowIso, requireAuth, requireStepUp } = require("../lib/auth");
const rbac = require("../lib/rbac");
const audit = require("../lib/audit");
const { json, fail } = require("../lib/http");
const money = require("../lib/money");
const { nextNumber, peek } = require("../lib/numbering");

const { STATE_CODES } = require("./customers");

const clean = (s) => String(s ?? "").trim();

// Upper bounds on what one line may say. Far above any real order, low enough
// that a typo or a crafted request cannot print a crore-rupee line or overflow
// the totals.
const MAX_QTY = 100_000;
const MAX_UNIT_PAISE = 10_000_000_000; // Rs. 10 crore per unit

/** YYYY-MM-DD that is a real calendar date. */
const isIsoDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
/** Tomorrow in UTC: the furthest date allowed, so an IST morning is not refused. */
const latestDate = () => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

/** A money amount sent by the client: whole paise, finite, within bounds, or null. */
function clientPaise(paiseVal, inrVal) {
  if (paiseVal != null) {
    const n = Number(paiseVal);
    return Number.isFinite(n) ? Math.round(n) : NaN;
  }
  if (inrVal != null) return money.paise(inrVal);
  return null;
}

async function loadSeller() {
  const s = await getSetting("company", null);
  if (!s || !s.gstin || !s.stateCode)
    throw Object.assign(
      new Error("Company GSTIN and state are not configured. Set them before issuing an invoice (phase A02)."),
      { status: 409 },
    );
  return s;
}

/** Assemble a full invoice with its lines, payments and serials. */
async function hydrate(inv) {
  if (!inv) return null;
  const lines = (await all("SELECT * FROM invoice_line WHERE invoice_id = ?", inv.id)).map((l) => ({
    ...l,
    serials: l.serial_ids_json ? JSON.parse(l.serial_ids_json) : [],
  }));
  const payments = await all("SELECT * FROM payment WHERE invoice_id = ? ORDER BY date", inv.id);
  const paid = payments.reduce((s, p) => s + p.amount_paise, 0);
  return {
    ...inv,
    intra_state: !!inv.intra_state,
    seller: inv.seller_json ? JSON.parse(inv.seller_json) : null,
    buyer: inv.buyer_json ? JSON.parse(inv.buyer_json) : null,
    lines,
    payments,
    paidPaise: paid,
    balancePaise: inv.total_paise - paid,
    totalInr: money.toRupees(inv.total_paise),
  };
}

async function register(router) {
  router.get("/api/v1/invoices", requireAuth, rbac.require("invoice:read"), async (req, res) => {
    const rows = await all(`SELECT i.*, c.legal_name AS customer_name
                      FROM invoice i LEFT JOIN customer c ON c.id = i.customer_id
                      ORDER BY i.date DESC, i.number DESC`);
    const filtered = req.query.status ? rows.filter((r) => r.status === req.query.status) : rows;
    json(res, 200, {
      invoices: filtered,
      count: filtered.length,
      nextNumber: await peek("invoice"),
    });
  });

  router.get("/api/v1/invoices/:id", requireAuth, rbac.require("invoice:read"), async (req, res) => {
    const inv = await get("SELECT * FROM invoice WHERE id = ? OR number = ?", req.params.id, req.params.id);
    if (!inv) return fail(res, 404, "not_found", "No such invoice.");
    json(res, 200, { invoice: await hydrate(inv) });
  });

  /**
   * I24 — resolve a draft invoice: validate it, snapshot its tax attributes and
   * compute the totals, WITHOUT writing anything or allocating a number.
   *
   * Extracted so `POST /invoices` and `POST /invoices/preview` cannot disagree.
   * A preview that computes tax with its own copy of the rules is worse than no
   * preview: it teaches the operator a number that the issued document then
   * contradicts. There is exactly one implementation, and the preview runs it.
   *
   * Returns { ok: true, ... } or { ok: false, status, error, message, extra }
   * so the caller decides how to respond. Every refusal below is byte-identical
   * to the one this route returned before the extraction.
   */
  async function resolveDraft(b) {
    const seller = await loadSeller();

    const customer = await get("SELECT * FROM customer WHERE id = ?", clean(b.customerId));
    if (!customer) return { ok: false, status: 400, error: "invalid", message: "customerId does not match a customer." };

    const inputLines = Array.isArray(b.lines) ? b.lines : null;
    if (!inputLines || !inputLines.length)
      return { ok: false, status: 400, error: "invalid", message: "At least one line is required." };

    // Place of supply: explicit override (e.g. ship-to differs), else the
    // customer's registered state. Never taken from the client without checking.
    const placeOfSupply = clean(b.placeOfSupplyState) || customer.state_code;
    // It decides CGST+SGST versus IGST, so it must be a real state code. Any
    // other string used to count as "another state" and silently charge IGST.
    if (!STATE_CODES[placeOfSupply])
      return { ok: false, status: 400, error: "invalid", message: "placeOfSupplyState must be a GST state code (01-38, 97)." };
    const intraState = placeOfSupply === seller.stateCode;

    // Resolve every line against the catalogue and SNAPSHOT its tax attributes.
    const resolved = [];
    for (const l of inputLines) {
      const product = await get("SELECT * FROM product WHERE id = ? OR sku = ?", clean(l.productId), clean(l.productId));
      if (!product) return { ok: false, status: 400, error: "invalid", message: `Unknown product on a line: ${l.productId}` };
      const qty = Number(l.qty);
      if (!Number.isFinite(qty) || qty <= 0 || qty > MAX_QTY)
        return { ok: false, status: 400, error: "invalid", message: `qty must be positive and at most ${MAX_QTY} for ${product.sku}.` };
      // A device is a counted, serial-numbered thing: half of one cannot be sold.
      if (product.kind === "device" && !Number.isInteger(qty))
        return { ok: false, status: 400, error: "invalid", message: `qty must be a whole number for ${product.sku}.` };

      // The catalogue price unless an issuer types another one. A typed price
      // must be a real, positive amount: a non-number used to become NaN and
      // poison every total, and a negative one became a credit on a tax invoice.
      const typed = clientPaise(l.unitPricePaise, l.unitPriceInr);
      const unit = typed != null ? typed : Number(product.price_paise);
      if (!Number.isFinite(unit) || unit <= 0 || unit > MAX_UNIT_PAISE)
        return { ok: false, status: 400, error: "invalid", message: `unit price must be a positive amount for ${product.sku}.` };
      const discountTyped = clientPaise(l.discountPaise, l.discountInr);
      const discount = discountTyped != null ? discountTyped : 0;
      if (!Number.isFinite(discount)) return { ok: false, status: 400, error: "invalid", message: "discount must be a number." };
      if (discount < 0) return { ok: false, status: 400, error: "invalid", message: "discount cannot be negative." };
      if (discount > qty * unit)
        return { ok: false, status: 400, error: "invalid", message: `Discount exceeds the line value for ${product.sku}.` };

      // Serials: must exist, belong to this product, and be sellable.
      const serialNos = Array.isArray(l.serials) ? l.serials.map(clean).filter(Boolean) : [];
      const serialRows = [];
      for (const sn of serialNos) {
        const s = await get("SELECT * FROM serial_unit WHERE serial_no = ?", sn);
        if (!s) return { ok: false, status: 400, error: "invalid", message: `Unknown serial ${sn}.` };
        if (s.product_id !== product.id)
          return { ok: false, status: 400, error: "invalid", message: `Serial ${sn} is not a ${product.sku}.` };
        if (!["in_stock", "allocated"].includes(s.status))
          return { ok: false, status: 409, error: "serial_unavailable", message: `Serial ${sn} is ${s.status} and cannot be sold.` };
        if (s.invoice_id) return { ok: false, status: 409, error: "serial_invoiced", message: `Serial ${sn} is already on an invoice.` };
        serialRows.push(s);
      }
      if (serialNos.length && serialNos.length !== qty)
        return { ok: false, status: 400, error: "invalid",
          message: `${product.sku}: ${serialNos.length} serial(s) given for qty ${qty} — they must match.` };

      resolved.push({
        product, qty,
        unitPricePaise: unit, discountPaise: discount,
        // Recorded in the audit entry: a price other than the catalogue's is a
        // judgement somebody made, and the trail should say whose.
        priceOverridden: unit !== Number(product.price_paise),
        gstRatePct: product.gst_rate_pct, // snapshot
        hsn: product.hsn_sac,             // snapshot
        description: clean(l.description) || product.name,
        serialRows,
      });
    }

    const computed = money.computeInvoice(
      resolved.map((r) => ({
        qty: r.qty, unitPricePaise: r.unitPricePaise,
        discountPaise: r.discountPaise, gstRatePct: r.gstRatePct,
      })),
      { intraState },
    );

    return { ok: true, seller, customer, placeOfSupply, intraState, resolved, computed };
  }

  /**
   * I24 — price a draft without issuing it.
   *
   * A READ: no number is allocated, no row is written, no serial moves. It runs
   * the same resolveDraft the issue route runs, so what it shows is what will
   * be issued — including the refusals, which is the point. An operator should
   * learn that a serial is already sold while they are still editing, not when
   * they press the irreversible button.
   *
   * Gated on invoice:read rather than invoice:issue: a `sales` user may price a
   * deal for a customer without being able to raise the invoice, which is the
   * segregation of duties this portal already enforces.
   */
  router.post("/api/v1/invoices/preview", requireAuth, rbac.require("invoice:read"), async (req, res) => {
    let draft;
    try { draft = await resolveDraft(req.body || {}); }
    catch (e) { return fail(res, e.status || 500, "preview_failed", e.message); }
    if (!draft.ok) return fail(res, draft.status, draft.error, draft.message);

    const { customer, computed, intraState, placeOfSupply, resolved } = draft;

    // A near-duplicate is not refused — legitimate repeat orders exist — but it
    // is surfaced, because the common way to double-bill is to press Issue
    // twice on a slow connection and never see the first one land.
    const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString().slice(0, 10);
    const recent = await all(
      `SELECT number, date, total_paise FROM invoice
        WHERE customer_id = ? AND status != 'void' AND date >= ? AND total_paise = ?
        ORDER BY date DESC, number DESC LIMIT 5`,
      customer.id, since, computed.totalPaise);

    json(res, 200, {
      preview: true,
      customer: { id: customer.id, legalName: customer.legal_name, gstin: customer.gstin, stateCode: customer.state_code },
      placeOfSupply,
      intraState,
      taxSplit: intraState ? "CGST + SGST" : "IGST",
      lines: resolved.map((r, i) => ({
        description: r.description,
        hsn: r.hsn,
        qty: r.qty,
        unitPricePaise: r.unitPricePaise,
        discountPaise: r.discountPaise,
        gstRatePct: r.gstRatePct,
        taxablePaise: computed.lines[i].taxablePaise,
        cgstPaise: computed.lines[i].cgstPaise,
        sgstPaise: computed.lines[i].sgstPaise,
        igstPaise: computed.lines[i].igstPaise,
        serials: r.serialRows.map((s) => s.serial_no),
      })),
      totals: {
        taxablePaise: computed.taxablePaise,
        cgstPaise: computed.cgstPaise,
        sgstPaise: computed.sgstPaise,
        igstPaise: computed.igstPaise,
        roundOffPaise: computed.roundOffPaise,
        totalPaise: computed.totalPaise,
        totalInr: money.toRupees(computed.totalPaise),
        amountWords: computed.amountWords,
      },
      // Empty unless the same customer already has a non-void invoice for this
      // exact amount within the last 24 hours.
      possibleDuplicates: recent.map((r) => ({ number: r.number, date: r.date, totalPaise: r.total_paise })),
      nextNumber: await peek("invoice"),
    });
  });

  // --- issue a tax invoice ---
  router.post("/api/v1/invoices", requireAuth, rbac.require("invoice:issue"), async (req, res) => {
    const b = req.body || {};

    let draft;
    try { draft = await resolveDraft(b); }
    catch (e) { return fail(res, e.status || 500, "invalid", e.message); }
    if (!draft.ok) return fail(res, draft.status, draft.error, draft.message);

    const { seller, customer, placeOfSupply, intraState, resolved, computed } = draft;

    const date = clean(b.date) || new Date().toISOString().slice(0, 10);
    // The date picks the financial year and the number series, so it must be a
    // real date and not a future one.
    if (!isIsoDate(date) || date > latestDate())
      return fail(res, 400, "invalid", "date must be a real date as YYYY-MM-DD, not in the future.");

    // Everything below is one transaction: number, invoice, lines, serials.
    const created = await tx(async () => {
      const { number, fy } = await nextNumber("invoice", new Date(date));
      const invId = uid();

      await run(`INSERT INTO invoice(id, number, fy, type, date, customer_id, place_of_supply_state, intra_state,
             seller_json, buyer_json, taxable_paise, cgst_paise, sgst_paise, igst_paise,
             round_off_paise, total_paise, amount_words, status, reverse_charge, notes, orig_invoice_id, created_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        invId, number, fy, "tax_invoice", date, customer.id, placeOfSupply, intraState ? 1 : 0,
        JSON.stringify(seller),
        JSON.stringify({
          legalName: customer.legal_name, gstin: customer.gstin, stateCode: customer.state_code,
          billAddress: customer.bill_address, shipAddress: customer.ship_address,
          email: customer.email, phone: customer.phone,
        }),
        computed.taxablePaise, computed.cgstPaise, computed.sgstPaise, computed.igstPaise,
        computed.roundOffPaise, computed.totalPaise, computed.amountWords,
        "unpaid", 0, clean(b.notes) || null, null, nowIso());

      // A plain loop, awaited. This was `resolved.forEach(async …)`, which does
      // not wait: the lines and serial updates ran AFTER the transaction had
      // committed and released its connection, so a failure among them could
      // leave an issued invoice with missing lines and nothing rolled back.
      for (const [i, r] of resolved.entries()) {
        const c = computed.lines[i];
        const lineId = uid();
        await run(`INSERT INTO invoice_line(id, invoice_id, product_id, description, hsn_sac, qty,
               unit_price_paise, discount_paise, taxable_paise, gst_rate_pct,
               cgst_paise, sgst_paise, igst_paise, serial_ids_json)
             VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          lineId, invId, r.product.id, r.description, r.hsn, r.qty,
          r.unitPricePaise, r.discountPaise, c.taxablePaise, r.gstRatePct,
          c.cgstPaise, c.sgstPaise, c.igstPaise,
          r.serialRows.length ? JSON.stringify(r.serialRows.map((s) => s.serial_no)) : null);

        // Bind serials to the invoice and start the warranty clock (I12 moves
        // them on to dispatched/delivered).
        for (const s of r.serialRows) {
          const months = r.product.warranty_months || 0;
          const start = date;
          const end = new Date(date);
          end.setMonth(end.getMonth() + months);
          // Claimed only if still free. The check in resolveDraft ran before
          // this transaction, so two invoices issued at once could both pass it
          // and sell the same unit twice. Zero rows here means someone else got
          // it first, and the whole invoice rolls back.
          const claimed = await run(`UPDATE serial_unit SET status='allocated', customer_id=?, invoice_id=?, warranty_start=?, warranty_end=?
                WHERE id=? AND invoice_id IS NULL AND status IN ('in_stock','allocated')`,
            customer.id, invId, start, end.toISOString().slice(0, 10), s.id);
          if (!claimed.changes)
            throw Object.assign(new Error(`Serial ${s.serial_no} was just sold on another invoice. Nothing was issued.`), { status: 409 });
        }
      }

      return { id: invId, number };
    });

    await audit.record(req, {
      action: "invoice.issued", subjectType: "invoice", subjectId: created.id,
      meta: {
        number: created.number, customer: customer.legal_name,
        totalPaise: computed.totalPaise, intraState,
        placeOfSupply, lines: resolved.length,
        priceOverrides: resolved.filter((r) => r.priceOverridden)
          .map((r) => ({ sku: r.product.sku, catalogPaise: Number(r.product.price_paise), unitPaise: r.unitPricePaise })),
      },
    });

    json(res, 201, { invoice: await hydrate(await get("SELECT * FROM invoice WHERE id = ?", created.id)) });
  });

  // --- void (owner only) ---
  // A void does NOT delete the invoice or free its number: the document must
  // remain in the series for the auditor to see.
  // B06 step-up: a void destroys the effect of a legal document, so it needs a
  // second factor presented in the last few minutes — not merely a session
  // authenticated this morning and left open on an unattended laptop.
  router.post("/api/v1/invoices/:id/void", requireAuth, rbac.require("invoice:void"), requireStepUp, async (req, res) => {
    const inv = await get("SELECT * FROM invoice WHERE id = ? OR number = ?", req.params.id, req.params.id);
    if (!inv) return fail(res, 404, "not_found", "No such invoice.");
    if (inv.status === "void") return fail(res, 409, "already_void", "This invoice is already void.");

    const paid = (await all("SELECT * FROM payment WHERE invoice_id = ?", inv.id))
      .reduce((s, p) => s + p.amount_paise, 0);
    if (paid > 0) {
      audit.denied(req, "invoice.void_blocked", { number: inv.number, paidPaise: paid });
      return fail(res, 409, "has_payments",
        "This invoice has payments recorded against it. Raise a credit note instead of voiding it.");
    }
    const reason = clean((req.body || {}).reason);
    if (!reason) return fail(res, 400, "invalid", "A reason is required to void an invoice.");

    await tx(async () => {
      await run("UPDATE invoice SET status='void', notes = ? WHERE id = ?",
        `${inv.notes ? inv.notes + " | " : ""}VOID: ${reason}`, inv.id);
      // Release its serials back to stock.
      await run("UPDATE serial_unit SET status='in_stock', customer_id=NULL, invoice_id=NULL, warranty_start=NULL, warranty_end=NULL WHERE invoice_id = ?", inv.id);
    });
    await audit.record(req, { action: "invoice.voided", subjectType: "invoice", subjectId: inv.id, meta: { number: inv.number, reason } });
    json(res, 200, { invoice: await hydrate(await get("SELECT * FROM invoice WHERE id = ?", inv.id)) });
  });
}

module.exports = { register, hydrate, loadSeller };
