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

const authRoutes = require("./routes/auth");
const employeeRoutes = require("./routes/employees");
const leaveRoutes = require("./routes/leave");
const attendanceRoutes = require("./routes/attendance");
const assetRoutes = require("./routes/assets");
const lifecycleRoutes = require("./routes/lifecycle");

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

app.all(
  "/api/v1/documents*",
  blocked("document_vault", ["J08", "B10", "D08"],
    "The document vault is not implemented. Storing Aadhaar, PAN or bank details requires " +
    "field-level encryption (J08) backed by managed keys (B10). This service will not hold " +
    "those identifiers in a plaintext store."),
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
      J11: "Asset assignment (incl. demo device serials)",
      "B07 (subset)": "Server-enforced RBAC permission matrix",
      "B09 (subset)": "Hash-chained append-only audit log",
      "D08 (subset)": "PII classification + boundary rejection of restricted fields",
      "B02": "Mandatory TOTP MFA — no session reaches data with one factor",
    },
    blocked: {
      J05: { name: "Payroll engine", needs: ["A01", "A10", "J15"] },
      J06: { name: "Payslips & Form 16", needs: ["J05"] },
      J07: { name: "Reimbursements", needs: ["J05"] },
      J08: { name: "Encrypted document vault", needs: ["B10", "D08"] },
      J09: { name: "Recruitment / ATS", needs: ["K11"] },
      J12: { name: "Statutory filings", needs: ["J05"] },
      J15: { name: "Payroll 4-eyes controls", needs: ["B06", "J05"] },
    },
    caveats: [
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

app.use(express.static(path.join(__dirname, "public"), { maxAge: 0 }));

// ---------------------------------------------------------------------------
// First-run seed. Creates ONE admin account. The password comes from the
// environment or is generated and printed once — never a hard-coded default,
// which is the exact failure B01 exists to kill.
// ---------------------------------------------------------------------------
function seedAdmin() {
  if (db.allAccounts().length) return;
  const email = process.env.HR_ADMIN_EMAIL || "hr-admin@dotasaraagrotech.in";
  // B01 — prefers a pre-hashed secret, then a mounted secret file, and only
  // then the legacy plaintext env var (which warns). See shared/identity.
  const boot = loadBootstrapPassword({
    hashEnv: "HR_ADMIN_PASSWORD_HASH",
    fileEnv: "HR_ADMIN_PASSWORD_FILE",
    plainEnv: "HR_ADMIN_PASSWORD",
  });

  db.addAccount({
    id: db.uid(),
    email,
    name: "HR Administrator",
    role: "hr_admin",
    employeeId: null,
    passwordHash: boot.hash,
    totpEnabled: false,
    totpSecret: null,
    recoveryCodes: [],
    // Enforced in routes/auth.js: this credential reaches nothing until it is
    // replaced. It used to be set here and checked nowhere.
    mustChangePassword: true,
    createdAt: db.nowIso(),
    disabledAt: null,
  });

  console.log("\n──────────────── HR PORTAL FIRST RUN ────────────────");
  console.log(`  admin: ${email}`);
  console.log(`  credential source: ${boot.source}`);
  if (boot.generated) {
    console.log(`  password (shown once): ${boot.plain}`);
    console.log("  Set HR_ADMIN_PASSWORD_HASH to choose your own.");
  }
  if (boot.warn) console.log(`  ⚠ ${boot.warn}`);
  console.log("  It must be changed at first sign-in before the portal is usable.");
  console.log("  You must enrol TOTP on first sign-in — MFA is mandatory.");
  if (!totp.hasKey())
    console.log("  ⚠ IDENTITY_MFA_KEY is not set: TOTP secrets will be stored UNENCRYPTED. Set it before real use.");
  console.log("─────────────────────────────────────────────────────\n");
}

if (require.main === module) {
  seedAdmin();
  app.listen(PORT, () => {
    console.log(`HR portal on http://localhost:${PORT}  (store: ${db.storePath()})`);
    if (!totp.hasKey()) console.log("⚠ IDENTITY_MFA_KEY unset — TOTP secrets unencrypted at rest.");
  });
}

module.exports = { app, seedAdmin, audit };
