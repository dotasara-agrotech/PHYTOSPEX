// Money + GST computation. The financial core of the portal.
//
// RULES (deliberate, and unit-tested):
//  • All money is INTEGER PAISE internally — never floats (0.1+0.2 problems have
//    no place in an invoice). Format to ₹ only at the edge.
//  • GST split is decided by PLACE OF SUPPLY:
//       intra-state (buyer state == seller state) → CGST + SGST, each rate/2
//       inter-state                               → IGST at the full rate
//  • Tax is computed PER LINE on the post-discount taxable value, then summed —
//    matching how GST returns are filed (not tax-on-the-grand-total).
//  • Round-off: the invoice total is rounded to the nearest rupee and the
//    difference is shown as a separate `round_off` line (standard Indian practice).
//  • Amount in words uses the INDIAN numbering system (lakh/crore).

const paise = (rupees) => Math.round(Number(rupees) * 100);
const toRupees = (p) => (Number(p || 0) / 100);
const fmtINR = (p) => "₹" + toRupees(p).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Half-up rounding for tax amounts (never banker's rounding on tax).
const roundHalfUp = (x) => Math.floor(x + 0.5);

// GSTIN: 2-digit state code + 10-char PAN + entity + 'Z' + checksum.
const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/;
const isValidGstin = (g) => GSTIN_RE.test(String(g || "").trim().toUpperCase());
const stateCodeFromGstin = (g) => (isValidGstin(g) ? String(g).trim().slice(0, 2) : null);

// Compute one line's taxable value + tax split.
// line: { qty, unitPricePaise, discountPaise?, gstRatePct }
function computeLine(line, intraState) {
  const qty = Number(line.qty) || 0;
  const unit = Math.round(Number(line.unitPricePaise) || 0);
  const discount = Math.round(Number(line.discountPaise) || 0);
  const gross = roundHalfUp(qty * unit);
  const taxable = Math.max(0, gross - discount);
  const rate = Number(line.gstRatePct) || 0;
  const tax = roundHalfUp((taxable * rate) / 100);

  let cgst = 0, sgst = 0, igst = 0;
  if (intraState) {
    // Split half/half; give any odd paise to CGST so cgst+sgst == tax exactly.
    sgst = Math.floor(tax / 2);
    cgst = tax - sgst;
  } else {
    igst = tax;
  }
  return { grossPaise: gross, discountPaise: discount, taxablePaise: taxable, gstRatePct: rate, cgstPaise: cgst, sgstPaise: sgst, igstPaise: igst, taxPaise: tax };
}

// Compute a whole document. lines[] as above.
function computeInvoice(lines, { intraState }) {
  const computed = lines.map((l) => ({ ...l, ...computeLine(l, intraState) }));
  const sum = (k) => computed.reduce((s, l) => s + l[k], 0);
  const taxable = sum("taxablePaise");
  const cgst = sum("cgstPaise"), sgst = sum("sgstPaise"), igst = sum("igstPaise");
  const beforeRound = taxable + cgst + sgst + igst;
  // Round the grand total to the nearest rupee; surface the delta.
  const total = Math.round(beforeRound / 100) * 100;
  const roundOff = total - beforeRound;
  return {
    lines: computed,
    taxablePaise: taxable, cgstPaise: cgst, sgstPaise: sgst, igstPaise: igst,
    taxPaise: cgst + sgst + igst,
    beforeRoundPaise: beforeRound, roundOffPaise: roundOff, totalPaise: total,
    amountWords: amountInWords(total),
  };
}

// --- Indian-system amount in words ---
const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
  "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function twoDigits(n) {
  if (n < 20) return ONES[n];
  const t = Math.floor(n / 10), o = n % 10;
  return TENS[t] + (o ? " " + ONES[o] : "");
}
function threeDigits(n) {
  const h = Math.floor(n / 100), r = n % 100;
  return (h ? ONES[h] + " Hundred" + (r ? " " : "") : "") + (r ? twoDigits(r) : "");
}
// 12,34,567 → Twelve Lakh Thirty Four Thousand Five Hundred Sixty Seven
function numberToWordsIndian(num) {
  const n = Math.floor(Math.abs(num));
  if (n === 0) return "Zero";
  const crore = Math.floor(n / 10000000);
  const lakh = Math.floor((n % 10000000) / 100000);
  const thousand = Math.floor((n % 100000) / 1000);
  const rest = n % 1000;
  const parts = [];
  if (crore) parts.push(threeDigits(crore) + " Crore");
  if (lakh) parts.push(threeDigits(lakh) + " Lakh");
  if (thousand) parts.push(threeDigits(thousand) + " Thousand");
  if (rest) parts.push(threeDigits(rest));
  return parts.join(" ").replace(/\s+/g, " ").trim();
}
// Paise → "Rupees … and … Paise Only"
function amountInWords(totalPaise) {
  const neg = totalPaise < 0;
  const abs = Math.abs(Math.round(totalPaise));
  const rupees = Math.floor(abs / 100), p = abs % 100;
  let s = "Rupees " + numberToWordsIndian(rupees);
  if (p) s += " and " + numberToWordsIndian(p) + " Paise";
  return (neg ? "Minus " : "") + s + " Only";
}

// Indian financial year (Apr 1 – Mar 31) for a date → "2025-26".
function financialYear(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const y = d.getFullYear(), m = d.getMonth(); // 0 = Jan
  const start = m >= 3 ? y : y - 1;            // Apr (3) starts the FY
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

module.exports = {
  paise, toRupees, fmtINR, roundHalfUp,
  isValidGstin, stateCodeFromGstin, GSTIN_RE,
  computeLine, computeInvoice,
  amountInWords, numberToWordsIndian, financialYear,
};
