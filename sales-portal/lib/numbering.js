// I08 — gapless document numbering.
//
// GST rule 46 requires a tax invoice to carry "a consecutive serial number...
// unique for a financial year". Two consequences the code must honour:
//
//  1. **No gaps.** A number is allocated only in the same transaction that
//     inserts the invoice row. If the insert rolls back, the counter rolls back
//     with it, so a failed request cannot burn a number. This is why the
//     allocation lives here and is only ever called from inside `tx()`.
//  2. **Resets per financial year.** The Indian FY runs 1 Apr – 31 Mar, so the
//     series is keyed on (name, fy) — see `financialYear()` in money.js.
//
// A number, once issued, is never reused and never edited. Corrections are
// credit notes (I10), not rewrites.
const { get } = require("./db");
const { financialYear } = require("./money");

/** Document series. Prefixes are configurable per deployment via settings. */
const SERIES = {
  invoice: { seq: "invoice", prefix: "INV" },
  credit_note: { seq: "credit_note", prefix: "CRN" },
  proforma: { seq: "proforma", prefix: "PRO" },
  receipt: { seq: "receipt", prefix: "RCP" },
  challan: { seq: "challan", prefix: "DC" },
};

/**
 * Allocate the next number in a series.
 * MUST be called inside db.tx() — see the gapless argument above.
 *
 * Returns e.g. { number: "INV/2026-27/0001", seqValue: 1, fy: "2026-27" }
 */
async function nextNumber(type, date = new Date(), { prefixOverride = null } = {}) {
  const series = SERIES[type];
  if (!series) throw new Error(`Unknown document series: ${type}`);
  const fy = financialYear(date);

  // ONE atomic statement. This was read-then-write, so two documents issued at
  // the same moment both read N and both took N+1: the second then died on the
  // unique number with a 500, or, in a series without that constraint, went
  // out under a duplicate number. The upsert takes a row lock held until the
  // transaction ends, so a concurrent issuer waits, and a rollback still hands
  // the number back.
  const row = await get(
    `INSERT INTO sequence(name, fy, value) VALUES(?, ?, 1)
     ON CONFLICT (name, fy) DO UPDATE SET value = sequence.value + 1
     RETURNING value`,
    series.seq, fy);
  const nextVal = Number(row.value);

  const prefix = prefixOverride || series.prefix;
  return {
    number: `${prefix}/${fy}/${String(nextVal).padStart(4, "0")}`,
    seqValue: nextVal,
    fy,
  };
}

/** Current counter without consuming it (for dashboards / "next number will be"). */
async function peek(type, date = new Date()) {
  const series = SERIES[type];
  if (!series) throw new Error(`Unknown document series: ${type}`);
  const fy = financialYear(date);
  const row = await get("SELECT value FROM sequence WHERE name = ? AND fy = ?", series.seq, fy);
  return { fy, issued: row ? row.value : 0, next: (row ? row.value : 0) + 1 };
}

module.exports = { nextNumber, peek, SERIES };
