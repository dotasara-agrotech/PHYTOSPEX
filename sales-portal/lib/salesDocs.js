// I23 — the commercial documents that travel with a sale, other than the tax
// invoice itself (that one is routes/invoicePdf.js, and it stays there because
// rule 46 makes it a different kind of object from everything here).
//
// What this file renders:
//   • Delivery challan   — what physically left, under whose challan number
//   • Packing list       — what is in the box, down to serials and accessories
//   • Warranty certificate — the promise, its dates and its exclusions
//   • Payment receipt    — money acknowledged, against which invoice
//   • Statement of account — every invoice and payment for one customer
//
// THE RULE THEY ALL FOLLOW: render from the SNAPSHOT, never from the live row.
// An invoice froze its seller and buyer identity at issue time (see
// routes/invoices.js), so a challan reprinted after the customer changes their
// registered address still shows the address the goods were sent to. Where a
// document has no snapshot of its own — a warranty certificate names the
// current owner — that is stated on the page rather than papered over.
//
// The rupee sign cannot be encoded in a base-14 font, so amounts are written
// "Rs. 1,234.00". See shared/pdf/doc.js.

const L = require("../../shared/pdf/layout");
const { encodeMatrix } = require("../../shared/identity/qr");
const money = require("./money");

// longDate for prose and reference blocks; shortDate inside table cells, where
// "14 September 2026" wraps to two lines and makes a row twice as tall.
const { longDate, shortDate } = L;

/** Paise → "1,23,456.00", Indian grouping, no symbol. */
const R = (paise) => money.toRupees(paise).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const RS = (paise) => `Rs. ${R(paise)}`;

/** Default warranty terms. A deployment can override them in settings. */
const DEFAULT_WARRANTY_TERMS = [
  "This warranty covers defects in materials and workmanship under normal use, for the period stated above, "
  + "from the date of invoice.",
  "The remedy under this warranty is repair or, at the Company's option, replacement of the defective unit or "
  + "part. Warranty service does not extend the original warranty period.",
  "The warranty does not cover: physical damage, submersion beyond the unit's stated ingress rating, damage "
  + "from rodents, livestock or agricultural machinery, damage from lightning or supply surges, or damage "
  + "caused by connecting the unit to a supply outside its rated range.",
  "Consumable and wear items — batteries, membranes, reference electrodes, desiccants, cabling and mounting "
  + "hardware — are excluded unless found defective on delivery.",
  "The warranty is void if the unit has been opened, modified, or repaired by anyone other than the Company or "
  + "a person authorised by it, or if the serial number has been removed or altered.",
  "Calibration drift within the manufacturer's published tolerance is not a defect. Recalibration is a service, "
  + "not a warranty claim.",
  "To make a claim, quote the serial number and the invoice number on this certificate. Units must be returned "
  + "carriage paid; the Company pays return carriage on units found to be defective.",
  "This warranty is in addition to, and does not limit, the rights available to a consumer under the Consumer "
  + "Protection Act, 2019.",
];

/** Letterhead block for a commercial document. */
function head(doc, seller, title, meta, { subtitle = null, theme = null } = {}) {
  L.letterhead(doc, {
    legalName: seller.legalName,
    address: seller.address,
    gstin: seller.gstin,
    cin: seller.cin,
    email: seller.email,
    phone: seller.phone,
    website: seller.website,
    logo: theme && theme.logo,
  }, { title, subtitle, meta });
  return doc;
}

/**
 * The company's own side of a signature panel (I30).
 *
 * The "computer-generated, valid without a physical signature" note is the
 * reason this is a function rather than an inline object. That sentence is TRUE
 * of an unthemed document and FALSE the moment a signature image is stamped
 * above it — leaving it in place would print a document disclaiming the very
 * mark it carries. So it is passed in as `unsigned` and used only while there
 * is nothing to show.
 */
function companySig(seller, theme, { unsigned = null, role = "Authorised Signatory" } = {}) {
  const signatory = (theme && theme.signatory) || null;
  const image = (theme && theme.signature) || null;
  return {
    forLine: `For ${seller.legalName || ""}`,
    image,
    name: image && signatory ? signatory.name : null,
    role: (image && signatory && signatory.role) || role,
    note: image ? null : unsigned,
  };
}

/** "Billed to / Shipped to" pair. */
function parties(doc, buyer, { shipTo = null, billLabel = "Billed to", shipLabel = "Shipped to" } = {}) {
  const colW = doc.contentWidth / 2;
  const top = doc.y;
  let deepest = top;

  doc.text(billLabel, doc.left, top, { size: 7.5, color: L.MUTED });
  let y = top - 12;
  doc.text(buyer.legalName || "—", doc.left, y, { size: 10, font: "F2" });
  y -= 12;
  if (buyer.billAddress) y = doc.wrap(buyer.billAddress, doc.left, y, colW - 20, { size: 8, leading: 10 });
  doc.text(`GSTIN: ${buyer.gstin || "Unregistered"}`, doc.left, y, { size: 8 });
  y -= 10;
  deepest = Math.min(deepest, y);

  if (shipTo) {
    const x = doc.left + colW;
    doc.text(shipLabel, x, top, { size: 7.5, color: L.MUTED });
    let sy = top - 12;
    doc.text(shipTo.legalName || buyer.legalName || "—", x, sy, { size: 10, font: "F2" });
    sy -= 12;
    if (shipTo.address) sy = doc.wrap(shipTo.address, x, sy, colW - 20, { size: 8, leading: 10 });
    deepest = Math.min(deepest, sy);
  }

  doc.y = deepest - 8;
  return doc;
}

/** Footer + optional stamp, applied to every document from this file. */
function finish(doc, seller, label, { stamp = null, theme = null, kind = null } = {}) {
  if (stamp) doc.stamp(stamp);
  L.footer(doc, `${seller.legalName || ""} · ${label}`, {
    note: theme && kind && theme.note ? theme.note(kind) : null,
  });
  return doc.build();
}

// ---------------------------------------------------------------------------
// Delivery challan (I12)
// ---------------------------------------------------------------------------

/**
 * @param inv       hydrated invoice (snapshot seller/buyer, lines, serials)
 * @param dispatch  { challanNo, dispatchedAt, carrier, awb, ewayBillNo, destination, units }
 *                  — reconstructed from the audit trail; null if never dispatched
 */
function renderChallan(inv, dispatch, serials = [], theme = null) {
  const doc = L.newDocument();
  const seller = inv.seller || {};
  const buyer = inv.buyer || {};
  const issued = !!(dispatch && dispatch.challanNo);

  head(doc, seller, "DELIVERY CHALLAN", [
    ["Challan No.", issued ? dispatch.challanNo : "not yet allocated"],
    ["Date", issued ? longDate(dispatch.dispatchedAt) : longDate(L.today())],
    ["Against Invoice", inv.number],
    ["Invoice Date", longDate(inv.date)],
  ], { subtitle: issued ? "Not a tax invoice" : "PRE-DISPATCH — not a tax invoice", theme });

  parties(doc, buyer, {
    shipTo: { legalName: buyer.legalName, address: buyer.shipAddress || buyer.billAddress },
  });

  if (!issued)
    L.callout(doc,
      "This consignment has not been dispatched yet, so no challan number has been allocated. This copy is a "
      + "packing reference only — dispatch the invoice to obtain a numbered challan.", { tone: "warn" });

  L.heading(doc, "Goods being sent");
  L.table(doc, [
    { label: "Description", width: 4 },
    { label: "HSN", width: 1.2 },
    { label: "Qty", width: 0.8, align: "right" },
    { label: "Value (Rs.)", width: 1.6, align: "right" },
  ], inv.lines.map((l) => [
    l.serials && l.serials.length ? `${l.description}\nSerials: ${l.serials.join(", ")}` : l.description,
    l.hsn_sac || "-",
    String(l.qty),
    R(l.taxable_paise),
  ]));

  L.totals(doc, [
    ["Total packages", String(dispatch && dispatch.units ? dispatch.units : inv.lines.reduce((s, l) => s + Number(l.qty), 0))],
    ["Taxable value", R(inv.taxable_paise)],
  ], { grand: ["Invoice value", RS(inv.total_paise)] });

  L.heading(doc, "Transport");
  L.fields(doc, [
    ["Carrier", (dispatch && dispatch.carrier) || "—"],
    ["Docket / AWB", (dispatch && dispatch.awb) || "—"],
    ["Destination", (dispatch && dispatch.destination) || buyer.shipAddress || "—"],
    ["E-way bill no.", (dispatch && dispatch.ewayBillNo) || "—"],
  ]);

  // I17 — the portal cannot generate an e-way bill, and a consignment over
  // ₹50,000 moving between states legally needs one. If the dispatch was
  // acknowledged without a number, the challan says so. Hiding it would put the
  // driver at the checkpoint and nobody else.
  if (dispatch && dispatch.ewayAcknowledgedWithout)
    L.callout(doc,
      "DISPATCHED WITHOUT AN E-WAY BILL NUMBER RECORDED. This is an inter-state consignment above the "
      + "Rs. 50,000 threshold. If an e-way bill was generated outside this system, its number must accompany "
      + "the consignment.", { tone: "warn" });

  L.callout(doc,
    "This challan accompanies goods and is not a tax invoice. The tax invoice for this consignment is "
    + `${inv.number} dated ${longDate(inv.date)}.`);

  L.signatures(doc, [
    companySig(seller, theme),
    { forLine: "Received in good condition", role: "Name, signature, date and seal" },
  ]);

  return finish(doc, seller, `Delivery Challan · ${issued ? dispatch.challanNo : "unnumbered"}`,
    { stamp: issued ? null : "PRE-DISPATCH", theme, kind: "challan" });
}

// ---------------------------------------------------------------------------
// Packing list / parts list
// ---------------------------------------------------------------------------

/**
 * What is physically in the box. Serials are itemised one per row rather than
 * comma-joined, because this is the sheet somebody ticks off against the carton.
 *
 * @param accessories  [{ description, qty }] — the loose parts that ship with a
 *                     unit but carry no serial of their own. Passed in by the
 *                     caller from the product catalogue or the request.
 */
function renderPackingList(inv, serialRows = [], accessories = [], theme = null) {
  const doc = L.newDocument();
  const seller = inv.seller || {};
  const buyer = inv.buyer || {};

  head(doc, seller, "PACKING LIST", [
    ["Against Invoice", inv.number],
    ["Invoice Date", longDate(inv.date)],
    ["Printed", longDate(L.today())],
  ], { subtitle: "Not a tax invoice", theme });

  parties(doc, buyer, {
    shipTo: { legalName: buyer.legalName, address: buyer.shipAddress || buyer.billAddress },
  });

  L.heading(doc, "Serialised units");
  if (serialRows.length) {
    L.table(doc, [
      { label: "#", width: 0.5, align: "right" },
      { label: "Serial number", width: 2.2, font: "F2" },
      { label: "Product", width: 3 },
      { label: "Hw rev", width: 1 },
      { label: "Batch", width: 1.2 },
      { label: "Checked", width: 0.9, align: "centre" },
    ], serialRows.map((s, i) => [
      String(i + 1),
      s.serial_no,
      s.product_name || "—",
      s.hw_rev || "—",
      s.batch_no || "—",
      "[  ]",
    ]), { zebra: true });
  } else {
    L.para(doc,
      "No serialised units are bound to this invoice. Either the line items are not serial-tracked, or the "
      + "serials were not recorded at the time the invoice was raised.", { font: "F3", color: L.MUTED });
  }

  // Non-serialised lines — cables, probes, mounts, spares. These are the "parts"
  // half of a packing list and are just as often the thing that is missing.
  const looseLines = inv.lines.filter((l) => !l.serials || !l.serials.length);
  if (looseLines.length || accessories.length) {
    L.heading(doc, "Parts, accessories and consumables");
    L.table(doc, [
      { label: "Description", width: 5 },
      { label: "HSN", width: 1.2 },
      { label: "Qty", width: 0.8, align: "right" },
      { label: "Checked", width: 0.9, align: "centre" },
    ], [
      ...looseLines.map((l) => [l.description, l.hsn_sac || "-", String(l.qty), "[  ]"]),
      ...accessories.map((a) => [a.description, "-", String(a.qty ?? 1), "[  ]"]),
    ]);
  }

  L.heading(doc, "Before the carton is sealed");
  L.list(doc, [
    "Every serial above is physically present and its label is legible.",
    "Calibration certificate or factory calibration reference is enclosed where the product carries one.",
    "Quick-start guide and warranty certificate are enclosed.",
    "Antistatic bags are intact and desiccant is present in each sensor carton.",
    "Carton is marked with the invoice number and the destination.",
  ]);

  L.fields(doc, [
    ["Packed by", "―".repeat(18)],
    ["Checked by", "―".repeat(18)],
    ["Date", "―".repeat(18)],
    ["Number of cartons", "―".repeat(18)],
  ]);

  L.callout(doc,
    "This packing list records contents only. It is not a tax invoice and carries no value declaration. "
    + `The tax invoice is ${inv.number} dated ${longDate(inv.date)}.`);

  return finish(doc, seller, `Packing List · ${inv.number}`, { theme, kind: "packing" });
}

// ---------------------------------------------------------------------------
// Warranty certificate
// ---------------------------------------------------------------------------

/**
 * @param units  [{ serial_no, product_name, warranty_months, warranty_start,
 *                  warranty_end, hw_rev, batch_no, mfg_date, status }]
 * @param ctx    { seller, customerName, invoiceNumber, invoiceDate, terms, today }
 */
/**
 * K20 — draw a QR code with the PDF primitives already here.
 *
 * The encoder is shared/identity/qr.js, which this service already loads for
 * TOTP enrolment: zero dependencies, and the sales portal's one-package rule
 * (pg, and nothing else) survives untouched. Modules are filled rectangles, so
 * nothing new is needed in shared/pdf either.
 *
 * Drawn at whole-point module sizes. A QR whose modules land on fractional
 * points renders with seams at some zoom levels and a phone camera has to work
 * harder for it, which is the wrong place to save two millimetres.
 */
function drawQr(doc, text, x, yTop, box) {
  // { matrix, size, ... }, not a bare array — reading it as one made every
  // coordinate NaN, and a NaN in a content stream draws nothing without
  // throwing: the section rendered its heading and paragraph and then silently
  // omitted every code and address under it.
  const { matrix, size: n } = encodeMatrix(text);
  const m = matrix;
  const quiet = 2;
  const unit = Math.max(1, Math.floor((box / (n + quiet * 2)) * 2) / 2);
  const side = unit * (n + quiet * 2);
  // White ground: a QR on the certificate's tinted stock is not reliably read.
  doc.rect(x, yTop - side, side, side, { fill: [1, 1, 1] });
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!m[r][c]) continue;
      doc.rect(x + (c + quiet) * unit, yTop - (r + quiet + 1) * unit, unit, unit, { fill: [0, 0, 0] });
    }
  }
  return side;
}

function renderWarranty(units, ctx) {
  const doc = L.newDocument();
  const seller = ctx.seller || {};
  const theme = ctx.theme || null;
  const today = ctx.today || L.today();
  const terms = ctx.terms && ctx.terms.length ? ctx.terms : DEFAULT_WARRANTY_TERMS;

  // A certificate for a unit whose warranty has already run out is a legitimate
  // thing to print — a support desk needs it to show the customer — but it must
  // not look like a live one.
  const anyLive = units.some((u) => u.warranty_start && u.warranty_end && today >= u.warranty_start && today <= u.warranty_end);
  const anySold = units.some((u) => u.warranty_start);

  head(doc, seller, "WARRANTY CERTIFICATE", [
    ["Invoice", ctx.invoiceNumber || "—"],
    ["Invoice Date", ctx.invoiceDate ? longDate(ctx.invoiceDate) : "—"],
    ["Issued", longDate(today)],
  ], { theme });

  L.para(doc,
    `${seller.legalName || "The Company"} warrants the equipment identified below, supplied to `
    + `${ctx.customerName || "the customer"}, against defects in materials and workmanship for the period `
    + "stated against each unit, subject to the conditions overleaf.");

  L.heading(doc, "Equipment covered");
  L.table(doc, [
    { label: "Serial number", width: 2, font: "F2" },
    { label: "Product", width: 2.6 },
    { label: "Hw rev", width: 0.9 },
    { label: "Cover", width: 0.9, align: "right" },
    { label: "From", width: 1.2 },
    { label: "Until", width: 1.2 },
    { label: "Status", width: 1.2, align: "centre" },
  ], units.map((u) => {
    const live = u.warranty_start && u.warranty_end && today >= u.warranty_start && today <= u.warranty_end;
    return [
      u.serial_no,
      u.product_name || "—",
      u.hw_rev || "—",
      u.warranty_months ? `${u.warranty_months} mo` : "—",
      u.warranty_start ? shortDate(u.warranty_start) : "—",
      u.warranty_end ? shortDate(u.warranty_end) : "—",
      {
        text: !u.warranty_start ? "not sold" : live ? "in warranty" : "expired",
        font: "F2",
        color: live ? null : L.DANGER,
      },
    ];
  }), { zebra: true });

  if (!anySold)
    L.callout(doc,
      "No warranty has started on these units — they have not been invoiced to a customer. This certificate is "
      + "a specimen and confers nothing.", { tone: "warn" });
  else if (!anyLive)
    L.callout(doc,
      "The warranty on every unit listed above has EXPIRED. This certificate is issued as a record of the "
      + "cover that applied; it does not extend or revive it.", { tone: "warn" });

  L.heading(doc, "Conditions", { rule: true });
  L.list(doc, terms, { numbered: true, size: 8, leading: 11 });

  // K20 — the public card. Only printed when the deployment actually publishes
  // cards: an address on a certificate that 404s is worse than no address, and
  // whether publishing is on is not this renderer's business to know, so the
  // caller passes the URLs or passes nothing.
  const cardUrls = ctx.cardUrls || {};
  const withCards = units.filter((u) => cardUrls[u.serial_no]);
  if (withCards.length) {
    L.heading(doc, "Check this cover at any time", { rule: true });
    L.para(doc,
      "Scan the code, or type the address, printed against the unit. The page shows that unit's cover and "
      + "nothing about who owns it — no name, no invoice, no price — so it is safe to share with a dealer or "
      + "a service centre. It needs no sign-in.", { size: 8.5 });

    // Four is what fits without pushing the conditions onto a third page; past
    // that the addresses are listed instead, which is still usable and does not
    // silently drop units off the end.
    const QR_LIMIT = 4;
    for (const u of withCards.slice(0, QR_LIMIT)) {
      const url = cardUrls[u.serial_no];
      // 72pt is one inch. The first pass drew 46pt and the modules came out
      // finer than a phone reliably reads off paper at arm's length, which is
      // the only place this code is ever used.
      const box = 72;
      doc.ensure(box + 16);   // the doc knows its own bottom margin
      const top = doc.y;
      const side = drawQr(doc, url, doc.left, top, box);
      doc.text(u.serial_no, doc.left + side + 12, top - 14, { size: 9.5, font: "F2" });
      doc.text(url, doc.left + side + 12, top - 27, { size: 7.5, color: L.MUTED });
      doc.y = top - Math.max(side, 34) - 14;
    }
    if (withCards.length > QR_LIMIT) {
      L.para(doc, "The remaining units:", { size: 8.5 });
      L.list(doc, withCards.slice(QR_LIMIT).map((u) => `${u.serial_no} — ${cardUrls[u.serial_no]}`), { size: 7.5, leading: 10 });
    }
  }

  L.heading(doc, "How to claim");
  L.para(doc,
    `Contact ${seller.email || "the Company"}${seller.phone ? ` or ${seller.phone}` : ""} quoting the serial `
    + "number and the invoice number printed on this certificate. Do not open the unit — doing so voids the "
    + "warranty under condition 5.", { size: 8.5 });

  L.signatures(doc, [companySig(seller, theme, {
    unsigned: "Computer-generated; valid without a physical signature when accompanied by the invoice.",
  })]);

  return finish(doc, seller, `Warranty Certificate · ${units.map((u) => u.serial_no).join(", ").slice(0, 60)}`,
    { stamp: anySold ? null : "SPECIMEN", theme, kind: "warranty" });
}

// ---------------------------------------------------------------------------
// Payment receipt (I11)
// ---------------------------------------------------------------------------

/**
 * @param payment  payment row (+ receipt_no if one was allocated)
 * @param inv      hydrated invoice the payment is against
 * @param totals   { paidPaise, balancePaise } AFTER this payment
 */
function renderReceipt(payment, inv, totals, theme = null) {
  const doc = L.newDocument();
  const seller = inv.seller || {};
  const buyer = inv.buyer || {};
  const numbered = !!payment.receipt_no;

  head(doc, seller, "RECEIPT", [
    ["Receipt No.", payment.receipt_no || "unnumbered"],
    ["Date", longDate(payment.date)],
    ["Against Invoice", inv.number],
  ], { subtitle: "Acknowledgement of payment received", theme });

  parties(doc, buyer, { billLabel: "Received from" });

  L.heading(doc, "Payment");
  L.fields(doc, [
    ["Amount received", RS(payment.amount_paise)],
    ["Mode", String(payment.mode || "—").toUpperCase()],
    ["Reference", payment.ref_no || "—"],
    ["Value date", longDate(payment.date)],
  ]);

  L.para(doc, `Amount in words: ${money.amountInWords(payment.amount_paise)}`, { font: "F2", size: 9 });

  L.heading(doc, "Position on this invoice");
  L.totals(doc, [
    ["Invoice total", R(inv.total_paise)],
    ["Received to date", R(totals.paidPaise)],
  ], { grand: ["Balance outstanding", RS(totals.balancePaise)] });

  if (totals.balancePaise <= 0)
    L.callout(doc, `Invoice ${inv.number} is now settled in full.`);
  else
    L.callout(doc,
      `A balance of ${RS(totals.balancePaise)} remains outstanding on invoice ${inv.number}. `
      + "This receipt acknowledges the amount stated above only.", { tone: "warn" });

  if (!numbered)
    L.callout(doc,
      "This payment predates receipt numbering in this portal, so no receipt series number was allocated to it. "
      + "It is identified by its reference and date above.", { tone: "warn", size: 7.5 });

  if (payment.mode === "cheque")
    L.para(doc,
      "Receipt of a cheque is acknowledged subject to realisation. This receipt does not discharge the invoice "
      + "until the cheque has cleared.", { size: 8, font: "F3", color: L.MUTED });

  L.signatures(doc, [companySig(seller, theme, { unsigned: "Computer-generated receipt." })]);

  return finish(doc, seller, `Receipt · ${payment.receipt_no || payment.id.slice(0, 8)}`,
    { stamp: numbered ? null : null, theme, kind: "receipt" });
}

// ---------------------------------------------------------------------------
// Statement of account
// ---------------------------------------------------------------------------

/**
 * @param customer  customer row
 * @param rows      [{ date, kind, ref, debitPaise, creditPaise, note }] in date order
 * @param ctx       { seller, from, to, openingPaise, closingPaise, aging }
 */
function renderStatement(customer, rows, ctx) {
  const doc = L.newDocument();
  const seller = ctx.seller || {};
  const theme = ctx.theme || null;

  head(doc, seller, "STATEMENT OF ACCOUNT", [
    ["Period", `${longDate(ctx.from)} to ${longDate(ctx.to)}`],
    ["Printed", longDate(L.today())],
  ], { subtitle: "Not a tax invoice", theme });

  parties(doc, {
    legalName: customer.legal_name,
    billAddress: customer.bill_address,
    gstin: customer.gstin,
  }, { billLabel: "Statement for" });

  L.heading(doc, "Transactions");
  let running = ctx.openingPaise || 0;
  const body = [
    [shortDate(ctx.from), "Opening balance", "", "", "", { text: R(running), font: "F2" }],
    ...rows.map((r) => {
      running += (r.debitPaise || 0) - (r.creditPaise || 0);
      return [
        shortDate(r.date),
        r.kind,
        r.ref || "—",
        r.debitPaise ? R(r.debitPaise) : "",
        r.creditPaise ? R(r.creditPaise) : "",
        R(running),
      ];
    }),
  ];

  L.table(doc, [
    { label: "Date", width: 1.3 },
    { label: "Particulars", width: 2 },
    { label: "Reference", width: 2 },
    { label: "Debit", width: 1.3, align: "right" },
    { label: "Credit", width: 1.3, align: "right" },
    { label: "Balance", width: 1.4, align: "right" },
  ], body, { zebra: true });

  L.totals(doc, [
    ["Opening balance", R(ctx.openingPaise || 0)],
    ["Invoiced in period", R(rows.reduce((s, r) => s + (r.debitPaise || 0), 0))],
    ["Received in period", R(rows.reduce((s, r) => s + (r.creditPaise || 0), 0))],
  ], { grand: ["Balance due", RS(ctx.closingPaise)] });

  if (ctx.aging && ctx.aging.length) {
    L.heading(doc, "How old the balance is");
    L.table(doc, [
      { label: "Invoice", width: 2 },
      { label: "Date", width: 1.3 },
      { label: "Balance", width: 1.4, align: "right" },
      { label: "Days overdue", width: 1.3, align: "right" },
      { label: "Bucket", width: 1.2 },
    ], ctx.aging.map((a) => [
      a.number, shortDate(a.date), R(a.balancePaise), String(a.daysOverdue),
      { text: a.bucket, color: a.bucket === "over90" ? L.DANGER : null },
    ]));
  }

  L.callout(doc,
    "Please quote the invoice number with any payment. If this statement disagrees with your records, tell us "
    + `within 15 days of its date${seller.email ? ` at ${seller.email}` : ""}; after that it is taken as agreed. `
    + "This statement is not a demand notice and not a tax invoice.");

  // A statement asks to be paid, so it says where to pay. The challan, packing
  // list and warranty certificate deliberately do not carry this.
  L.bankBlock(doc, seller.bank, { title: "Remit to" });

  return finish(doc, seller, `Statement of Account · ${customer.legal_name}`, { theme, kind: "statement" });
}

module.exports = {
  renderChallan, renderPackingList, renderWarranty, renderReceipt, renderStatement,
  DEFAULT_WARRANTY_TERMS, R, RS,
};
