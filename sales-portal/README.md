# Sales & commerce portal — Track I

The system that lets you **legally invoice and ship a unit**, and know years later
which serial went where. Product-agnostic from day one.

```bash
IDENTITY_MFA_KEY=$(openssl rand -hex 32) npm start   # http://localhost:4300 (Node >= 22.5)
node ../scripts/ops/hash-password.js               # -> SALES_OWNER_PASSWORD_HASH
npm run seed       # demo company, product, customer, 5 serials — empty DB only
npm test           # 83 checks
```

`IDENTITY_MFA_KEY` encrypts TOTP secrets at rest. Without it the portal still runs,
but stores second factors in plain text and says so on boot and in
`/api/v1/capabilities`. Since B04 it is **shared** with the HR and grower portals so
one person enrols ONE authenticator entry; that gave up the per-service key
separation this portal used to have — see SECURITY_ARCHITECTURE §3.6.

The container image builds from the **repo root**, because the service shares
`shared/identity` with the HR portal:

```bash
docker build -f sales-portal/Dockerfile -t phx-sales-portal .
```

**Zero dependencies.** `node:http` + `node:sqlite`, nothing from npm. `npm install`
installs nothing, there is no build step, and the UI is vanilla JS under a strict CSP.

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
test/   run.js                               ← 83 checks
```
