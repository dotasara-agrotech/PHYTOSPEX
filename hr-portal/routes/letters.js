// J17 — letter and certificate generation.
//
// MOUNTED AT /api/v1/letters, NOT /api/v1/documents. That is not a style
// choice: server.js blocks /api/v1/documents* with a 501 because the ENCRYPTED
// DOCUMENT VAULT (J08) — the thing that would hold Aadhaar, PAN and bank proofs
// — does not exist. Generating a letter is a different capability from storing
// somebody's identity documents, and the block on the second must stay loud.
//
// THREE RULES THIS FILE ENFORCES
//
// 1. COMPENSATION IS NEVER STORED. A salary figure may arrive in the request
//    body, be printed on the page, and go no further. It is stripped before the
//    issuance register is written and before the audit entry is built. See the
//    header of lib/letters.js for why rendering is not storing.
//
// 2. AN ISSUED LETTER IS RECORDED, AND WHAT IS RECORDED IS A HASH. The register
//    keeps who, what, when, under which number, and the SHA-256 of the exact
//    bytes issued. That answers "did we issue this?" for a letter somebody
//    produces years later, without the portal keeping the letter.
//
// 3. DRAFTS ARE VISIBLY DRAFTS. A preview burns no number, writes no register
//    entry, and comes out stamped SPECIMEN across the page. There is no way to
//    obtain an unstamped letter without it being recorded.
const crypto = require("crypto");

const db = require("../lib/db");
const rbac = require("../lib/rbac");
const letters = require("../lib/letters");
const letterCopy = require("../lib/letterCopy");
const brandMark = require("../lib/brandMark");
const mail = require("./mail");
const notify = require("../lib/notify");
const { longDate } = require("../../shared/pdf/layout");
const { KINDS, BLOCKED_KINDS, financialYear } = letters;

const clean = (s) => String(s ?? "").trim();
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Which template parameters hold a date. Listed explicitly, not matched by
 * name: a pattern like /To$/i also catches `reportingTo`, and validating
 * "Head of Engineering" as a date rejects a perfectly good offer letter. Found
 * exactly that way.
 */
const DATE_FIELDS = new Set([
  "joiningDate", "startDate", "endDate", "confirmationDate", "resignationDate",
  "incidentDate", "responseDueDate", "offerValidTill", "validTill",
  "travelFrom", "travelTo", "internshipFrom", "internshipTo",
  "effectiveDate", "responseBy", "acceptBy",
]);

/** Yes/no parameters, so the UI offers a choice rather than a text box. */
const BOOL_FIELDS = new Set(["includeCompensation", "noticeWaived", "acknowledge"]);

/**
 * Human labels for the parameters whose camelCase does not survive being
 * un-camel-cased ("ctcAnnualInr" → "Ctc annual ( rs.)"). Anything absent falls
 * back to the generic transform in the UI.
 */
const FIELD_LABELS = {
  subject: "Subject",
  body: "Body — not stored, printed only",
  responseBy: "Response required by",
  acknowledge: "Ask the recipient to sign",
  ctcAnnualInr: "Annual CTC (Rs.)",
  stipendMonthlyInr: "Monthly stipend (Rs.)",
  noticeDays: "Notice period after confirmation (days)",
  probationNoticeDays: "Notice period during probation (days)",
  probationMonths: "Probation (months)",
  workingHours: "Working hours",
  offerValidTill: "Offer valid till",
  acceptBy: "Accept by (for the email)",
  reportingTime: "Reporting time on day one (for the email)",
  addressedTo: "Addressed to (name and address)",
  includeCompensation: "State the salary on this letter?",
  noticeWaived: "Was notice waived?",
  priorWarnings: "Prior warnings on file",
  conductRemark: "Remark on conduct",
  lastDesignation: "Designation at leaving",
  clearanceNote: "Clearance note",
  expectedCorrection: "What must change",
  responseDueDate: "Response due by",
  projectTitle: "Project worked on",
  mentorName: "Mentor",
  internshipFrom: "Internship from",
  internshipTo: "Internship to",
  travelFrom: "Travel from",
  travelTo: "Travel to",
  mode: "Mode (on-site / remote / hybrid)",
};

/**
 * Fields that carry money. Listed explicitly rather than inferred, so adding a
 * new one to a template is a conscious act that lands here too.
 */
const MONEY_FIELDS = new Set(["ctcAnnualInr", "stipendMonthlyInr", "monthlyInr", "annualInr"]);

/**
 * Free text HR writes on the day, which is never stored either — and for a
 * sharper reason than money.
 *
 * A money field is a known field with a known shape. These are a textarea.
 * Nothing validates what goes in one, so a notice body can contain an Aadhaar
 * number, a bank account, a CTC or somebody's medical detail, and lib/pii.js
 * cannot help: it guards field DEFINITIONS and employee records, not the words
 * inside a letter. Persisting the body would therefore be a route straight
 * around the boundary the rest of this service maintains — the same shape of
 * hole the careers form builder was designed to close.
 *
 * So the register keeps the reference, the hash, the issuer and the date, and
 * not the words. A notice cannot be reproduced from the register; reissue it by
 * supplying the text again, and verify an existing copy by its hash.
 */
const FREE_TEXT_FIELDS = new Set(["subject", "body"]);

/**
 * Strip everything that must not reach the store: money figures and free text.
 * Used for the register entry and the audit detail.
 *
 * Was `withoutMoney`, when money was the only thing that could not be kept.
 * MONEY_FIELDS is still exported under its own name because routes/careers.js
 * uses it for money SEMANTICS — refusing compensation on a hire request — and
 * that is a different question from what the register may hold.
 */
function withoutUnstored(params = {}) {
  const out = {};
  const redacted = [];
  for (const [k, v] of Object.entries(params)) {
    if (MONEY_FIELDS.has(k) || FREE_TEXT_FIELDS.has(k)) { redacted.push(k); continue; }
    out[k] = v;
  }
  return { params: out, redacted };
}

/**
 * The employer identity on the letterhead, with the mark attached.
 *
 * The record and the image are stored apart on purpose — see lib/brandMark.js:
 * the bytes sit beside the store like a résumé, and the PUT below rebuilds the
 * organisation record field by field, so a logo living on that object would be
 * dropped the first time somebody fixed a typo in the address.
 *
 * They are joined here, at the one point that needs them together.
 */
function organisation() {
  const org = { ...(db.getSetting("organisation", null) || {}) };
  const logo = brandMark.decoded(db);
  const signature = brandMark.signature.decoded(db);
  if (logo) org.logo = logo;
  if (signature) org.signature = signature;
  return org;
}

function docNumberFor(series, issuedOn) {
  const fy = financialYear(issuedOn);
  const org = organisation();
  const prefix = clean(org.docPrefix) || "DA";
  const n = db.nextDocNumber(series, fy);
  return { docNo: `${prefix}/${series}/${fy}/${String(n).padStart(4, "0")}`, fy, seq: n };
}

/**
 * Keep only the parameters this kind of letter declares (needs + optional).
 * The register stores what survives, so copying the whole request body let a
 * caller write any field they liked into a permanent record. Values must be
 * plain text, numbers or yes/no, and short, except the notice body.
 */
const MAX_PARAM_CHARS = 2000;
function declaredParams(kind, body) {
  const allowed = new Set([...(kind.needs || []), ...(kind.optional || [])]);
  const params = {};
  for (const f of allowed) {
    if (!Object.prototype.hasOwnProperty.call(body || {}, f)) continue;
    const v = body[f];
    if (v == null) continue;
    if (!["string", "number", "boolean"].includes(typeof v))
      return { error: { error: "invalid", message: `${f} must be text, a number or yes/no.`, fields: [f] } };
    if (f !== "body" && String(v).length > MAX_PARAM_CHARS)
      return { error: { error: "invalid", message: `${f} is longer than ${MAX_PARAM_CHARS} characters.`, fields: [f] } };
    params[f] = v;
  }
  return { params };
}

/** Validate the request against the template's declared requirements. */
function validate(kindKey, kind, emp, params) {
  const missing = kind.needs.filter((f) => params[f] == null || clean(params[f]) === "");
  if (missing.length)
    return { error: "invalid", status: 400, message: `${kind.label} needs: ${missing.join(", ")}.`, fields: missing };

  // Free text is bounded. The body is the only unbounded string this service
  // renders, and an unbounded string reaching a PDF layout is a way to make a
  // request that never returns. These are generous — a notice is a page or two.
  for (const [f, max] of [["subject", 200], ["body", 20000]]) {
    if (params[f] == null) continue;
    if (String(params[f]).length > max)
      return { error: "invalid", status: 400, message: `${f} is longer than ${max} characters.`, fields: [f] };
  }

  // Dates must be dates. A letter that reads "Invalid Date" is worse than a 400.
  for (const [k, v] of Object.entries(params)) {
    if (DATE_FIELDS.has(k) && v && !DATE_RE.test(String(v)))
      return { error: "invalid", status: 400, message: `${k} must be a date as YYYY-MM-DD.`, fields: [k] };
  }

  for (const f of MONEY_FIELDS) {
    if (params[f] == null) continue;
    const n = Number(params[f]);
    if (!Number.isFinite(n) || n < 0)
      return { error: "invalid", status: 400, message: `${f} must be a positive number of rupees.`, fields: [f] };
  }

  if (kind.requires && kind.requires.status && emp.status !== kind.requires.status)
    return { error: "wrong_state", status: 409, message: kind.requires.why, employeeStatus: emp.status };

  // An experience or relieving letter reads from the employee's own dates, so
  // those dates have to exist. Printing "—" on a service certificate is not a
  // document anybody can use.
  if (kind.requires && kind.requires.status === "exited" && (!emp.joinedOn || !emp.exitedOn))
    return {
      error: "incomplete_record", status: 409,
      message: "This letter states the period of service, and this employee's joining or exit date is not recorded. Set both on the employee record first.",
      fields: [emp.joinedOn ? "exitedOn" : "joinedOn"],
    };

  return null;
}

function register(app, audit, requireAuth) {
  // --- what can be issued, and what each template needs ---
  app.get("/api/v1/letters/kinds", requireAuth, rbac.require("letter:read"), (req, res) => {
    res.json({
      kinds: Object.entries(KINDS).map(([key, k]) => ({
        key, label: k.label, title: k.title, series: k.series, summary: k.summary,
        needs: k.needs, optional: k.optional || [],
        carriesCompensation: !!k.money,
        requiresStatus: k.requires ? k.requires.status : null,
        // So the form renders a date picker for exactly the date fields, and
        // the UI never has to guess from the field name (see DATE_FIELDS).
        dateFields: [...k.needs, ...(k.optional || [])].filter((f) => DATE_FIELDS.has(f)),
        moneyFields: [...k.needs, ...(k.optional || [])].filter((f) => MONEY_FIELDS.has(f)),
        boolFields: [...k.needs, ...(k.optional || [])].filter((f) => BOOL_FIELDS.has(f)),
        labels: Object.fromEntries(
          [...k.needs, ...(k.optional || [])]
            .filter((f) => FIELD_LABELS[f])
            .map((f) => [f, FIELD_LABELS[f]]),
        ),
      })),
      // Deduplicated by NAME: `payslip` and `salary_slip` are two spellings of
      // one refusal, and both must keep working as endpoints, but listing
      // "Payslip" twice in the UI just looks like a bug.
      blocked: Object.values(
        Object.entries(BLOCKED_KINDS).reduce((acc, [key, b]) => {
          acc[b.name] ||= { key, name: b.name, blockedBy: b.needs, aliases: [] };
          if (acc[b.name].key !== key) acc[b.name].aliases.push(key);
          return acc;
        }, {}),
      ),
      note: "Compensation figures are printed but never stored. A letter that carries one cannot be reproduced from the register — reissue it with the figure supplied again.",
    });
  });

  // --- the issuance register ---
  app.get("/api/v1/letters/register", requireAuth, rbac.require("letter:read"), (req, res) => {
    const byId = Object.fromEntries(db.allEmployees().map((e) => [e.id, e]));
    const rows = db.allDocuments().filter((d) => {
      const emp = byId[d.employeeId];
      return emp && rbac.visibleTo(req.actor, emp);
    });
    const filtered = req.query.employeeId ? rows.filter((d) => d.employeeId === req.query.employeeId) : rows;
    audit.record(req, { action: "letter.register_viewed", detail: `${filtered.length} entries` });
    res.json({ documents: filtered, count: filtered.length });
  });

  // --- verify a letter somebody has produced ---
  // They hand you a PDF; you hash it and ask this. Cheap, and it is the whole
  // reason the register keeps a hash rather than the document.
  app.get("/api/v1/letters/verify/:sha256", requireAuth, rbac.require("letter:read"), (req, res) => {
    const hash = clean(req.params.sha256).toLowerCase();
    const hit = db.allDocuments().find((d) => d.sha256 === hash);
    audit.record(req, { action: "letter.verified", detail: hit ? `matched ${hit.docNo}` : "no match" });
    if (!hit) return res.json({ issued: false, message: "No document with that hash was issued by this portal." });
    res.json({
      issued: true,
      document: { docNo: hit.docNo, kind: hit.kind, issuedAt: hit.issuedAt, issuedByEmail: hit.issuedByEmail, revokedAt: hit.revokedAt || null },
      message: hit.revokedAt ? `Issued as ${hit.docNo}, but REVOKED on ${hit.revokedAt}.` : `Issued as ${hit.docNo}.`,
    });
  });

  // --- blocked-by-name documents, refused loudly ---
  // A 404 would read as "not built yet, ask again later". These are refused for
  // a reason and the reason is the useful part of the response.
  app.post("/api/v1/letters/:kind", requireAuth, rbac.require("letter:issue"), (req, res, next) => {
    const blocked = BLOCKED_KINDS[req.params.kind];
    if (!blocked) return next();
    audit.denied(req, "letter.blocked_kind", `Attempted ${req.params.kind}`);
    res.status(501).json({
      error: "not_implemented",
      capability: blocked.name,
      blockedBy: blocked.needs,
      message:
        `${blocked.name} is computed from payroll, and payroll (J05) is not implemented — it needs PF/ESI/PT ` +
        "registration (A10) first. This portal will not print a figure on letterhead that no payroll run ever " +
        "produced.",
    });
  });

  // --- issue (or preview) a letter ---
  app.post("/api/v1/letters/:kind", requireAuth, rbac.require("letter:issue"), async (req, res) => {
    const kindKey = req.params.kind;
    const kind = KINDS[kindKey];
    if (!kind)
      return res.status(404).json({
        error: "unknown_kind",
        message: `No such document. Available: ${Object.keys(KINDS).join(", ")}.`,
      });

    const b = req.body || {};
    const emp = db.findEmployee(clean(b.employeeId)) || db.findEmployeeByCode(clean(b.employeeId));
    if (!emp)
      return res.status(400).json({ error: "invalid", message: "employeeId does not match an employee." });

    // Defence in depth: letter:issue is hr_admin-only today, but the scope check
    // is what keeps that true if the matrix ever widens.
    if (!rbac.visibleTo(req.actor, emp)) {
      audit.denied(req, "letter.issue", `Attempted ${kindKey} for ${emp.empCode}`);
      return res.status(403).json({ error: "forbidden", message: "You may not issue documents for this employee." });
    }

    const org = organisation();
    if (!org.legalName)
      return res.status(409).json({
        error: "organisation_unconfigured",
        message: "The issuing entity is not configured, so there is no letterhead to print on. Set it with PUT /api/v1/organisation first.",
      });

    const declared = declaredParams(kind, b);
    if (declared.error) return res.status(400).json(declared.error);
    const params = declared.params;

    const problem = validate(kindKey, kind, emp, params);
    if (problem) {
      const { status, ...body } = problem;
      return res.status(status).json(body);
    }

    const draft = b.draft === true;
    const issuedOn = new Date().toISOString().slice(0, 10);
    const numbering = draft ? { docNo: "DRAFT — NOT ISSUED", fy: financialYear(issuedOn), seq: null } : docNumberFor(kind.series, issuedOn);

    // J23 — the wording in force at this moment. `copyVersion` is stamped on
    // the register entry below so a letter produced years later can be
    // explained by the exact text that was live when it was issued; version 0
    // means nobody had changed anything from the built-in copy.
    const activeCopy = db.activeLetterCopy();
    const copyVersion = activeCopy ? activeCopy.version : 0;

    let pdf;
    try {
      pdf = letters.render(kindKey, {
        emp, org, draft,
        copyOverrides: activeCopy ? activeCopy.slots : {},
        docNo: numbering.docNo,
        issuedOn,
        employeeName: emp.name,
        params,
        signatoryName: clean(b.signatoryName) || org.signatoryName || null,
        signatoryRole: clean(b.signatoryRole) || org.signatoryRole || null,
      });
    } catch (e) {
      return res.status(e.status || 500).json({ error: "render_failed", message: e.message });
    }

    const sha256 = crypto.createHash("sha256").update(pdf).digest("hex");

    // The register and the audit entry both go through withoutUnstored(). If
    // you are adding a field to a template, add it to MONEY_FIELDS above if it
    // carries a figure and to FREE_TEXT_FIELDS if HR types it freely — nothing
    // else in this service will catch it for you.
    const { params: safeParams, redacted } = withoutUnstored(params);

    if (!draft) {
      db.addDocument({
        id: db.uid(),
        docNo: numbering.docNo,
        kind: kindKey,
        kindLabel: kind.label,
        series: kind.series,
        fy: numbering.fy,
        employeeId: emp.id,
        employeeCode: emp.empCode,
        employeeName: emp.name,
        issuedAt: db.nowIso(),
        issuedOn,
        issuedById: req.actor.id || null,
        issuedByEmail: req.actor.email || null,
        sha256,
        bytes: pdf.length,
        copyVersion,
        // Non-money parameters only — see withoutMoney().
        params: safeParams,
        redactedParams: redacted,
        revokedAt: null,
      });
    }

    audit.record(req, {
      action: draft ? "letter.previewed" : "letter.issued",
      subjectType: "employee",
      subjectId: emp.id,
      detail: `${kind.label} — ${numbering.docNo} for ${emp.empCode}`
        + (redacted.length ? ` (supplied, not stored: ${redacted.join(", ")})` : ""),
    });

    const filename = `${(draft ? "DRAFT-" : "") + numbering.docNo}`.replace(/[\/\s—]+/g, "-") + ".pdf";

    // Emailing is after issue, never instead of it: the letter is on the
    // register either way, and a mail failure is reported, not fatal.
    let mailed = null;
    if (!draft && b.emailTo && rbac.can(req.actor, "mail:send"))
      mailed = await mail.sendLetter(req, audit, {
        emp, which: b.emailTo, pdf, filename, docNo: numbering.docNo, kindLabel: kind.label, orgName: org.legalName,
        message: kindKey === "internship_offer" ? notify.internshipOffer({
          name: emp.name, role: params.designation,
          startDate: longDate(params.joiningDate), endDate: longDate(params.endDate),
          place: clean(params.location) || emp.location || null,
          acceptBy: params.acceptBy ? longDate(params.acceptBy) : null,
          reportTime: clean(params.reportingTime) || null,
          contact: clean(params.reportingTo) || null,
          docNo: numbering.docNo, orgName: org.legalName, replyTo: mail.mailer.sender,
        }) : null,
      });

    res.writeHead(200, {
      "content-type": "application/pdf",
      "content-length": pdf.length,
      "content-disposition": `inline; filename="${filename}"`,
      "cache-control": "no-store, private",
      // So a caller can record the number and hash without parsing the PDF.
      "x-document-number": draft ? "draft" : numbering.docNo,
      "x-document-sha256": sha256,
      "x-copy-version": String(copyVersion),
      ...(mailed ? {
        "x-mail-status": mailed.ok ? "sent" : "failed",
        "x-mail-message": encodeURIComponent(mailed.message),
      } : {}),
    });
    res.end(pdf);
  });

  // --- revoke an issued document ---
  // Nothing is deleted: a letter that was issued was issued, and somebody may
  // be holding a copy. Revocation is what /verify reports back.
  app.post("/api/v1/letters/:id/revoke", requireAuth, rbac.require("letter:issue"), (req, res) => {
    const doc = db.findDocument(req.params.id);
    if (!doc) return res.status(404).json({ error: "not_found", message: "No such issued document." });
    if (doc.revokedAt) return res.status(409).json({ error: "already_revoked", message: `Already revoked on ${doc.revokedAt}.` });
    const reason = clean((req.body || {}).reason);
    if (!reason) return res.status(400).json({ error: "invalid", message: "A reason is required — a revocation nobody can explain is not one." });

    const updated = db.updateDocument(doc.id, {
      revokedAt: db.nowIso(), revokedReason: reason, revokedByEmail: req.actor.email || null,
    });
    audit.record(req, {
      action: "letter.revoked", subjectType: "employee", subjectId: doc.employeeId,
      detail: `${doc.docNo} — ${reason}`,
    });
    res.json({ document: updated });
  });

  // --- the issuing entity on the letterhead ---
  app.get("/api/v1/organisation", requireAuth, (req, res) =>
    res.json({ organisation: db.getSetting("organisation", null) }));

  // --- the mark on the letterhead ---
  // Metadata only. The bytes are never in a list response: a settings screen
  // needs to know whether a logo is set and what it is, not to carry 160 kB
  // into every page load.
  app.get("/api/v1/organisation/logo", requireAuth, (req, res) =>
    res.json({ logo: brandMark.current(db) }));

  // The bytes, for the settings screen's own preview. Separate route, so
  // asking for the image is a deliberate act rather than a side effect.
  app.get("/api/v1/organisation/logo/image", requireAuth, (req, res) => {
    const data = brandMark.dataUrl(db);
    if (!data) return res.status(404).json({ error: "not_found", message: "No logo is set." });
    res.json({ dataUrl: data });
  });

  app.put("/api/v1/organisation/logo", requireAuth, rbac.require("account:manage"), (req, res) => {
    try {
      const record = brandMark.set(db, (req.body || {}).image);
      audit.record(req, {
        action: "organisation.logo_updated",
        // The hash, not the image. An audit entry naming what changed is the
        // point; an audit entry carrying 160 kB of base64 is a different file.
        detail: record ? `${record.width}x${record.height} ${record.mime}, sha256 ${record.sha256.slice(0, 12)}` : "cleared",
      });
      res.json({ logo: record });
    } catch (e) {
      if (e instanceof brandMark.BrandMarkError)
        return res.status(400).json({ error: "invalid_image", message: e.message });
      throw e;
    }
  });

  app.delete("/api/v1/organisation/logo", requireAuth, rbac.require("account:manage"), (req, res) => {
    brandMark.set(db, null);
    audit.record(req, { action: "organisation.logo_updated", detail: "cleared" });
    res.json({ logo: null });
  });

  // --- the signatory's scanned signature ---
  // Drawn on the company's signature rule of every letter. Replacing it changes
  // whose signature the company's letters carry, so it is audited by hash, on
  // its own action, like the logo.
  app.get("/api/v1/organisation/signature", requireAuth, (req, res) =>
    res.json({ signature: brandMark.signature.current(db) }));

  app.get("/api/v1/organisation/signature/image", requireAuth, rbac.require("account:manage"), (req, res) => {
    const data = brandMark.signature.dataUrl(db);
    if (!data) return res.status(404).json({ error: "not_found", message: "No signature is set." });
    res.json({ dataUrl: data });
  });

  app.put("/api/v1/organisation/signature", requireAuth, rbac.require("account:manage"), (req, res) => {
    try {
      const record = brandMark.signature.set(db, (req.body || {}).image);
      audit.record(req, {
        action: "organisation.signature_updated",
        detail: `${record.width}x${record.height} ${record.mime}, sha256 ${record.sha256.slice(0, 12)}`,
      });
      res.json({ signature: record });
    } catch (e) {
      if (e instanceof brandMark.BrandMarkError)
        return res.status(400).json({ error: "invalid_image", message: e.message });
      throw e;
    }
  });

  app.delete("/api/v1/organisation/signature", requireAuth, rbac.require("account:manage"), (req, res) => {
    brandMark.signature.set(db, null);
    audit.record(req, { action: "organisation.signature_updated", detail: "cleared" });
    res.json({ signature: null });
  });

  app.put("/api/v1/organisation", requireAuth, rbac.require("account:manage"), (req, res) => {
    const b = req.body || {};
    const legalName = clean(b.legalName);
    if (!legalName)
      return res.status(400).json({ error: "invalid", message: "legalName is required — it is the name every letter is issued under." });

    const org = {
      legalName,
      address: clean(b.address) || null,
      cin: clean(b.cin).toUpperCase() || null,
      gstin: clean(b.gstin).toUpperCase() || null,
      email: clean(b.email) || null,
      phone: clean(b.phone) || null,
      website: clean(b.website) || null,
      docPrefix: clean(b.docPrefix).toUpperCase() || "DA",
      signatoryName: clean(b.signatoryName) || null,
      signatoryRole: clean(b.signatoryRole) || null,
    };
    db.setSetting("organisation", org);
    audit.record(req, { action: "organisation.updated", detail: legalName });
    res.json({ organisation: org });
  });
}

// docNumberFor is shared with the batch route (J22) so both allocate from the
// same gapless sequence — two allocators would eventually collide on a number.
module.exports = {
  register, MONEY_FIELDS, FREE_TEXT_FIELDS, DATE_FIELDS, BOOL_FIELDS, FIELD_LABELS,
  withoutUnstored, docNumberFor, organisation, declaredParams,
};
