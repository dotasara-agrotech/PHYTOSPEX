// J08 — routes for the encrypted document vault. See lib/vault.js for the
// cryptography and what is deliberately never stored.
//
// Access, on the rule shared/data-classification.json sets for `restricted`:
//   • hr_admin only (vault:read / vault:write). A manager sees none of it.
//   • LISTING shows what is held, masked. Opening a file or revealing a full
//     identifier needs a fresh authenticator code (B06 step-up), and is audited
//     with the reason given — a stolen, still-signed-in laptop is not enough.
//   • The audit trail names the employee, the document type and the reason.
//     Never a value.
//   • A deleted file's bytes are destroyed; the record stays, marked deleted,
//     so the trail still explains what was held and when it went.
const db = require("../lib/db");
const rbac = require("../lib/rbac");
const vault = require("../lib/vault");
const { requireStepUp } = require("./auth");
const { readMultipart, UploadError } = require("../../shared/http/multipart");

const clean = (s) => String(s ?? "").trim();
const { VaultError } = vault;

/** A route body that turns VaultError into the status and message it carries. */
const guarded = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) {
    if (e instanceof VaultError) return res.status(e.status).json({ error: e.code, message: e.message });
    if (e instanceof UploadError) return res.status(e.status).json({ error: e.code, message: e.message });
    throw e;
  }
};

/** Refuse early and plainly when there is no key, before touching an upload. */
function needKey(req, res, next) {
  if (vault.configured()) return next();
  res.status(503).json({
    error: "vault_unconfigured",
    message: "The document vault has no encryption key, so it will not store or open anything. "
      + "Set HR_VAULT_KEY_FILE to a Secret Manager secret of at least 32 random characters.",
  });
}

function employeeOr404(req, res) {
  const emp = db.findEmployee(req.params.id);
  if (!emp) { res.status(404).json({ error: "not_found", message: "No such employee." }); return null; }
  return emp;
}

/** Metadata safe to show: no key material, no hash of an Aadhaar card to brute-force against. */
const publicFile = (f) => ({
  id: f.id, employeeId: f.employeeId, type: f.type, typeLabel: vault.DOC_TYPES[f.type] || f.type,
  filename: f.filename, mime: f.mime, bytes: f.bytes, note: f.note || null,
  uploadedAt: f.uploadedAt, uploadedByEmail: f.uploadedByEmail,
  deletedAt: f.deletedAt || null, deletedReason: f.deletedReason || null,
});

function maskedIdentifiers(employeeId) {
  const out = {};
  for (const rec of db.identifiersFor(employeeId)) {
    const def = vault.IDENTIFIERS[rec.field];
    if (!def) continue;
    let masked = "(sealed)";
    try { masked = def.mask(vault.openValue(rec.sealed, `${employeeId}:${rec.field}`)); } catch { masked = "(cannot open)"; }
    out[rec.field] = { masked, updatedAt: rec.updatedAt };
  }
  return out;
}

/** The reason for opening something restricted. Required, and it goes in the audit trail. */
function reasonOf(req, res) {
  const reason = clean((req.body && req.body.reason) || req.query.reason).slice(0, 200);
  if (reason.length < 4) {
    res.status(400).json({ error: "reason_required", message: "Say why you are opening this. It is recorded in the audit trail." });
    return null;
  }
  return reason;
}

function register(app, audit, requireAuth) {
  app.get("/api/v1/documents/status", requireAuth, rbac.require("vault:read"), (req, res) =>
    res.json({
      configured: vault.configured(),
      types: vault.DOC_TYPES,
      identifiers: Object.fromEntries(Object.entries(vault.IDENTIFIERS).map(([k, d]) => [k, { label: d.label, hint: d.hint }])),
      maxBytes: vault.MAX_BYTES,
    }));

  // --- one employee's vault: files and masked identifiers ---
  app.get("/api/v1/employees/:id/vault", requireAuth, rbac.require("vault:read"), needKey, guarded((req, res) => {
    const emp = employeeOr404(req, res);
    if (!emp) return;
    const files = db.vaultFilesFor(emp.id).map(publicFile);
    // Listing is a read of what is held (not of the values), and is audited as such.
    audit.record(req, { action: "vault.listed", subjectType: "employee", subjectId: emp.id, detail: `${files.length} file(s)` });
    res.json({ files, identifiers: maskedIdentifiers(emp.id) });
  }));

  // --- identifiers: set / clear ---
  app.put("/api/v1/employees/:id/identifiers", requireAuth, rbac.require("vault:write"), needKey, guarded((req, res) => {
    const emp = employeeOr404(req, res);
    if (!emp) return;
    const b = req.body || {};
    const changed = [];
    const problems = [];
    const pending = [];
    for (const [field, def] of Object.entries(vault.IDENTIFIERS)) {
      if (b[field] === undefined) continue;
      if (b[field] === null || clean(b[field]) === "") { pending.push([field, null]); changed.push(`${field} cleared`); continue; }
      const v = def.normalise(b[field]);
      if (!def.valid(v)) { problems.push(`${def.label}: ${def.hint}`); continue; }
      pending.push([field, vault.sealValue(v, `${emp.id}:${field}`)]);
      changed.push(field);
    }
    // All or nothing: a half-saved set of bank details is worse than none.
    if (problems.length) return res.status(400).json({ error: "invalid", message: problems.join(" "), problems });
    for (const [field, sealed] of pending) db.setIdentifier(emp.id, field, sealed, req.actor.email);
    if (changed.length)
      audit.record(req, { action: "vault.identifiers_updated", subjectType: "employee", subjectId: emp.id, detail: changed.join(", ") });
    res.json({ identifiers: maskedIdentifiers(emp.id), changed });
  }));

  // --- identifiers: reveal in full (step-up + reason) ---
  app.post("/api/v1/employees/:id/identifiers/reveal", requireAuth, rbac.require("vault:read"), requireStepUp, needKey,
    guarded((req, res) => {
      const emp = employeeOr404(req, res);
      if (!emp) return;
      const reason = reasonOf(req, res);
      if (!reason) return;
      const out = {};
      for (const rec of db.identifiersFor(emp.id))
        if (vault.IDENTIFIERS[rec.field]) out[rec.field] = vault.openValue(rec.sealed, `${emp.id}:${rec.field}`);
      audit.record(req, {
        action: "vault.identifiers_revealed", subjectType: "employee", subjectId: emp.id,
        fields: Object.keys(out), detail: `reason: ${reason}`,
      });
      res.set("cache-control", "no-store, private");
      res.json({ identifiers: out });
    }));

  // --- upload a file ---
  app.post("/api/v1/employees/:id/vault", requireAuth, rbac.require("vault:write"), needKey, guarded(async (req, res) => {
    const emp = employeeOr404(req, res);
    if (!emp) return;
    const parsed = await readMultipart(req, { limitBytes: vault.MAX_BYTES + 64 * 1024, maxFiles: 1, maxParts: 6, maxFieldBytes: 1024 });
    const type = clean(parsed.fields.type);
    if (!vault.DOC_TYPES[type])
      return res.status(400).json({ error: "invalid", message: `type must be one of ${Object.keys(vault.DOC_TYPES).join(", ")}.` });
    const file = parsed.files[0];
    if (!file) return res.status(400).json({ error: "invalid", message: "Attach the file." });

    const id = db.uid();
    const sealed = vault.sealFile(id, file.buffer);
    const rec = {
      id, employeeId: emp.id, type,
      // The name as uploaded, cut to something printable. It can itself carry
      // a name or number, so it is shown only inside the vault.
      filename: clean(file.filename).replace(/[^\w.\- ()]/g, "_").slice(0, 120) || `document.${sealed.ext}`,
      note: clean(parsed.fields.note).slice(0, 200) || null,
      ...sealed,
      uploadedAt: db.nowIso(), uploadedById: req.actor.id || null, uploadedByEmail: req.actor.email || null,
      deletedAt: null,
    };
    db.addVaultFile(rec);
    audit.record(req, {
      action: "vault.file_stored", subjectType: "employee", subjectId: emp.id,
      detail: `${vault.DOC_TYPES[type]}, ${Math.round(rec.bytes / 1024)} kB ${rec.mime}`,
    });
    res.status(201).json({ file: publicFile(rec) });
  }));

  // --- open a file (step-up + reason) ---
  app.post("/api/v1/documents/:fileId/open", requireAuth, rbac.require("vault:read"), requireStepUp, needKey,
    guarded((req, res) => {
      const rec = db.findVaultFile(req.params.fileId);
      if (!rec || rec.deletedAt) return res.status(404).json({ error: "not_found", message: "No such document." });
      const reason = reasonOf(req, res);
      if (!reason) return;
      const buf = vault.openFile(rec);
      audit.record(req, {
        action: "vault.file_opened", subjectType: "employee", subjectId: rec.employeeId,
        detail: `${vault.DOC_TYPES[rec.type] || rec.type} — reason: ${reason}`,
      });
      res.writeHead(200, {
        "content-type": rec.mime,
        "content-length": buf.length,
        "content-disposition": `inline; filename="${rec.filename.replace(/"/g, "")}"`,
        "cache-control": "no-store, private",
        "x-content-type-options": "nosniff",
      });
      res.end(buf);
    }));

  // --- delete a file: bytes destroyed, record kept ---
  app.delete("/api/v1/documents/:fileId", requireAuth, rbac.require("vault:write"), needKey, guarded((req, res) => {
    const rec = db.findVaultFile(req.params.fileId);
    if (!rec || rec.deletedAt) return res.status(404).json({ error: "not_found", message: "No such document." });
    const reason = reasonOf(req, res);
    if (!reason) return;
    vault.destroyFile(rec.id);
    const updated = db.updateVaultFile(rec.id, {
      deletedAt: db.nowIso(), deletedReason: reason, deletedByEmail: req.actor.email || null, crypto: null,
    });
    audit.record(req, {
      action: "vault.file_deleted", subjectType: "employee", subjectId: rec.employeeId,
      detail: `${vault.DOC_TYPES[rec.type] || rec.type} — reason: ${reason}`,
    });
    res.json({ file: publicFile(updated) });
  }));
}

module.exports = { register };
