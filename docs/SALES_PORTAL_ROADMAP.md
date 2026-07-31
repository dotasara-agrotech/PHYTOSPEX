# PHYTOSPEX Sales & Commerce Portal — Roadmap & Feature Spec

The **business** portal for shipping and supporting PHYTOSPEX units: quote → order →
**GST invoice** → payment → dispatch (with **serial-number** tracking) → warranty/service.
Distinct from the existing **grower/advisory portal** (soil scans, fleet learning,
advisory) — this one is the commerce + inventory + finance system. The two are *linked*
(a customer maps to a grower-portal org; a sold serial is the fleet's "who owns this unit").

> **Legend** — status: ✓ have · ~ drafted · ⬜ new · priority ☆ high-impact ·
> effort **S**(days) **M**(1–2 wk) **L**(3 wk+) · verify: `[here]` Node-testable now · `[ext]` needs an external service.

---

## Locked decisions (from scoping)

| Decision | Choice | Consequence |
|---|---|---|
| Build & store | **Standalone service + real DB** | New repo/deploy; **Postgres (Cloud SQL)** in prod, SQLite for local dev; portable schema. Max-instances no longer pinned to 1 (the DB, not a JSON file, is the writer). |
| GST scope | **Tax invoice now; e-invoice/e-way later** | Full CGST/SGST/IGST + HSN + gapless per-FY numbering + PDF in v1. IRP e-invoice (IRN/QR) and e-way bill are Phase-4 add-ons behind a config flag. |
| Channels | **Direct + FPO/KVK/govt** | B2B (GSTIN) + B2C invoicing; **no dealer/margin module** in v1 (deferred). |
| Recurring | **Device sales only** | One-time hardware invoices; **no subscription/AMC billing** in v1 (deferred). |

**Not in v1 (explicitly deferred):** dealer/distributor network + margins, advisory
subscription / device AMC recurring billing, e-invoice IRN/QR, e-way bill, online payment
gateway (record payments manually in v1). Each has a hook/flag so it slots in later.

---

## Architecture & stack

- **Runtime:** Node + Express (reuse the grower-portal patterns: bearer-token staff auth,
  security headers, `trust proxy`, request validation). Separate repo `phytospex-sales`,
  its own Cloud Run service + Cloud SQL (Postgres) instance, region `asia-south1`.
- **Data:** **PostgreSQL** (Cloud SQL) in production; **SQLite** (better-sqlite3) for local
  dev/tests. Access via a thin query layer + SQL migrations so the schema stays portable.
  *Why not the grower portal's JSON file store:* money + **gapless sequential invoice
  numbers** + concurrent writes need real transactions and row locks; a single-writer JSON
  file can't guarantee that.
- **Numbering integrity:** invoice/credit-note numbers issued inside a DB transaction that
  `SELECT … FOR UPDATE`s a `sequences` row — no gaps, no duplicates, even under concurrency.
- **PDF:** server-side generation (pdfkit or an HTML-template → PDF). Invoices/receipts/
  challans render to PDF for email/print; stored (object storage) + regenerable.
- **Auth & audit:** staff accounts with roles (below); every money/inventory mutation writes
  an append-only **audit log** (actor, action, subject, before/after, IP, time).
- **Notifications:** email/SMS/WhatsApp adapters (invoice delivery, payment receipts, dues
  reminders, warranty expiry) — pluggable providers.
- **Money:** integers in **paise** internally (no float), formatted to ₹ at the edge.

---

## Data model (core entities)

Key tables (columns abbreviated; all have `id`, `created_at`, `updated_at`, `org_scope`):

- **product** — `sku`, `name`, `kind`(device|accessory|consumable|service), `hw_rev`,
  `hsn_sac`, `gst_rate_pct`, `default_price_paise`, `warranty_months`, `active`.
- **price_list / price_list_item** — named lists (List, FPO, Govt) → per-product price;
  effective dates. (Dealer list deferred.)
- **customer** — `type`(farmer|fpo|kvk|govt|other), `legal_name`, `gstin`, `state_code`,
  `pan`, billing + shipping address, `org_id`(→ grower-portal tenant), `credit_terms_days`.
- **customer_contact** — name, phone, email, role.
- **serial_unit** *(inventory — one row per physical device)* — `serial_no` (unique),
  `hw_rev`, `batch_no`, `mfg_date`, `factory_cal_ref`, `mac`, `ap_ssid`,
  `status`(in_stock|allocated|invoiced|dispatched|delivered|warranty_active|rma|replaced|scrapped),
  `customer_id`, `invoice_id`, `warranty_start`, `warranty_end`, `location`, `notes`.
- **quote / quote_line** — draft pricing; converts to an order. Optional **proforma** PDF.
- **sales_order / order_line** — confirmed order; `status`(open|partially_fulfilled|fulfilled|cancelled).
- **invoice** — `number`(gapless, per-FY), `fy`, `type`(tax|proforma|credit_note),
  `date`, `customer_id`, `place_of_supply_state`, `seller_snapshot`, `buyer_snapshot`,
  `taxable_paise`, `cgst_paise`, `sgst_paise`, `igst_paise`, `round_off_paise`,
  `total_paise`, `amount_in_words`, `status`(unpaid|partial|paid|cancelled), `reverse_charge`,
  `notes`, `pdf_ref`, `orig_invoice_id`(for credit notes).
- **invoice_line** — `product_id`, `description`, `hsn_sac`, `qty`, `unit_price_paise`,
  `discount_paise`, `taxable_paise`, `gst_rate_pct`, `cgst/sgst/igst_paise`, `serial_ids[]`.
- **payment** — `invoice_id`, `date`, `amount_paise`, `mode`(cash|upi|neft|cheque|card),
  `ref_no`, `receipt_ref`.
- **shipment** — `invoice_id`, `serial_ids[]`, `courier`, `awb`, `dispatched_at`,
  `delivered_at`, `challan_ref`, `eway_bill_no`(later).
- **warranty_claim / rma** — `serial_id`, `reported_at`, `symptom`, `status`(open|in_repair|
  replaced|closed|rejected), `resolution`, `replacement_serial_id`, `service_notes[]`.
- **staff_user / role**, **audit_log**, **sequences**, **setting** (seller profile, invoice
  format, bank details, terms).

---

## GST invoicing — the headline (v1, detailed)

- **Document types:** Tax Invoice (B2B with buyer GSTIN, or B2C), **Proforma** (non-tax, for
  quotes), **Credit Note** (returns/adjustments, references the original invoice), plus
  **Payment Receipt** and **Delivery Challan**.
- **Gapless numbering per financial year** (Apr–Mar), configurable format, e.g.
  `DAA/2025-26/0007`. Issued transactionally — no gaps/dupes (a legal GST requirement).
- **Tax split by place of supply:** buyer's state vs seller's state →
  - **intra-state:** CGST + SGST (each = rate ÷ 2)
  - **inter-state:** IGST (= full rate)
  determined from the buyer GSTIN / shipping state code.
- **Per line:** HSN/SAC, qty, unit price, discount, taxable value, GST rate, tax amounts.
- **Totals:** taxable value, tax by head, **round-off** to nearest rupee (shown), grand
  total, **amount in words** (Indian lakh/crore format).
- **Buyer types:** B2B (GSTIN printed) vs B2C. Reverse charge marked N (configurable).
- **PDF** with seller letterhead (legal name, GSTIN, PAN, address, bank details, logo,
  signatory/seal), buyer block, line table, tax summary, terms.
- **Deferred behind a flag:** **e-invoice** (IRP → IRN + signed QR; mandatory only above the
  turnover threshold, currently ₹5 cr) and **e-way bill** (per consignment > ₹50k).

---

## Serial-number & inventory lifecycle

The sales portal is the **source of truth** for which physical unit belongs to whom.

```
manufactured (EOL test writes serial + factory-cal)
   → in_stock            (received into inventory; bulk-imported from the Phase-C EOL jig)
   → allocated           (reserved to an order)
   → invoiced            (on a tax invoice; warranty clock defined)
   → dispatched          (on a shipment + challan; warranty_start set)
   → delivered           (delivery confirmed)
   → warranty_active     (within warranty window)
   → rma                 (returned for service)  → replaced (new serial) | back to warranty_active
   → scrapped            (write-off)
```

- **Bulk import** of serials + factory-cal refs from the Phase-C EOL manufacturing test.
- **Warranty** derived: `warranty_end = warranty_start + product.warranty_months`
  (start = dispatch or delivery, configurable). Warranty status computed per serial.
- **Fleet link:** the grower/advisory portal identifies a syncing device by serial; this
  portal exposes `GET /api/v1/serials/:serial` (internal) so the fleet can attribute a scan
  to the owning customer/org — closing the loop between "who bought it" and "who's scanning".
- **Uniqueness + provenance:** a serial can never be double-sold; every status change audited.

---

## Feature modules (v1 unless marked)

1. ☆ **Catalog & pricing** — products/SKUs (device + hwRev + accessories/consumables/service),
   HSN + GST rate, price lists (List/FPO/Govt), discounts. `[here]`
2. ☆ **Inventory & serial tracking** — the lifecycle above; bulk serial import; stock views;
   per-serial history. `[here]`
3. ☆ **Customers** — B2B/B2C accounts, GSTIN + state, addresses, contacts, org link, credit terms. `[here]`
4. **Quotes & sales orders** — quote → proforma → order → fulfilment. `[here]`
5. ☆ **GST invoicing** — full spec above; tax invoice, proforma, credit note, PDF. `[here]`
6. **Payments & receivables** — record payments, receipts, invoice status, **aging report**. `[here]`
7. **Dispatch & logistics** — attach serials, delivery challan, courier/AWB, delivery→warranty. `[here]` (e-way bill `[ext]`, later)
8. **Warranty & RMA/service** — per-serial warranty, claim intake, repair/replace/reship, service log. `[here]`
9. **Dashboards & reports** — sales by period/product/region, revenue, receivables aging,
   inventory, warranty liability, **GST summary (GSTR-1-ready) + Tally/Zoho export (CSV)**. `[here]`
10. **Auth, roles & audit** — staff roles + append-only audit trail. `[here]`
11. **Notifications** — invoice/receipt/dues/warranty emails+SMS. `[ext]` adapters (mockable `[here]`)
12. ⬜ *Deferred:* **Dealer/distributor** network + margins; **subscription/AMC** recurring
    billing; **e-invoice** IRN/QR; **e-way bill**; **payment gateway** (Razorpay).

---

## API surface (sketch, `/api/v1`, staff-token, role-gated)

- Catalog: `GET/POST /products`, `GET/POST /price-lists`
- Customers: `GET/POST/PATCH /customers`, `…/contacts`
- Inventory: `POST /serials/import`, `GET /serials`, `GET /serials/:serial`, `PATCH /serials/:serial/status`
- Sales: `POST /quotes`, `POST /quotes/:id/convert`, `GET/POST /orders`
- Invoicing: `POST /invoices` (issues gapless number), `GET /invoices/:id`, `GET /invoices/:id/pdf`,
  `POST /invoices/:id/credit-note`, `POST /invoices/:id/cancel`
- Payments: `POST /invoices/:id/payments`, `GET /receivables/aging`
- Dispatch: `POST /shipments`, `GET /shipments/:id/challan.pdf`
- Warranty: `POST /warranty/claims`, `PATCH /warranty/claims/:id`
- Reports: `GET /reports/sales`, `/reports/gst-summary`, `/reports/inventory`, `/exports/tally.csv`
- Compliance: `GET /audit` (admin)

---

## Roles & permissions

| Role | Can |
|---|---|
| **admin** | everything incl. settings, seller profile, void/cancel, audit |
| **finance** | invoices, credit notes, payments, receivables, GST/exports |
| **sales** | quotes, orders, customers, invoices (issue) |
| **ops/dispatch** | inventory, serial status, shipments, warranty/RMA |
| **viewer** | read-only dashboards/reports |
| *(dealer — deferred)* | own allocation + sell-through only |

---

## What's verifiable here vs not

- **`[here]` (Node, this sandbox):** all core logic — schema/migrations, gapless numbering
  under concurrency, CGST/SGST/IGST computation by place of supply, rounding + amount-in-words,
  serial lifecycle transitions, warranty derivation, aging + GST-summary reports, PDF byte
  output, and the full REST surface (run + curl + browser). Ship with unit + E2E tests like the
  grower portal.
- **`[ext]` (needs an external account/service, verify later):** GST IRP e-invoice, e-way bill,
  payment gateway, real email/SMS/WhatsApp delivery, accounting sync. Built behind adapters +
  mocks so the flows are testable here and the real provider drops in at deploy.

---

## Build phases

| Phase | Delivers | Contents |
|---|---|---|
| **S0 — Foundation** | Deployable skeleton | Repo, Express app, Postgres/SQLite layer + migrations, staff auth + roles, audit log, seller-profile settings, health check. |
| **P1 — Catalog · Customers · Inventory** | The master data | Products/pricing, customers (GSTIN/state/org link), serial-unit model + **bulk EOL import** + lifecycle, stock views. |
| **P2 — Orders · GST Invoice · PDF** ☆ | Sell + bill | Quotes→orders, **tax invoice with gapless numbering + CGST/SGST/IGST + HSN + round-off + amount-in-words + PDF**, proforma, credit notes. |
| **P3 — Payments · Dispatch · Warranty** | Fulfil + support | Record payments + receipts + aging, shipments + challan + serial→warranty, warranty/RMA workflow. |
| **P4 — Reports · Integrations** | Run the business | Dashboards, GST summary + Tally/Zoho CSV, grower-portal serial↔fleet link, notification adapters. |
| **Later** | Growth | Dealer network + margins, subscription/AMC billing, **e-invoice (IRN/QR)**, **e-way bill**, payment gateway. |

**Critical path:** S0 → P1 → **P2 (invoicing)** → P3 → P4. P2 is the headline and gates real use.

---

## Open questions (confirm before P2 invoicing)

1. **Seller profile** — legal entity name + type (Dotasara Agrotech …?), **GSTIN**, PAN,
   registered state (for place-of-supply), address, **bank details** for the invoice, logo,
   authorised signatory/seal.
2. **HSN + GST rate** — device likely **HSN 9027** (instruments for physical/chemical analysis)
   at **18%** — confirm with your CA; accessories/consumables may differ.
3. **Invoice number format** — proposed `DAA/2025-26/0007` (prefix + FY + serial). OK?
4. **Warranty period** — default **12 months** from dispatch? Per-product override?
5. **Serial format + manufacturing feed** — final serial-number scheme and how the EOL test
   exports the serial list (CSV? the Phase-C jig output?) for bulk import.
6. **Grower-portal linkage** — auto-create/link a tenant *org* when a customer is created, so
   their devices' scans land in their org?
