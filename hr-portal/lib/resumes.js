// J09 — résumé storage. The only file this service accepts from the public.
//
// WHERE THE FILES GO, AND WHY NOT IN THE STORE
// `data/hr-store.json` is rewritten in full on every write (see lib/db.js). A
// base64 résumé in that file would be re-serialised on every leave approval and
// every audit entry, so a hundred applications would make the whole portal slow
// in a way nobody would connect back to hiring. Files live beside the store, in
// their own directory, and the record keeps only a reference and a hash.
//
// FIVE RULES, each one a thing that goes wrong if it is missing:
//
//  1. THE DECLARED CONTENT-TYPE IS NOT EVIDENCE. `Content-Type: application/pdf`
//     is whatever the client typed. The first bytes are checked against the
//     format that was claimed, so an .exe renamed to .pdf is refused.
//
//  2. THE STORED NAME IS OURS, NOT THEIRS. The file is written under a fresh
//     UUID. The applicant's filename is kept as a display label only, so no part
//     of an attacker-supplied string ever reaches a filesystem path — this is
//     where path traversal lives, and the way to not have it is to not build a
//     path out of their input at all.
//
//  3. NOTHING IS SERVED STATICALLY. The directory is not behind express.static
//     and must never be. A résumé is read back through an authenticated,
//     RBAC-checked, audited route that streams it as an attachment.
//
//  4. DELETING AN APPLICATION DELETES THE FILE. A DPDP erasure that leaves the
//     CV on disk has not erased anything.
//
//  5. THE HASH IS KEPT. Two people submitting byte-identical files is a signal
//     worth having, and it lets a file be checked against the record later.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

/** 5 MB — the figure the careers page states to the applicant. */
const MAX_BYTES = Number(process.env.CAREERS_RESUME_MAX_BYTES || 5 * 1024 * 1024);

const DIR = process.env.HR_RESUME_DIR
  || path.join(process.env.HR_DATA_DIR || path.join(__dirname, "..", "data"), "resumes");

/**
 * What may be uploaded, and how each is recognised on sight.
 *
 * DOC and DOCX share their signatures with every other OLE2 and ZIP file
 * respectively — that is a property of the formats, not a gap here. The check
 * that matters is the one that refuses everything NOT on this list.
 */
const ACCEPTED = [
  { ext: "pdf", mimes: ["application/pdf"], magic: [[0x25, 0x50, 0x44, 0x46]] }, // %PDF
  {
    ext: "docx",
    mimes: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
    magic: [[0x50, 0x4b, 0x03, 0x04], [0x50, 0x4b, 0x05, 0x06]], // PK.. (zip container)
  },
  {
    ext: "doc",
    mimes: ["application/msword"],
    magic: [[0xd0, 0xcf, 0x11, 0xe0]], // OLE2 compound file
  },
];

const ACCEPT_ATTR = ".pdf,.doc,.docx";

function fail(status, code, message) {
  const e = new Error(message);
  e.status = status;
  e.code = code;
  return e;
}

const startsWith = (buf, sig) => sig.every((b, i) => buf[i] === b);

/**
 * Decide what a file actually is.
 *
 * The extension and the declared type are both hints; the bytes decide. A file
 * whose bytes match nothing accepted is refused, and the message says what is
 * allowed rather than just "invalid".
 */
function identify(buffer, filename, declaredType) {
  if (!buffer || !buffer.length) throw fail(400, "empty_file", "The file you attached is empty.");
  if (buffer.length > MAX_BYTES)
    throw fail(413, "too_large", `Your file is larger than ${Math.floor(MAX_BYTES / 1024 / 1024)} MB.`);

  const ext = String(filename || "").toLowerCase().split(".").pop();
  const byBytes = ACCEPTED.find((a) => a.magic.some((sig) => startsWith(buffer, sig)));

  if (!byBytes)
    throw fail(415, "unsupported_file", "Attach a PDF, DOC or DOCX file. That file is not one of those.");

  // A .pdf whose bytes are a zip is either a mistake or an attempt. Either way
  // the answer is the same: say what was actually seen, and refuse it.
  if (ACCEPTED.find((a) => a.ext === ext) !== byBytes)
    throw fail(415, "type_mismatch", `That file is named .${ext || "?"} but its contents are a ${byBytes.ext.toUpperCase()} file. Re-save it and try again.`);

  return {
    ext: byBytes.ext,
    // OUR determination, not the client's claim.
    mime: byBytes.mimes[0],
    declaredType: String(declaredType || "").slice(0, 100) || null,
  };
}

/** Human-readable, for the portal list. */
function humanSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} kB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Write a résumé to disk.
 *
 * Returns the record to store on the application — never the bytes, and never a
 * path the caller could be tempted to hand to a client.
 */
function save(buffer, filename, declaredType) {
  const kind = identify(buffer, filename, declaredType);
  fs.mkdirSync(DIR, { recursive: true });

  const id = crypto.randomUUID();
  const storedAs = `${id}.${kind.ext}`;
  // mode 0600: the file is readable by the service and nothing else on the box.
  fs.writeFileSync(path.join(DIR, storedAs), buffer, { mode: 0o600 });

  return {
    id,
    storedAs,
    // Display only. Kept because "Ronak_Dotasara_CV.pdf" is useful to a human
    // reading the list, and it is never used to build a path.
    originalName: String(filename || "resume").slice(0, 160),
    mime: kind.mime,
    declaredType: kind.declaredType,
    bytes: buffer.length,
    size: humanSize(buffer.length),
    sha256: crypto.createHash("sha256").update(buffer).digest("hex"),
    uploadedAt: new Date().toISOString(),
  };
}

/** Absolute path of a stored résumé, or null. Takes the RECORD, never a name. */
function pathOf(record) {
  if (!record || !record.storedAs) return null;
  // The stored name is one we generated, but it is read back out of a JSON file
  // that other code writes, so it is re-checked rather than trusted.
  if (!/^[0-9a-f-]{36}\.(pdf|doc|docx)$/i.test(record.storedAs)) return null;
  const full = path.join(DIR, record.storedAs);
  return fs.existsSync(full) ? full : null;
}

/** Remove a résumé from disk. Returns whether a file was actually deleted. */
function remove(record) {
  const full = pathOf(record);
  if (!full) return false;
  fs.rmSync(full, { force: true });
  return true;
}

/**
 * Security phase 4 (#27): a Content-Disposition value for an applicant's own
 * filename.
 *
 * The name is theirs, so it is output, and output is encoded for where it goes.
 * Node refuses any header character above U+00FF, so "आशा_CV.pdf" used to throw
 * ERR_INVALID_CHAR and the résumé could not be opened at all. RFC 6266: an
 * ASCII `filename=` for old clients, and `filename*=UTF-8''…` carrying the real
 * name for everything else.
 */
function contentDisposition(name, type = "attachment") {
  const raw = String(name || "resume").replace(/[\x00-\x1f\x7f]/g, "").slice(0, 160) || "resume";
  const ascii = raw.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  const encoded = encodeURIComponent(raw).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

module.exports = { MAX_BYTES, ACCEPTED, ACCEPT_ATTR, DIR, identify, save, pathOf, remove, humanSize, contentDisposition };
