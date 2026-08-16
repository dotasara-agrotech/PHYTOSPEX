// I30 — document theming: read and write the deployment's logo, signature,
// signatory and per-document footer notes, and render a specimen so whoever is
// setting it up can see the real press output rather than a mock-up of it.
//
// WHY THE PREVIEW IS A REAL PDF. The portal sets `X-Frame-Options: DENY` and
// `frame-ancestors 'none'` on every response, so the settings screen cannot
// frame a rendered document, and neither header is worth weakening to make a
// settings screen prettier. So the specimen opens in its own tab, rendered by
// the same renderInvoice() that issues real invoices — and it is STAMPED, because
// a clean-looking invoice on the company letterhead with a real signature on it
// is exactly the artefact nobody should be able to produce by pressing preview.
//
// The in-page part of "previewed live" is the uploaded image drawn at the size
// it will actually print, computed from the same fit rule doc.fit() uses, on the
// dimensions the server measured. It shows placement honestly without pretending
// to be the typesetter.
const { requireAuth } = require("../lib/auth");
const rbac = require("../lib/rbac");
const audit = require("../lib/audit");
const { json, fail } = require("../lib/http");
const { getSetting } = require("../lib/db");
const money = require("../lib/money");
const theme = require("../lib/docTheme");
const { renderInvoice } = require("./invoicePdf");

/** A specimen invoice — plausible shape, obviously not anybody's. */
function specimenInvoice(company) {
  const unit = 4500000;           // Rs. 45,000.00 in paise
  const taxable = unit * 2;
  const gst = Math.round(taxable * 0.18);
  return {
    number: "SPECIMEN",
    date: new Date().toISOString().slice(0, 10),
    status: "specimen",
    place_of_supply_state: company.stateCode || "02",
    intra_state: true,
    reverse_charge: false,
    seller: company,
    buyer: {
      legalName: "SPECIMEN — not issued to any customer",
      billAddress: "This document exists only to preview the letterhead.",
      gstin: null,
      stateCode: company.stateCode || "02",
    },
    lines: [{
      description: "PHYTOSPEX field unit (specimen line)",
      hsn_sac: "9027",
      qty: 2,
      unit_price_paise: unit,
      discount_paise: 0,
      gst_rate_pct: 18,
      taxable_paise: taxable,
      serials: [],
    }],
    taxable_paise: taxable,
    cgst_paise: Math.round(gst / 2),
    sgst_paise: Math.round(gst / 2),
    igst_paise: 0,
    round_off_paise: 0,
    total_paise: taxable + gst,
    amount_words: money.amountInWords(taxable + gst),
    payments: [],
  };
}

function register(router) {
  // Reading the theme is harmless — every document already shows it — so any
  // signed-in member of staff may see which marks are configured.
  router.get("/api/v1/doc-theme", requireAuth, async (req, res) =>
    json(res, 200, { theme: await theme.getTheme(), limits: {
      maxBytes: theme.MAX_BYTES, maxDim: theme.MAX_DIM, maxNote: theme.MAX_NOTE, kinds: theme.DOC_KINDS,
    } }));

  // The BYTES are a different matter — see the warning in lib/docTheme.js. A
  // stored signature is a mark that signs things, so reading it back needs the
  // same permission that set it.
  router.get("/api/v1/doc-theme/images/:slot", requireAuth, rbac.require("staff:manage"), async (req, res) => {
    try {
      const meta = (await theme.getTheme())[req.params.slot];
      const data = await theme.getImageData(req.params.slot);
      if (!data || !meta) return fail(res, 404, "not_found", "Nothing is stored in that slot.");
      json(res, 200, { slot: req.params.slot, ...meta, dataUrl: `data:${meta.mime};base64,${data}` });
    } catch (e) {
      if (e instanceof theme.ThemeError) return fail(res, 400, "invalid", e.message);
      throw e;
    }
  });

  router.put("/api/v1/doc-theme/images/:slot", requireAuth, rbac.require("staff:manage"), async (req, res) => {
    const slot = req.params.slot;
    try {
      const rec = await theme.setImage(slot, (req.body || {}).image);
      theme.clearCache();
      await audit.record(req, {
        action: "doc_theme.image_set", subjectType: "setting", subjectId: `docTheme.${slot}`,
        meta: { slot, mime: rec.mime, width: rec.width, height: rec.height, bytes: rec.bytes },
      });
      json(res, 200, { slot, ...rec });
    } catch (e) {
      if (e instanceof theme.ThemeError) return fail(res, 400, "invalid_image", e.message);
      throw e;
    }
  });

  router.delete("/api/v1/doc-theme/images/:slot", requireAuth, rbac.require("staff:manage"), async (req, res) => {
    const slot = req.params.slot;
    try {
      await theme.setImage(slot, null);
      theme.clearCache();
      await audit.record(req, {
        action: "doc_theme.image_cleared", subjectType: "setting", subjectId: `docTheme.${slot}`, meta: { slot },
      });
      json(res, 200, { slot, cleared: true });
    } catch (e) {
      if (e instanceof theme.ThemeError) return fail(res, 400, "invalid", e.message);
      throw e;
    }
  });

  router.put("/api/v1/doc-theme", requireAuth, rbac.require("staff:manage"), async (req, res) => {
    const b = req.body || {};
    try {
      const updated = await theme.setText({ footerNotes: b.footerNotes, signatory: b.signatory });
      await audit.record(req, {
        action: "doc_theme.updated", subjectType: "setting", subjectId: "docTheme",
        meta: { notes: Object.keys(updated.footerNotes || {}), signatory: !!updated.signatory },
      });
      json(res, 200, { theme: updated });
    } catch (e) {
      if (e instanceof theme.ThemeError) return fail(res, 400, "invalid", e.message);
      throw e;
    }
  });

  router.get("/api/v1/doc-theme/specimen.pdf", requireAuth, rbac.require("staff:manage"), async (req, res) => {
    const company = (await getSetting("company", null)) || { legalName: "Company name not set yet" };
    const pdf = renderInvoice(specimenInvoice(company), await theme.forRender(), { specimen: true });
    res.writeHead(200, {
      "content-type": "application/pdf",
      "content-length": pdf.length,
      "content-disposition": 'inline; filename="specimen.pdf"',
      "cache-control": "no-store, private",
    });
    res.end(pdf);
  });
}

module.exports = { register, specimenInvoice };
