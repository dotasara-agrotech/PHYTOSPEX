// Dotasara Agrotech — HR portal (Track J).
//
// Tier T4: the highest-sensitivity service in the company. Runs as its own
// origin with its own store and its own session namespace — it shares no
// hostname, cookie or database with the grower portal, the sales portal or the
// public website (standing principle 2).
//
// WHAT IS DELIBERATELY NOT HERE — payroll (J05) and the Aadhaar/PAN/bank
// document vault (J08). Both are blocked, and both fail loudly rather than
// silently: see the 501 handlers and GET /api/v1/capabilities.
const express = require("express");
const path = require("path");
const crypto = require("crypto");

const db = require("./lib/db");
const auditLog = require("./lib/audit");
const rbac = require("./lib/rbac");
const totp = require("./lib/totp");
const { hashPassword } = require("./lib/auth");
const { loadBootstrapPassword } = require("../shared/identity/password");
const { staticMiddleware: staticAssets } = require("../shared/http/static");

const authRoutes = require("./routes/auth");
const employeeRoutes = require("./routes/employees");
const leaveRoutes = require("./routes/leave");
const attendanceRoutes = require("./routes/attendance");
const assetRoutes = require("./routes/assets");
const lifecycleRoutes = require("./routes/lifecycle");
const accountRoutes = require("./routes/accounts");
const letterRoutes = require("./routes/letters");
const letterCopyRoutes = require("./routes/letterCopy");
const letterBatchRoutes = require("./routes/lettersBatch");
const mailRoutes = require("./routes/mail");
// J25 — signed company notices, recorded with the file and a checked signature.
const noticeRoutes = require("./routes/notices");
// J09 — two files on purpose. careersPublic.js holds the ONLY unauthenticated
// routes in this service; keeping them apart is what makes that checkable.
const careerRoutes = require("./routes/careers");
const careerPublicRoutes = require("./routes/careersPublic");
const { seedSuperadmin } = require("../shared/identity/bootstrap");

const app = express();
const PORT = Number(process.env.PORT || 4200);
const audit = auditLog.attach(db);

app.set("trust proxy", true);
app.disable("x-powered-by");
app.use(express.json({ limit: "256kb" }));

// --- security headers (B13) ---
app.use((req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "geolocation=(), camera=(), microphone=()",
    "Content-Security-Policy":
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; " +
      "script-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  });
  // Personal data must never sit in a shared or browser cache.
  if (req.path.startsWith("/api/")) res.set("Cache-Control", "no-store, private");
  next();
});

// ---------------------------------------------------------------------------
// Blocked surfaces. These exist as routes on purpose: a 501 that names the
// blocking phase is far more useful than a 404, and it stops anyone assuming
// the capability is merely missing from the UI.
// ---------------------------------------------------------------------------
const blocked = (name, phases, why) => (req, res) =>
  res.status(501).json({ error: "not_implemented", capability: name, blockedBy: phases, message: why });

app.all(
  "/api/v1/payroll*",
  blocked("payroll", ["J05", "A10", "A01", "J15"],
    "Payroll is not implemented. It requires PF/ESI/PT registration (A10), which requires " +
    "incorporation (A01), plus maker-checker controls before money moves (J15). Running payroll " +
    "without those registrations would be a statutory breach, not just a missing feature."),
);

// NOTE: this blocks the INBOUND vault — the place an employee's Aadhaar, PAN or
// bank proof would be stored. It is not the same capability as J17 (letters and
// certificates the company ISSUES), which lives at /api/v1/letters and stores no
// identity document at all. Keeping the two on separate paths is what lets one
// ship while the other stays refused.
app.all(
  "/api/v1/documents*",
  blocked("document_vault", ["J08", "B10", "D08"],
    "The document vault is not implemented. Storing Aadhaar, PAN or bank details requires " +
    "field-level encryption (J08) backed by managed keys (B10). This service will not hold " +
    "those identifiers in a plaintext store. If you are looking for offer letters and " +
    "certificates the company issues, those are at /api/v1/letters."),
);

/** What this portal can and cannot do, and why. Honest capability reporting. */
app.get("/api/v1/capabilities", (req, res) => {
  res.json({
    service: "hr-portal",
    tier: "T4",
    built: {
      J01: "Employee master & org chart",
      J02: "Onboarding/offboarding workflows (with immediate HR access revocation)",
      J03: "Attendance & check-in",
      J04: "Leave management",
      J20: "Holiday calendar, configurable working week, and leave costed in WORKING days — " +
        "weekends and public holidays no longer come out of an entitlement, half-days are " +
        "supported, and restricted holidays are shown but still charged. Team availability is " +
        "built from the same visibility rule as the leave list.",
      J24: "Onboarding and offboarding checklists with owners, due dates, progress and a nudge " +
        "list. Items open with dates counted from the joining date or the last working day — a " +
        "signed offer is due BEFORE somebody arrives — and an owner is an employee on file rather " +
        "than a typed name, so the work can be listed against the person who holds it.",
      J11: "Asset assignment (incl. demo device serials)",
      J17: "Letters & certificates — offer, appointment, internship offer & completion, PPO, " +
        "confirmation, experience, relieving, employment verification, NOC, warning. Issued as " +
        "numbered PDFs, recorded in a register that keeps a SHA-256 rather than the letter, " +
        "because an offer letter states a salary and salary is not storable until J08.",
      J22: "One letter to many people, one register entry each. Only kinds whose wording is the same " +
        "for everybody may be batched. The whole batch is rendered as a dry run before a single document " +
        "number is allocated, so a letter that cannot be produced leaves no gap in the register, and the " +
        "archive carries the exact bytes each entry hashes rather than one merged PDF matching nobody.",
      J23: "Letter wording editable from the portal, versioned and audited. Covering prose is a slot; " +
        "any clause that creates or disclaims an obligation stayed in code and has no slot to edit. " +
        "Every issued document records the copy version it was rendered from, so a letter produced " +
        "years later can be explained by the exact wording that was live when it went out.",
      J25: "Company notices register — a notice signed outside the portal with a DSC is recorded " +
        "with its file, and the signature is CHECKED rather than typed in: the digest, the " +
        "signature against the embedded certificate, and that nothing was appended after the " +
        "last signature. The certificate chain and revocation are not checked. Withdrawn, never deleted.",
      J09: "Recruitment — a careers form whose QUESTIONS ARE DATA (HR adds, removes and reorders " +
        "fields and their options from the portal, versioned and audited), a public intake that " +
        "accepts a résumé, and an applicant pipeline with notes, filters, sorting, CSV export and " +
        "erasure. The form builder is itself a PII boundary — a question that would collect " +
        "Aadhaar, PAN, bank or salary data is refused when it is DEFINED, so the builder cannot " +
        "be used to route around the D08 refusal below. Applicant contact details are masked in " +
        "the list for everybody and unmasked only when a single record is opened, which is audited.",
      K11: "The public careers page renders from the form above, so what the website asks and what " +
        "HR configured cannot drift apart.",
      "K13 (subset)": "Transactional email. An applicant is told their application arrived and how long a " +
        "reply takes; whoever is hiring is told one came in. Sent through Google Workspace with a delegated " +
        "service account and no key file. Both are sent AFTER the response and can fail without costing " +
        "anybody their application — a failed send is audited, which is the whole recovery story today.",
      "B07 (subset)": "Server-enforced RBAC permission matrix",
      "B09 (subset)": "Hash-chained append-only audit log",
      "D08 (subset)": "PII classification + boundary rejection of restricted fields",
      "B02": "Mandatory TOTP MFA — no session reaches data with one factor",
    },
    blocked: {
      J05: { name: "Payroll engine", needs: ["A01", "A10", "J15"] },
      J06: { name: "Payslips, salary certificates & Form 16", needs: ["J05"], note: "Refused by name at POST /api/v1/letters/payslip — a figure no payroll run produced will not be printed on letterhead." },
      J07: { name: "Reimbursements", needs: ["J05"] },
      J08: { name: "Encrypted document vault", needs: ["B10", "D08"] },
      J12: { name: "Statutory filings", needs: ["J05"] },
      J15: { name: "Payroll 4-eyes controls", needs: ["B06", "J05"] },
    },
    // J09 — the one public surface, reported rather than assumed. An operator
    // should be able to ask the running service whether the anti-abuse controls
    // SECURITY_ARCHITECTURE §3 requires are actually switched on here.
    publicIntake: {
      path: "/api/v1/careers/public/*",
      note: "The only unauthenticated routes in this service. Everything else requires a session that has passed MFA.",
      allowedOrigins: careerPublicRoutes.ORIGINS,
      limits: careerPublicRoutes.LIMITS,
      controls: {
        honeypot: true,
        sizeCapEnforcedWhileReading: true,
        fileTypeCheckedByBytes: true,
        rateLimited: true,
        email: careerPublicRoutes.mailer.describe(),
        hrEmail: mailRoutes.mailer.describe(),
        turnstile: careerPublicRoutes.turnstileConfigured()
          ? "configured — every submission is verified"
          : "NOT CONFIGURED (B15). Verification is wired and runs the moment TURNSTILE_SECRET is set; until then the honeypot and the rate limits are the only bot controls.",
      },
    },
    caveats: [
      "Email (K13) has no queue, no retry and no bounce handling. A send that fails is audited and not tried again, which is the recovery story in full — so a spell of failed sends means applicants were acknowledged on screen and not by mail, and the audit trail is where that shows.",
      "The careers intake (J09) is a public write path on a T4 service. That is a deliberate trade — the applications have to land somewhere and this is where the pipeline lives — and it is why the public routes are confined to one prefix and one file. When B12 puts IAP or an IP allowlist in front of this service, /api/v1/careers/public/* is the prefix that must stay open, and nothing else.",
      "A résumé is a file from a stranger held on the container filesystem. Cloud Run disk is ephemeral, so until D01 an application can outlive its own attachment — the download route reports that as a 410 rather than pretending the application never had one.",
      "Letters (J17) can PRINT a salary but the portal never STORES one, so a letter that carries compensation cannot be regenerated from the register — reissue it with the figure supplied again. That is J08's constraint, not an oversight.",
      "Audit chain is tamper-EVIDENT, not tamper-proof: anyone who can write the store can rewrite the chain. B09 proper needs an append-only sink outside this trust boundary.",
      "Auth is local to this service. B04 (central identity) will replace it; until then a leaver must be revoked here AND in every other system — see the offboarding checklist.",
      "No IAP / IP allowlist in front of this service yet (B12).",
    ],
  });
});

// --- routes ---
authRoutes.register(app, audit);
const requireAuth = authRoutes.requireAuth;

employeeRoutes.register(app, audit, requireAuth);
leaveRoutes.register(app, audit, requireAuth);
attendanceRoutes.register(app, audit, requireAuth);
assetRoutes.register(app, audit, requireAuth);
lifecycleRoutes.register(app, audit, requireAuth);
// J17 — letters & certificates. Note the path: /api/v1/letters, kept clear of
// the blocked /api/v1/documents* vault above.
// J22 — registered BEFORE letterRoutes on purpose. That file owns
// POST /api/v1/letters/:kind, which happily matches /api/v1/letters/batch and
// answers "No such document: batch". Specific path first.
letterBatchRoutes.register(app, audit, requireAuth);
letterRoutes.register(app, audit, requireAuth);
mailRoutes.register(app, audit, requireAuth);
// J23 — the letter copy editor.
letterCopyRoutes.register(app, audit, requireAuth);
// J25 — the notices register. Its own path, clear of both /letters and the
// blocked /documents* vault: a signed notice is neither.
noticeRoutes.register(app, audit, requireAuth);
// J09 — recruitment. The PUBLIC intake is registered first so its two fixed
// paths are matched before anything under /api/v1/careers/ that takes a
// parameter, and so the one unauthenticated surface in this service is the
// first thing anybody reading this list sees.
careerPublicRoutes.register(app, audit);
careerRoutes.register(app, audit, requireAuth);
// B07 — account administration. Superadmin/admin only; the routes re-check.
accountRoutes.register(app, audit, requireAuth, db);

// --- audit trail (B09) ---
app.get("/api/v1/audit", requireAuth, rbac.require("audit:read"), (req, res) => {
  const limit = Math.min(500, Math.max(1, Number(req.query.limit || 100)));
  const all = db.allAudit();
  const rows = all.slice(-limit).reverse();
  audit.record(req, { action: "audit.viewed", detail: `${rows.length} entries` });
  res.json({ entries: rows, total: all.length });
});

/** Verify the hash chain. Reports the first index where it breaks. */
app.get("/api/v1/audit/verify", requireAuth, rbac.require("audit:read"), (req, res) => {
  res.json(audit.verify());
});

app.get("/api/v1/health", (req, res) =>
  res.json({
    ok: true,
    service: "hr-portal",
    employees: db.allEmployees().length,
    auditEntries: db.allAudit().length,
    totpKeyConfigured: totp.hasKey(),
  }),
);

// R01 — the shared design tokens and component kit. Served from shared/ui so
// the three portals cannot drift apart again. The path works unchanged in the
// container: the image is /app plus /shared, so __dirname/../shared resolves
// there exactly as it does in the repo.
//
// R12 — delivery moved off express.static, which never compressed any of it.
// This portal was shipping 112,370 uncompressed bytes to open a login form.
// The `no-store, private` above still applies to every /api/ response; it is the
// stylesheets and scripts, identical for every user and fetched before login,
// that had no business being uncacheable.
app.use(staticAssets([
  { prefix: "/shared/", dir: path.join(__dirname, "..", "shared", "ui") },
  { prefix: "/", dir: path.join(__dirname, "public") },
]));

// ---------------------------------------------------------------------------
// First-run seed. Creates ONE admin account. The password comes from the
// environment or is generated and printed once — never a hard-coded default,
// which is the exact failure B01 exists to kill.
// ---------------------------------------------------------------------------
// B04/B07 — ONE superadmin for the whole platform, not one admin per portal.
// Whichever service boots first on an empty store creates it and grants all
// three portals; the other two find it and do nothing. Kept named `seedAdmin`
// because server.js exports it and the test suite calls it.
function seedAdmin() {
  const result = seedSuperadmin({
    store: db.identityStore,
    service: "HR",
    // Honoured so an existing deployment's configuration keeps working.
    legacy: {
      emailEnv: "HR_ADMIN_EMAIL",
      hashEnv: "HR_ADMIN_PASSWORD_HASH",
      fileEnv: "HR_ADMIN_PASSWORD_FILE",
      plainEnv: "HR_ADMIN_PASSWORD",
    },
  });
  if (result.seeded && !totp.hasKey())
    console.log("  ⚠ IDENTITY_MFA_KEY is not set: TOTP secrets will be stored UNENCRYPTED. Set it before real use.\n");
  return result;
}

if (require.main === module) {
  seedAdmin();
  app.listen(PORT, () => {
    console.log(`HR portal on http://localhost:${PORT}  (store: ${db.storePath()})`);
    if (!totp.hasKey()) console.log("⚠ IDENTITY_MFA_KEY unset — TOTP secrets unencrypted at rest.");
  });
}

module.exports = { app, seedAdmin, audit };
