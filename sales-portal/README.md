# Sales & commerce portal — Track I

The system that lets you **legally invoice and ship a unit**, and know years later
which serial went where. Product-agnostic from day one.

```bash
IDENTITY_MFA_KEY=$(openssl rand -hex 32) npm start   # http://localhost:4300 (Node >= 22.5)
node ../scripts/ops/hash-password.js               # -> SALES_OWNER_PASSWORD_HASH
npm run seed       # demo company, product, customer, 5 serials — empty DB only
npm test           # 129 checks
```

`IDENTITY_MFA_KEY` encrypts TOTP secrets at rest. Without it the portal still runs,
but stores second factors in plain text and says so on boot and in
`/api/v1/capabilities`. Since B04 it is **shared** with the HR and grower portals so
one person enrols ONE authenticator entry; that gave up the per-service key
separation this portal used to have — see SECURITY_ARCHITECTURE §3.6.

`WARRANTY_CARD_SECRET` and `WARRANTY_CARD_DIR` turn on K20's public warranty
cards. When a unit is delivered the portal writes a small static HTML page for it
into `WARRANTY_CARD_DIR`, which the deployment publishes to the public origin
(`WARRANTY_CARD_BASE_URL`, default `https://www.dotasaraagrotech.in`), and the
warranty certificate prints its address and a QR code. The path carries a
truncated HMAC of the serial under the secret, so cards cannot be enumerated —
rotating the secret orphans every card already printed, so treat it as permanent
per deployment. With either variable unset, publishing is **off**: no files are
written and the certificate prints no address, which is the correct behaviour
rather than a degraded one. `POST /api/v1/warranty/cards/publish` backfills.

The container image builds from the **repo root**, because the service shares
`shared/identity` with the HR portal:

```bash
docker build -f sales-portal/Dockerfile -t phx-sales-portal .
```

**One dependency.** `node:http` + `pg`, and nothing else — CI fails on a second
one. There is no build step and the UI is vanilla JS under a strict CSP. The
service was deliberately built with nothing from npm so there was no supply
chain in its auth or invoicing path; `D01` retired that for the Postgres driver
alone, because there is no way to reach Cloud SQL without one.

Needs `DB_URL`. For local work:

```
docker run -d --name phx-sales-testdb -e POSTGRES_PASSWORD=testpw \
  -e POSTGRES_DB=sales_test -p 55432:5432 postgres:16-alpine
```

The suite defaults to that container; CI supplies its own via `DB_URL`.

## What is built

| | |
|---|---|
| **I01** | GST money engine — integer paise, per-line tax, CGST/SGST vs IGST |
| **I02** | Auth, RBAC, audit trail |
| **B01** | No permanent bootstrap password — an issued one reaches nothing until changed |
| **B02** ★★ | **Mandatory TOTP second factor** — no route is reachable with a password alone |
| **B03** | Recovery codes, single-use and hashed at rest |
| **B06** | Step-up re-auth: invoice void and staff creation need a *fresh* code |
| **I03** | Product catalog — any device, as data |
| **I04** | Customer master + GSTIN validation |
| **I05** | Serial inventory with an enforced lifecycle state machine |
| **I06** | Bulk serial import (all-or-nothing) |
| **I08** ★★ | **GST tax invoice with gapless per-FY numbering** |
| **I09** | Invoice PDF |
| **I23** | Commercial document set — challan, packing/parts list, warranty certificate, receipt, statement |
| **I11** | Payments, receivables aging, numbered receipts |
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

## Commercial documents (I23)

`GET /api/v1/documents` lists what can be printed and, as usual, what cannot.

| Document | Endpoint |
|---|---|
| Tax invoice | `GET /api/v1/invoices/:id/pdf` |
| Delivery challan | `GET /api/v1/invoices/:id/challan.pdf` |
| Packing / parts list | `GET /api/v1/invoices/:id/packing-list.pdf` |
| Warranty certificate (invoice) | `GET /api/v1/invoices/:id/warranty.pdf` |
| Warranty certificate (one unit) | `GET /api/v1/warranty/:serial/pdf` |
| Payment receipt | `GET /api/v1/payments/:id/receipt.pdf` |
| Statement of account | `GET /api/v1/customers/:id/statement.pdf` |

**Generating a document is a read.** Nothing here writes to the ledger, allocates
a number or moves a status — the challan number was allocated when the goods were
dispatched (`I12`), the receipt number when the money was recorded (`I11`), and
these routes only reprint them. A `GET` that mutates is a `GET` somebody calls
twice. The test suite asserts that printing burns no sequence value.

Consequences worth knowing:

- **The challan number is recovered from the audit trail.** `routes/dispatch.js`
  allocates it inside the dispatch transaction and records it in the audit meta;
  no column holds it. An invoice that was never dispatched prints a challan
  marked `PRE-DISPATCH` with no number invented for it.
- **A receipt shows the balance as at *that* payment**, not as at today, so
  reprinting the first of two instalments still shows what remained. Payments
  recorded before receipt numbering existed print as unnumbered and say so.
- **A warranty certificate for a unit that was never sold** comes back stamped
  `SPECIMEN` rather than refused — the support desk sometimes needs to show a
  customer what the cover would have been.
- **Void invoices refuse** their challan and warranty certificate. The invoice
  PDF itself stays printable, because the void copy *is* the record.
- **Warranty terms are overridable** per deployment via the `warrantyTerms`
  setting; the default set is in `lib/salesDocs.js`.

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

- **No single sign-on (`B04`).** This portal keeps its own accounts, its own
  session namespace and its own MFA key. Onboarding and offboarding are still
  three separate jobs across three portals, which is what `B04` fixes. MFA
  itself is no longer waiting on it: the second factor was previously described
  here as "blocked on B04", but the plan has B04 depending on **B02**, not the
  reverse — that inverted dependency is why the portal holding money stayed
  single-factor the longest.
- **Sessions are per-service (`B04`).** Signing out everywhere here does nothing
  to the HR or grower portals. Sessions themselves are hardened (`B08`): idle 30
  min, absolute 12 h, a device list at `GET /api/v1/staff/sessions`, and
  revoke-others. Tokens are stored as SHA-256, never raw.
- **Credit notes (`I10`) are missing**, so a *paid* invoice cannot yet be
  corrected in-system. Void only works while unpaid.
- **Postgres, single writer** (`D01`, done). Run with `--max-instances=1`:
  gapless numbering wants one writer, and `tx()` pins a transaction to one
  pooled connection so a rollback cannot strand a burned invoice number.
  This README used to claim the swap from SQLite was "a driver change". The SQL
  was indeed portable — but `node:sqlite` is SYNCHRONOUS and pg is not, so the
  actual cost was making ~113 call sites async. That is worth knowing before
  anyone repeats the estimate for another service.
- **No e-invoice IRN/QR (`I16`)** — required only above the turnover threshold.
- **PDF uses base-14 Helvetica**, which is WinAnsi: `₹` is transliterated to
  "Rs." and non-Latin scripts are stripped. A Devanagari invoice needs an
  embedded font.

## Layout

```
lib/    db.js  money.js  numbering.js  auth.js  rbac.js  audit.js  http.js
        pdf.js                               ← re-exports shared/pdf
        salesDocs.js                         ← I23 renderers
routes/ staff.js  catalog.js  customers.js  serials.js
        invoices.js  invoicePdf.js  payments.js  dispatch.js
        documents.js                         ← I23 endpoints
public/ index.html  app.js  style.css        ← vanilla, CSP-safe
test/   run.js                               ← 97 checks
```

The PDF engine lives in `shared/pdf/` — a multi-page writer plus a document
layout toolkit (letterhead, flowing paragraphs, tables that repeat their header
across a page break, signature panels, page footers). It is shared with the HR
portal, so an offer letter and a warranty certificate come out of one press.
`lib/pdf.js` stays as this portal's import point; the drawing vocabulary
`routes/invoicePdf.js` uses is unchanged.
