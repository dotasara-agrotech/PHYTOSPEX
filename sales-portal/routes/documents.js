// I23 — the commercial documents other than the tax invoice.
//
// Challan, packing list, warranty certificate, receipt and statement of account.
// The rendering lives in lib/salesDocs.js; this file is the part that decides
// WHO may print WHAT and assembles the data honestly.
//
// TWO THINGS WORTH KNOWING BEFORE YOU EDIT THIS
//
// 1. GENERATING A DOCUMENT IS A READ. None of these routes writes to the
//    ledger — no numbers are allocated here, no statuses move. The challan
//    number was allocated when the goods were dispatched (I12) and the receipt
//    number when the money was recorded (I11); this file only reprints them.
//    That is deliberate: a GET that mutates is a GET somebody will call twice.
//
// 2. THE CHALLAN NUMBER IS RECOVERED FROM THE AUDIT TRAIL. routes/dispatch.js
//    allocates it inside the dispatch transaction and records it in the audit
//    meta, but no column holds it. Reading it back from the audit row is the
//    honest fix available without a schema change to a shipped ledger — and it
//    is why every dispatch detail on the challan (carrier, AWB, e-way bill)
//    comes from the same place. If a dispatch was never recorded, the challan
//    prints as a PRE-DISPATCH packing reference and says so.
const { all, get, getSetting } = require("../lib/db");
const docTheme = require("../lib/docTheme");
const { requireAuth } = require("../lib/auth");
const rbac = require("../lib/rbac");
const audit = require("../lib/audit");
const { json, fail } = require("../lib/http");
const money = require("../lib/money");
const docs = require("../lib/salesDocs");
const warrantyCard = require("../lib/warrantyCard");
const { hydrate } = require("./invoices");

/** Send a rendered PDF. `name` becomes the download filename. */
function sendPdf(res, pdf, name) {
  res.writeHead(200, {
    "content-type": "application/pdf",
    "content-length": pdf.length,
    "content-disposition": `inline; filename="${String(name).replace(/[\/\\\s]+/g, "-")}.pdf"`,
    "cache-control": "no-store, private",
  });
  res.end(pdf);
}

const findInvoice = (idOrNumber) =>
  get("SELECT * FROM invoice WHERE id = ? OR number = ?", idOrNumber, idOrNumber);

/** The seller identity for documents that have no snapshot of their own. */
async function sellerFor(inv) {
  if (inv && inv.seller) return inv.seller;
  return (await getSetting("company", null)) || {};
}

/**
 * Reconstruct the dispatch from the audit trail. Returns null if the invoice
 * has never been dispatched.
 */
async function dispatchFor(invoiceId) {
  const rows = await all(
    "SELECT * FROM audit WHERE subject_type = 'invoice' AND subject_id = ? AND action = 'invoice.dispatched' ORDER BY at DESC",
    invoiceId,
  );
  if (!rows.length) return null;
  const row = rows[0];
  let meta = {};
  try { meta = row.meta_json ? JSON.parse(row.meta_json) : {}; } catch { /* keep the empty object */ }
  return {
    challanNo: meta.challan || null,
    dispatchedAt: row.at ? String(row.at).slice(0, 10) : null,
    carrier: meta.carrier || null,
    awb: meta.awb || null,
    ewayBillNo: meta.ewayBillNo || null,
    ewayAcknowledgedWithout: !!meta.ewayAcknowledgedWithout,
    units: meta.units || null,
    destination: meta.destination || null,
  };
}

/** Serial rows on an invoice, with the product name joined in. */
const serialsOn = (invoiceId) =>
  all(`SELECT s.*, p.name AS product_name, p.warranty_months
       FROM serial_unit s LEFT JOIN product p ON p.id = s.product_id
       WHERE s.invoice_id = ? ORDER BY s.serial_no`, invoiceId);

async function register(router) {
  // --- what can be printed, and against what ---
  router.get("/api/v1/documents", requireAuth, async (req, res) =>
    json(res, 200, {
      documents: [
        { key: "invoice", label: "Tax invoice", path: "/api/v1/invoices/:id/pdf", need: "invoice:read", phase: "I09" },
        { key: "challan", label: "Delivery challan", path: "/api/v1/invoices/:id/challan.pdf", need: "invoice:read", phase: "I12" },
        { key: "packing_list", label: "Packing / parts list", path: "/api/v1/invoices/:id/packing-list.pdf", need: "invoice:read", phase: "I12" },
        { key: "warranty_invoice", label: "Warranty certificate (whole invoice)", path: "/api/v1/invoices/:id/warranty.pdf", need: "serial:read", phase: "I12" },
        { key: "warranty_serial", label: "Warranty certificate (one unit)", path: "/api/v1/warranty/:serial/pdf", need: "serial:read", phase: "I12" },
        { key: "receipt", label: "Payment receipt", path: "/api/v1/payments/:id/receipt.pdf", need: "payment:read", phase: "I11" },
        { key: "statement", label: "Statement of account", path: "/api/v1/customers/:id/statement.pdf", need: "report:read", phase: "I11" },
      ],
      blocked: [
        { key: "credit_note", name: "Credit note", blockedBy: ["I10"], note: "Void is available for unpaid invoices only." },
        { key: "proforma", name: "Proforma invoice / quotation", blockedBy: ["I07"], note: "Invoices can be raised directly today; there is no quotation stage to print from." },
        { key: "eway_bill", name: "E-way bill", blockedBy: ["I17"], note: "Generated on the government portal. Dispatch refuses to move a >Rs.50,000 inter-state consignment silently." },
        { key: "einvoice", name: "E-invoice with IRN/QR", blockedBy: ["I16"], note: "Required above the turnover threshold." },
      ],
    }));

  // --- delivery challan ---
  router.get("/api/v1/invoices/:id/challan.pdf", requireAuth, rbac.require("invoice:read"), async (req, res) => {
    const row = await findInvoice(req.params.id);
    if (!row) return fail(res, 404, "not_found", "No such invoice.");
    if (row.status === "void")
      return fail(res, 409, "void", "This invoice is void — no goods should move against it, so no challan is issued.");

    const inv = await hydrate(row);
    const dispatch = await dispatchFor(inv.id);
    const units = await serialsOn(inv.id);

    // Dispatches recorded before `destination` was added to the audit meta have
    // it only on the serial rows, where routes/dispatch.js writes it as the
    // unit's location. Recover it from there rather than printing "—" on an
    // otherwise complete challan.
    if (dispatch && !dispatch.destination) {
      const fromUnits = units.map((u) => u.location).find((l) => l && l !== "in transit");
      if (fromUnits) dispatch.destination = fromUnits;
    }

    const pdf = docs.renderChallan(inv, dispatch, units, await docTheme.forRender());

    await audit.record(req, {
      action: "document.challan_generated", subjectType: "invoice", subjectId: inv.id,
      meta: { number: inv.number, challan: dispatch ? dispatch.challanNo : null, dispatched: !!dispatch },
    });
    sendPdf(res, pdf, `challan-${dispatch && dispatch.challanNo ? dispatch.challanNo : inv.number}`);
  });

  // --- packing / parts list ---
  router.get("/api/v1/invoices/:id/packing-list.pdf", requireAuth, rbac.require("invoice:read"), async (req, res) => {
    const row = await findInvoice(req.params.id);
    if (!row) return fail(res, 404, "not_found", "No such invoice.");
    const inv = await hydrate(row);
    const pdf = docs.renderPackingList(inv, await serialsOn(inv.id), [], await docTheme.forRender());

    await audit.record(req, {
      action: "document.packing_list_generated", subjectType: "invoice", subjectId: inv.id,
      meta: { number: inv.number },
    });
    sendPdf(res, pdf, `packing-list-${inv.number}`);
  });

  // --- warranty certificate for a whole invoice ---
  router.get("/api/v1/invoices/:id/warranty.pdf", requireAuth, rbac.require("serial:read"), async (req, res) => {
    const row = await findInvoice(req.params.id);
    if (!row) return fail(res, 404, "not_found", "No such invoice.");
    if (row.status === "void")
      return fail(res, 409, "void", "This invoice is void. A warranty that follows a cancelled sale would be a promise to nobody.");

    const inv = await hydrate(row);
    const units = await serialsOn(inv.id);
    if (!units.length)
      return fail(res, 409, "no_serials",
        "No serialised units are bound to this invoice, so there is nothing to warrant. "
        + "Bind serials at the time the invoice is raised.");

    const pdf = docs.renderWarranty(units, {
      seller: inv.seller || await sellerFor(inv),
      customerName: inv.buyer ? inv.buyer.legalName : null,
      invoiceNumber: inv.number,
      invoiceDate: inv.date,
      terms: await getSetting("warrantyTerms", null),
      theme: await docTheme.forRender(),
      // K20 — only when the deployment publishes cards; an address that 404s on
      // a printed certificate is worse than no address at all.
      cardUrls: warrantyCard.enabled()
        ? Object.fromEntries(units.map((u) => [u.serial_no, warrantyCard.cardUrl(u.serial_no)]))
        : null,
    });

    await audit.record(req, {
      action: "document.warranty_generated", subjectType: "invoice", subjectId: inv.id,
      meta: { number: inv.number, units: units.length },
    });
    sendPdf(res, pdf, `warranty-${inv.number}`);
  });

  // --- warranty certificate for one unit (the support desk's reprint) ---
  router.get("/api/v1/warranty/:serial/pdf", requireAuth, rbac.require("serial:read"), async (req, res) => {
    const s = await get(
      `SELECT s.*, p.name AS product_name, p.warranty_months, c.legal_name AS customer_name,
              i.number AS invoice_number, i.date AS invoice_date, i.seller_json, i.status AS invoice_status
         FROM serial_unit s
         LEFT JOIN product p ON p.id = s.product_id
         LEFT JOIN customer c ON c.id = s.customer_id
         LEFT JOIN invoice i ON i.id = s.invoice_id
        WHERE s.serial_no = ?`, req.params.serial);
    if (!s) return fail(res, 404, "not_found", "No such serial.");

    // Prefer the invoice's frozen seller identity; fall back to today's company
    // settings for a unit that has not been sold (a specimen certificate).
    let seller = null;
    if (s.seller_json) { try { seller = JSON.parse(s.seller_json); } catch { /* fall through */ } }
    if (!seller) seller = await getSetting("company", null) || {};

    const pdf = docs.renderWarranty([s], {
      seller,
      customerName: s.customer_name,
      invoiceNumber: s.invoice_number,
      invoiceDate: s.invoice_date,
      terms: await getSetting("warrantyTerms", null),
      theme: await docTheme.forRender(),
      // K20 — only when the deployment publishes cards; an address that 404s on
      // a printed certificate is worse than no address at all.
      cardUrls: warrantyCard.enabled()
        ? Object.fromEntries(units.map((u) => [u.serial_no, warrantyCard.cardUrl(u.serial_no)]))
        : null,
    });

    await audit.record(req, {
      action: "document.warranty_generated", subjectType: "serial", subjectId: s.id,
      meta: { serial: s.serial_no, invoice: s.invoice_number },
    });
    sendPdf(res, pdf, `warranty-${s.serial_no}`);
  });

  // --- payment receipt ---
  router.get("/api/v1/payments/:id/receipt.pdf", requireAuth, rbac.require("payment:read"), async (req, res) => {
    const p = await get("SELECT * FROM payment WHERE id = ? OR receipt_no = ?", req.params.id, req.params.id);
    if (!p) return fail(res, 404, "not_found", "No such payment.");
    const row = await get("SELECT * FROM invoice WHERE id = ?", p.invoice_id);
    if (!row) return fail(res, 409, "orphan_payment", "This payment points at an invoice that no longer exists.");

    const inv = await hydrate(row);
    // Position AS AT this payment, not as at today: a receipt reprinted after a
    // later payment must still show what the balance was when it was issued.
    const upTo = inv.payments.filter((x) => x.date < p.date || (x.date === p.date && x.created_at <= p.created_at));
    const paid = upTo.reduce((s, x) => s + x.amount_paise, 0);

    const pdf = docs.renderReceipt(p, inv, { paidPaise: paid, balancePaise: inv.total_paise - paid },
      await docTheme.forRender());

    await audit.record(req, {
      action: "document.receipt_generated", subjectType: "invoice", subjectId: inv.id,
      meta: { number: inv.number, receiptNo: p.receipt_no || null, amountPaise: p.amount_paise },
    });
    sendPdf(res, pdf, `receipt-${p.receipt_no || p.id.slice(0, 8)}`);
  });

  // --- statement of account ---
  router.get("/api/v1/customers/:id/statement.pdf", requireAuth, rbac.require("report:read"), async (req, res) => {
    const customer = await get("SELECT * FROM customer WHERE id = ?", req.params.id);
    if (!customer) return fail(res, 404, "not_found", "No such customer.");

    // Default window: this financial year to date. A statement with no stated
    // period is a statement nobody can reconcile.
    const to = String(req.query.to || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const fy = money.financialYear(new Date(to));
    const from = String(req.query.from || `${fy.slice(0, 4)}-04-01`).slice(0, 10);

    const invoices = await all(
      "SELECT * FROM invoice WHERE customer_id = ? AND status != 'void' ORDER BY date, number", customer.id);
    const payments = await all(
      `SELECT p.* FROM payment p JOIN invoice i ON i.id = p.invoice_id
        WHERE i.customer_id = ? AND i.status != 'void' ORDER BY p.date`, customer.id);

    const entries = [
      ...invoices.map((i) => ({ date: i.date, kind: "Tax invoice", ref: i.number, debitPaise: i.total_paise, creditPaise: 0 })),
      ...payments.map((p) => ({
        date: p.date, kind: "Payment received",
        ref: p.receipt_no || p.ref_no || p.mode, debitPaise: 0, creditPaise: p.amount_paise,
      })),
    ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

    const opening = entries.filter((e) => e.date < from)
      .reduce((s, e) => s + e.debitPaise - e.creditPaise, 0);
    const inPeriod = entries.filter((e) => e.date >= from && e.date <= to);
    const closing = opening + inPeriod.reduce((s, e) => s + e.debitPaise - e.creditPaise, 0);

    // Aging is computed over ALL open invoices, not just the period's — an
    // invoice from two years ago is exactly the one the reader needs to see.
    const paidBy = {};
    for (const p of payments) paidBy[p.invoice_id] = (paidBy[p.invoice_id] || 0) + p.amount_paise;
    const today = new Date(to);
    const aging = invoices
      .map((i) => {
        const bal = i.total_paise - (paidBy[i.id] || 0);
        const dueDays = Math.floor((today - new Date(i.date)) / 86_400_000) - (customer.credit_terms_days || 0);
        return {
          number: i.number, date: i.date, balancePaise: bal,
          daysOverdue: Math.max(0, dueDays),
          bucket: dueDays <= 0 ? "current" : dueDays <= 30 ? "d30" : dueDays <= 60 ? "d60" : dueDays <= 90 ? "d90" : "over90",
        };
      })
      .filter((a) => a.balancePaise > 0)
      .sort((a, b) => b.daysOverdue - a.daysOverdue);

    const pdf = docs.renderStatement(customer, inPeriod, {
      seller: await getSetting("company", null) || {},
      from, to, openingPaise: opening, closingPaise: closing, aging,
      theme: await docTheme.forRender(),
    });

    await audit.record(req, {
      action: "document.statement_generated", subjectType: "customer", subjectId: customer.id,
      meta: { customer: customer.legal_name, from, to, closingPaise: closing },
    });
    sendPdf(res, pdf, `statement-${customer.legal_name}-${from}-to-${to}`);
  });
}

module.exports = { register, dispatchFor };
