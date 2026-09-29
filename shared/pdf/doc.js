// Minimal multi-page PDF writer — no dependencies, shared by every portal.
//
// This started life as sales-portal/lib/pdf.js, which could draw exactly one
// page. That was enough for a one-page tax invoice and not enough for anything
// else: an offer letter runs to two or three pages, a statement of account runs
// to as many as the customer has invoices. So the engine moved here, grew pages,
// and the sales portal's lib/pdf.js became a re-export. The drawing vocabulary
// is unchanged, so routes/invoicePdf.js did not have to be touched.
//
// Produces PDF 1.4 with the base-14 Helvetica fonts, which every reader has, so
// nothing needs embedding.
//
// ⚠ ENCODING: base-14 Helvetica is WinAnsi. The rupee sign (U+20B9) is NOT in
// WinAnsi and renders as garbage, so `win()` writes "Rs." instead. Do not "fix"
// this by passing ₹ through — it needs an embedded Unicode font, which means
// shipping a font file and building a CID map. The same limit is why Devanagari
// is stripped rather than mangled: a letter that prints a name as boxes is worse
// than one that prints it in Latin.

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

/** Font resource names. F3 exists for the small italic notes letters need. */
const FONTS = {
  F1: "Helvetica",
  F2: "Helvetica-Bold",
  F3: "Helvetica-Oblique",
};

// Advance widths (1/1000 em) for ASCII 32–126, from Adobe's Helvetica and
// Helvetica-Bold AFM files. Oblique shares the upright widths.
const HELV = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
const HELV_BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
  975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
  333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

class PDFDoc {
  /**
   * @param {object}  opts
   * @param {object}  opts.size          page size, default A4
   * @param {number}  opts.margin        left/right/top margin
   * @param {number}  opts.bottomMargin  where auto-pagination breaks, default = margin
   */
  constructor({ size = A4, margin = 40, bottomMargin = null } = {}) {
    this.size = size;
    this.margin = margin;
    this.bottomMargin = bottomMargin == null ? margin : bottomMargin;
    this.pages = [[]];
    this.pageIndex = 0;
    this.y = size.h - margin;
    // Callbacks run once per page at build() time, when the page COUNT is
    // finally known. This is how "Page 2 of 3" gets written on page 1.
    this.perPage = [];
    // Decoded images, in first-use order. Every page's /Resources gets the whole
    // set: a letterhead logo appears on all of them anyway, and a name that
    // resolves on one page and not another is a bug waiting for a two-page
    // document to expose it.
    this.images = [];
  }

  /** Ops of the page currently being drawn. `.push()` on this is the whole API. */
  get ops() { return this.pages[this.pageIndex]; }

  get top() { return this.size.h - this.margin; }
  get left() { return this.margin; }
  get right() { return this.size.w - this.margin; }
  get contentWidth() { return this.size.w - 2 * this.margin; }
  get pageCount() { return this.pages.length; }

  // --- pagination ---
  newPage() {
    this.pages.push([]);
    this.pageIndex = this.pages.length - 1;
    this.y = this.top;
    return this;
  }

  /**
   * Break to a new page if `need` points of vertical space are not left.
   * Returns true if it broke, so a caller can redraw a table header.
   */
  ensure(need = 0) {
    if (this.y - need >= this.bottomMargin) return false;
    this.newPage();
    return true;
  }

  /** Register a callback run on every page at build(): fn(doc, pageNo, pageCount). */
  onEveryPage(fn) { this.perPage.push(fn); return this; }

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

  /** Centre-aligned text about `xCentre`. */
  textCentre(s, xCentre, y, opts = {}) {
    const size = opts.size || 9;
    const bold = (opts.font || "F1") === "F2";
    return this.text(s, xCentre - this.widthOf(win(s), size, bold) / 2, y, opts);
  }

  /**
   * Helvetica width from the base-14 AFM metrics, so wrapped text runs to the
   * measure instead of stopping a fifth short of it. Characters outside
   * printable ASCII (the WinAnsi accents win() leaves in) take the width of a
   * lower-case letter, which is what most of them are.
   */
  widthOf(s, size = 9, bold = false) {
    const table = bold ? HELV_BOLD : HELV;
    let units = 0;
    for (const ch of String(s)) {
      const c = ch.charCodeAt(0);
      units += c >= 32 && c <= 126 ? table[c - 32] : 556;
    }
    return (units / 1000) * size;
  }

  line(x1, y1, x2, y2, { width = 0.5, gray = 0.75 } = {}) {
    this.ops.push(`${gray} G ${width} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S 0 G`);
    return this;
  }

  rect(x, y, w, h, { fill = [0.96, 0.94, 0.90] } = {}) {
    this.ops.push(`${fill[0]} ${fill[1]} ${fill[2]} rg ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f 0 0 0 rg`);
    return this;
  }

  /**
   * Draw a decoded image (see ./image.js) with its BOTTOM-left corner at x,y —
   * the same corner rect() takes, so the two can be positioned against each
   * other without a mental flip.
   *
   * A PDF image is painted into the unit square and placed by the current
   * transformation matrix, so w/h here are points on the page, not pixels.
   * Use fit() to get points that preserve the source aspect ratio.
   */
  image(img, x, y, w, h) {
    if (!img || !img.data) throw new Error("image() needs a decoded image from shared/pdf/image.js");
    let slot = this.images.indexOf(img);
    if (slot === -1) slot = this.images.push(img) - 1;
    this.ops.push(
      `q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm /Im${slot} Do Q`,
    );
    return this;
  }

  /**
   * Scale an image to fit a box without distorting it. Returns { w, h }.
   * Never scales UP: a 60px signature blown across 200pt is a smear, and the
   * honest result is a small sharp mark.
   */
  fit(img, maxW, maxH, { allowUpscale = false } = {}) {
    const scale = Math.min(maxW / img.width, maxH / img.height);
    const k = allowUpscale ? scale : Math.min(1, scale);
    return { w: img.width * k, h: img.height * k };
  }

  /** Unfilled box — used for signature panels and the warranty terms frame. */
  frame(x, y, w, h, { gray = 0.75, width = 0.5 } = {}) {
    this.ops.push(`${gray} G ${width} w ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re S 0 G`);
    return this;
  }

  /**
   * Diagonal stamp across the page — DRAFT, SPECIMEN, VOID.
   * Drawn with a rotation matrix rather than an image so it stays selectable
   * text: a reader searching a PDF for "VOID" must find it.
   */
  stamp(s, { size = 46, gray = 0.86, angle = 35 } = {}) {
    const rad = (angle * Math.PI) / 180;
    const cos = Math.cos(rad).toFixed(4);
    const sin = Math.sin(rad).toFixed(4);
    const w = this.widthOf(win(s), size, true);
    const x = this.size.w / 2 - (w / 2) * Math.cos(rad);
    const y = this.size.h / 2 - (w / 2) * Math.sin(rad);
    this.ops.push(
      `${gray} ${gray} ${gray} rg BT /F2 ${size} Tf ${cos} ${sin} -${sin} ${cos} ` +
      `${x.toFixed(2)} ${y.toFixed(2)} Tm (${ESC(win(s))}) Tj ET 0 0 0 rg`,
    );
    return this;
  }

  /**
   * Wrap text to a width, returning the y after the last line.
   *
   * `paginate` is OPT-IN. The invoice layout positions blocks by absolute y and
   * would be broken by a surprise page break mid-block; letters want the
   * opposite. Callers that want flowing text use layout.para() instead.
   */
  wrap(s, x, y, maxWidth, { size = 9, leading = 11, font = "F1", paginate = false, color = null } = {}) {
    // Split on newlines BEFORE win(): win() strips control characters, so
    // running it first would eat every paragraph break in a letter.
    const paragraphs = String(s ?? "").split(/\n/).map(win);
    let cy = y;
    for (const p of paragraphs) {
      const words = p.split(/\s+/).filter(Boolean);
      if (!words.length) { cy -= leading; continue; }
      let line = "";
      for (const wd of words) {
        const test = line ? line + " " + wd : wd;
        if (this.widthOf(test, size, font === "F2") > maxWidth && line) {
          if (paginate && cy - leading < this.bottomMargin) { this.newPage(); cy = this.top; }
          this.text(line, x, cy, { size, font, color });
          cy -= leading;
          line = wd;
        } else line = test;
      }
      if (line) {
        if (paginate && cy - leading < this.bottomMargin) { this.newPage(); cy = this.top; }
        this.text(line, x, cy, { size, font, color });
        cy -= leading;
      }
    }
    return cy;
  }

  /** How tall would wrap() be, without drawing it? Used to keep blocks together. */
  measure(s, maxWidth, { size = 9, leading = 11, font = "F1" } = {}) {
    let lines = 0;
    for (const p of String(s ?? "").split(/\n/).map(win)) {
      const words = p.split(/\s+/).filter(Boolean);
      if (!words.length) { lines++; continue; }
      let line = "";
      for (const wd of words) {
        const test = line ? line + " " + wd : wd;
        if (this.widthOf(test, size, font === "F2") > maxWidth && line) { lines++; line = wd; }
        else line = test;
      }
      if (line) lines++;
    }
    return lines * leading;
  }

  // --- serialisation ---
  build() {
    // Run the per-page callbacks now that the page count is settled. They draw
    // onto whichever page is current, so save and restore the cursor.
    if (this.perPage.length) {
      const savedPage = this.pageIndex;
      const savedY = this.y;
      const total = this.pages.length;
      for (let i = 0; i < total; i++) {
        this.pageIndex = i;
        for (const fn of this.perPage) fn(this, i + 1, total);
      }
      this.pageIndex = savedPage;
      this.y = savedY;
    }

    const n = this.pages.length;
    // 1 catalog, 2 pages tree, then per page: [page, content], then the fonts,
    // then each image and — where it has transparency — its soft mask.
    const pageObjId = (i) => 3 + i * 2;
    const contentObjId = (i) => 4 + i * 2;
    const fontBase = 3 + n * 2;
    const fontNames = Object.keys(FONTS);
    const fontRes = fontNames.map((f, i) => `/${f} ${fontBase + i} 0 R`).join(" ");

    // Image object ids have to be known before the page dictionaries are
    // written, because /Resources references them.
    const imageBase = fontBase + fontNames.length;
    const imageIds = [];
    let next = imageBase;
    for (const img of this.images) {
      imageIds.push({ id: next++, smaskId: img.smask ? next++ : null });
    }
    const xobjRes = this.images.length
      ? ` /XObject << ${imageIds.map((r, i) => `/Im${i} ${r.id} 0 R`).join(" ")} >>`
      : "";

    // Objects are buffers from here down. A deflated image stream is arbitrary
    // bytes, and the old string-and-byteLength approach measured them as UTF-8:
    // every xref offset after the first image would have pointed into the middle
    // of an object, which readers report as a damaged file.
    const B = (s) => Buffer.from(s, "latin1");
    const objects = [
      B("<< /Type /Catalog /Pages 2 0 R >>"),
      B(`<< /Type /Pages /Kids [${this.pages.map((_, i) => `${pageObjId(i)} 0 R`).join(" ")}] /Count ${n} >>`),
    ];

    for (let i = 0; i < n; i++) {
      const content = Buffer.from(this.pages[i].join("\n"), "latin1");
      objects.push(B(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${this.size.w.toFixed(2)} ${this.size.h.toFixed(2)}] ` +
        `/Resources << /Font << ${fontRes} >>${xobjRes} >> /Contents ${contentObjId(i)} 0 R >>`,
      ));
      objects.push(Buffer.concat([
        B(`<< /Length ${content.length} >>\nstream\n`), content, B("\nendstream"),
      ]));
    }

    for (const f of fontNames)
      objects.push(B(`<< /Type /Font /Subtype /Type1 /BaseFont /${FONTS[f]} /Encoding /WinAnsiEncoding >>`));

    this.images.forEach((img, i) => {
      const { smaskId } = imageIds[i];
      const dict = (w, h, cs, filter, len, extra = "") =>
        B(`<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /${cs} ` +
          `/BitsPerComponent 8 /Filter /${filter} /Length ${len}${extra} >>\nstream\n`);
      objects.push(Buffer.concat([
        dict(img.width, img.height, img.colorSpace, img.filter, img.data.length,
          smaskId ? ` /SMask ${smaskId} 0 R` : ""),
        img.data, B("\nendstream"),
      ]));
      if (smaskId) {
        objects.push(Buffer.concat([
          dict(img.width, img.height, "DeviceGray", "FlateDecode", img.smask.length),
          img.smask, B("\nendstream"),
        ]));
      }
    });

    const chunks = [B("%PDF-1.4\n")];
    let at = chunks[0].length;
    const offsets = [0];
    objects.forEach((body, i) => {
      offsets.push(at);
      const obj = Buffer.concat([B(`${i + 1} 0 obj\n`), body, B("\nendobj\n")]);
      chunks.push(obj);
      at += obj.length;
    });

    const xrefAt = at;
    let tail = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= objects.length; i++)
      tail += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
    tail += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
    chunks.push(B(tail));
    return Buffer.concat(chunks);
  }
}

module.exports = { PDFDoc, A4, win, FONTS };
