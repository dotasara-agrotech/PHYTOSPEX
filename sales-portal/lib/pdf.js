// Minimal PDF writer — enough for a tax invoice, with no dependencies.
//
// Produces PDF 1.4 with the base-14 Helvetica fonts, which every reader has, so
// nothing needs embedding. Supports text, lines and filled rectangles: that is
// the whole vocabulary an invoice needs.
//
// ⚠ ENCODING: base-14 Helvetica is WinAnsi. The rupee sign (U+20B9) is NOT in
// WinAnsi and renders as garbage, so `rs()` writes "Rs." instead. Do not "fix"
// this by passing ₹ through — it needs an embedded Unicode font, which means
// shipping a font file and building a CID map.

const ESC = (s) => String(s).replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");

/** Strip characters WinAnsi cannot represent, and swap ₹ for "Rs.". */
const win = (s) =>
  String(s ?? "")
    .replace(/₹/g, "Rs.")
    .replace(/[–—]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    // Devanagari and other non-Latin text cannot render in base-14 fonts.
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, "");

const A4 = { w: 595.28, h: 841.89 };

class PDFDoc {
  constructor({ size = A4, margin = 40 } = {}) {
    this.size = size;
    this.margin = margin;
    this.ops = [];
    this.y = size.h - margin;
  }

  // --- primitives ---
  text(s, x, y, { size = 9, font = "F1", color = null } = {}) {
    if (color) this.ops.push(`${color[0]} ${color[1]} ${color[2]} rg`);
    this.ops.push(`BT /${font} ${size} Tf 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm (${ESC(win(s))}) Tj ET`);
    if (color) this.ops.push("0 0 0 rg");
    return this;
  }

  /** Right-aligned text. Width is approximated from Helvetica metrics. */
  textRight(s, xRight, y, opts = {}) {
    const size = opts.size || 9;
    const bold = (opts.font || "F1") === "F2";
    const w = this.widthOf(win(s), size, bold);
    return this.text(s, xRight - w, y, opts);
  }

  /** Approximate Helvetica width: good enough for right-alignment in a table. */
  widthOf(s, size = 9, bold = false) {
    const factor = bold ? 0.55 : 0.5;
    let units = 0;
    for (const ch of String(s)) {
      if (/[ilj.,:'|!]/.test(ch)) units += 0.28;
      else if (/[A-Z@%&MW]/.test(ch)) units += 0.72;
      else if (/[0-9]/.test(ch)) units += 0.56;
      else units += factor + 0.05;
    }
    return units * size;
  }

  line(x1, y1, x2, y2, { width = 0.5, gray = 0.75 } = {}) {
    this.ops.push(`${gray} G ${width} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S 0 G`);
    return this;
  }

  rect(x, y, w, h, { fill = [0.96, 0.94, 0.90] } = {}) {
    this.ops.push(`${fill[0]} ${fill[1]} ${fill[2]} rg ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f 0 0 0 rg`);
    return this;
  }

  /** Wrap text to a width, returning the y after the last line. */
  wrap(s, x, y, maxWidth, { size = 9, leading = 11, font = "F1" } = {}) {
    const words = win(s).split(/\s+/).filter(Boolean);
    let line = "";
    let cy = y;
    for (const wd of words) {
      const test = line ? line + " " + wd : wd;
      if (this.widthOf(test, size, font === "F2") > maxWidth && line) {
        this.text(line, x, cy, { size, font });
        cy -= leading;
        line = wd;
      } else line = test;
    }
    if (line) { this.text(line, x, cy, { size, font }); cy -= leading; }
    return cy;
  }

  // --- serialisation ---
  build() {
    const content = this.ops.join("\n");
    const objects = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${this.size.w.toFixed(2)} ${this.size.h.toFixed(2)}] ` +
        "/Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>",
      `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    ];

    let out = "%PDF-1.4\n";
    const offsets = [0];
    objects.forEach((body, i) => {
      offsets.push(Buffer.byteLength(out));
      out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    });
    const xrefAt = Buffer.byteLength(out);
    out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= objects.length; i++)
      out += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
    out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
    return Buffer.from(out, "latin1");
  }
}

module.exports = { PDFDoc, A4, win };
