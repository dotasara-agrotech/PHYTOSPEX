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

    const payDate = clean(b.date) || new Date().toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(payDate) || Number.isNaN(Date.parse(`${payDate}T00:00:00Z`))
        || payDate > new Date(Date.now() + 86_400_000).toISOString().slice(0, 10))
      return fail(res, 400, "invalid", "date must be a real date as YYYY-MM-DD, not in the future.");

    const p = {
      id: uid(), invoice_id: inv.id,
      date: payDate,
      amount_paise: amount, mode, ref_no: clean(b.refNo) || null,
      notes: clean(b.notes) || null, created_at: nowIso(),
      receipt_no: null,
    };

    await tx(async () => {
      // Lock the invoice and re-add what is paid INSIDE the transaction. The
      // balance check above ran outside it, so two payments recorded at once
      // could each see the full balance and together pay more than the total.
      await get("SELECT id FROM invoice WHERE id = ? FOR UPDATE", inv.id);
      const paidNow = await paidFor(inv.id);
      if (amount > inv.total_paise - paidNow)
        throw Object.assign(new Error("Another payment was just recorded against this invoice and this one would overpay it. Nothing was recorded."), { status: 409 });
      // The receipt number is allocated in the SAME transaction as the payment,
      // for the same reason an invoice number is (see lib/numbering.js): a
      // failed insert must roll the counter back rather than burn a number on a
      // receipt nobody ever received.
      p.receipt_no = (await nextNumber("receipt", new Date(p.date))).number;
      await run(`INSERT INTO payment(id, invoice_id, date, amount_paise, mode, ref_no, notes, created_at, receipt_no)
           VALUES(?,?,?,?,?,?,?,?,?)`,
        p.id, p.invoice_id, p.date, p.amount_paise, p.mode, p.ref_no, p.notes, p.created_at, p.receipt_no);
      await run("UPDATE invoice SET status = ? WHERE id = ?", statusFor(inv, paidNow + amount), inv.id);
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

  // --- revenue trend and top customers (I26) ---
  //
  // WHY THIS IS A SERVER AGGREGATE AND NOT A CLIENT-SIDE reduce().
  // Everything below can be derived from GET /api/v1/invoices, and the first
  // sketch of the dashboard did exactly that. Measured against a seeded ledger:
  // that list is ~1,003 bytes per invoice, because it carries seller_json,
  // buyer_json and amount_words for every row. Twenty-two invoices is 22 kB;
  // five hundred is ~490 kB — to draw one bar chart, on a portal whose ENTIRE
  // first load is 35 kB brotli and which is used on field phones. The fields a
  // trend actually needs weigh 1.5 kB for the same data, 14.7x less. So the
  // arithmetic happens where the rows already are.
  //
  // TWO DELIBERATE CHOICES IN THE NUMBERS.
  //
  // 1. `invoicedPaise` is bucketed by INVOICE date and `collectedPaise` by
  //    PAYMENT date. They are therefore not two views of the same money: a
  //    March invoice paid in May raises March's invoiced and May's collected.
  //    That is the honest pairing for "what did we bill, what did we bank" and
  //    the UI says so; summing the two would produce a number meaning nothing.
  //
  // 2. Empty months are FILLED WITH ZEROS rather than omitted. A GROUP BY skips
  //    a month with no invoices, and a chart drawn from the sparse result draws
  //    a continuous line across the gap — it silently reads as "flat" when the
  //    truth is "nothing sold". The gap is the signal.
  router.get("/api/v1/reports/revenue", requireAuth, rbac.require("report:read"), async (req, res) => {
    // Clamped, not trusted: `?months=100000` would otherwise build a 100,000
    // element array server-side from a single unauthenticated-shaped query param.
    const asked = Number.parseInt(clean(req.query.months), 10);
    const months = Math.min(36, Math.max(1, Number.isFinite(asked) ? asked : 12));

    // LEFT(date, 7) rather than a date cast: `date` is TEXT holding YYYY-MM-DD
    // (the whole schema stores dates that way), so this is a substring, not a
    // parse that could throw on one malformed row and take the report with it.
    const invoiced = await all(
      `SELECT LEFT(date, 7) AS month, SUM(total_paise) AS total, COUNT(*) AS n
         FROM invoice WHERE status != 'void' GROUP BY LEFT(date, 7)`);
    const collected = await all(
      `SELECT LEFT(p.date, 7) AS month, SUM(p.amount_paise) AS total
         FROM payment p JOIN invoice i ON i.id = p.invoice_id
        WHERE i.status != 'void' GROUP BY LEFT(p.date, 7)`);

    // Units, not just money, because stock cover is a count question: "how long
    // does 48 in stock last" cannot be answered from rupees when the catalogue
    // has more than one price. Summed from the LINES rather than counting
    // invoices — one invoice for six units is six units of cover, and
    // invoiceCount already answers the other question.
    const units = await all(
      `SELECT LEFT(i.date, 7) AS month, SUM(l.qty) AS units
         FROM invoice_line l JOIN invoice i ON i.id = l.invoice_id
        WHERE i.status != 'void' GROUP BY LEFT(i.date, 7)`);

    const inv = new Map(invoiced.map((r) => [r.month, r]));
    const col = new Map(collected.map((r) => [r.month, r]));
    const qty = new Map(units.map((r) => [r.month, r]));

    // Walk back from this month so the series always ends at "now" even when the
    // last invoice was months ago — a trend that stops early looks like missing
    // data rather than a quiet quarter.
    const now = new Date();
    const series = [];
    for (let i = months - 1; i >= 0; i--) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
      const key = d.toISOString().slice(0, 7);
      series.push({
        month: key,
        invoicedPaise: inv.get(key)?.total || 0,
        collectedPaise: col.get(key)?.total || 0,
        invoiceCount: inv.get(key)?.n || 0,
        unitsInvoiced: qty.get(key)?.units || 0,
      });
    }

    // Top customers by what they have been billed, with what they still owe
    // alongside it. Both matter and they rank differently: the biggest customer
    // and the biggest debtor are not usually the same row, which is the whole
    // reason for showing them together.
    const top = await all(
      `SELECT c.id, c.legal_name AS name,
              SUM(i.total_paise) AS invoiced,
              COUNT(*) AS n,
              SUM(i.total_paise) - COALESCE((
                SELECT SUM(p.amount_paise) FROM payment p
                 WHERE p.invoice_id IN (SELECT id FROM invoice
                                         WHERE customer_id = c.id AND status != 'void')), 0) AS outstanding
         FROM invoice i JOIN customer c ON c.id = i.customer_id
        WHERE i.status != 'void'
        GROUP BY c.id, c.legal_name
        ORDER BY invoiced DESC
        LIMIT 8`);

    json(res, 200, {
      months,
      series,
      topCustomers: top.map((r) => ({
        id: r.id, name: r.name, invoicedPaise: r.invoiced,
        outstandingPaise: Math.max(0, r.outstanding), invoiceCount: r.n,
      })),
      note: "Invoiced is bucketed by invoice date, collected by payment date — "
        + "an invoice raised in one month and paid in another appears in both, in different months.",
    });
  });

  router.get("/api/v1/meta/payment-modes", requireAuth, (req, res) => json(res, 200, { modes: MODES }));
}

module.exports = { register, MODES, paidFor, statusFor };
