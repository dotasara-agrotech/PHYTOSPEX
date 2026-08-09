// The PDF engine moved to shared/pdf (multi-page, plus a document toolkit) so
// the HR portal's letters and this portal's commercial documents come out of one
// press. This file stays as the portal's import point: routes/invoicePdf.js and
// the test suite both require "../lib/pdf", and the drawing vocabulary they use
// is unchanged.
//
// The WinAnsi caveat that used to live here still applies and is documented at
// the top of shared/pdf/doc.js: the rupee sign is not encodable in a base-14
// font, so `win()` writes "Rs.".
const { PDFDoc, A4, win, FONTS } = require("../../shared/pdf/doc");
const layout = require("../../shared/pdf/layout");

module.exports = { PDFDoc, A4, win, FONTS, layout };
