// Dotasara Agrotech — sales & commerce portal (Track I).
//
// Tier T4 (money + customer PII). Own origin, own database, own session
// namespace: it shares nothing with the grower portal, the HR portal or the
// public website (standing principle 2).
//
// Zero dependencies: node:http + node:sqlite. `npm install` installs nothing.
const http = require("node:http");
const path = require("node:path");
const crypto = require("node:crypto");

const { createRouter, createServerHandler, json, fail } = require("./lib/http");
const dbmod = require("./lib/db");
const { seedSuperadmin } = require("../shared/identity/bootstrap");
const { get, run, getSetting, setSetting, DB_LABEL } = dbmod;
const auth = require("./lib/auth");
const { loadBootstrapPassword } = require("../shared/identity/password");
const totp = require("./lib/totp");
const rbac = require("./lib/rbac");
const audit = require("./lib/audit");
const money = require("./lib/money");
const { peek } = require("./lib/numbering");
const { createStaticHandler } = require("../shared/http/static");

const router = createRouter();

require("./routes/staff").register(router);
require("./routes/catalog").register(router);
require("./routes/customers").register(router);
require("./routes/serials").register(router);
require("./routes/invoices").register(router);
require("./routes/invoicePdf").register(router);
require("./routes/payments").register(router);
require("./routes/dispatch").register(router);
// I23 — challan, packing list, warranty certificate, receipt, statement.
// Registered AFTER dispatch so /api/v1/warranty/:serial keeps its own handler
// and only the /pdf variant lands here.
require("./routes/documents").register(router);
// I30 — logo, signature, footer notes and the stamped specimen preview.
require("./routes/docTheme").register(router);

// --- company settings (the seller identity on every invoice) ---
router.get("/api/v1/company", auth.requireAuth, async (req, res) =>
  json(res, 200, { company: await getSetting("company", null) }));

router.put("/api/v1/company", auth.requireAuth, rbac.require("staff:manage"), async (req, res) => {
  const b = req.body || {};
  const gstin = String(b.gstin || "").trim().toUpperCase();
  if (gstin && !money.isValidGstin(gstin))
    return fail(res, 400, "invalid_gstin", "That GSTIN is not a valid format.");
  const stateCode = gstin ? money.stateCodeFromGstin(gstin) : String(b.stateCode || "").trim();
  if (!stateCode)
    return fail(res, 400, "invalid", "A GSTIN (or an explicit stateCode) is required — it decides CGST/SGST vs IGST on every invoice.");

  const company = {
    legalName: String(b.legalName || "").trim(),
    gstin: gstin || null,
    stateCode,
    pan: String(b.pan || "").trim().toUpperCase() || null,
    address: String(b.address || "").trim(),
    email: String(b.email || "").trim(),
    phone: String(b.phone || "").trim(),
    bank: b.bank || null,
  };
  if (!company.legalName) return fail(res, 400, "invalid", "legalName is required.");
  await setSetting("company", company);
  await audit.record(req, { action: "company.updated", subjectType: "setting", subjectId: "company", meta: { gstin, stateCode } });
  json(res, 200, { company });
});

// --- capabilities: honest built-vs-blocked reporting ---
router.get("/api/v1/capabilities", (req, res) =>
  json(res, 200, {
    service: "sales-portal",
    tier: "T4",
    built: {
      I01: "DB + GST money engine (integer paise, CGST/SGST vs IGST)",
      I02: "Auth, RBAC & audit trail",
      B01: "No permanent bootstrap password — an issued password reaches nothing until it is changed",
      B02: "Mandatory TOTP second factor (shared/identity), recovery codes",
      B03: "Recovery codes and an audited admin MFA reset",
      B06: "Step-up re-auth on invoice void, staff creation and MFA reset",
      B08: "Idle + absolute session timeouts, device list, revoke-others; tokens hashed at rest",
      I03: "Product catalog — any device, as data",
      I04: "Customer master + GSTIN validation",
      I05: "Serial inventory & lifecycle state machine",
      I06: "Bulk serial import (all-or-nothing)",
      I08: "GST tax invoice with gapless per-FY numbering",
      I09: "Invoice PDF",
      "I23": "Commercial document set — delivery challan, packing/parts list, warranty certificate " +
        "(per invoice or per unit), numbered payment receipt, statement of account with aging. " +
        "All are reads: no number is allocated and no status moves when one is printed.",
      I30: "Document theming — logo on the letterhead, signature above the rule, per-document footer " +
        "notes, and the bank details from the company record printed on the invoice and statement. " +
        "Previewed as a stamped specimen rendered by the same code that issues real invoices.",
      I11: "Payments, receivables aging, numbered receipts",
      I12: "Dispatch, delivery, warranty lookup",
      I14: "GST summary (partial — hand to the CA, not a filed return)",
    },
    blocked: {
      I07: { name: "Quotes → sales orders", note: "Invoices can be raised directly today, so there is no quotation to print a proforma from." },
      I10: { name: "Credit notes", needs: ["I08"], note: "Void is available for unpaid invoices only — and there is therefore no credit-note PDF." },
      I15: { name: "Payment gateway", needs: ["I08", "K06"] },
      I16: { name: "E-invoice IRN/QR", note: "Required above the turnover threshold." },
      I17: { name: "E-way bill", note: "Dispatch REFUSES silent >Rs.50,000 inter-state moves." },
      I18: { name: "Dealer network" }, I19: { name: "AMC billing" },
      I21: { name: "Purchase orders" }, I22: { name: "Sales CRM" },
    },
    caveats: [
      totp.hasKey()
        ? "TOTP secrets are encrypted at rest."
        : "IDENTITY_MFA_KEY is NOT set — TOTP secrets are stored unencrypted. Set it before real use.",
      "Single sign-on (B04) does not exist yet: this portal keeps its own accounts and its own session namespace, so signing out here does not sign you out of the HR or grower portals.",
      "GST registration (A02) must be real before issuing to customers — the portal will not invoice without a configured GSTIN.",
      "Credit notes (I10) are not built, so a paid invoice cannot yet be corrected in-system.",
    ],
  }));

// Security phase 4: health is public, so it says only that the service is up
// and the database answers. It used to name the database host and show how
// many invoices had been issued this year; both moved behind sign-in below.
router.get("/api/v1/health", async (req, res) => {
  await getSetting("company", null); // throws (and so 500s) if the database is unreachable
  json(res, 200, { ok: true, service: "sales-portal", db: "reachable" });
});

/** What the Overview screen shows. Signed in only. */
router.get("/api/v1/overview", auth.requireAuth, async (req, res) =>
  json(res, 200, {
    companyConfigured: !!await getSetting("company", null),
    nextInvoice: await peek("invoice"),
  }));

// --- static UI ---
const PUBLIC = path.join(__dirname, "public");
// R01 — the shared design tokens and component kit. The path works unchanged in
// the container: the image is /app plus /shared, so __dirname/../shared/ui
// resolves there exactly as it does in the repo.
const SHARED_UI = path.join(__dirname, "..", "shared", "ui");
// R12 — this handler used to read the file and write it out with
// `cache-control: no-store` and no compression. Both were wrong, and the second
// one was expensive: `no-store` means "do not keep this", so every navigation in
// the warehouse re-downloaded all 99,341 bytes of the UI over the poor signal
// that I32 exists to work around. The API responses that carry customer data
// still say `no-store, private` — see lib/http.js — because there it is correct.
// The stylesheets and scripts are byte-identical for every user and are fetched
// before anyone logs in.
//
// Still zero npm dependencies: the shared module uses node:zlib and nothing else,
// so D01 narrows to `pg` exactly as it did before.
const staticHandler = createStaticHandler([
  { prefix: "/shared/", dir: SHARED_UI },
  { prefix: "/", dir: PUBLIC },
]);

const handler = createServerHandler(router, {
  staticHandler,
  onError: (e, req) => console.error(`[error] ${req.method} ${req.path}:`, e.message),
});

// --- first-run seed: one owner account, password from env or generated once ---
// B04/B07 — ONE superadmin for the whole platform. Whichever service boots
// first on an empty identity store creates it and grants all three portals;
// the other two find it already there and leave it alone.
function seedOwner() {
  return seedSuperadmin({
    store: dbmod.staff.store,
    service: "sales",
    legacy: {
      emailEnv: "SALES_OWNER_EMAIL",
      hashEnv: "SALES_OWNER_PASSWORD_HASH",
      fileEnv: "SALES_OWNER_PASSWORD_FILE",
      plainEnv: "SALES_OWNER_PASSWORD",
    },
  });
}

const PORT = Number(process.env.PORT || 4300);
if (require.main === module) {
  seedOwner();
  http.createServer(handler).listen(PORT, async () => {
    console.log(`Sales portal on http://localhost:${PORT}  (db: ${DB_LABEL})`);
    if (!await getSetting("company", null))
      console.log("⚠ Company GSTIN not configured — invoicing is blocked until PUT /api/v1/company.");
    // Loud, because the failure is silent otherwise: everything works, and the
    // second factors sit in the database in plain text.
    if (!totp.hasKey())
      console.log("⚠ IDENTITY_MFA_KEY unset — TOTP secrets stored UNENCRYPTED. Set it before real use.");
  });
}

module.exports = { handler, router, seedOwner };
