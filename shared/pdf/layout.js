// Document furniture: letterhead, headings, flowing paragraphs, key/value
// blocks, tables that repeat their header across a page break, signature panels
// and page footers.
//
// The PDF engine next door knows about text and rectangles. This file knows
// about DOCUMENTS — the parts every letter, certificate and challan shares — so
// an HR offer letter and a sales warranty certificate come out of the same
// press and look like they were issued by the same company.
//
// Everything here advances `doc.y` and paginates on its own. A caller writes
// blocks top to bottom and never computes a page break by hand.

const { PDFDoc, A4, win } = require("./doc");

// House palette. Deliberately narrow: near-black text, one warm accent for
// banding (the same beige the portals' CSS uses), one muted grey for labels.
const INK = null;                     // null = default black fill
const MUTED = [0.42, 0.40, 0.36];
const BAND = [0.96, 0.94, 0.90];
const BAND_DARK = [0.93, 0.90, 0.84];
const RULE = 0.75;
const DANGER = [0.70, 0.15, 0.10];

/**
 * Letterhead: issuer identity on the left, document title and reference on the
 * right, under a rule. Returns the doc for chaining; leaves doc.y below it.
 *
 * `org` is the issuing entity — { legalName, address, gstin, cin, email, phone,
 * website }. Nothing is required; a missing line is simply not drawn, because a
 * company that has not registered for GST yet should not get a blank "GSTIN:"
 * label on its letterhead.
 */
function letterhead(doc, org = {}, { title, subtitle = null, meta = [] } = {}) {
  const L = doc.left;
  const R = doc.right;
  let y = doc.top;

  // I30: a logo sits to the LEFT of the identity block and shifts it right,
  // rather than stacking above it — stacking pushes every document down by the
  // logo's height, which costs a statement of account a whole extra page.
  // Capped at 120×40pt: past that it stops being a letterhead and starts being
  // a poster, and the right-hand title column has nowhere to go.
  let tx = L;
  if (org.logo) {
    const { w, h } = doc.fit(org.logo, 120, 40);
    doc.image(org.logo, L, y + 10 - h, w, h);
    tx = L + w + 12;
  }

  doc.text(org.legalName || "—", tx, y, { size: 14, font: "F2" });
  let ly = y - 15;
  // The address is the only wrapped line here, so it is the only one that feels
  // the logo. Subtracting the logo's width from a half-page measure squeezed a
  // one-line address onto two while the unwrapped GSTIN and contact lines
  // underneath sat well short of the same edge — so with a logo the block's
  // right edge moves out to 0.62, keeping roughly the width it had. Without a
  // logo the measure is untouched, and unthemed documents render byte for byte
  // as they did before.
  const addrRight = L + doc.contentWidth * (org.logo ? 0.62 : 0.5);
  if (org.address) ly = doc.wrap(org.address, tx, ly, addrRight - tx, { size: 8, leading: 10, color: MUTED });
  const idents = [
    org.cin ? `CIN: ${org.cin}` : null,
    org.gstin ? `GSTIN: ${org.gstin}` : null,
  ].filter(Boolean).join("   ");
  if (idents) { doc.text(idents, tx, ly, { size: 7.5, color: MUTED }); ly -= 10; }
  const contact = [org.email, org.phone, org.website].filter(Boolean).join("   ");
  if (contact) { doc.text(contact, tx, ly, { size: 7.5, color: MUTED }); ly -= 10; }

  // Right column: the title, then whatever reference lines the document needs.
  doc.textRight(title, R, y, { size: 12, font: "F2" });
  let ry = y - 14;
  if (subtitle) { doc.textRight(subtitle, R, ry, { size: 8, color: MUTED }); ry -= 12; }
  for (const [k, v] of meta) {
    if (v == null || v === "") continue;
    doc.textRight(`${k}: ${v}`, R, ry, { size: 8 });
    ry -= 11;
  }

  doc.y = Math.min(ly, ry) - 6;
  doc.line(L, doc.y, R, doc.y, { gray: 0.55, width: 0.8 });
  doc.y -= 20;
  return doc;
}

// The bronze of the Dotasara mark. Used only as a rule colour on formal letters,
// never for text, so a letter printed on a mono laser still reads correctly.
const ACCENT = [0.55, 0.42, 0.26];

/**
 * The formal letterhead HR correspondence goes out on: the mark centred, the
 * contact line under it, a bronze rule across the page, and the reference and
 * date on one line beneath. A letter to a person, not an invoice — so the
 * identity is centred and the registered particulars move to the footer
 * (formalFooter), where a reader looks for them.
 *
 * Without a logo the legal name is set in its place, so an unbranded
 * deployment still gets a letterhead rather than a blank band.
 */
function formalLetterhead(doc, org = {}, { ref = null, date = null } = {}) {
  const L = doc.left;
  const R = doc.right;
  const cx = (L + R) / 2;
  let y = doc.top;

  if (org.logo) {
    const { w, h } = doc.fit(org.logo, 190, 58);
    doc.image(org.logo, cx - w / 2, y + 12 - h, w, h);
    y -= h - 2;
  } else {
    doc.textCentre(org.legalName || "—", cx, y, { size: 16, font: "F2" });
    y -= 14;
  }

  const contact = [org.email, org.website, org.phone].filter(Boolean).join("     |     ");
  if (contact) { doc.textCentre(contact, cx, y, { size: 8, color: MUTED }); y -= 10; }

  doc.rect(L - 8, y - 2, doc.contentWidth + 16, 2.2, { fill: ACCENT });
  y -= 18;

  if (ref) doc.text(`Ref: ${ref}`, L, y, { size: 9, font: "F2" });
  if (date) doc.textRight(`Date: ${date}`, R, y, { size: 9, font: "F2" });
  doc.y = y - 26;
  return doc;
}

/**
 * The formal footer: a bronze rule, the legal name, the registered office and
 * CIN on every page, and "Page n of m". The document line (series, number,
 * specimen marking) sits under it in grey, for whoever files the copy.
 */
function formalFooter(doc, org = {}, { docLine = null, size = 7.5 } = {}) {
  const idents = [org.cin ? `CIN: ${org.cin}` : null, org.gstin ? `GSTIN: ${org.gstin}` : null]
    .filter(Boolean).join("   ");
  doc.onEveryPage((d, pageNo, pageCount) => {
    let y = d.bottomMargin - 4;
    d.rect(d.left - 8, y + 6, d.contentWidth + 16, 1.4, { fill: ACCENT });
    d.text(org.legalName || "", d.left, y - 4, { size: size + 1.5, font: "F2" });
    d.textRight(`Page ${pageNo} of ${pageCount}`, d.right, y - 4, { size, color: MUTED });
    y -= 15;
    if (org.address) { d.text(org.address, d.left, y, { size, color: MUTED }); y -= 9.5; }
    if (idents) { d.text(idents, d.left, y, { size, color: MUTED }); y -= 9.5; }
    if (docLine) d.text(docLine, d.left, y, { size: size - 1, color: MUTED });
  });
  return doc;
}

/**
 * Bold label, plain value, one per line — "Position: Intern". How a letter
 * states its particulars, as against fields(), which is how a form does.
 */
function particulars(doc, pairs, { size = 10, leading = 15, labelWidth = 150, gap = 10 } = {}) {
  const rows = pairs.filter(([, v]) => v != null && String(v).trim() !== "");
  for (const [k, v] of rows) {
    const h = doc.measure(String(v), doc.contentWidth - labelWidth, { size, leading });
    doc.ensure(h + 4);
    doc.text(`${k}:`, doc.left, doc.y, { size, font: "F2" });
    doc.y = doc.wrap(String(v), doc.left + labelWidth, doc.y, doc.contentWidth - labelWidth, { size, leading });
  }
  doc.y -= gap;
  return doc;
}

/** A section heading. Keeps itself with at least a little of what follows. */
function heading(doc, text, { size = 10.5, gap = 8, rule = false } = {}) {
  doc.ensure(size + gap + 24);
  doc.text(text, doc.left, doc.y, { size, font: "F2" });
  doc.y -= size + 3;
  if (rule) { doc.line(doc.left, doc.y, doc.right, doc.y, { gray: 0.85 }); doc.y -= 6; }
  else doc.y -= gap - 3;
  return doc;
}

/** A flowing paragraph. Paginates. */
function para(doc, text, { size = 9, leading = 12.5, gap = 8, font = "F1", color = INK, indent = 0 } = {}) {
  if (!text) return doc;
  const x = doc.left + indent;
  const w = doc.contentWidth - indent;
  // Never leave a single orphan line at the foot of a page.
  const height = doc.measure(text, w, { size, leading, font });
  if (height <= doc.contentWidth && doc.y - Math.min(height, leading * 2) < doc.bottomMargin) doc.newPage();
  doc.y = doc.wrap(text, x, doc.y, w, { size, leading, font, paginate: true, color });
  doc.y -= gap;
  return doc;
}

/** A numbered or bulleted list of clauses — terms, conditions, undertakings. */
function list(doc, items, { size = 9, leading = 12.5, numbered = false, gap = 8, startAt = 1 } = {}) {
  const markerW = numbered ? 18 : 12;
  items.forEach((item, i) => {
    const marker = numbered ? `${startAt + i}.` : "•";
    const text = typeof item === "string" ? item : item.text;
    const bold = typeof item === "object" && item.bold;
    const height = doc.measure(text, doc.contentWidth - markerW, { size, leading });
    // Keep the marker with its first line: breaking between them looks broken.
    if (doc.y - Math.min(height, leading * 2) < doc.bottomMargin) doc.newPage();
    doc.text(marker, doc.left, doc.y, { size, font: bold ? "F2" : "F1" });
    doc.y = doc.wrap(text, doc.left + markerW, doc.y, doc.contentWidth - markerW,
      { size, leading, font: bold ? "F2" : "F1", paginate: true });
    doc.y -= 2;
  });
  doc.y -= gap - 2;
  return doc;
}

/**
 * Label/value pairs in columns — "Employee code / DA-004", "Serial / PSX-001".
 * Values wrap; the row is as tall as its tallest cell.
 */
function fields(doc, pairs, { columns = 2, size = 9, gap = 10, labelSize = 7.5 } = {}) {
  const rows = [];
  for (let i = 0; i < pairs.length; i += columns) rows.push(pairs.slice(i, i + columns));
  const colW = doc.contentWidth / columns;

  for (const row of rows) {
    let tallest = 0;
    for (const [, v] of row)
      tallest = Math.max(tallest, doc.measure(String(v ?? "—"), colW - 12, { size, leading: size + 3 }));
    doc.ensure(tallest + labelSize + 10);
    const rowTop = doc.y;
    let deepest = rowTop;
    row.forEach(([label, value], c) => {
      const x = doc.left + c * colW;
      doc.text(label, x, rowTop, { size: labelSize, color: MUTED });
      const after = doc.wrap(String(value ?? "—"), x, rowTop - labelSize - 3.5, colW - 12,
        { size, leading: size + 3, font: "F2" });
      deepest = Math.min(deepest, after);
    });
    doc.y = deepest - (gap - 4);
  }
  doc.y -= 2;
  return doc;
}

/**
 * A table whose header repeats on every page it spills onto.
 *
 * `columns` is [{ label, width, align, font }]. Widths are proportional — they
 * are scaled to the content width, so a caller thinks in ratios, not points.
 * `rows` is an array of arrays of strings (or {text, font, color}).
 */
function table(doc, columns, rows, { size = 8, headerSize = 8, rowGap = 5, zebra = false } = {}) {
  const totalW = columns.reduce((s, c) => s + (c.width || 1), 0);
  const xs = [];
  let acc = doc.left;
  for (const c of columns) {
    const w = ((c.width || 1) / totalW) * doc.contentWidth;
    xs.push({ x: acc, w, ...c });
    acc += w;
  }

  const drawHeader = () => {
    doc.ensure(headerSize + rowGap + 20);
    doc.rect(doc.left, doc.y - headerSize - 3, doc.contentWidth, headerSize + 8, { fill: BAND_DARK });
    for (const c of xs) {
      const ty = doc.y;
      if (c.align === "right") doc.textRight(c.label, c.x + c.w - 4, ty, { size: headerSize, font: "F2" });
      else if (c.align === "centre") doc.textCentre(c.label, c.x + c.w / 2, ty, { size: headerSize, font: "F2" });
      else doc.text(c.label, c.x + 4, ty, { size: headerSize, font: "F2" });
    }
    doc.y -= headerSize + rowGap + 3;
  };

  drawHeader();

  rows.forEach((row, ri) => {
    // Height of the tallest wrapped cell decides the row height.
    let h = 0;
    row.forEach((cell, ci) => {
      const text = typeof cell === "object" && cell !== null ? cell.text : cell;
      h = Math.max(h, doc.measure(String(text ?? ""), xs[ci].w - 8, { size, leading: size + 3 }));
    });
    h = Math.max(h, size + 3);

    if (doc.y - h < doc.bottomMargin) { doc.newPage(); drawHeader(); }
    if (zebra && ri % 2 === 1) doc.rect(doc.left, doc.y - h + size, doc.contentWidth, h, { fill: [0.975, 0.968, 0.955] });

    const rowTop = doc.y;
    row.forEach((cell, ci) => {
      const c = xs[ci];
      const o = typeof cell === "object" && cell !== null ? cell : { text: cell };
      const opts = { size, font: o.font || c.font || "F1", color: o.color || null };
      const text = String(o.text ?? "");
      if (c.align === "right") doc.textRight(text, c.x + c.w - 4, rowTop, opts);
      else if (c.align === "centre") doc.textCentre(text, c.x + c.w / 2, rowTop, opts);
      else doc.wrap(text, c.x + 4, rowTop, c.w - 8, { ...opts, leading: size + 3 });
    });
    doc.y = rowTop - h - rowGap + 3;
    doc.line(doc.left, doc.y + rowGap - 1, doc.right, doc.y + rowGap - 1, { gray: 0.9 });
  });

  doc.y -= 4;
  return doc;
}

/** A right-aligned totals ladder — taxable, tax, round off, grand total. */
function totals(doc, entries, { grand = null, size = 9, width = 200 } = {}) {
  const x = doc.right - width;
  doc.ensure(entries.length * 12 + 30);
  for (const [k, v] of entries) {
    doc.text(k, x, doc.y, { size });
    doc.textRight(String(v), doc.right, doc.y, { size });
    doc.y -= 12;
  }
  if (grand) {
    doc.line(x, doc.y + 4, doc.right, doc.y + 4, { gray: 0.55 });
    doc.y -= 4;
    doc.text(grand[0], x, doc.y, { size: size + 1, font: "F2" });
    doc.textRight(String(grand[1]), doc.right, doc.y, { size: size + 1, font: "F2" });
    doc.y -= 16;
  }
  return doc;
}

/**
 * A signature panel. One or two columns — "For the company" alone on a
 * certificate, company and recipient side by side on anything that is accepted
 * rather than merely issued.
 */
function signatures(doc, blocks, { gap = 34, size = 8.5, ruleWidth = 210 } = {}) {
  doc.ensure(gap + 46);
  doc.y -= gap;
  const colW = doc.contentWidth / blocks.length;
  // A signature rule the full width of the page reads as a divider, not as a
  // place to sign. Cap it at something a pen actually spans.
  const rule = Math.min(ruleWidth, colW - 30);
  const top = doc.y;
  let deepest = top;
  blocks.forEach((b, i) => {
    const x = doc.left + i * colW;
    let y = top;
    if (b.forLine) { doc.text(b.forLine, x, y, { size, font: "F2" }); y -= 34; }
    else y -= 34;
    // I30: a signature image sits ON the rule, in the 34pt of air above it, so
    // it reads as signed rather than as a picture near a line. 2pt of descent
    // below the rule is what a real pen does. Capped so a big scan cannot climb
    // over the "For the company" line above it.
    if (b.image) {
      const { w, h } = doc.fit(b.image, rule - 8, 30);
      doc.image(b.image, x + 2, y - 2, w, h);
    }
    doc.line(x, y, x + rule, y, { gray: 0.55 });
    y -= 11;
    if (b.name) { doc.text(b.name, x, y, { size, font: "F2" }); y -= 10; }
    if (b.role) { doc.text(b.role, x, y, { size: size - 0.5, color: MUTED }); y -= 10; }
    if (b.note) { doc.text(b.note, x, y, { size: size - 1, color: MUTED }); y -= 10; }
    deepest = Math.min(deepest, y);
  });
  doc.y = deepest - 4;
  return doc;
}

/**
 * A boxed callout — the "this is a computer-generated document" line, a warranty
 * exclusion, an acceptance instruction.
 */
function callout(doc, text, { size = 8, tone = "neutral", pad = 7 } = {}) {
  const inner = doc.contentWidth - pad * 2;
  const h = doc.measure(text, inner, { size, leading: size + 3 }) + pad * 2;
  doc.ensure(h + 10);
  const fill = tone === "warn" ? [0.99, 0.95, 0.88] : BAND;
  doc.rect(doc.left, doc.y - h + size + 3, doc.contentWidth, h, { fill });
  doc.wrap(text, doc.left + pad, doc.y, inner, {
    size, leading: size + 3, color: tone === "danger" ? DANGER : null,
  });
  doc.y -= h - size + 6;
  return doc;
}

/**
 * Bank details, for the documents where somebody is expected to pay: the
 * invoice and the statement of account. Not the challan, not the warranty —
 * an account number on a document that asks for no money is an invitation to
 * a fraud that quotes it back.
 *
 * I30 note: `company.bank` has been accepted and stored by PUT /api/v1/company
 * since I01 and read by NOTHING. This block is where it finally lands.
 */
function bankBlock(doc, bank, { title = "Bank details", size = 8 } = {}) {
  if (!bank) return doc;
  const pairs = [
    ["Account name", bank.accountName],
    ["Bank", [bank.name, bank.branch].filter(Boolean).join(", ")],
    ["Account no.", bank.accountNumber],
    ["IFSC", bank.ifsc],
    ["SWIFT", bank.swift],
    ["UPI", bank.upi],
  ].filter(([, v]) => v != null && String(v).trim() !== "");
  if (!pairs.length) return doc;

  doc.ensure(pairs.length * 11 + 26);
  doc.text(title, doc.left, doc.y, { size: size + 1, font: "F2" });
  doc.y -= size + 6;
  for (const [k, v] of pairs) {
    doc.text(k, doc.left, doc.y, { size, color: MUTED });
    doc.text(String(v), doc.left + 82, doc.y, { size, font: "F2" });
    doc.y -= 11;
  }
  doc.y -= 4;
  return doc;
}

/**
 * Footer on every page: an issuer line on the left, "Page n of m" on the right,
 * both above a hairline. Registered as a per-page callback, so it is drawn at
 * build() time when the total is known.
 */
function footer(doc, text, { size = 7, showPages = true, note = null } = {}) {
  // I30: `note` is the deployment's own footer line — jurisdiction, a
  // registered-office line, "E&OE". It sits ABOVE the issuer rule rather than
  // beside the issuer name, because those two are different voices: one is who
  // sent this, the other is a standing legal condition. Wrapped, since a
  // jurisdiction clause is longer than a page is wide more often than not.
  const clean = note ? String(note).replace(/\s+/g, " ").trim() : "";
  doc.onEveryPage((d, pageNo, pageCount) => {
    const y = d.bottomMargin - 14;
    if (clean) {
      // Measured from the bottom up so a two-line note never collides with the
      // rule; anything longer than two lines is the deployment's own problem
      // and is clipped rather than allowed to walk up into the content.
      const lines = Math.min(2, Math.ceil(d.measure(clean, d.contentWidth, { size: size - 0.5, leading: size + 1 }) / (size + 1)));
      d.wrap(clean, d.left, y + 13 + lines * (size + 1), d.contentWidth, {
        size: size - 0.5, leading: size + 1, color: MUTED,
      });
    }
    d.line(d.left, y + 11, d.right, y + 11, { gray: 0.88 });
    if (text) d.text(text, d.left, y, { size, color: MUTED });
    if (showPages) d.textRight(`Page ${pageNo} of ${pageCount}`, d.right, y, { size, color: MUTED });
  });
  return doc;
}

/** Standard opening for a new document: a doc with room for the footer. */
function newDocument({ margin = 48, bottomMargin = 62, size = A4 } = {}) {
  return new PDFDoc({ margin, bottomMargin, size });
}

// --- small formatting helpers every document wants ---

/** 2026-08-09 → "09 August 2026". Falls back to the input if unparseable. */
function longDate(iso) {
  if (!iso) return "—";
  const d = new Date(String(iso).length <= 10 ? `${iso}T00:00:00Z` : iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const months = ["January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"];
  return `${String(d.getUTCDate()).padStart(2, "0")} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** 2026-08-09 → "09 Aug 2026". For table cells, where the long form wraps. */
function shortDate(iso) {
  if (!iso) return "—";
  const d = new Date(String(iso).length <= 10 ? `${iso}T00:00:00Z` : iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${String(d.getUTCDate()).padStart(2, "0")} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

const today = () => new Date().toISOString().slice(0, 10);

/** Indian digit grouping, two decimals, no currency symbol (see win()). */
const inr = (rupees) =>
  Number(rupees || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

module.exports = {
  newDocument, letterhead, formalLetterhead, formalFooter, particulars, heading, para, list, fields, table, totals,
  signatures, callout, footer, bankBlock,
  longDate, shortDate, today, inr, win,
  MUTED, BAND, BAND_DARK, DANGER, RULE, ACCENT,
};
