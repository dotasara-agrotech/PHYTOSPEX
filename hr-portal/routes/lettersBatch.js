// J22 — issue one letter to many people, with one register entry each.
//
// ── WHY A ZIP AND NOT ONE MERGED PDF ───────────────────────────────────────
// The register keeps a SHA-256 per person so "is this the letter you sent me?"
// stays answerable years later. A merged PDF has bytes that match nobody's
// register entry, which would leave forty entries hashing a document that was
// never issued to anybody. So every letter is rendered as its own complete
// document, hashed, and the archive carries those exact bytes — extract one and
// its hash still verifies. shared/zip.js stores rather than deflates, partly
// because a PDF is already compressed and mostly because stored entries are
// what every unzip on earth reads.
//
// ── WHY THE WHOLE BATCH IS RENDERED TWICE ──────────────────────────────────
// A document number is printed ON the document, so it must be allocated before
// the render. Allocate-then-render means a template that throws on the
// thirty-first employee has already burned thirty-one numbers and left a gap in
// a compliance register — the same failure the invoice numbering was built to
// avoid. So the batch is rendered once as a DRY RUN with a placeholder number,
// which proves every letter in it can be produced, and only then are real
// numbers allocated and the letters rendered for issue. Two renders of a 4 kB
// document per person is nothing; a gap in the register is not.
//
// ── WHAT MAY BE BATCHED ────────────────────────────────────────────────────
// Only kinds marked `batch: true`, which today means the policy acknowledgement
// and the induction letter. The test is whether the PARAMETERS are the same for
// everybody: an offer letter's terms are individual, so batching one would mean
// sending forty people the same salary and designation. `money` kinds are
// refused outright as a second line of defence.
const crypto = require("crypto");

const db = require("../lib/db");
const rbac = require("../lib/rbac");
const letters = require("../lib/letters");
const { docNumberFor, organisation, declaredParams } = require("./letters");
const { zip, safeName } = require("../../shared/zip");

const MAX_BATCH = 200;
const clean = (s) => String(s ?? "").trim();

function register(app, audit, requireAuth) {
  app.get("/api/v1/letters/batch/kinds", requireAuth, rbac.require("letter:read"), (req, res) => {
    res.json({
      kinds: Object.entries(letters.KINDS)
        .filter(([, k]) => k.batch)
        .map(([key, k]) => ({
          key, label: k.label, title: k.title, series: k.series,
          needs: k.needs || [], optional: k.optional || [], summary: k.summary || null,
        })),
      max: MAX_BATCH,
    });
  });

  app.post("/api/v1/letters/batch", requireAuth, rbac.require("letter:issue"), (req, res) => {
    const b = req.body || {};
    const kindKey = clean(b.kind);
    const kind = letters.KINDS[kindKey];

    if (!kind) return res.status(400).json({ error: "unknown_kind", message: "No such letter kind." });
    if (!kind.batch)
      return res.status(400).json({
        error: "not_batchable",
        message: `A ${kind.label.toLowerCase()} states terms that belong to one person, so it cannot be issued `
          + "to a list. Issue it individually.",
      });
    // Belt and braces: a batch shares one set of parameters, so a money field
    // would put one person's figure on everybody's letter.
    if (kind.money)
      return res.status(400).json({ error: "not_batchable", message: "A document that carries compensation cannot be batched." });

    const ids = Array.isArray(b.employeeIds) ? [...new Set(b.employeeIds.map(clean).filter(Boolean))] : [];
    if (!ids.length) return res.status(400).json({ error: "invalid", message: "Choose at least one employee." });
    if (ids.length > MAX_BATCH)
      return res.status(400).json({ error: "too_many", message: `A batch is capped at ${MAX_BATCH} people; this one has ${ids.length}.` });

    // ── every employee is resolved BEFORE anything is issued ───────────────
    // A batch that stops halfway leaves some people with a letter and some
    // without, and no obvious way to tell which. Refusing the whole run and
    // naming the problem is the honest failure.
    const employees = [];
    const problems = [];
    for (const id of ids) {
      const emp = db.findEmployee(id);
      if (!emp) { problems.push({ employeeId: id, message: "No such employee." }); continue; }
      if (!rbac.visibleTo(req.actor, emp)) { problems.push({ employeeId: id, message: "Not visible to you." }); continue; }
      if (kind.requires && kind.requires.status && emp.status !== kind.requires.status)
        { problems.push({ employeeId: id, employeeCode: emp.empCode, message: kind.requires.why }); continue; }
      employees.push(emp);
    }
    if (problems.length)
      return res.status(400).json({
        error: "batch_refused",
        message: `Nothing was issued. ${problems.length} of ${ids.length} could not be sent this letter.`,
        problems,
      });

    // Only the fields this kind declares, as for a single letter: the register
    // stores these params, so anything else in the request stays out of it.
    const declared = declaredParams(kind, (b.params && typeof b.params === "object") ? b.params : {});
    if (declared.error) return res.status(400).json(declared.error);
    const params = declared.params;
    const missing = (kind.needs || []).filter((f) => !clean(params[f]));
    if (missing.length)
      return res.status(400).json({ error: "missing_params", message: `This letter needs ${missing.join(", ")}.`, missing });

    // Was db.getSetting("org"), a key nothing writes: batch letters went out
    // with no issuing entity, logo or signature on them.
    const org = organisation();
    if (!org.legalName)
      return res.status(409).json({
        error: "organisation_unconfigured",
        message: "The issuing entity is not configured. Set it under Documents → Letterhead first.",
      });
    const issuedOn = new Date().toISOString().slice(0, 10);
    const activeCopy = db.activeLetterCopy();
    const copyVersion = activeCopy ? activeCopy.version : 0;
    const baseCtx = {
      org, draft: false, issuedOn,
      copyOverrides: activeCopy ? activeCopy.slots : {},
      params,
      signatoryName: clean(b.signatoryName) || org.signatoryName || null,
      signatoryRole: clean(b.signatoryRole) || org.signatoryRole || null,
    };

    // ── dry run: prove the whole batch renders before burning a number ─────
    for (const emp of employees) {
      try {
        letters.render(kindKey, { ...baseCtx, emp, employeeName: emp.name, docNo: "DRY RUN" });
      } catch (e) {
        return res.status(422).json({
          error: "render_failed",
          message: `Nothing was issued. The letter for ${emp.empCode || emp.name} could not be produced: ${e.message}`,
          employeeId: emp.id,
        });
      }
    }

    // ── issue for real ────────────────────────────────────────────────────
    // The batch id is minted BEFORE the loop so it can be written with each
    // row. Patching it in afterwards would mean mutating objects the store
    // already handed out, which is how a change gets lost on the next write.
    const batchId = db.uid();
    const files = [];
    const issued = [];
    for (const emp of employees) {
      const numbering = docNumberFor(kind.series, issuedOn);
      const docNo = numbering.docNo;
      const pdf = letters.render(kindKey, { ...baseCtx, emp, employeeName: emp.name, docNo });
      const sha256 = crypto.createHash("sha256").update(pdf).digest("hex");

      db.addDocument({
        id: db.uid(),
        docNo, kind: kindKey, kindLabel: kind.label, series: kind.series, fy: numbering.fy,
        employeeId: emp.id, employeeCode: emp.empCode, employeeName: emp.name,
        issuedAt: db.nowIso(), issuedOn,
        issuedById: req.actor.id || null, issuedByEmail: req.actor.email || null,
        sha256, bytes: pdf.length,
        params, redactedParams: [],
        copyVersion,
        // Which run this came from, so a register of 200 near-identical rows
        // reads back as "the September policy send" rather than 200 unrelated
        // letters that happen to share a minute.
        batchId,
        revokedAt: null,
      });

      files.push({ name: `${safeName(docNo.replace(/\//g, "-"))} ${safeName(emp.name)}.pdf`, data: pdf });
      issued.push({ employeeId: emp.id, employeeCode: emp.empCode, employeeName: emp.name, docNo, sha256 });
    }

    audit.record(req, {
      action: "letter.batch_issued",
      subjectType: "letter_batch",
      subjectId: batchId,
      detail: `${kind.label} — ${issued.length} issued, ${issued[0].docNo} to ${issued[issued.length - 1].docNo}`
        + ` (copy version ${copyVersion})`,
    });

    const archive = zip(files);
    const stamp = `${kind.series}-${issuedOn}`;
    res.writeHead(200, {
      "content-type": "application/zip",
      "content-length": archive.length,
      "content-disposition": `attachment; filename="${stamp}-${issued.length}-letters.zip"`,
      "cache-control": "no-store, private",
      "x-batch-id": batchId,
      "x-batch-count": String(issued.length),
      "x-copy-version": String(copyVersion),
    });
    res.end(archive);
  });
}

module.exports = { register, MAX_BATCH };
