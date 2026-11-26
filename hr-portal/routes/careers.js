// J09 — recruitment / ATS, staff side.
//
// The public half of this feature is in routes/careersPublic.js and is
// deliberately a SEPARATE FILE on a separate path prefix, because one of these
// two routers is reachable by anybody on the internet and the other is not.
// Keeping them apart is what makes "which of these routes is unauthenticated?"
// answerable by looking rather than by reading every handler.
//
// THE RULE THIS FILE APPLIES THAT THE EMPLOYEE ROUTES DO NOT
// An applicant is a data subject who does not work here, cannot sign in, and
// cannot see what we hold about them. So contact details are MASKED IN THE LIST
// FOR EVERYONE, including hr_admin, and unmasked only when a single record is
// opened — which is audited, naming the fields that were revealed. Nobody needs
// two hundred phone numbers at a glance, and "who looked up whose number" should
// have an answer. The bulk path out is the export, which is a separate
// permission and its own audit action.
const fs = require("node:fs");
const db = require("../lib/db");
const rbac = require("../lib/rbac");
const pii = require("../lib/pii");
const careers = require("../lib/careers");
const resumes = require("../lib/resumes");
// One list of employment types, not a second copy that drifts from it.
const { EMPLOYMENT_TYPES } = require("./employees");
// The same money-field list J17 redacts with. lib/pii.js does NOT catch these
// — its embedding check ignores terms of three characters or fewer, so "ctc"
// slips through `ctcAnnualInr` — and rather than widen that matcher under
// every other route, hiring refuses the names it knows are compensation.
const { MONEY_FIELDS } = require("./letters");

const clean = (s) => String(s ?? "").trim();

/** The form in force — the stored version, or the built-in one. */
function activeForm() {
  return db.activeCareerForm() || careers.DEFAULT_FORM;
}

/**
 * The form a given application ANSWERED.
 *
 * Version 0 is the built-in form and has no store record, so it must be
 * resolved here rather than falling through to "whatever is live now" — that
 * fallback would label an old application's answers with today's questions,
 * which is the exact drift the versioning exists to prevent.
 */
function formVersion(v) {
  if (Number(v) === 0) return careers.DEFAULT_FORM;
  return db.findCareerForm(v) || activeForm();
}

/**
 * An application as the LIST shows it — contact details masked.
 *
 * `answers` is included because that is what the list is for (which domain, which
 * opening) and none of it is classified sensitive: a custom field that WOULD be
 * is refused when the question is created, not when it is answered.
 */
function listView(app) {
  return {
    id: app.id,
    name: app.name,
    email: pii.mask(app.email),
    phone: pii.mask(app.phone),
    domain: app.domain,
    status: app.status,
    formVersion: app.formVersion,
    answers: app.answers,
    resume: app.resume ? { originalName: app.resume.originalName, size: app.resume.size, mime: app.resume.mime } : null,
    noteCount: (app.notes || []).length,
    createdAt: app.createdAt,
    updatedAt: app.updatedAt,
  };
}

/** One application, opened. Everything, because that is the point of opening it. */
function detailView(app) {
  return { ...app, resume: app.resume ? { ...app.resume, storedAs: undefined } : null };
}

const SORTS = {
  newest: (a, b) => String(b.createdAt).localeCompare(String(a.createdAt)),
  oldest: (a, b) => String(a.createdAt).localeCompare(String(b.createdAt)),
  name: (a, b) => String(a.name).localeCompare(String(b.name), "en-IN", { sensitivity: "base" }),
  domain: (a, b) => String(a.domain || "~").localeCompare(String(b.domain || "~")) || SORTS.newest(a, b),
  // Pipeline order, not alphabetical: "new" before "hired" is the useful
  // reading, and alphabetical would put "hired" first and "screening" last.
  status: (a, b) =>
    careers.APPLICATION_STATUSES.indexOf(a.status) - careers.APPLICATION_STATUSES.indexOf(b.status) || SORTS.newest(a, b),
  updated: (a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)),
};

/** The most rows one list response will carry. The UI is told the true total. */
const LIST_CAP = 500;

// Excel and Sheets EXECUTE a cell that begins = + - @, and quoting does not stop
// it. An applicant controls every free-text answer in this export, so a name of
// `=cmd|'/c calc'!A1` would run when HR opens the file. Same guard as the
// browser kit's csvCell — this export is generated here, so it needs its own.
const CSV_RISKY = /^[=+\-@\t\r]/;
const csvCell = (v) => {
  const s = String(v == null ? "" : v);
  return `"${(CSV_RISKY.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};
/** RFC 4180 CRLF, plus a BOM so Excel reads UTF-8 rather than mangling names. */
const toCsv = (headers, rows) =>
  "\uFEFF" + [headers, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n");

const cell = (v) => (Array.isArray(v) ? v.join("; ") : v === true ? "yes" : v === false ? "no" : v == null ? "" : String(v));

function register(app, audit, requireAuth) {
  // ---------------------------------------------------------------- the form

  app.get("/api/v1/careers/form", requireAuth, rbac.require("careers:read"), (req, res) => {
    const form = activeForm();
    res.json({
      form,
      fieldTypes: careers.FIELD_TYPES,
      statuses: careers.APPLICATION_STATUSES,
      maxFields: careers.MAX_FIELDS,
      resumeLimitBytes: resumes.MAX_BYTES,
      // So the builder can say WHY a field will be refused before it is tried.
      restrictedTerms: pii.RESTRICTED,
      canEdit: rbac.can(req.actor, "careers:form"),
    });
  });

  app.get("/api/v1/careers/form/versions", requireAuth, rbac.require("careers:form"), (req, res) => {
    res.json({
      versions: db.allCareerForms().map((v) => ({
        version: v.version,
        title: v.title,
        status: v.status,
        fieldCount: v.fields.length,
        note: v.note,
        createdAt: v.createdAt,
        createdByEmail: v.createdByEmail,
      })),
    });
  });

  /**
   * Replace the form. A new VERSION, never an edit in place.
   *
   * pii.rejectRestricted runs first and catches a restricted value anywhere in
   * the body; lib/careers.js then checks each field's key AND its human label,
   * which is the case the generic guard cannot see — a field keyed `id_no`
   * labelled "Aadhaar number" is a restricted collection and the label is the
   * only place that says so.
   */
  app.put("/api/v1/careers/form", requireAuth, rbac.require("careers:form"), pii.rejectRestricted, (req, res) => {
    let definition;
    try {
      definition = careers.normaliseForm(req.body || {});
    } catch (e) {
      audit.denied(req, "careers.form.rejected", e.message);
      return res.status(e.status || 400).json({ error: e.code || "invalid", message: e.message, ...(e.extra || {}) });
    }

    const previous = activeForm();
    const version = {
      ...definition,
      version: (db.activeCareerForm() ? db.activeCareerForm().version : 0) + 1,
      note: clean((req.body || {}).note).slice(0, 500) || null,
      createdAt: db.nowIso(),
      createdById: req.actor.id,
      createdByEmail: req.actor.email,
    };
    db.addCareerFormVersion(version);

    // What changed, in the audit entry, because "the form was edited" is not a
    // useful line six months later when somebody asks why a column is empty.
    const before = previous.fields.map((f) => f.key);
    const after = version.fields.map((f) => f.key);
    const added = after.filter((k) => !before.includes(k));
    const removed = before.filter((k) => !after.includes(k));
    audit.record(req, {
      action: "careers.form.updated",
      subjectType: "careers_form",
      subjectId: String(version.version),
      fields: [...added, ...removed],
      detail:
        `v${previous.version} -> v${version.version}; ${version.status}` +
        (added.length ? `; added ${added.join(", ")}` : "") +
        (removed.length ? `; removed ${removed.join(", ")}` : ""),
    });

    res.json({ form: version, added, removed });
  });

  // -------------------------------------------------------- the applications

  app.get("/api/v1/careers/applications", requireAuth, rbac.require("careers:read"), (req, res) => {
    const status = clean(req.query.status);
    const domain = clean(req.query.domain);
    const q = clean(req.query.q).toLowerCase();
    const sort = SORTS[clean(req.query.sort)] ? clean(req.query.sort) : "newest";

    let rows = db.allApplications();
    if (status && careers.APPLICATION_STATUSES.includes(status)) rows = rows.filter((a) => a.status === status);
    if (domain) rows = rows.filter((a) => String(a.domain || "") === domain);
    if (q) {
      // Name and the free-text answers only. Searching the email would turn the
      // masked list into an oracle for guessing an address a character at a time.
      rows = rows.filter(
        (a) =>
          String(a.name).toLowerCase().includes(q) ||
          Object.values(a.answers || {}).some((v) => String(Array.isArray(v) ? v.join(" ") : v).toLowerCase().includes(q)),
      );
    }

    const total = rows.length;
    const page = [...rows].sort(SORTS[sort]).slice(0, LIST_CAP);

    audit.record(req, {
      action: "careers.applications.list",
      subjectType: "application",
      detail: `${page.length} of ${total} record(s); masked`,
    });

    res.json({
      applications: page.map(listView),
      count: page.length,
      total,
      capped: total > page.length,
      statuses: careers.APPLICATION_STATUSES,
      // The domain filter is built from what has actually been APPLIED for, not
      // from the current option list — a domain HR removed last week still has
      // applications behind it and they must stay reachable.
      domains: [...new Set(db.allApplications().map((a) => a.domain).filter(Boolean))].sort(),
      counts: careers.APPLICATION_STATUSES.reduce((acc, s) => {
        acc[s] = db.allApplications().filter((a) => a.status === s).length;
        return acc;
      }, {}),
    });
  });

  /**
   * Bulk export.
   *
   * REGISTERED BEFORE /:id ON PURPOSE. Express matches in order and
   * `/applications/:id` happily matches `/applications/export.csv`, answering
   * "no such application: export.csv" — the exact way /letters/batch was
   * swallowed in J22. Specific path first.
   *
   * Columns come from the form in force plus every key any application actually
   * carries, so answers to a question that has since been deleted still appear
   * rather than vanishing from the record silently.
   */
  app.get("/api/v1/careers/applications/export.csv", requireAuth, rbac.require("careers:export"), (req, res) => {
    const status = clean(req.query.status);
    const domain = clean(req.query.domain);
    const sort = SORTS[clean(req.query.sort)] ? clean(req.query.sort) : "newest";

    let rows = db.allApplications();
    if (status && careers.APPLICATION_STATUSES.includes(status)) rows = rows.filter((a) => a.status === status);
    if (domain) rows = rows.filter((a) => String(a.domain || "") === domain);
    rows = [...rows].sort(SORTS[sort]);

    const form = activeForm();
    const keys = [...form.fields.map((f) => f.key)];
    for (const a of rows) for (const k of Object.keys(a.answers || {})) if (!keys.includes(k)) keys.push(k);
    const labelOf = (k) => (form.fields.find((f) => f.key === k) || {}).label || k;

    const headers = [
      "Application ID", "Received", "Status", "Name", "Email", "Phone", "Domain",
      ...keys.map(labelOf),
      "Résumé file", "Résumé size", "Résumé SHA-256", "Form version", "Notes",
    ];
    const body = rows.map((a) => [
      a.id, a.createdAt, a.status, a.name, a.email, a.phone, a.domain || "",
      ...keys.map((k) => cell((a.answers || {})[k])),
      a.resume ? a.resume.originalName : "",
      a.resume ? a.resume.size : "",
      a.resume ? a.resume.sha256 : "",
      a.formVersion,
      (a.notes || []).map((n) => `${n.at} ${n.by}: ${n.text}`).join(" | "),
    ]);

    // This is the whole applicant table, unmasked, leaving the building. It gets
    // its own audit action for exactly that reason.
    audit.record(req, {
      action: "careers.applications.exported",
      subjectType: "application",
      fields: ["name", "email", "phone"],
      detail: `${rows.length} record(s) exported unmasked as CSV${status ? `; status=${status}` : ""}${domain ? `; domain=${domain}` : ""}`,
    });

    const file = `applications-${new Date().toISOString().slice(0, 10)}.csv`;
    res.set({
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${file}"`,
    });
    res.send(toCsv(headers, body));
  });

  app.get("/api/v1/careers/applications/:id", requireAuth, rbac.require("careers:read"), (req, res) => {
    const found = db.findApplication(req.params.id);
    if (!found) return res.status(404).json({ error: "not_found" });

    // Opening a record is where the contact details are revealed, so this is
    // where the DPDP-relevant audit entry belongs — naming the fields, as the
    // employee read path does.
    audit.record(req, {
      action: "careers.application.read",
      subjectType: "application",
      subjectId: found.id,
      fields: ["email", "phone"],
      detail: `${found.name} — unmasked`,
    });
    res.json({ application: detailView(found), form: formVersion(found.formVersion) });
  });

  /** Move through the pipeline, and/or append a note. */
  app.patch("/api/v1/careers/applications/:id", requireAuth, rbac.require("careers:decide"), pii.rejectRestricted, (req, res) => {
    const found = db.findApplication(req.params.id);
    if (!found) return res.status(404).json({ error: "not_found" });

    const b = req.body || {};
    const status = clean(b.status);
    const note = clean(b.note).slice(0, 2000);
    if (!status && !note)
      return res.status(400).json({ error: "invalid", message: "Send a status, a note, or both." });
    if (status && !careers.APPLICATION_STATUSES.includes(status))
      return res.status(400).json({ error: "invalid", message: `status must be one of ${careers.APPLICATION_STATUSES.join(", ")}.` });

    const notes = [...(found.notes || [])];
    if (note) notes.push({ by: req.actor.email, text: note, at: db.nowIso() });
    if (status && status !== found.status)
      notes.push({ by: req.actor.email, text: `Status ${found.status} → ${status}`, at: db.nowIso(), system: true });

    const updated = db.updateApplication(found.id, {
      status: status || found.status,
      notes,
      decidedBy: status && status !== found.status ? req.actor.email : found.decidedBy || null,
      decidedAt: status && status !== found.status ? db.nowIso() : found.decidedAt || null,
    });

    audit.record(req, {
      action: status && status !== found.status ? "careers.application.status" : "careers.application.note",
      subjectType: "application",
      subjectId: found.id,
      detail: status && status !== found.status ? `${found.status} -> ${status}` : "note added",
    });
    res.json({ application: detailView(updated) });
  });

  /**
   * Stream a résumé back.
   *
   * Never a redirect to a static path: the résumé directory is not served by
   * anything, so this handler IS the only way to those bytes, and it is behind
   * auth, RBAC and an audit entry. `attachment` plus nosniff means a crafted
   * file cannot be coaxed into rendering as HTML in the portal's own origin.
   */
  app.get("/api/v1/careers/applications/:id/resume", requireAuth, rbac.require("careers:resume"), (req, res) => {
    const found = db.findApplication(req.params.id);
    if (!found) return res.status(404).json({ error: "not_found" });
    if (!found.resume) return res.status(404).json({ error: "no_resume", message: "This application has no résumé attached." });

    const full = resumes.pathOf(found.resume);
    if (!full) {
      // The record says there is a file and there is not. Say so plainly rather
      // than 404-ing as if the application had none — on Cloud Run this is the
      // ephemeral-disk caveat in the Dockerfile actually happening.
      audit.record(req, {
        action: "careers.resume.missing",
        subjectType: "application",
        subjectId: found.id,
        outcome: "error",
        detail: `${found.resume.originalName} is recorded but not on disk`,
      });
      return res.status(410).json({
        error: "file_gone",
        message: "The résumé is recorded but is no longer on disk. Container storage is ephemeral until D01 — see the Dockerfile.",
      });
    }

    audit.record(req, {
      action: "careers.resume.read",
      subjectType: "application",
      subjectId: found.id,
      detail: `${found.resume.originalName} (${found.resume.size})`,
    });

    res.set({
      "Content-Type": found.resume.mime,
      "Content-Length": String(found.resume.bytes),
      // The filename is applicant-supplied: encoded for a header, including
      // names outside Latin-1, which used to make this route throw.
      "Content-Disposition": resumes.contentDisposition(found.resume.originalName),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store, private",
    });
    fs.createReadStream(full).pipe(res);
  });

  /**
   * Hire: turn an application into an employee record.
   *
   * WHY THIS EXISTS. J17 can already issue an offer letter, and J09 already
   * knows who was hired, but nothing joined them — so hiring somebody meant
   * re-typing their name, email and phone into the letter form from a record
   * two tabs away. That is exactly where a transcription error lands on company
   * letterhead. A letter is issued to an employeeId, so the employee record is
   * the bridge, and this is the one place it gets built from an application.
   *
   * WHAT CARRIES OVER AND WHAT DOES NOT. Name, email and phone come from what
   * the applicant typed — nobody re-keys them. The applicant's address becomes
   * `personalEmail`, NOT `workEmail`: they do not have a work address yet, and
   * putting a personal one in the work field is how it ends up unmasked in
   * every list view. Everything a job has and an application does not —
   * employee code, designation, joining date, manager — is supplied here,
   * because an application records what somebody applied for and an employment
   * record states what they were actually hired as. The domain they applied
   * under is not a job title.
   *
   * WHAT IT DELIBERATELY WILL NOT DO. It does not take compensation, and it
   * never will: lib/pii.js refuses to store salary until J08 lands, and the
   * offer letter carries the figure at render time only. Hiring through here
   * changes nothing about that — the figure is still typed when the letter is
   * issued, and still never stored.
   */
  app.post("/api/v1/careers/applications/:id/hire", requireAuth, rbac.require("careers:hire"), pii.rejectRestricted, (req, res) => {
    const found = db.findApplication(req.params.id);
    if (!found) return res.status(404).json({ error: "not_found" });

    if (found.hiredEmployeeId) {
      const existing = db.findEmployee(found.hiredEmployeeId);
      return res.status(409).json({
        error: "already_hired",
        message: `This application is already linked to ${existing ? existing.empCode : "an employee record"}.`,
        employeeId: found.hiredEmployeeId,
      });
    }

    const b = req.body || {};

    // Compensation does not travel from an application to an employee record,
    // and saying so out loud beats quietly ignoring the field: somebody who
    // sends a CTC here believes it landed somewhere.
    const money = Object.keys(b).filter((k) => MONEY_FIELDS.has(k));
    if (money.length)
      return res.status(422).json({
        error: "restricted_field",
        message:
          "Compensation is not stored by this portal and is not part of hiring. It is typed when the letter is " +
          "issued, printed, and discarded — field-level encryption (J08) on managed keys (B10) would have to land " +
          "before a figure could be held anywhere.",
        fields: money,
        blockedBy: ["J08", "B10", "D08"],
      });

    const empCode = clean(b.empCode);
    const designation = clean(b.designation);
    const joinedOn = clean(b.joinedOn);
    if (!empCode || !designation || !joinedOn)
      return res.status(400).json({
        error: "invalid",
        message: "empCode, designation and joinedOn are required — an application says what somebody applied for, not what they were hired as.",
      });
    if (db.findEmployeeByCode(empCode))
      return res.status(409).json({ error: "duplicate", message: `Employee code ${empCode} already exists.` });
    if (b.managerId && !db.findEmployee(b.managerId))
      return res.status(400).json({ error: "invalid", message: "managerId does not match an employee." });

    // Default the employment type from what they applied for, but let it be
    // overridden: people are hired full-time off an internship application.
    const applied = String((found.answers || {}).opening_type || "").toLowerCase();
    const employmentType = clean(b.employmentType) || (applied.includes("intern") ? "intern" : "full_time");
    if (!EMPLOYMENT_TYPES.includes(employmentType))
      return res.status(400).json({ error: "invalid", message: `employmentType must be one of ${EMPLOYMENT_TYPES.join(", ")}.` });

    const emp = {
      id: db.uid(),
      empCode,
      name: found.name,
      workEmail: clean(b.workEmail) || null,
      designation,
      department: clean(b.department) || found.domain || null,
      managerId: b.managerId || null,
      employmentType,
      joinedOn,
      exitedOn: null,
      status: "onboarding",
      location: clean(b.location) || null,
      // The applicant's own address and number. Sensitive, masked in lists.
      personalEmail: found.email,
      phone: found.phone,
      dob: null,
      address: null,
      emergencyContact: null,
      // The join, kept on both records so either one explains the other.
      fromApplicationId: found.id,
      createdAt: db.nowIso(),
      updatedAt: db.nowIso(),
    };
    db.addEmployee(emp);

    const notes = [...(found.notes || [])];
    notes.push({
      by: req.actor.email,
      text: `Hired as ${designation} (${employmentType.replace("_", " ")}), joining ${joinedOn} — employee ${empCode}`,
      at: db.nowIso(),
      system: true,
    });
    const updated = db.updateApplication(found.id, {
      status: "hired",
      hiredEmployeeId: emp.id,
      notes,
      decidedBy: req.actor.email,
      decidedAt: db.nowIso(),
    });

    audit.record(req, {
      action: "careers.application.hired",
      subjectType: "application",
      subjectId: found.id,
      fields: ["name", "personalEmail", "phone"],
      detail: `${found.name} -> employee ${empCode} as ${designation}; contact details copied from the application`,
    });
    audit.record(req, {
      action: "employee.created",
      subjectType: "employee",
      subjectId: emp.id,
      fields: pii.sensitiveFieldsIn(emp),
      detail: `${emp.name} (${emp.empCode}) created from application ${found.id}`,
    });

    // Which letter this hire actually wants. An intern gets an internship
    // offer, not an offer of employment — issuing the wrong one is a contract
    // mistake, so the answer comes from here rather than from whoever is
    // clicking. The parameters below are a PREFILL, never an issue: the letter
    // is still issued deliberately through J17, and the figure is still typed
    // there and never stored.
    const isIntern = employmentType === "intern";
    res.status(201).json({
      employee: emp,
      application: detailView(updated),
      nextLetter: {
        kind: isIntern ? "internship_offer" : "offer_letter",
        employeeId: emp.id,
        prefill: {
          designation,
          joiningDate: joinedOn,
          ...(emp.location ? { location: emp.location } : {}),
          ...(b.managerId ? { reportingTo: (db.findEmployee(b.managerId) || {}).name } : {}),
          ...(isIntern && clean(b.endDate) ? { endDate: clean(b.endDate) } : {}),
        },
        note: isIntern
          ? "Stipend is typed when the letter is issued and is never stored (J08)."
          : "Compensation is typed when the letter is issued and is never stored (J08).",
      },
    });
  });

  /**
   * DPDP erasure. Deletes the record AND the file — an erasure that leaves the
   * CV on disk has erased nothing.
   *
   * The audit entry survives, by design: it records that a deletion happened,
   * by whom, and for which application id. That is the compliance artefact and
   * it carries no personal data beyond the actor.
   */
  app.delete("/api/v1/careers/applications/:id", requireAuth, rbac.require("careers:erase"), (req, res) => {
    const found = db.findApplication(req.params.id);
    if (!found) return res.status(404).json({ error: "not_found" });

    const fileGone = found.resume ? resumes.remove(found.resume) : false;
    db.removeApplication(found.id);

    audit.record(req, {
      action: "careers.application.erased",
      subjectType: "application",
      subjectId: found.id,
      detail: `record deleted; résumé ${found.resume ? (fileGone ? "deleted" : "was already absent") : "none"}`,
    });
    res.json({ deleted: true, resumeDeleted: fileGone });
  });

  return { LIST_CAP, toCsv };
}

// Security phase 4 (#24): these tables are indexed by values that arrive in a
// request. With Object.prototype behind them, "constructor", "toString" and
// "__proto__" would all look like valid keys. No prototype, no inherited keys.
Object.setPrototypeOf(SORTS, null);

module.exports = { register, toCsv, csvCell, LIST_CAP };
