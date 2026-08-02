# Sales & commerce portal — Track I

The system that lets you **legally invoice and ship a unit**, and know years later
which serial went where. Product-agnostic from day one.

```bash
npm start          # http://localhost:4300  (needs Node >= 22.5 for node:sqlite)
npm run seed       # demo company, product, customer, 5 serials — empty DB only
npm test           # 58 checks
```

**Zero dependencies.** `node:http` + `node:sqlite`, nothing from npm. `npm install`
installs nothing, there is no build step, and the UI is vanilla JS under a strict CSP.

## What is built

| | |
|---|---|
| **I01** | GST money engine — integer paise, per-line tax, CGST/SGST vs IGST |
| **I02** | Auth, RBAC, audit trail |
| **I03** | Product catalog — any device, as data |
| **I04** | Customer master + GSTIN validation |
| **I05** | Serial inventory with an enforced lifecycle state machine |
| **I06** | Bulk serial import (all-or-nothing) |
| **I08** ★★ | **GST tax invoice with gapless per-FY numbering** |
| **I09** | Invoice PDF |
| **I11** | Payments, receivables aging |
| **I12** | Dispatch, delivery, warranty lookup |
| **I14** | GST summary (partial — a CA hand-off, not a filed return) |

`GET /api/v1/capabilities` reports this at runtime, including what is blocked.

## The five properties that make it trustworthy

**1. Money is integer paise.** Never floats. `0.1 + 0.2` has no place in an
invoice. Formatting to ₹ happens only at the edge.

**2. Numbering is gapless, and survives failure.** GST rule 46 requires a
consecutive serial number unique to the financial year. The number is allocated
*inside the same transaction* that inserts the invoice, so a failed request
rolls the counter back rather than burning a number. There is a test that issues
a deliberately broken invoice and asserts the counter did not move.

**3. Invoices are immutable.** There is no PATCH route — by design, and there is
a test asserting `PATCH`/`PUT`/`DELETE` on an invoice are not routable.
Corrections are credit notes (I10, not yet built), never edits. This is the
difference between books of account and a CRUD app.

**4. Issued documents are snapshots.** Seller identity, buyer identity, HSN, GST
rate and unit price are copied onto the invoice at issue time. Re-pricing a
product tomorrow cannot restate an invoice already filed — also tested.

**5. Duties are separated.** A `sales` user can quote and create customers but
cannot issue an invoice. Recording a payment is a different permission from
issuing. Only `owner` can void, and only an unpaid invoice.

## Roles

| Role | Can |
|---|---|
| `owner` | everything, including void and staff management |
| `manager` | issue invoices, record payments, catalogue, reports |
| `sales` | customers, quotes, read invoices — **cannot issue or collect** |
| `store` | serial inventory, imports, dispatch |
| `viewer` | read-only |

## Deliberate refusals

The portal refuses rather than doing the wrong thing quietly:

- **No company GSTIN → no invoicing.** `PUT /api/v1/company` must be configured
  first. GST registration is phase `A02`; until it is real, this blocks.
- **Contradictory state code → 400.** A GSTIN's first two digits are
  authoritative; a conflicting `stateCode` is rejected, because the state code
  decides CGST+SGST vs IGST.
- **Changing a customer's state after invoicing → 409.** It would misstate tax
  already charged. Create a new customer record.
- **Overpayment → 409.** An unexplained excess is a data-entry error far more
  often than a gift.
- **Inter-state consignment over ₹50,000 without an e-way bill → 409.** E-way
  bill generation (`I17`) is not built, so dispatch will not silently let a truck
  leave. Pass `ewayBillNo`, or `acknowledgeNoEway: true` — which is audited
  against your name.
- **Selling a serial twice → 409.** And serial count must equal quantity.

## Known gaps

- **No MFA on this portal.** The HR portal enforces TOTP; this one does not yet.
  That is wrong for a system that moves money, and it is blocked on `B04`
  (central identity) rather than growing a third bespoke MFA implementation.
  **Until then this service MUST sit behind IAP.**
- **Credit notes (`I10`) are missing**, so a *paid* invoice cannot yet be
  corrected in-system. Void only works while unpaid.
- **SQLite, single writer.** Correct for one machine; `D01` moves it to Postgres.
  The SQL is standard and the helpers are thin, so the swap is a driver change.
- **No e-invoice IRN/QR (`I16`)** — required only above the turnover threshold.
- **PDF uses base-14 Helvetica**, which is WinAnsi: `₹` is transliterated to
  "Rs." and non-Latin scripts are stripped. A Devanagari invoice needs an
  embedded font.

## Layout

```
lib/    db.js  money.js  numbering.js  auth.js  rbac.js  audit.js  http.js  pdf.js
routes/ staff.js  catalog.js  customers.js  serials.js
        invoices.js  invoicePdf.js  payments.js  dispatch.js
public/ index.html  app.js  style.css        ← vanilla, CSP-safe
test/   run.js                               ← 58 checks
```
