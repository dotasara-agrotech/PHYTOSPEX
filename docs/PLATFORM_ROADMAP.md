# Dotasara Agrotech — Platform Roadmap & Subdomain Map

The whole company platform, not just one product: a **public website** anyone can buy from
or request a quote on, the **farmer app**, the **grower/advisory portal**, the **sales &
commerce portal**, and an **HR portal** — plus the identity, API and security spine that
ties them together.

Companion docs:
[SALES_PORTAL_ROADMAP.md](SALES_PORTAL_ROADMAP.md) (commerce detail) ·
[SECURITY_ARCHITECTURE.md](SECURITY_ARCHITECTURE.md) (**all** security, read before building any portal) ·
[COMMERCIAL_ROADMAP.md](COMMERCIAL_ROADMAP.md) (PHYTOSPEX product phases) ·
[SECURITY_HARDENING.md](SECURITY_HARDENING.md) (device/firmware only) ·
[EXPERIENCE_ROADMAP.md](EXPERIENCE_ROADMAP.md) (interface, usability and feature depth across the portals and website — Track R).

> **Design rule adopted across the platform: everything is PRODUCT-AGNOSTIC.**
> PHYTOSPEX is the *first* product, not a hard-coded one. Products, HSN codes, GST rates,
> warranty terms, spec sheets and website pages are **data**, so a new device (ENTOVE,
> OJAS, anything later) is added by creating a record — never by changing code.

---

## 1. The properties

| # | Property | Who uses it | Exposure | Status |
|---|----------|-------------|----------|--------|
| 1 | **Public website + storefront** | Anyone (farmers, FPOs, govt, press) | 🌍 Public | ⬜ New |
| 2 | **Farmer app** (Android) | Growers | 🌍 Public (authed) | ✅ Built (Phase B polish left) |
| 3 | **Grower/Advisory portal** | Dotasara staff + org admins | 🔒 Staff | ✅ Live-ish (deploy pending SSL) |
| 4 | **Sales & Commerce portal** | Sales/finance/ops staff | 🔒 Staff · money | 🟡 Started (foundation) |
| 5 | **HR portal** | HR + employees | 🔒🔒 Staff · most sensitive PII | ⬜ New |
| 6 | **Public/Partner API** | Integrators (SHC, FPO, marketplaces) | 🌍 Public (keyed) | ⬜ New (Phase D-5) |
| 7 | **Identity / SSO** | All staff portals | 🔒 Internal | ⬜ New (cross-cutting) |

---

## 2. Subdomain map

Root domain: **`dotasaraagrotech.in`** (registrar DNS → Google Cloud). Every hostname below
gets its own TLS cert, its own exposure tier, and its own security posture (see the security
doc's tier table).

### Production

| Subdomain | Serves | Tier | Notes |
|---|---|---|---|
| `dotasaraagrotech.in` + `www.` | Marketing website **+ storefront/checkout + quote request** | 🌍 Public | Apex redirects to `www` (or vice-versa — pick one canonical, 301 the other). SEO-critical. |
| `admin.dotasaraagrotech.in` | Grower/advisory staff portal | 🔒 Staff | **Already provisioned** (LB `34.120.137.188`, cert pending DNS). |
| `sales.dotasaraagrotech.in` | Sales & commerce portal (GST invoicing, serials, warranty) | 🔒 Staff · money | New Cloud Run + Cloud SQL. |
| `hr.dotasaraagrotech.in` | HR portal (employees, payroll, leave, documents) | 🔒🔒 Highest | Strictest controls — see security doc. |
| `id.dotasaraagrotech.in` | Central staff identity: login, **MFA**, session, SSO to all staff portals | 🔒 Critical | Single front door for staff = one place to enforce MFA/lockout/audit. |
| `api.dotasaraagrotech.in` | Public/partner REST API (versioned, API-key + rate-limited) | 🌍 Public (keyed) | Phase D-5. Keep OFF the staff hostnames. |
| `app.dotasaraagrotech.in` | Grower self-service web (order history, warranty, scan history, invoices) | 🌍 Public (authed) | Optional/later; the Android app covers most of this. |
| `ota.dotasaraagrotech.in` | Signed firmware images (device OTA) | 🌍 Public (signed) | Can start as a path on `api.`; split out when traffic grows. |
| `docs.dotasaraagrotech.in` | Partner/developer API documentation | 🌍 Public | Static. |
| `status.dotasaraagrotech.in` | Public status/uptime page | 🌍 Public | Static/3rd-party; must NOT depend on the systems it reports on. |
| `cdn.dotasaraagrotech.in` | Static assets/images (website, PDFs) | 🌍 Public | GCS + Cloud CDN. |

### Non-production (must never be indexed or publicly reachable)

| Subdomain | Purpose | Guard |
|---|---|---|
| `staging.dotasaraagrotech.in` | Pre-prod mirror | Auth-gated (IAP/basic-auth) + `noindex` + **synthetic data only** |
| `dev.dotasaraagrotech.in` | Integration/dev | Same, internal-only |

### Email / DNS records (do these with the subdomains — they're security controls)
`MX` for company mail · **`SPF`**, **`DKIM`**, **`DMARC`** (start `p=none`, move to
`p=reject`) so nobody can spoof `@dotasaraagrotech.in` invoices · `CAA` to restrict who may
issue certs · the existing `_acme-challenge.admin` CNAME for cert validation.

**Rule:** *public* and *staff* properties never share a hostname or an auth cookie. A public
XSS must not be able to reach a staff session — different origins is the cheapest defence.

---

## 3. Public website + storefront (property #1, new)

The promotional site where **anyone can buy outright or request** a unit.

**Marketing** — home, product pages (generated from the product catalog: specs, photos,
FAQ), how-it-works, pricing, use-cases (farmer / FPO / KVK / govt), about, blog//press,
contact, careers (feeds the HR portal), legal (privacy, terms, refund/shipping, warranty).
Multilingual (EN/HI first, then MR/PA/TE), mobile-first, fast (rural 3G), SEO + schema.org.

**Two conversion paths — both required:**
1. **Buy now (self-serve)** — cart → checkout → address + GSTIN (optional, for B2B) →
   **payment gateway (Razorpay/PayU hosted checkout)** → order lands in the **sales portal**
   → GST invoice auto-issued → dispatch. *We never touch card data (see PCI note in security doc).*
2. **Request / enquire (assisted)** — "Request a quote / demo / bulk order" form (name,
   phone, org type, quantity, district) → creates a **lead in the sales portal** → sales
   follows up → quote → proforma → order. This is the main path for FPO/KVK/govt buyers
   who need a quotation and purchase order.

**Anti-abuse on public forms (mandatory):** CAPTCHA (**Cloudflare Turnstile**), phone-OTP
verification before a lead is accepted, rate limits, honeypot field. Otherwise the lead
table becomes spam.

**Stack:** Next.js (SSG/ISR) or Astro on Cloud Run/Firebase Hosting + Cloud CDN; content
from the product catalog API so adding a device updates the site automatically.

---

## 4. HR portal (property #5, new)

**Employee-facing:** profile, attendance/check-in, leave apply + balance, payslips,
Form-16/tax declarations, reimbursements/expenses, company documents/policies, holiday
calendar, helpdesk tickets.

**HR/admin-facing:** employee master (joining→exit), org chart, attendance & leave approval,
**payroll run** (CTC, PF/ESI/PT, TDS) + payslip PDFs, recruitment/ATS (careers-page
applicants → interview → offer), onboarding/offboarding checklists (**tied to access
revocation** — see security doc), performance reviews, asset assignment (laptop/phone/**demo
device serials**, which links to the sales portal's serial registry), statutory reports.

**Why it's the highest-sensitivity property:** it holds Aadhaar/PAN, bank accounts, salary,
addresses, medical/insurance data. A breach here is both a DPDP violation and an
irreversible trust failure. It gets the strictest access rules of anything we run.

---

## 5. Phases

Sequenced by dependency and by what unblocks revenue. **Security (Phase 0) is not a phase
you do "later" — the identity spine must exist before the money and HR portals do.**

### Phase 0 — Security & identity spine ☆ (do first, cross-cutting)
`id.` + hardening of what already exists. MFA (TOTP) for all staff, central session/token
policy, RBAC model, audit logging, secrets in Secret Manager, WAF/Cloud Armor, security
headers + CSP, backup/DR, DNS email records (SPF/DKIM/DMARC/CAA).
**Exit:** no staff portal can be reached without MFA; every privileged action is audited.
→ full detail in [SECURITY_ARCHITECTURE.md](SECURITY_ARCHITECTURE.md).

### Phase 1 — Sales portal core (in progress)
Foundation ✅ (DB + GST money engine started) → catalog/customers/**serial inventory** →
**GST tax invoice + PDF** → payments/dispatch/warranty → reports/GST summary.
**Exit:** you can legally invoice and ship a unit, and know which serial went where.

### Phase 2 — Public website + storefront
Marketing site (catalog-driven, EN/HI) → **request-a-quote → lead into sales portal** →
**buy-now checkout + payment gateway → order → auto GST invoice**.
**Exit:** a stranger can find you, buy or enquire, and it lands in the sales portal cleanly.
*Depends on: Phase 1 (needs invoicing + product catalog).*

### Phase 3 — HR portal
Employee master + onboarding/offboarding (**with access revocation hooks**) → attendance/
leave → payroll + payslips → documents/policies → careers/ATS (from the website) → assets.
**Exit:** hiring, paying and offboarding a person is one auditable workflow.

### Phase 4 — Integration & unification
Single staff SSO across `admin`/`sales`/`hr`; customer ↔ grower-org auto-link; **serial ↔
fleet** attribution (sales knows who owns the device that's syncing scans); grower
self-service (`app.`) for invoices/warranty; unified company dashboard (sales + fleet + HR
headcount); notifications (email/SMS/WhatsApp).

### Phase 5 — Public API & partner ecosystem
`api.` + `docs.`: versioned public API, API keys + quotas, webhooks, partner sandbox —
Soil Health Card, marketplaces, FPO/ERP, weather. *(= PHYTOSPEX Phase D item 5.)*

### Phase 6 — Compliance, scale & assurance
Full DPDP (retention automation, DSR handling, audit, residency) *(= Phase D item 6, partly
started)*; **third-party VAPT / pen-test** before any big rollout; SOC-style monitoring +
alerting; DR drill; e-invoice (IRN/QR) + e-way bill when turnover crosses the threshold;
dealer network + subscriptions/AMC in the sales portal.

### Parallel track (unchanged) — PHYTOSPEX product
Phase B app polish (Hindi library screens, voice, offline), Phase C firmware (power mgmt,
EOL test mode — which **feeds serial numbers into the sales portal**), Phase D items 1–4 ✅.

---

## 6. Cross-property integration points (design these deliberately)

| From → To | What flows | Why it matters |
|---|---|---|
| Website → Sales | Leads, orders, payments | The revenue funnel |
| Sales → Grower portal | Customer ↔ tenant org | Their scans land in their org |
| Sales ↔ Fleet | **Serial number** ↔ syncing device | Know who owns each unit; warranty + support |
| Manufacturing (EOL test) → Sales | Serial + factory-cal batch import | Inventory truth from the production line |
| Website (careers) → HR | Applicants | Recruitment pipeline |
| HR → **All portals** | Joiner/leaver events | **Auto-provision + auto-revoke access** (critical control) |
| Sales → Accounting | GST summary, Tally/Zoho export | Statutory filing |
| All → Identity (`id.`) | Auth, MFA, sessions, audit | One enforcement point |

---

## 7. Build principles

1. **Product-agnostic** — new device = new catalog record, never a code change.
2. **Separate origins** — public vs staff never share a hostname or cookie.
3. **Real DB for money/PII** — Postgres/SQL, not a JSON file store (the grower portal's file
   store stays for scans only).
4. **Money in integer paise; gapless invoice numbers issued in a transaction.**
5. **Audit everything privileged** — who, what, before/after, when, from where.
6. **Least privilege by role**, and access dies with offboarding.
7. **Verify before shipping** — unit + E2E tests like the grower portal; nothing "probably works".
8. **India-first** — Hindi + regional, low bandwidth, GST/DPDP by construction.
