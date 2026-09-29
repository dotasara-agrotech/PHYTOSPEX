# HR portal — Track J

The highest-sensitivity service in the company. Employee master, leave,
attendance, assets and joiner/leaver workflows, with MFA, RBAC and a
tamper-evident audit trail built in from the first commit rather than added later.

```bash
npm ci               # lockfile is authoritative (do NOT symlink the portal's express)
IDENTITY_MFA_KEY=$(openssl rand -hex 32) npm start   # http://localhost:4200
npm test             # 235 checks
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
| **J17** | Letters & certificates — 11 templates, issued as numbered PDFs with a hash-verified register |
| **J25** | Notices register — a DSC-signed notice is recorded with its file; the signature is checked, not typed in |
| **J09** | Recruitment — a careers form HR configures, a public intake that takes a résumé, an applicant pipeline |
| **K11** | The public careers page renders from that form, so the site and the pipeline cannot drift apart |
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

## Letters & certificates (J17)

`POST /api/v1/letters/:kind` renders a document and streams it back as a PDF.
Eleven templates:

| | |
|---|---|
| `offer_letter` | Pre-joining offer: role, start date, place of work, compensation |
| `appointment_letter` | Post-acceptance contract with the full standing terms |
| `internship_offer` | Fixed-term internship with dates and stipend |
| `internship_completion` | Certifies an internship was completed, over what dates |
| `ppo` | Pre-placement offer extended to an intern |
| `confirmation_letter` | Confirms an employee at the end of probation |
| `experience_letter` | Service certificate for a former employee |
| `relieving_letter` | Releases a leaver as of the last working day |
| `employment_verification` | Confirms employment to a bank, landlord or consulate |
| `noc` | No objection — travel, a visa, further study |
| `warning_letter` | Records a formal warning and what must change |

**The one thing to understand before changing any of this:** an offer letter
states a salary, and `lib/pii.js` refuses to *store* a salary because field-level
encryption (`J08`) does not exist. Those are not in conflict — **rendering is not
storing**. Compensation arrives in the request body, is laid onto the page, and
is gone when the response ends. It never reaches the store, the audit `detail`,
or the issuance register.

What the register keeps instead is the **SHA-256 of the issued bytes**. So
`GET /api/v1/letters/verify/:sha256` still answers "did we issue this?" for a
letter somebody produces three years later, without the figure ever touching
disk. The cost is that a letter carrying compensation **cannot be regenerated** —
reissue it with the figure supplied again. That is the trade, and it is
deliberate.

Three further rules the routes enforce:

- **Drafts are visibly drafts.** `{ draft: true }` burns no number, writes no
  register entry, and comes back stamped `SPECIMEN` across the page.
- **Numbers are per series, per financial year** — `DA/OFR/2026-27/0001`.
- **Revocation is not deletion.** A revoked document stays in the register and
  `/verify` reports the revocation, because somebody may be holding a copy.

Issuing is `hr_admin` only. A manager may *read* the register — that is
oversight — but not issue.

Mounted at `/api/v1/letters`, deliberately clear of the blocked
`/api/v1/documents*` vault below: generating a letter and storing somebody's
Aadhaar are different capabilities, and the refusal on the second must keep
working. `PUT /api/v1/organisation` sets the letterhead; no letter issues until
it is configured.

## Recruitment (J09) and the careers page (K11)

These two were each other's blocker — J09 waited on a careers page, K11 waited on
somewhere for an application to land — so they shipped together.

**The questions are data.** `PUT /api/v1/careers/form` stores a form definition:
a list of fields with a key, a label, a type and, for a dropdown, its options.
The public page fetches that definition and renders from it. Adding a hiring
domain, reordering the questions or closing applications for the season is an
admin action in the portal, not a deploy — and because the page renders from the
same document the pipeline validates against, the two cannot drift.

**The form builder is a PII boundary, and this is the part to understand before
changing it.** `lib/pii.js` refuses to *store* Aadhaar, PAN, bank or salary data
because J08 does not exist. A form builder that could not see that would be a way
straight around it — an admin adds a question labelled "Aadhaar number", an
applicant types one in, and a regulated identifier lands in a plaintext file
having never passed a route `pii.js` guards. So a field is checked **when it is
defined**, on its key *and* on its human label, and refused with the same 422 and
the same blocking phases.

One consequence that looks like a bug and is not: **you cannot add an "expected
salary" question.** `salary` is a restricted class, and the careers form is not
an exception to a rule the employee record obeys. Ask it at interview; it is a
conversation, not a column.

**Applicants are data subjects who do not work here.** They cannot sign in and
cannot see what is held about them, so the access rules are tighter than for
employees:

- Contact details are **masked in the list for everybody**, including `hr_admin`.
  Opening one record unmasks it, and that read is audited naming the fields
  revealed. Nobody needs two hundred phone numbers at a glance.
- Searching the list does **not** search the email field — that would turn a
  masked column into an oracle for guessing an address a character at a time.
- The **CSV export** is the deliberate bulk path out. It is `hr_admin` only and
  it is audited as its own action, because one record opened is screening and
  the whole table in a spreadsheet is the event an investigation asks about.
- `DELETE` removes the record **and the file on disk**. An erasure that leaves
  the CV behind has erased nothing. The audit entry survives, which is the point.

**The résumé.** Up to 5 MB, PDF/DOC/DOCX. The cap is enforced *while reading* —
a 2 GB POST is cut off after one chunk, not buffered and then rejected — and the
type is decided by the file's **bytes**, not by its name or its `Content-Type`,
both of which the client chooses. Files are written under a generated UUID, mode
`0600`, in a directory nothing serves statically; the only route to those bytes
is authenticated, RBAC-checked and audited, and streams them as an attachment.

### Hiring somebody: application -> employee -> letter

`POST /api/v1/careers/applications/:id/hire` is the join J09 and J17 were missing.
A letter is issued to an `employeeId`, so hiring has to build the employee
record — and before this existed, that meant re-typing a candidate's name, email
and phone from one tab into another, which is exactly where a transcription
error ends up printed on company letterhead.

- **Name, email and phone carry over.** Nobody re-keys them. The applicant's
  address becomes `personalEmail`, never `workEmail`: they have no work address
  yet, and `workEmail` is classified `internal` while `personalEmail` is
  `sensitive` — getting that backwards publishes a private address into every
  list view.
- **What the job is must be stated.** Employee code, designation, joining date
  and manager are supplied at hire time, because an application records what
  somebody applied *for* and an employment record states what they were hired
  *as*. The domain they picked is not a job title.
- **The server picks the letter.** An intern gets `internship_offer`, a
  full-time hire gets `offer_letter`. Issuing the wrong one is a contract
  mistake, so it is not left to whoever is clicking. The employment type
  defaults from what they applied for and can be overridden — people are hired
  full-time off an internship application.
- **Compensation does not travel, and the endpoint says so out loud.** A request
  carrying `ctcAnnualInr` or `stipendMonthlyInr` is refused with 422 naming
  J08/B10, rather than quietly ignored: somebody who sends a figure believes it
  landed somewhere. Note that `lib/pii.js` does *not* catch these — its
  embedding check skips terms of three characters or fewer, so `ctc` slips
  through `ctcAnnualInr` — which is why hiring reuses J17's `MONEY_FIELDS`
  rather than relying on the generic guard.
- **`careers:hire` is its own permission, `hr_admin` only.** A manager may
  decide somebody is hired — that is a hiring judgement — but creating the
  personnel record starts a real person's employment and onboarding. Different
  responsibility, different blast radius.

Both records point at each other afterwards (`application.hiredEmployeeId`,
`employee.fromApplicationId`), and both sides are audited. Deleting the
application does not delete the employee: the employment record stands on its
own statutory footing.

### Telling people an application arrived (K13)

Two messages, sent **after** the response, through Google Workspace:

- **To the applicant** — we have it, we read every one, expect about two weeks,
  and here is how to ask for it to be deleted. It **echoes nothing back**: not
  their answers, their number or their résumé filename. Email is the least
  controlled place their data could end up, and they already know what they
  wrote.
- **To whoever is hiring** — name, domain, and a link. Contact details and
  answers stay behind the portal's masking and its audited read; mailing the
  record around would quietly undo the thing that design exists for.

**No key file.** Domain-wide delegation normally means a downloaded
service-account JSON sitting in a secret forever. Instead the service account
signs its own assertion through the IAM Credentials API using the identity Cloud
Run already gives it, exchanges that for a `gmail.send` token, and sends. There
is nothing to leak or rotate.

**Sending cannot cost anybody their application.** It runs after the response
and after the record is stored, every send resolves rather than throws, one
recipient failing does not cancel the other, and the fire-and-forget call has a
`.catch()` — without which a throw would be an unhandled rejection and take the
process down, which is precisely the outcome sending-after-the-response exists
to avoid.

```bash
MAIL_TRANSPORT=gmail                  # anything else records and sends nothing
MAIL_SENDER=ronak@dotasaraagrotech.in # the Workspace mailbox it sends as
MAIL_SERVICE_ACCOUNT=<sa>@<project>.iam.gserviceaccount.com
CAREERS_NOTIFY_TO=ronak@dotasaraagrotech.in   # comma-separated
PORTAL_PUBLIC_URL=https://hr.dotasaraagrotech.in
```

Two things have to be true outside this repo: the service account needs
`roles/iam.serviceAccountTokenCreator` **on itself**, and a Workspace admin has
to authorise its client id for the `gmail.send` scope. Miss the second and the
token exchange returns `unauthorized_client` — which the error message says in
words, because nobody should have to decode that.

**A send outcome goes to the logs as well as the audit trail.** The first real
send failed because the Gmail API was not enabled in the project, and finding
that out meant pulling the whole HR store out of its bucket to read one audit
entry — a store holding every employee record and every applicant's contact
details. Diagnosing a mail problem must not require handling personal data, so
each attempt also emits a structured line carrying the application id, what
succeeded and the error, and no address.

**There is no queue, no retry and no bounce handling.** A failed send is audited
and not tried again. That is the recovery story in full: a spell of failures
means applicants were acknowledged on screen and not by mail, and the audit
trail is where that shows. `GET /api/v1/capabilities` reports whether this
deployment can send at all.

### Encrypted document vault (J08)

An employee's page carries **Edit details** (every field HR keeps, saved as one
audited change) and **Documents & identifiers**: PAN, bank account, IFSC and the
last four Aadhaar digits, plus files — masked Aadhaar and PAN copies, signed
offer and appointment letters, bank proof, certificates. PDF, JPEG or PNG, up
to 10 MB, checked by their bytes.

- **Encrypted, with no plaintext fallback.** Each file gets its own AES-256-GCM
  data key, wrapped by the vault key; identifiers are sealed per field. The
  record id is bound in, so a ciphertext moved onto another person will not
  open. Without a key every vault route answers 503 — it never stores plainly.
- **The full Aadhaar number is never stored**, only its last four digits. Upload
  a masked Aadhaar as the copy.
- **hr_admin only.** Opening a file or showing a full number needs a fresh
  authenticator code (step-up) and a reason, and is audited with that reason.
  Deleting destroys the bytes and keeps the record.

```bash
# once: a random key in Secret Manager, mounted into the service as a file
openssl rand -base64 48 | gcloud secrets create hr-vault-key --data-file=-
# then on the Cloud Run service:
#   mount secret hr-vault-key at /secrets/hr-vault-key
#   HR_VAULT_KEY_FILE=/secrets/hr-vault-key
```

**Losing the key loses every document.** Keep a copy of the secret somewhere
outside the project. The encrypted files live in `$HR_DATA_DIR/vault`
(`HR_VAULT_DIR`), beside the store, on the same bucket and backups.

### HR mail from hr@ (J26)

The Documents screen can email an employee from the HR mailbox: a message HR
writes, or the letter being issued, attached as the PDF. It is the same Workspace
mailer as above, sending as a second mailbox, so there is no new credential —
domain-wide delegation already covers every user in the domain. The mailbox has
to exist in Workspace; until it does, every send fails and says so.

```bash
HR_MAIL_SENDER=hr@dotasaraagrotech.in       # the default
HR_MAIL_FROM_NAME="Dotasara Agrotech HR"    # the default
```

`mail:send` is hr_admin only. Mail goes only to the work or personal address on
the employee's record — there is no free-text recipient. The audit entry keeps
the employee, the subject and the outcome, never the body or the address. A
letter is issued whether or not its email goes; the result of both is shown.

### The public intake, and the trade it makes

`/api/v1/careers/public/*` holds the **only unauthenticated routes in this
service**, and the POST is the only route in the company that takes a file from a
stranger. This portal is tier T4. That is a deliberate trade — an application has
to land where the pipeline is — and it is why those routes live in their own file
on their own prefix: **when `B12` puts IAP or an IP allowlist in front of this
service, that prefix is the one thing that stays open, and it must be possible to
see that by looking rather than by auditing every handler.**

`SECURITY_ARCHITECTURE` §3 makes anti-abuse mandatory before a public form is
accepted. Three of the four controls are here and unconditional — a honeypot,
size caps enforced while reading, and rate limits (per address, per email, and a
global ceiling; the ceiling is the one that holds, because `trust proxy` makes
`req.ip` client-controlled and an IP-keyed counter is dodged by rotating a
header). **Turnstile (`B15`) is wired but not configured**: verification runs the
moment `TURNSTILE_SECRET` is set, fails closed if the verifier is unreachable,
and the page renders the widget as soon as the portal reports a site key.
`GET /api/v1/capabilities` says which of those two states a deployment is in
rather than leaving it to be assumed.

```bash
# Environment this feature reads. None is required to boot.
CAREERS_ORIGINS=https://www.dotasaraagrotech.in   # browser origins allowed to POST
TURNSTILE_SECRET=...        # B15 — set it and every submission is verified
TURNSTILE_SITE_KEY=...      # B15 — set it and the page renders the widget
HR_RESUME_DIR=/app/data/resumes                   # defaults beside the store
CAREERS_RESUME_MAX_BYTES=5242880
```

**The website is a different origin on purpose** (standing principle 2), so the
careers page reaches this service through CORS against the allowlist above, and
`shared/data-classification.json` records that the website still persists nothing
itself — the application is personal data and belongs in the T4 service that has
the audit trail and the retention rules.


## What is deliberately not built

Every one of these is blocked on work that does not exist, and each fails loudly
with a `501` naming its blockers rather than 404-ing:

- **`J05` payroll** — needs PF/ESI/PT registration (`A10`), which needs
  incorporation (`A01`), plus maker-checker before money moves (`J15`). Running
  payroll without those registrations is a statutory breach, not a missing feature.
- **`J06`/`J07`/`J12`** — payslips, reimbursements, statutory filings all sit on J05.
  `POST /api/v1/letters/payslip` (and `salary_certificate`, `form16`,
  `full_and_final`) are refused **by name** with a `501` naming `J05`. A document
  stating net pay when no payroll run has ever happened would be a fabrication on
  company letterhead, so it fails loudly rather than not appearing in a menu.
- **`J08` document vault** — needs `B10` (KMS).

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

  Read that as an operational risk, not just a schema one: **every write rewrites
  the whole file**, onto a gcsfuse-mounted bucket, and `fs.writeFileSync` there is
  not atomic. An instance killed mid-write can leave a truncated store. What keeps
  the single-writer assumption honest is `maxScale=1` on the Cloud Run service —
  do not raise it before `D01`, because two instances would silently clobber each
  other's writes.

  What stands behind the store today: GCS **object versioning** plus a lifecycle
  rule keeping the 20 most recent generations and expiring noncurrent ones after
  30 days, and GCS soft delete at 7 days. Both are on the HR bucket and on the
  identity bucket, which holds every staff credential. That is a recovery path,
  not a backup strategy, and **nothing alerts on corruption** —
  `GET /api/v1/audit/verify` would detect a broken chain and nothing runs it on a
  schedule.

### Leave is costed in working days (J20)

The bullet that used to sit above said leave was counted in whole days with no
half-days and no holiday exclusion. That was true before `J20` and is not now —
weekends and public holidays do not come out of an entitlement, half-days are
supported, and restricted holidays are shown but still charged. Left recorded
here because a README that still describes a limitation somebody fixed is how it
gets rebuilt.

## Checking the store is still intact

`ops/verify-store.js` opens the store on disk, parses it, walks the audit chain
and takes a copy. Run on a schedule, it is what turns three existing controls —
the hash chain, GCS object versioning, soft delete — from decoration into
something that would actually catch a bad night.

```bash
node ops/verify-store.js                  # human output
node ops/verify-store.js --json           # one structured line, for Cloud Logging
node ops/verify-store.js --backup <dir>   # and copy the store aside
```

**Why it reads the file rather than calling `/api/v1/audit/verify`.** That
endpoint needs an hr_admin session that has passed MFA, and a scheduler cannot
hold a TOTP secret — the alternative would be an unauthenticated integrity
endpoint on a tier-T4 service, a new public surface to save reading a file we
already have. More to the point, the failure being watched for is a **truncated
store**: writes rewrite the whole file onto a gcsfuse mount and are not atomic,
and a service that cannot parse its own store will not answer a question about
it. The bytes are the subject, so the bytes are what it opens.

### The mark on the letterhead

`shared/pdf/layout.js` has drawn `org.logo` since I30. Nothing in this service
ever set it, so every letter it has issued went out on a text-only letterhead.
`lib/brandMark.js` is the missing half: `PUT /api/v1/organisation/logo` with
`{ image: "<base64 PNG or JPEG>" }`, up to **160 kB**.

**The bytes do not go in the store.** The sales portal keeps its `docTheme`
images in a settings row, which is right on Postgres and wrong here for a reason
this service already wrote down once: `data/hr-store.json` is rewritten in full
on every write, so a base64 logo in a setting would be re-serialised on every
leave approval, every letter and every audit entry. The store is a few
kilobytes; a logo is a few hundred. `lib/resumes.js` made exactly this call about
exactly this store, so the mark follows it — bytes beside the store under
`$HR_DATA_DIR/brand`, metadata and a SHA-256 in the setting, decode cached by
content hash.

**It is its own setting key, not a field on `organisation`.** `PUT
/api/v1/organisation` rebuilds that record from the request body field by field,
so a `logo` living on it would be silently dropped the first time somebody fixed
a typo in the address — a trap that would present as "the logo disappeared by
itself".

160 kB is not a round number by accident: `server.js` caps a JSON body at 256 kB
and base64 inflates by 4/3, so a larger raw cap could never be reached — the
upload would 413 in express before any check ran and the uploader would be told
"request entity too large" instead of the real limit.

⚠ `HR_BRAND_DIR` needs the same mounted volume as the store and résumés. A logo
on an ephemeral disk vanishes on redeploy and every letter quietly loses its
letterhead.

### The catch-all: `notice`

Seventeen kinds each state a specific thing, and between them they did not cover
"put this on letterhead" — a transfer, a shift change, a show-cause, a reminder.
That gap was filled by typing into a word processor, which produces a document
with no reference number, no register entry and no way to answer *did we issue
this?*

`notice` takes a subject and a body written by HR on the day, prints them on the
same letterhead as everything else, and numbers them `DA/NTC/2026-27/0001`.

**Its text is never stored, and the reason is sharper than the salary one.** A
money field is a known field with a known shape; a notice body is a textarea.
Nothing validates what goes into one, so it can contain an Aadhaar number, a
bank account, a CTC or a medical detail — and `lib/pii.js` cannot help, because
it guards field *definitions* and employee records, not the words inside a
letter. Persisting the body would be a route straight around the boundary the
rest of this service maintains. So `FREE_TEXT_FIELDS` in `routes/letters.js`
strips `subject` and `body` alongside the money fields, and the register keeps
the reference, the SHA-256 of the issued bytes, the issuer and the date.

The consequence is deliberate: **a notice cannot be reproduced from the
register.** Reissue it by supplying the text again; verify a copy somebody is
holding by its hash, which is what `GET /api/v1/letters/verify/:sha256` is for.

`withoutMoney()` became `withoutUnstored()` when it stopped being only about
money. `MONEY_FIELDS` is still exported under its own name because
`routes/careers.js` uses it for money *semantics* — refusing compensation on a
hire request — which is a different question from what the register may hold.

**Questions can carry bounds, and a number field without them is a bug waiting.**
`min`/`max` on a field definition mean numbers on a number field and ISO dates
on a date field, where the literal `"today"` resolves when the form is
*answered* so a window set once does not go stale overnight. This exists because
"Years of experience" accepted `-1` in production — and `-999`, and `1e9`, and a
start date in 1901. One missing concept, not four bugs. The page renders them as
native `min`/`max` so the spinner never offers a negative, and the server
enforces them again because the page is a convenience. A date field with no
declared window still refuses a year more than a century away, since that is a
typo rather than an answer.

**Problems page, warnings do not.** A broken chain, a store that will not parse,
zero bytes or a missing collection exit non-zero. An application that outlived
its résumé, or a register entry with no SHA-256, are reported and exit zero.
Collapsing the two would mean either paging on housekeeping or burying
corruption in it, and the second is how a check stops being read.

**It will not back up a store it could not verify.** Copying corruption would
push the last good copy further down the retention window — the one thing you
need when this fires. An unchanged store is not copied twice either, so a daily
run does not churn object versions for identical bytes.

What it does NOT do: repair anything, or prove the chain was never rewritten.
Anyone who can write the store can recompute every hash in it — the standing
`B09` caveat, which running the check more often does not soften. What it
catches is corruption, truncation, and an edit that did not bother to recompute.

## Layout

```
ops/    verify-store.js                    ← B09 scheduled integrity check + backup
lib/    notify.js                          ← K13 what the portal says when it mails
lib/    db.js  pii.js  rbac.js  audit.js  auth.js  totp.js  ratelimit.js
        letters.js                         ← J17 document templates
routes/ auth.js  employees.js  leave.js  attendance.js  assets.js  lifecycle.js
        letters.js                         ← J17 issue / register / verify / revoke
        careers.js                         ← J09 staff side, behind auth + RBAC
        careersPublic.js                   ← J09 the ONLY unauthenticated routes
lib/    careers.js  resumes.js             ← J09 form definition, and file handling
public/ index.html  app.js  style.css      ← no framework, no build, CSP-safe
        careers.js                         ← J09 screen, fetched on demand
test/   run.js                             ← 208 checks, security-first
```

The PDF engine itself lives in `shared/pdf/` (multi-page writer + a document
layout toolkit) and is shared with the sales portal, so a letter and a warranty
certificate come out of the same press.
