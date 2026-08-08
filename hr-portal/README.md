# HR portal — Track J

The highest-sensitivity service in the company. Employee master, leave,
attendance, assets and joiner/leaver workflows, with MFA, RBAC and a
tamper-evident audit trail built in from the first commit rather than added later.

```bash
npm ci               # lockfile is authoritative (do NOT symlink the portal's express)
IDENTITY_MFA_KEY=$(openssl rand -hex 32) npm start   # http://localhost:4200
npm test             # 63 checks
```

First run prints a generated admin password once and forces TOTP enrolment.
There is no default password — that is the failure `B01` exists to kill.

## What is built

| | |
|---|---|
| **J01** | Employee master & org chart |
| **J02** | Onboarding / offboarding workflows, with immediate access revocation |
| **J03** | Attendance & check-in |
| **J04** | Leave: apply, approve, balances |
| **J11** | Asset assignment, including demo device serials |
| **B01** | Hashed/file bootstrap credential; forced first-login password change |
| **B02** | Mandatory TOTP MFA with recovery codes and replay protection |
| **B03** | Audited admin MFA reset — kills the target's sessions, forces re-enrolment |
| **B06** *(subset)* | Step-up re-auth before resetting someone else's second factor |
| **B08** | Idle + absolute session timeouts, device list, revoke-others; tokens hashed at rest |
| **B07** *(subset)* | Server-enforced RBAC permission matrix |
| **B09** *(subset)* | Hash-chained append-only audit log |
| **D08** *(subset)* | PII classification + boundary rejection of restricted fields |

`GET /api/v1/capabilities` reports this at runtime, including what is blocked.

## The four properties that matter

**1. MFA is not optional.** A session exists in two states. Password-only gives
`{ mfaOk: false }`, which can reach *nothing* except the TOTP enrol/verify
routes. Every data route goes through `requireAuth`, which rejects it. A first
sign-in with no TOTP enrolled is forced into enrolment. Codes carry replay
protection: the matched time step is stored and a code cannot be used twice.

**2. Restricted PII is refused, not stored.** Aadhaar, PAN, bank details, salary
and health data are rejected at the API boundary with `422` naming the blocking
phase — including nested and renamed keys (`profile.bank_account_no` is caught).
This is deliberate: those fields need field-level encryption (`J08`) on managed
keys (`B10`), and neither exists. Writing them to a plaintext JSON file with a
TODO would be a DPDP violation. `lib/pii.js` holds the classification; flipping
restricted → encrypted when J08 lands is a change in one file.

Fields that *are* stored (phone, DOB, address, emergency contact) are masked in
list views and unmasked only for HR admin or the subject themselves.

**3. Offboarding actually revokes.** `POST /api/v1/lifecycle/offboard` disables
the HR account and kills every live session immediately, then records it. What
this service does *not* control — Workspace, GCP IAM, the grower/sales portals —
becomes an explicit access checklist item, and **the workflow cannot be closed
while any access item is open**. `B19` automates those; until then the gap is
visible and auditable rather than forgotten.

**4. Reads are audited, not just writes.** "Who opened whose record" is the
question a DPDP investigation asks, so `employee.read` entries record the actor,
the subject and whether sensitive fields were unmasked. Denied attempts are
logged too.

## Audit chain: evidence, not prevention

Each entry hashes its own body plus the previous hash. Editing or deleting an
entry breaks every hash after it, and `GET /api/v1/audit/verify` reports the
first broken index. The test suite proves both tamper and deletion are caught.

**This is tamper-evident, not tamper-proof.** Anyone who can write
`data/hr-store.json` can recompute the whole chain. Real protection needs an
append-only sink outside this service's trust boundary — Cloud Logging with a
retention lock — which is `B09` proper. Do not mistake this for the finished
control.

## What is deliberately not built

Every one of these is blocked on work that does not exist, and each fails loudly
with a `501` naming its blockers rather than 404-ing:

- **`J05` payroll** — needs PF/ESI/PT registration (`A10`), which needs
  incorporation (`A01`), plus maker-checker before money moves (`J15`). Running
  payroll without those registrations is a statutory breach, not a missing feature.
- **`J06`/`J07`/`J12`** — payslips, reimbursements, statutory filings all sit on J05.
- **`J08` document vault** — needs `B10` (KMS).
- **`J09` ATS** — needs the careers page (`K11`).

## Known gaps

- **Auth is local to this service.** `B04` (central identity) will replace it.
  Until then a leaver must be revoked here *and* everywhere else — which is
  exactly what the offboarding checklist enumerates.
- **`lib/totp.js` is no longer a copy.** The RFC-6238 implementation moved to
  `shared/identity/`, which the sales portal now shares — one implementation, so
  a fix lands everywhere instead of drifting across three copies. `lib/totp.js`
  is now only the binding that supplies this service's key: it reads
  `IDENTITY_MFA_KEY`, which since B04 is SHARED with the grower and sales portals
  so one person enrols ONE authenticator entry. That gave up the per-service key
  separation — SECURITY_ARCHITECTURE §3.6 states the trade. A tier-T2 compromise
  cannot decrypt tier-T4 second factors. `lib/auth.js` and `lib/ratelimit.js`
  are still copies.
  Because the image needs code from outside this directory, it builds from the
  **repo root**: `docker build -f hr-portal/Dockerfile -t phx-hr-portal .`
- **No IAP or IP allowlist** in front of the service yet (`B12`).
- **JSON file store**, single writer, like the grower portal. `D01` migrates both
  to Postgres. The audit array is never trimmed — it is a compliance artefact,
  not a ring buffer.
- **Leave day-counting is whole days**, inclusive. Half-days and holiday-calendar
  exclusion are not modelled.

## Layout

```
lib/    db.js  pii.js  rbac.js  audit.js  auth.js  totp.js  ratelimit.js
routes/ auth.js  employees.js  leave.js  attendance.js  assets.js  lifecycle.js
public/ index.html  app.js  style.css      ← no framework, no build, CSP-safe
test/   run.js                             ← 63 checks, security-first
```
