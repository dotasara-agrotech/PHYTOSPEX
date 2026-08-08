# Dotasara Agrotech — Security Architecture (all properties)

Security for **every** software property: public website, farmer app, grower/advisory
portal, sales & commerce portal, HR portal, public API. Device/firmware security lives in
[SECURITY_HARDENING.md](SECURITY_HARDENING.md) (Secure Boot, flash encryption, signed OTA);
property/subdomain layout in [PLATFORM_ROADMAP.md](PLATFORM_ROADMAP.md).

**Read this before building any portal.** Retrofitting auth, audit and tenancy is far more
expensive than building them in — and for the sales (money) and HR (Aadhaar/PAN/salary)
portals, a breach is a legal event under **DPDP 2023**, not just an outage.

> **Prime directive:** *nobody gets into a staff or company portal who isn't a verified,
> currently-employed person on a managed device with a second factor.* Everything below
> serves that sentence.

---

## 1. What we're defending, and against whom

| Asset | Where | Worst case if breached |
|---|---|---|
| Employee PII — Aadhaar, PAN, bank, **salary** | HR portal | DPDP violation, payroll fraud, irreversible staff trust loss |
| Customer PII + **GSTIN**, invoices, payments | Sales portal | Financial fraud, fake invoices in our name, GST liability |
| Farmer PII + **plot GPS**, soil/scan data | App, grower portal | DPDP violation; land/yield data is commercially sensitive |
| **Invoice numbering + financial records** | Sales portal | Tampered books = statutory offence |
| **Firmware signing key** | Offline / release process | Attacker ships malicious firmware to every device |
| Fleet/aggregate soil model | Grower portal | Loss of the core competitive moat |
| Domain + email reputation | DNS | Spoofed invoices ("pay to this account") sent as us |

**Realistic adversaries:** opportunistic bots (credential stuffing, form spam, scanners) ·
**invoice/BEC fraudsters** (the #1 real threat to an Indian SME — spoofed emails redirecting
payment) · competitors after the fleet data · a disgruntled or offboarded insider ·
commodity ransomware.

---

## 2. Exposure tiers — every hostname gets a tier

| Tier | Hostnames | Who may reach it | Controls |
|---|---|---|---|
| **T0 Public** | `www`, `docs`, `status`, `cdn` | Anyone | WAF, CAPTCHA on forms, rate limits, strict CSP, no PII stored client-side |
| **T1 Public-authed** | app (Android), `app.`, `ota.` | Growers / devices | Phone-OTP auth, per-user rate limits, TLS pinning-ish config, signed payloads |
| **T2 Keyed API** | `api.` | Partners with API keys | Key + quota + IP allowlist per partner, scoped, versioned, revocable |
| **T3 Staff** | `admin.`, `sales.` | Employees only | SSO + **mandatory MFA**, RBAC, audit, session limits, WAF |
| **T4 Highest** | `hr.`, `id.`, admin-of-admin | Small named group | Everything in T3 **plus** IAP/IP allowlist, step-up re-auth, 4-eyes on payroll, tightest sessions |

**Hard rule:** T0/T1 and T3/T4 never share an origin or a cookie. A public XSS must be
structurally unable to reach a staff session.

---

## 3. Identity & authentication — **the answer to "CAPTCHA or OTP?"**

Different users need different mechanisms. Getting this wrong in either direction (too weak
for staff, too heavy for farmers) is the most common failure.

### 3.1 Recommendation per audience

| Audience | Primary auth | Second factor | CAPTCHA | Notes |
|---|---|---|---|---|
| **Staff — HR, finance, admin (T4)** | Email + strong password via `id.` SSO | **Passkey/WebAuthn preferred; TOTP authenticator app mandatory** | On login page after N failures | **+ step-up re-auth** before payroll runs, invoice voids, role changes, bulk export |
| **Staff — sales, ops (T3)** | Email + password via `id.` SSO | **TOTP mandatory** (Google Authenticator / Aegis) | After failures | Same lockout as built for the grower portal |
| **Org admins (FPO/KVK partners)** | Email + password | **TOTP required** (they see farmer data) | Yes | Scoped strictly to their org |
| **Farmers (app)** | **Phone + OTP** (they may have no email) | Device binding + long-lived refresh token | Turnstile on OTP request | Low friction is a *requirement* here — low literacy, shared phones |
| **Website buyers / lead forms** | None (guest) | — | **Turnstile + phone OTP before a lead/order is accepted** | Stops spam flooding the sales pipeline |
| **Partner API** | API key (+ HMAC signature) | IP allowlist | — | Per-key quota, rotation, instant revoke |

### 3.2 The decisions, stated plainly

- ✅ **TOTP (authenticator app) is mandatory for every staff account. No exceptions, no
  "we'll add it later."** It's free, offline, and phishing-resistant enough.
- ✅ **Enrolment is a QR code, scanned.** Built and shipped: every portal renders the
  `otpauth://` URI as a QR (`shared/identity/qr.js`, zero dependencies) with the manual key
  behind a "can't scan?" fallback. Enrolment used to print 32 base32 characters and ask
  people to type them into Google Authenticator on a phone; they mistyped it, blamed the
  app, and asked an admin to reset a factor that was never broken. **The QR is rendered
  in-process and never by an external service** — handing an `otpauth://` URI to
  `chart.googleapis.com` publishes a working second factor in a third party's URL logs.
- ⚠️ **ONE authenticator entry per person, across all three portals** (B04,
  `shared/identity/store.js`). This replaced three separate accounts and three separate
  enrolments. **It cost the three-key separation described in §3.6 below** — that trade is
  stated there in full, and it is the one decision on this page most worth revisiting.
- ❌ **SMS OTP must NOT be the only factor for staff.** SIM-swap and SS7 interception are
  real and common in India; SMS is fine as a *convenience* factor for farmers, not as the
  guard on payroll or invoicing.
- ⭐ **Passkeys / WebAuthn** (fingerprint or security key) for HR + finance is the strongest
  option and is genuinely phishing-proof — adopt it for T4 as soon as practical, keeping
  TOTP as the fallback.
- ✅ **CAPTCHA: use Cloudflare Turnstile** — free, privacy-preserving, usually invisible, no
  "click the traffic lights" tax on a farmer on a 3G phone. Put it on: public lead/contact
  forms, OTP-request endpoints, and staff login *after* failed attempts (not on every login
  — it trains people to click through warnings).
- ✅ **Login lockout** — already built and verified in the grower portal (`ratelimit.js`:
  5 failures → 15-min lockout, per-email not per-IP because `trust proxy` makes `req.ip`
  spoofable). **Reuse this exact module in the sales and HR portals.**
- ✅ **Step-up re-authentication** — re-enter password + TOTP for: payroll run, invoice
  cancel/credit note, bank-detail change, role/permission change, bulk data export, user
  deletion. A hijacked idle session must not be enough to move money.

### 3.3 Passwords & accounts
Min 12 chars, **checked against breach lists** (HIBP k-anonymity API — never send the
password), scrypt/argon2 hashing (the existing `auth.js` uses scrypt + timingSafeEqual —
good), no forced rotation (NIST) *unless* compromise is suspected, no password reuse across
portals, no shared/generic accounts (**every action must trace to one human**), admin
accounts personal + separate from daily-use where practical.

### 3.4 Sessions
Short-lived access token (15–30 min) + refresh; **idle timeout 30 min (T3) / 15 min (T4)**;
absolute cap 8–12 h; `HttpOnly` + `Secure` + `SameSite=Strict` cookies (or Authorization
header, as today); **server-side revocation** (already have `staffTokens`); rotate token on
privilege change; show + allow "sign out all devices"; **invalidate every session on
offboarding**.

### 3.5 Shared staff identity (B04) — what it is, and what it is not

One account record per person, in `shared/identity/store.js`, read by the grower, HR and
sales portals. One email, one password, **one authenticator entry**. Before this, someone
working across HR and sales held two accounts and enrolled two separate factors.

What is **not** shared, deliberately:

- **Sessions.** Each service keeps its own session table and its own bearer-token space, so
  signing in to the grower portal grants no HR session. This is shared *identity*, not SSO;
  the `id.` front door is still a separate, later job.
- **Authority.** `access` maps a service key to that service's role. A service can only see
  accounts that carry its key, so an operator with no `hr` grant cannot sign in to HR at
  all — the shared record is invisible to it.
- **Business data.** HR employee records (Aadhaar/PAN/bank/salary) stay in the HR service,
  under the HR service's rules. Only the sign-in credential moved.

**One consequence to expect at the help desk:** the replay guard (`totpLastStep`) is shared
along with the factor, so a code used to sign in to one portal **cannot** be reused on
another within the same 30-second window. Someone opening HR and sales back to back waits
for the next code. That is the replay guard working as designed — a code observed over a
shoulder must not be usable a second time — not a bug, and it should not be "fixed" by
tracking the last step per service, which would reopen exactly the hole it closes.

### 3.6 The cost: three MFA keys became one

Second-factor secrets used to be encrypted per service — `MFA_KEY`, `HR_MFA_KEY`,
`SALES_MFA_KEY` — precisely so that compromising the tier-T2 grower portal could not yield
working factors for payroll or invoicing.

**One authenticator entry means one secret, and one secret cannot be sealed under three
keys and still be readable by all three services.** There is now a single
`IDENTITY_MFA_KEY`, and that separation is gone: whatever can read the identity file and
that key can mint codes for every portal a person holds.

This was an explicit trade — one enrolment instead of three — not an oversight. What still
limits the blast radius:

- `access` grants: most grower-portal operators have no HR or sales entry at all.
- Per-service sessions: a compromise of one service issues no session for another.
- The key is still separate from the data stores; a leaked JSON file alone yields ciphertext.
- The admin MFA-reset route now clears a person's factor **everywhere**, so it stays behind
  `staff:manage` plus a fresh step-up code in every portal that exposes it.

If that separation matters more than one-enrolment convenience, `shared/identity/mfa.js` is
the single file to split back apart. **Revisit this when passkeys (B05) land** — per-service
WebAuthn credentials would restore the separation without costing the person a second app.

---

## 4. Authorization (RBAC)

Roles per portal, least privilege, deny-by-default. Sales: `admin | finance | sales | ops |
viewer`. HR: `hr_admin | hr_exec | manager | employee`. Grower portal: `superadmin | admin |
staff` (built). Enforce **server-side on every request** — never trust a hidden UI element.
Multi-tenant scoping (org-filtered queries) is already the pattern in the grower portal;
cross-org access returns **404, not 403**, so existence isn't leaked. **4-eyes / maker-checker**
on payroll disbursement and on credit notes above a threshold.

---

## 5. Perimeter & network

- **Cloud Armor (WAF)** in front of every LB: OWASP rules, per-IP rate limits, geo rules,
  L7 DDoS. Bot rules on public forms.
- **Identity-Aware Proxy (IAP)** on `hr.` and ideally `sales.` — Google verifies identity
  *before* traffic reaches the app. Cheapest strong control available on GCP.
- **IP allowlist** for HR admin + payroll functions (office/VPN egress), with a documented
  break-glass path.
- **TLS 1.2+ only**, HSTS (`max-age=31536000; includeSubDomains`, preload once confident),
  managed certs, **CAA** record. Redirect all HTTP→HTTPS.
- **Cloud SQL private IP**, no public database endpoint, no `0.0.0.0/0` anywhere.
- Cloud Run: min-privilege runtime service accounts, one SA per service (**not** the default
  compute SA), no over-broad IAM.

---

## 6. Application security (build-time rules)

**Injection** — parameterized queries only (the sales portal's `node:sqlite`/pg layer uses
placeholders; never string-concatenate SQL). Validate + whitelist all input at the boundary.

**XSS** — escape all output (the grower portal's `esc()` pattern); prefer textContent over
innerHTML; **strict CSP** (`default-src 'self'; object-src 'none'; frame-ancestors 'none'`,
no `unsafe-inline` — use nonces).

**CSRF** — SameSite=Strict + anti-CSRF tokens on cookie-authenticated state-changing forms.

**Headers (all properties)** — `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
`Referrer-Policy: no-referrer`, `Permissions-Policy`, HSTS, CSP. *(Grower portal already
sets several — extend to full set and reuse.)*

**Other must-dos** — IDOR: authorize by *object ownership*, never by URL id alone · file
uploads: type/size limits, scan, store in GCS **outside the web root**, never execute,
serve via signed URLs · SSRF: no user-supplied URLs fetched server-side without an allowlist
· mass assignment: explicit field whitelists · error handling: generic messages to users,
detail only to logs · **no secrets in logs, URLs, or error text** · pagination limits to
prevent bulk scraping · **PDF/CSV export**: guard against CSV-injection (`=`, `+`, `-`, `@`).

**Supply chain** — the grower portal's **zero-dependency** approach is a real security asset;
keep dependencies near-zero in the sales/HR portals too. Where deps are unavoidable: lockfiles,
`npm audit` in CI, Dependabot, SBOM, pin versions, review new packages before adding.

---

## 7. Data protection

- **Encryption in transit** (TLS everywhere, including internal hops) and **at rest**
  (Cloud SQL/GCS default CMEK-capable encryption).
- **Secrets in Google Secret Manager** — *not* env vars in the console, *never* in git.
  Today's `STAFF_PASSWORD` plain env var is **technical debt to fix** (already flagged).
  Rotate on any staff departure. `.gitignore` for `local.properties`, keys, `.env` (in place).
- **Field-level encryption** for the crown jewels in HR: Aadhaar, PAN, bank account.
  Mask on display (`XXXX XXXX 1234`); full value only on step-up auth + audited access.
- **Data minimisation** — don't collect Aadhaar unless legally required; if required,
  store a masked reference + hash, not free-text copies.
- **Backups** — automated daily Cloud SQL backups + PITR, **encrypted, access-controlled,
  and restore-tested quarterly** (an untested backup is not a backup). Retain 30–90 days.
- **Retention** — auto-purge per policy (the grower portal has `RETENTION_DAYS` + purge;
  extend to sales/HR per statutory minimums — GST records **6 years**, payroll per law).

---

## 8. Payments & financial integrity

- **Never store card data. Never let card data touch our servers.** Use the gateway's
  **hosted checkout / dropin** (Razorpay/PayU) so PCI-DSS scope stays at SAQ-A.
- **Verify payment webhooks by HMAC signature**; treat client-side "payment success" as a
  claim, never as truth — confirm server-side against the gateway.
- **Idempotency keys** on order/payment creation (double-submit must not double-charge).
- **Gapless invoice numbering inside a DB transaction** (built into the sales portal design)
  — a legal GST requirement and a fraud control.
- **Immutable invoices**: once issued, correct via **credit note**, never by editing. Any
  cancel/void requires step-up auth + reason + audit entry.
- **Reconciliation** — periodic gateway-vs-ledger check; alert on mismatch.
- **Anti-BEC** (the highest-probability real attack): bank details on invoices come **only**
  from a settings record that requires step-up auth + 4-eyes to change; strong **DMARC
  `p=reject`** so nobody can spoof our domain; train staff that payment-detail changes are
  verified by phone callback to a known number, never by email alone.

---

## 9. Per-property specifics

**Public website (T0)** — static/SSG where possible (smallest attack surface); no DB
credentials at the edge; forms → Turnstile + phone OTP + rate limit + honeypot; strict CSP;
no PII in analytics; cookie consent (DPDP); careful with third-party scripts (each one is a
supply-chain risk); `noindex` on staging.

**Farmer app (T1)** — `network_security_config.xml` blocking cleartext except the device
SoftAP (**built**); no secrets in the APK (`local.properties` gitignored — **built**); tokens
in EncryptedSharedPreferences/Keystore; certificate validation on; **root/tamper awareness**
for anything sensitive; obfuscation (R8) for release; per-device AP password (**built**);
BLE bonding for provisioning (**built**).

**Grower/advisory portal (T3)** — built: HTTPS, org multi-tenancy w/ 404-not-403, login
lockout, security headers, DPDP consent/export/erasure, audit events. **To add:** TOTP MFA,
move off the plain `STAFF_PASSWORD` env var, real-email admin accounts, CSP tightening.

**Sales portal (T3, money)** — everything in §8; RBAC (finance vs sales vs ops); audit every
invoice/payment/serial mutation with before/after; **serial numbers are the anti-fraud
control** (a unit can't be double-sold); exports watermarked + audited.

**HR portal (T4, highest)** — IAP + IP allowlist; TOTP (passkey preferred); field-level
encryption + masking for Aadhaar/PAN/bank; payroll behind step-up + 4-eyes; employees see
only their own record (strict IDOR discipline); document storage in GCS with signed,
short-lived URLs; **offboarding = one action that kills all access across all portals**;
every access to another person's record is logged and reviewable.

**Public API (T2)** — versioned; keys hashed at rest, shown once, rotatable, instantly
revocable; per-key quotas; scopes; no PII in a partner scope without explicit consent;
webhook payloads signed.

---

## 10. Logging, monitoring, detection

**Audit log** (append-only, tamper-evident, retained ≥1 year): actor, action, subject,
before/after, IP, user-agent, timestamp, result. Covers every login (success *and* failure),
permission change, money movement, PII access in HR, export, and admin action.
**Never log** passwords, tokens, OTPs, full Aadhaar/PAN/card numbers.

**Alert in real time on:** repeated failed logins / lockouts, login from a new
country/impossible travel, a payroll or bank-detail change, invoice cancellation, bulk
export, new admin/role grant, API-key creation, DB restore, WAF spikes, 5xx spikes, and
**certificate expiry** (an expired cert already bit us once).

Centralise in Cloud Logging + Monitoring with uptime checks; keep the `status.` page
independent of the stack it reports on.

---

## 11. People & process (where SMEs actually get breached)

- **Joiner–Mover–Leaver:** HR portal is the source of truth; **offboarding revokes every
  account, session, API key and device the same day.** Quarterly access review.
- **Company devices:** disk encryption, screen lock, auto-update, no shared logins.
- **Phishing/BEC training** — quarterly, concrete: nobody changes bank details on email.
- **Least-privilege by default;** admin rights are granted temporarily and reviewed.
- **Incident response plan** — named owner, severity levels, containment steps, and the
  **DPDP obligation to notify the Data Protection Board and affected users**. Rehearse once.
- **Vendor review** before adding any SaaS that touches PII.

---

## 12. Compliance

**DPDP 2023** — lawful consent (built in the app/portal), purpose limitation, data
minimisation, **data-subject rights: access/export/correction/erasure** (built for growers;
must extend to employees + customers), breach notification, retention limits, a named Data
Protection Officer, and India data residency (**`asia-south1` — already correct**).
**GST/IT Act** — 6-year record retention, invoice integrity, e-invoice/e-way when thresholds
hit. **Labour law** — payroll/PF/ESI record retention in HR.

---

## 13. Testing & assurance

Static analysis + secret scanning in CI (block commits with keys) · dependency/vuln scanning
· **authorization tests** (the highest-value tests: prove role A cannot read role B's data —
the grower portal's cross-org 404 test is the model) · negative tests (lockout, expired
token, tampered payload — the pattern already used for the login lockout) · **third-party
VAPT before any significant rollout, and annually** · restore drill quarterly.

---

## 14. Phased implementation

| Phase | Do | Blocking? |
|---|---|---|
| **S0 — before any new portal** | `id.` SSO + **TOTP MFA**; reuse `ratelimit.js`; Secret Manager (kill plain `STAFF_PASSWORD`); full security headers + CSP; Cloud Armor; **SPF/DKIM/DMARC/CAA**; audit-log schema; backups on | **YES — gate for sales/HR** |
| **S1 — with the sales portal** | RBAC; step-up auth on money actions; immutable invoices + gapless numbering; hosted-checkout only + signed webhooks; idempotency; export audit | YES for go-live |
| **S2 — with the website** | Turnstile + phone-OTP on forms; strict CSP; bot rules; consent banner; `noindex` staging | YES for go-live |
| **S3 — with the HR portal** | IAP + IP allowlist; field-level encryption + masking; 4-eyes payroll; offboarding auto-revoke; passkeys for T4 | YES for go-live |
| **S4 — hardening** | Impossible-travel + anomaly alerting; quarterly access review; restore drill; **VAPT**; IR rehearsal; DPDP DSR automation; DMARC → `p=reject` | Before scale |

---

## 15. Immediate actions (carried over — do these now)

1. **Rotate `STAFF_PASSWORD` off the plain env var** → Secret Manager; add real-email admin
   accounts; delete the shared `admin@dotasara.local` default once real accounts exist.
2. **Add TOTP MFA to the existing grower portal** before it holds real pilot data.
3. **Finish the pending SSL/DNS** for `admin.` (cert `phytospex-admin-cert` pending the
   `_acme-challenge.admin` CNAME) and add **CAA + SPF/DKIM/DMARC** while in the DNS console.
4. **Set up Cloud Armor** on the existing LB.
5. **Enable Cloud SQL/automated backups** the moment the sales portal has real data.
6. Fix the half-applied DPDP stub in the grower portal's `db.js` (`audit`/`dsr` collections
   added, methods not written) — finish or revert.
