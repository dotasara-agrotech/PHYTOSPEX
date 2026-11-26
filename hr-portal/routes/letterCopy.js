// J23 — reading and changing the wording of the letters this company issues.
//
// WHAT A SAVE DOES. It appends a VERSION. Nothing is updated in place and
// nothing is ever deleted, because every issued document records the version it
// was rendered from (see routes/letters.js) and that record is worthless if the
// text behind the number can change afterwards. Reverting is a save of the old
// text under a new number, so the history reads forwards and the audit trail
// has no gaps.
//
// WHAT A SAVE CANNOT DO. Touch a clause that creates or disclaims an
// obligation. Those never became slots — see the header of lib/letterCopy.js —
// so there is no request shape that reaches them. The editor lists them
// read-only so the boundary is visible rather than merely enforced.
//
// The preview renders through the real renderer with the DRAFT flag, so it
// comes out stamped SPECIMEN and burns no document number: there is no way to
// get an unstamped letter out of this file.
const db = require("../lib/db");
const rbac = require("../lib/rbac");
const letters = require("../lib/letters");
const copy = require("../lib/letterCopy");
const { organisation } = require("./letters");

/** A plausible employee for previewing, invented rather than borrowed. */
const SPECIMEN_EMPLOYEE = {
  id: "specimen", name: "A. Specimen", empCode: "E000", designation: "Field Engineer",
  department: "Operations", workEmail: "specimen@example.invalid", employmentType: "full_time",
  location: "Hamirpur", joinedOn: "2024-06-01", exitedOn: "2026-05-31",
};

/** Parameters that satisfy every template's `needs`, for the preview only. */
const SPECIMEN_PARAMS = {
  designation: "Field Engineer", joiningDate: "2026-09-01", startDate: "2026-06-01",
  endDate: "2026-12-31", confirmationDate: "2026-12-01", probationMonths: 6, noticeDays: 30,
  purpose: "opening a bank account", subject: "Specimen warning", incidentDate: "2026-07-14",
  details: "A specimen matter, for previewing the wording only.",
  lastDesignation: "Field Engineer",
};

function register(app, audit, requireAuth) {
  // Any letter reader may SEE the wording — a manager who issues nothing still
  // needs to know what the company's letters say.
  app.get("/api/v1/letter-copy", requireAuth, rbac.require("letter:read"), (req, res) => {
    const active = db.activeLetterCopy();
    res.json({
      version: active ? active.version : 0,
      note: active ? active.note : null,
      updatedAt: active ? active.createdAt : null,
      slots: copy.describe(active ? active.slots : {}),
      locked: {
        note: copy.LOCKED_NOTE,
        // Named, not listed verbatim: the point is that they are in code, and
        // shipping their text through this endpoint would invite a UI that
        // looks editable.
        clauses: [
          "Standard terms of employment — probation, notice, working hours, confidentiality, "
          + "intellectual property, policies including POSH, and verification of credentials",
          "Appointment letter — leave policy, return of Company assets, supersession of prior discussions",
          "Internship terms, and the pre-placement offer conditions",
          "What changes on confirmation of employment",
          "The default expected correction in a warning letter",
          "Every callout — that an experience certificate is not a reference, that a verification letter "
          + "is not a guarantee of continued employment, that acknowledging a warning is not an admission, "
          + "and that full and final settlement is handled outside this system",
        ],
      },
      maxLength: copy.MAX_LEN,
    });
  });

  app.get("/api/v1/letter-copy/history", requireAuth, rbac.require("letter:read"), (req, res) => {
    res.json({
      versions: db.allLetterCopy().map((v) => ({
        version: v.version, note: v.note, createdAt: v.createdAt, createdByEmail: v.createdByEmail,
        changed: Object.entries(v.slots || {}).flatMap(([k, m]) => Object.keys(m || {}).map((s) => `${k}.${s}`)),
      })).reverse(),
    });
  });

  app.put("/api/v1/letter-copy", requireAuth, rbac.require("letter:copy"), (req, res) => {
    const slots = (req.body || {}).slots;
    if (!slots || typeof slots !== "object")
      return res.status(400).json({ error: "invalid", message: "slots must be an object of {kind: {slot: text}}." });

    // Empty string means "go back to the standard wording", so it is dropped
    // rather than stored as an override of nothing.
    //
    // Security phase 4 (#24): built on null-prototype objects. With a plain {},
    // a kind of "__proto__" made `cleaned[kind]` resolve to Object.prototype and
    // the next line wrote the slot into EVERY object in the process — before
    // validation ran, and invisibly to it, since the key never became an own
    // property. Here "__proto__" is an ordinary key, and validateAll refuses it.
    const cleaned = Object.create(null);
    for (const [kind, bySlot] of Object.entries(slots)) {
      for (const [slot, text] of Object.entries(bySlot && typeof bySlot === "object" ? bySlot : {})) {
        const t = String(text ?? "").trim();
        if (!t) continue;
        if (!cleaned[kind]) cleaned[kind] = Object.create(null);
        cleaned[kind][slot] = t;
      }
    }

    const problems = copy.validateAll(cleaned);
    if (problems.length)
      return res.status(400).json({ error: "invalid_copy", message: problems[0].message, problems });

    const active = db.activeLetterCopy();
    const version = (active ? active.version : 0) + 1;
    const record = {
      id: db.uid(), version, slots: cleaned,
      note: String((req.body || {}).note || "").trim().slice(0, 200) || null,
      createdAt: db.nowIso(),
      createdById: req.actor.id || null,
      createdByEmail: req.actor.email || null,
    };
    db.addLetterCopyVersion(record);

    const changed = Object.entries(cleaned).flatMap(([k, m]) => Object.keys(m).map((s) => `${k}.${s}`));
    audit.record(req, {
      action: "letter_copy.updated", subjectType: "letter_copy", subjectId: String(version),
      detail: `version ${version} — ${changed.length ? changed.join(", ") : "reset to standard wording"}`
        + (record.note ? ` (${record.note})` : ""),
    });
    res.status(201).json({ version, slots: copy.describe(cleaned) });
  });

  // Reverting is a forward step, never a rewrite.
  app.post("/api/v1/letter-copy/revert/:version", requireAuth, rbac.require("letter:copy"), (req, res) => {
    const target = db.findLetterCopy(req.params.version);
    if (!target && String(req.params.version) !== "0")
      return res.status(404).json({ error: "not_found", message: "No such copy version." });

    const active = db.activeLetterCopy();
    const version = (active ? active.version : 0) + 1;
    const slots = target ? target.slots : {};      // version 0 = built-in wording
    const record = {
      id: db.uid(), version, slots,
      note: `Reverted to version ${target ? target.version : 0}`,
      createdAt: db.nowIso(), createdById: req.actor.id || null, createdByEmail: req.actor.email || null,
    };
    db.addLetterCopyVersion(record);
    audit.record(req, {
      action: "letter_copy.reverted", subjectType: "letter_copy", subjectId: String(version),
      detail: `version ${version} restores the wording of version ${target ? target.version : 0}`,
    });
    res.status(201).json({ version, revertedTo: target ? target.version : 0 });
  });

  // Preview one kind with UNSAVED text, so wording can be read on the page
  // before it is committed to a version.
  app.post("/api/v1/letter-copy/preview/:kind", requireAuth, rbac.require("letter:copy"), (req, res) => {
    const kindKey = req.params.kind;
    const kind = letters.KINDS[kindKey];
    if (!kind) return res.status(404).json({ error: "not_found", message: "No such letter kind." });

    const draftSlots = (req.body || {}).slots || {};
    const problems = copy.validateAll(draftSlots);
    if (problems.length)
      return res.status(400).json({ error: "invalid_copy", message: problems[0].message, problems });

    const active = db.activeLetterCopy();
    const merged = Object.assign(Object.create(null), active ? active.slots : {});
    for (const [k, m] of Object.entries(draftSlots)) merged[k] = Object.assign(Object.create(null), merged[k] || {}, m);

    const org = organisation();
    if (!org.legalName) org.legalName = "Your company";
    let pdf;
    try {
      pdf = letters.render(kindKey, {
        emp: SPECIMEN_EMPLOYEE, org, draft: true,
        copyOverrides: merged,
        docNo: "DRAFT — NOT ISSUED",
        issuedOn: new Date().toISOString().slice(0, 10),
        employeeName: SPECIMEN_EMPLOYEE.name,
        params: SPECIMEN_PARAMS,
        signatoryName: org.signatoryName || null,
        signatoryRole: org.signatoryRole || null,
      });
    } catch (e) {
      return res.status(e.status || 500).json({ error: "render_failed", message: e.message });
    }

    audit.record(req, { action: "letter_copy.previewed", detail: `${kind.label} specimen` });
    res.writeHead(200, {
      "content-type": "application/pdf",
      "content-length": pdf.length,
      "content-disposition": `inline; filename="specimen-${kindKey}.pdf"`,
      "cache-control": "no-store, private",
    });
    res.end(pdf);
  });
}

module.exports = { register, SPECIMEN_EMPLOYEE, SPECIMEN_PARAMS };
