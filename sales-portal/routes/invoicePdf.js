// I09 — invoice PDF.
//
// Lays out a GST tax invoice with the particulars rule 46 requires: supplier
// name/address/GSTIN, invoice number and date, buyer details, place of supply,
// HSN per line, taxable value, rate and amount of tax split by head, total in
// words, and a signature block.
//
// It renders from the invoice's SNAPSHOT (seller_json / buyer_json / line
// values), never from the live product or customer rows — so reprinting an old
// invoice years later reproduces exactly what was issued.
const { get } = require("../lib/db");
const { requireAuth } = require("../lib/auth");
const rbac = require("../lib/rbac");
const audit = require("../lib/audit");
const { fail } = require("../lib/http");
const money = require("../lib/money");
const { PDFDoc } = require("../lib/pdf");
const { hydrate } = require("./invoices");
const docTheme = require("../lib/docTheme");

const R = (p) => money.toRupees(p).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * @param specimen  draws a diagonal SPECIMEN across the page. Used by the I30
 *                  theme preview, which renders a real invoice through the real
 *                  press so what is previewed is what prints. An unstamped
 *                  specimen invoice on a letterhead is a forgery kit, so the
 *                  stamp is not optional decoration — it is the reason a live
 *                  preview of this document is safe to offer at all.
 */
function renderInvoice(inv, theme = null, { specimen = false } = {}) {
  const doc = new PDFDoc();
  const M = doc.margin;
  const W = doc.size.w;
  const right = W - M;
  let y = doc.size.h - M;

  const seller = inv.seller || {};
  const buyer = inv.buyer || {};

  // --- title band ---
  doc.rect(M, y - 26, right - M, 26);
  doc.text("TAX INVOICE", M + 8, y - 18, { size: 13, font: "F2" });
  doc.textRight(inv.status === "void" ? "** VOID **" : "Original for Recipient", right - 8, y - 18, { size: 8 });
  y -= 40;

  // --- seller ---
  // I30: the logo shifts the seller block right instead of sitting above it.
  // This invoice is laid out at absolute y and is meant to be one page; giving
  // the logo its own band would push the totals ladder toward the footer.
  let sx = M;
  if (theme && theme.logo) {
    const { w, h } = doc.fit(theme.logo, 96, 34);
    doc.image(theme.logo, M, y + 10 - h, w, h);
    sx = M + w + 10;
  }
  doc.text(seller.legalName || "—", sx, y, { size: 11, font: "F2" });
  y -= 13;
  if (seller.address) y = doc.wrap(seller.address, sx, y, 300 - (sx - M), { size: 8, leading: 10 });
  doc.text(`GSTIN: ${seller.gstin || "—"}`, sx, y, { size: 8, font: "F2" }); y -= 10;
  if (seller.email) { doc.text(seller.email, sx, y, { size: 8 }); y -= 10; }

  // --- invoice meta (right column) ---
  let my = doc.size.h - M - 40;
  const metaX = W / 2 + 20;
  const meta = [
    ["Invoice No.", inv.number],
    ["Date", inv.date],
    ["Place of Supply", `${inv.place_of_supply_state}`],
    ["Supply Type", inv.intra_state ? "Intra-State (CGST + SGST)" : "Inter-State (IGST)"],
    ["Reverse Charge", inv.reverse_charge ? "Yes" : "No"],
  ];
  for (const [k, v] of meta) {
    doc.text(k, metaX, my, { size: 8, color: [0.42, 0.4, 0.36] });
    doc.textRight(String(v), right, my, { size: 8, font: "F2" });
    my -= 12;
  }

  y = Math.min(y, my) - 12;
  doc.line(M, y, right, y); y -= 16;

  // --- buyer ---
  doc.text("Billed to", M, y, { size: 8, color: [0.42, 0.4, 0.36] }); y -= 12;
  doc.text(buyer.legalName || "—", M, y, { size: 10, font: "F2" }); y -= 12;
  if (buyer.billAddress) y = doc.wrap(buyer.billAddress, M, y, 260, { size: 8, leading: 10 });
  doc.text(`GSTIN: ${buyer.gstin || "Unregistered"}`, M, y, { size: 8 }); y -= 10;
  doc.text(`State code: ${buyer.stateCode || "—"}`, M, y, { size: 8 }); y -= 16;

  // --- line table ---
  // Numeric columns are RIGHT-aligned, so each is defined by its right edge.
  // These were overlapping when the edges were derived from left offsets — the
  // amounts collided with the GST% column. Keep at least ~45pt between edges.
  const cols = {
    desc: M + 4,          // left-aligned
    hsn: M + 210,         // left-aligned
    qtyR: M + 300,
    rateR: M + 368,
    discR: M + 420,
    gstR: M + 462,
    amtR: right - 4,
  };
  doc.rect(M, y - 14, right - M, 16, { fill: [0.93, 0.90, 0.84] });
  doc.text("Description", cols.desc, y - 10, { size: 8, font: "F2" });
  doc.text("HSN", cols.hsn, y - 10, { size: 8, font: "F2" });
  doc.textRight("Qty", cols.qtyR, y - 10, { size: 8, font: "F2" });
  doc.textRight("Rate", cols.rateR, y - 10, { size: 8, font: "F2" });
  doc.textRight("Disc", cols.discR, y - 10, { size: 8, font: "F2" });
  doc.textRight("GST%", cols.gstR, y - 10, { size: 8, font: "F2" });
  doc.textRight("Taxable", cols.amtR, y - 10, { size: 8, font: "F2" });
  y -= 20;

  for (const l of inv.lines) {
    doc.text(l.description, cols.desc, y, { size: 8 });
    doc.text(l.hsn_sac || "-", cols.hsn, y, { size: 8 });
    doc.textRight(String(l.qty), cols.qtyR, y, { size: 8 });
    doc.textRight(R(l.unit_price_paise), cols.rateR, y, { size: 8 });
    doc.textRight(l.discount_paise ? R(l.discount_paise) : "-", cols.discR, y, { size: 8 });
    doc.textRight(`${l.gst_rate_pct}%`, cols.gstR, y, { size: 8 });
    doc.textRight(R(l.taxable_paise), cols.amtR, y, { size: 8 });
    y -= 12;
    if (l.serials && l.serials.length) {
      y = doc.wrap(`Serial nos: ${l.serials.join(", ")}`, cols.desc + 6, y, 400, { size: 7, leading: 9 });
      y -= 2;
    }
    doc.line(M, y + 4, right, y + 4, { gray: 0.9 });
  }

  // --- totals ---
  y -= 8;
  const tx = right - 170;
  const totals = [["Taxable value", inv.taxable_paise]];
  if (inv.intra_state) {
    totals.push([`CGST`, inv.cgst_paise], [`SGST`, inv.sgst_paise]);
  } else {
    totals.push([`IGST`, inv.igst_paise]);
  }
  if (inv.round_off_paise) totals.push(["Round off", inv.round_off_paise]);
  for (const [k, v] of totals) {
    doc.text(k, tx, y, { size: 8 });
    doc.textRight(R(v), right, y, { size: 8 });
    y -= 12;
  }
  doc.line(tx, y + 4, right, y + 4);
  y -= 4;
  doc.text("Total", tx, y, { size: 10, font: "F2" });
  doc.textRight(`Rs. ${R(inv.total_paise)}`, right, y, { size: 10, font: "F2" });
  y -= 20;

  // --- amount in words ---
  doc.text("Amount in words", M, y, { size: 8, color: [0.42, 0.4, 0.36] }); y -= 11;
  y = doc.wrap(inv.amount_words || money.amountInWords(inv.total_paise), M, y, right - M, { size: 8.5, font: "F2", leading: 11 });

  // --- bank details (I30) ---
  // Written INLINE rather than as the stacked block the statement of account
  // uses. This document is a one-page object by design; six stacked rows here
  // is the difference between a tax invoice that prints on one sheet and one
  // that does not. The statement has room and gets the readable form.
  const bank = seller.bank;
  if (bank) {
    const parts = [
      [bank.accountName, ""],
      [[bank.name, bank.branch].filter(Boolean).join(", "), ""],
      [bank.accountNumber, "A/c "],
      [bank.ifsc, "IFSC "],
      [bank.swift, "SWIFT "],
      [bank.upi, "UPI "],
    ].filter(([v]) => v != null && String(v).trim() !== "")
      .map(([v, label]) => `${label}${v}`);
    if (parts.length) {
      y -= 6;
      doc.text("Bank details", M, y, { size: 8, color: [0.42, 0.4, 0.36] }); y -= 10;
      y = doc.wrap(parts.join("  ·  "), M, y, right - M, { size: 7.5, leading: 9.5, font: "F2" });
    }
  }

  // --- footer ---
  y -= 10;
  doc.line(M, y, right, y); y -= 14;
  const declaration = doc.wrap(
    "Declaration: We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.",
    M, y, 300, { size: 7, leading: 9 },
  );
  // I30 footer note — the deployment's standing line (jurisdiction, E&OE).
  const note = theme && theme.note ? theme.note("invoice") : null;
  y = note
    ? doc.wrap(note, M, declaration - 4, 300, { size: 7, leading: 9, color: [0.42, 0.4, 0.36] })
    : declaration;

  // A stamped signature sits above the "Authorised Signatory" caption, in the
  // air that was always left for a pen.
  if (theme && theme.signature) {
    const { w, h } = doc.fit(theme.signature, 150, 26);
    doc.image(theme.signature, right - w, y + 6, w, h);
  }
  doc.textRight(`For ${seller.legalName || ""}`, right, y + 36, { size: 8 });
  doc.textRight("Authorised Signatory", right, y - 4, { size: 8 });

  if (inv.status === "void")
    doc.text("VOID - this invoice has been cancelled", M, y - 26, { size: 10, font: "F2", color: [0.7, 0.15, 0.1] });

  if (specimen) doc.stamp("SPECIMEN");

  return doc.build();
}

async function register(router) {
  router.get("/api/v1/invoices/:id/pdf", requireAuth, rbac.require("invoice:read"), async (req, res) => {
    const row = await get("SELECT * FROM invoice WHERE id = ? OR number = ?", req.params.id, req.params.id);
    if (!row) return fail(res, 404, "not_found", "No such invoice.");
    const inv = await hydrate(row);
    const pdf = renderInvoice(inv, await docTheme.forRender());

    await audit.record(req, { action: "invoice.pdf_generated", subjectType: "invoice", subjectId: inv.id, meta: { number: inv.number } });
    res.writeHead(200, {
      "content-type": "application/pdf",
      "content-length": pdf.length,
      "content-disposition": `inline; filename="${inv.number.replace(/\//g, "-")}.pdf"`,
      "cache-control": "no-store, private",
    });
    res.end(pdf);
  });
}

module.exports = { register, renderInvoice };
