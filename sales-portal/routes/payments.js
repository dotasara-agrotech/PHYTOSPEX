// I11 — payments, receipts and receivables.
//
// Payments are recorded against an invoice and never edit it: the invoice's
// `status` is derived (unpaid → partial → paid) but its money columns are
// untouched. Over-payment is refused rather than silently creating a credit —
// an unexplained excess is a data-entry error far more often than a gift.
const { all, get, run, tx } = require("../lib/db");
const { uid, nowIso, requireAuth } = require("../lib/auth");
const rbac = require("../lib/rbac");
const audit = require("../lib/audit");
const { json, fail } = require("../lib/http");
const money = require("../lib/money");
const { nextNumber } = require("../lib/numbering");

const MODES = ["cash", "upi", "neft", "rtgs", "imps", "cheque", "card", "gateway", "adjustment"];
const clean = (s) => String(s ?? "").trim();

const paidFor = async (invoiceId) =>
  (await all("SELECT amount_paise FROM payment WHERE invoice_id = ?", invoiceId))
    .reduce((s, p) => s + p.amount_paise, 0);

function statusFor(invoice, paid) {
  if (invoice.status === "void") return "void";
  if (paid <= 0) return "unpaid";
  if (paid >= invoice.total_paise) return "paid";
  return "partial";
}

async function register(router) {
  router.get("/api/v1/payments", requireAuth, rbac.require("payment:read"), async (req, res) => {
    const rows = await all(`SELECT p.*, i.number AS invoice_number, c.legal_name AS customer_name
                      FROM payment p
                      LEFT JOIN invoice i ON i.id = p.invoice_id
                      LEFT JOIN customer c ON c.id = i.customer_id
                      ORDER BY p.date DESC, p.created_at DESC`);
    json(res, 200, { payments: rows, count: rows.length });
  });

  router.post("/api/v1/invoices/:id/payments", requireAuth, rbac.require("payment:record"), async (req, res) => {
    const inv = await get("SELECT * FROM invoice WHERE id = ? OR number = ?", req.params.id, req.params.id);
    if (!inv) return fail(res, 404, "not_found", "No such invoice.");
    if (inv.status === "void")
      return fail(res, 409, "void", "This invoice is void — payments cannot be recorded against it.");

    const b = req.body || {};
    const amount = b.amountPaise != null ? Math.round(Number(b.amountPaise)) : money.paise(b.amountInr);
    if (!Number.isFinite(amount) || amount <= 0)
      return fail(res, 400, "invalid", "amount must be positive.");

    const mode = clean(b.mode) || "upi";
    if (!MODES.includes(mode))
      return fail(res, 400, "invalid", `mode must be one of ${MODES.join(", ")}.`);

    const already = await paidFor(inv.id);
    const balance = inv.total_paise - already;
    if (amount > balance)
      return fail(res, 409, "overpayment",
        `That is more than the ${money.fmtINR(balance)} outstanding. Record the exact amount, or raise a credit note.`,
        { balancePaise: balance, balanceInr: money.toRupees(balance) });

    const p = {
      id: uid(), invoice_id: inv.id,
      date: clean(b.date) || new Date().toISOString().slice(0, 10),
      amount_paise: amount, mode, ref_no: clean(b.refNo) || null,
      notes: clean(b.notes) || null, created_at: nowIso(),
      receipt_no: null,
    };

    await tx(async () => {
      // The receipt number is allocated in the SAME transaction as the payment,
      // for the same reason an invoice number is (see lib/numbering.js): a
      // failed insert must roll the counter back rather than burn a number on a
      // receipt nobody ever received.
      p.receipt_no = (await nextNumber("receipt", new Date(p.date))).number;
      await run(`INSERT INTO payment(id, invoice_id, date, amount_paise, mode, ref_no, notes, created_at, receipt_no)
           VALUES(?,?,?,?,?,?,?,?,?)`,
        p.id, p.invoice_id, p.date, p.amount_paise, p.mode, p.ref_no, p.notes, p.created_at, p.receipt_no);
      await run("UPDATE invoice SET status = ? WHERE id = ?", statusFor(inv, already + amount), inv.id);
    });

    await audit.record(req, {
      action: "payment.recorded", subjectType: "invoice", subjectId: inv.id,
      meta: { number: inv.number, amountPaise: amount, mode, refNo: p.ref_no, receiptNo: p.receipt_no },
    });

    const nowPaid = already + amount;
    json(res, 201, {
      payment: p,
      invoice: {
        number: inv.number, totalPaise: inv.total_paise,
        paidPaise: nowPaid, balancePaise: inv.total_paise - nowPaid,
        status: statusFor(inv, nowPaid),
      },
    });
  });

  // --- receivables / aging (I11) ---
  router.get("/api/v1/reports/receivables", requireAuth, rbac.require("report:read"), async (req, res) => {
    const invoices = await all(`SELECT i.*, c.legal_name AS customer_name, c.credit_terms_days
                          FROM invoice i LEFT JOIN customer c ON c.id = i.customer_id
                          WHERE i.status != 'void'`);
    const today = new Date();
    const buckets = { current: 0, d30: 0, d60: 0, d90: 0, over90: 0 };
    const rows = [];
    let outstanding = 0;

    for (const inv of invoices) {
      const paid = await paidFor(inv.id);
      const bal = inv.total_paise - paid;
      if (bal <= 0) continue;
      outstanding += bal;
      const dueDays = Math.floor((today - new Date(inv.date)) / 86_400_000) - (inv.credit_terms_days || 0);
      const bucket = dueDays <= 0 ? "current" : dueDays <= 30 ? "d30" : dueDays <= 60 ? "d60" : dueDays <= 90 ? "d90" : "over90";
      buckets[bucket] += bal;
      rows.push({
        number: inv.number, date: inv.date, customer: inv.customer_name,
        totalPaise: inv.total_paise, paidPaise: paid, balancePaise: bal,
        daysOverdue: Math.max(0, dueDays), bucket,
      });
    }
    rows.sort((a, b) => b.daysOverdue - a.daysOverdue);
    json(res, 200, {
      outstandingPaise: outstanding,
      outstandingInr: money.toRupees(outstanding),
      buckets, rows, count: rows.length,
    });
  });

  // --- GST summary for the CA (I14, minimal but real) ---
  router.get("/api/v1/reports/gst", requireAuth, rbac.require("report:read"), async (req, res) => {
    const fy = clean(req.query.fy) || money.financialYear();
    const invoices = await all("SELECT * FROM invoice WHERE fy = ? AND status != 'void' ORDER BY number", fy);
    const byRate = {};
    let taxable = 0, cgst = 0, sgst = 0, igst = 0;

    for (const inv of invoices) {
      taxable += inv.taxable_paise; cgst += inv.cgst_paise;
      sgst += inv.sgst_paise; igst += inv.igst_paise;
      for (const l of await all("SELECT * FROM invoice_line WHERE invoice_id = ?", inv.id)) {
        const k = String(l.gst_rate_pct);
        byRate[k] = byRate[k] || { ratePct: l.gst_rate_pct, taxablePaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0 };
        byRate[k].taxablePaise += l.taxable_paise;
        byRate[k].cgstPaise += l.cgst_paise;
        byRate[k].sgstPaise += l.sgst_paise;
        byRate[k].igstPaise += l.igst_paise;
      }
    }
    json(res, 200, {
      fy, invoiceCount: invoices.length,
      taxablePaise: taxable, cgstPaise: cgst, sgstPaise: sgst, igstPaise: igst,
      totalTaxPaise: cgst + sgst + igst,
      byRate: Object.values(byRate),
      note: "Summary only. Not a filed return — hand this to the CA alongside the invoice register (I14/I16 complete this).",
    });
  });

  router.get("/api/v1/meta/payment-modes", requireAuth, (req, res) => json(res, 200, { modes: MODES }));
}

module.exports = { register, MODES, paidFor, statusFor };
