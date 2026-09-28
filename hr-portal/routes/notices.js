// J25 — the company notices register. See lib/notices.js for what a notice is
// and the three rules the register keeps.
//
// MULTIPART, NOT JSON. A signed notice is tens to hundreds of kilobytes, and
// express.json is capped at 256 kB for every other route in this service. The
// upload is read by shared/http/multipart.js, which caps it WHILE reading, so
// raising the JSON limit for everyone to fit one screen was never needed.
const db = require("../lib/db");
const rbac = require("../lib/rbac");
const notices = require("../lib/notices");
const { readMultipart, UploadError } = require("../../shared/http/multipart");

const clean = (s) => String(s ?? "").trim();

/** An entry as the API shows it: no storage name, which is ours alone. */
function view(n) {
  const { storedAs, ...file } = n.file || {};
  return { ...n, file };
}

function register(app, audit, requireAuth) {
  app.get("/api/v1/notices", requireAuth, rbac.require("notice:read"), (req, res) => {
    const list = db.allNotices().map(view);
    audit.record(req, { action: "notice.register_viewed", detail: `${list.length} entries` });
    res.json({ notices: list, count: list.length, maxBytes: notices.MAX_BYTES });
  });

  app.post("/api/v1/notices", requireAuth, rbac.require("notice:record"), async (req, res) => {
    let parsed;
    try {
      parsed = await readMultipart(req, {
        limitBytes: notices.MAX_BYTES + 64 * 1024,
        maxFiles: 1,
        maxParts: 8,
        maxFieldBytes: 4 * 1024,
      });
    } catch (e) {
      const status = e instanceof UploadError ? e.status : 400;
      return res.status(status).json({ error: e.code || "invalid_upload", message: e.message });
    }

    try {
      const meta = notices.validateMeta(parsed.fields);
      const upload = parsed.files[0];
      if (!upload) return res.status(400).json({ error: "invalid", message: "Attach the signed notice." });

      const key = notices.refKey(meta.refNo);
      if (db.allNotices().some((n) => n.refKey === key))
        return res.status(409).json({ error: "duplicate_ref", message: `${meta.refNo} is already on the register.` });
      const hash = notices.sha256(upload.buffer);
      const same = db.allNotices().find((n) => n.file && n.file.sha256 === hash);
      if (same)
        return res.status(409).json({ error: "duplicate_file", message: `This exact file is already recorded as ${same.refNo}.` });

      let signature;
      try {
        signature = notices.checkFile(upload.buffer);
      } catch (e) {
        // A refused signature is worth an audit line: somebody tried to put a
        // document on the company's record that did not check out.
        if (e.code === "signature_invalid")
          audit.record(req, { action: "notice.refused", outcome: "denied", detail: `${meta.refNo}: ${e.message}` });
        throw e;
      }

      const file = notices.save(upload.buffer, upload.filename);
      const entry = db.addNotice({
        id: db.uid(),
        refNo: meta.refNo,
        refKey: key,
        subject: meta.subject,
        noticeDate: meta.noticeDate,
        note: meta.note,
        file,
        signature,
        recordedAt: db.nowIso(),
        recordedById: req.actor.id || null,
        recordedByEmail: req.actor.email || null,
        withdrawnAt: null,
        withdrawnReason: null,
        withdrawnByEmail: null,
      });
      audit.record(req, {
        action: "notice.recorded",
        subjectType: "notice",
        subjectId: entry.id,
        detail: `${entry.refNo} — signed by ${signature.signerName} — sha256 ${file.sha256.slice(0, 16)}`,
      });
      res.status(201).json({ notice: view(entry) });
    } catch (e) {
      if (!e.status) throw e;
      res.status(e.status).json({ error: e.code || "invalid", message: e.message });
    }
  });

  // --- the signed file itself ---
  app.get("/api/v1/notices/:id/file", requireAuth, rbac.require("notice:read"), (req, res) => {
    const n = db.findNotice(req.params.id);
    if (!n) return res.status(404).json({ error: "not_found" });
    const full = notices.pathOf(n.file);
    if (!full) {
      audit.record(req, {
        action: "notice.file_missing", subjectType: "notice", subjectId: n.id, outcome: "error",
        detail: `${n.refNo} is recorded but not on disk`,
      });
      return res.status(410).json({
        error: "file_gone",
        message: "The notice is recorded but its file is no longer on disk. Container storage is ephemeral until D01 — see the Dockerfile.",
      });
    }
    audit.record(req, { action: "notice.downloaded", subjectType: "notice", subjectId: n.id, detail: n.refNo });
    res.set({
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="${notices.downloadName(n)}"`,
      "x-content-type-options": "nosniff",
      "cache-control": "no-store",
    });
    res.sendFile(full);
  });

  // --- verify a copy somebody has produced ---
  // The browser hashes the file and asks this, so the copy never has to be
  // uploaded to be checked. Same shape as /api/v1/letters/verify.
  app.get("/api/v1/notices/verify/:sha256", requireAuth, rbac.require("notice:read"), (req, res) => {
    const hash = clean(req.params.sha256).toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(hash)) return res.status(400).json({ error: "invalid", message: "That is not a SHA-256 hash." });
    const hit = db.allNotices().find((n) => n.file && n.file.sha256 === hash);
    audit.record(req, { action: "notice.verified", detail: hit ? `matched ${hit.refNo}` : "no match" });
    if (!hit) return res.json({ recorded: false, message: "This file does not match any notice on the register." });
    res.json({
      recorded: true,
      notice: { id: hit.id, refNo: hit.refNo, subject: hit.subject, noticeDate: hit.noticeDate, withdrawnAt: hit.withdrawnAt },
      message: hit.withdrawnAt
        ? `This is ${hit.refNo}, but it was WITHDRAWN on ${hit.withdrawnAt.slice(0, 10)}.`
        : `This is ${hit.refNo}, exactly as recorded.`,
    });
  });

  app.post("/api/v1/notices/:id/withdraw", requireAuth, rbac.require("notice:record"), (req, res) => {
    const n = db.findNotice(req.params.id);
    if (!n) return res.status(404).json({ error: "not_found" });
    if (n.withdrawnAt) return res.status(409).json({ error: "already_withdrawn", message: `${n.refNo} is already withdrawn.` });
    const reason = clean((req.body || {}).reason);
    if (!reason || reason.length > 500)
      return res.status(400).json({ error: "invalid", message: "Say why the notice is being withdrawn." });
    const updated = db.updateNotice(n.id, {
      withdrawnAt: db.nowIso(), withdrawnReason: reason, withdrawnByEmail: req.actor.email || null,
    });
    audit.record(req, { action: "notice.withdrawn", subjectType: "notice", subjectId: n.id, detail: `${n.refNo}: ${reason}` });
    res.json({ notice: view(updated) });
  });
}

module.exports = { register };
