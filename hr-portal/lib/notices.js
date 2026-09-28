// J25 — the company notices register.
//
// A NOTICE IS NOT A LETTER. A letter (J17) is rendered by this portal, for one
// employee, and the register keeps its hash but not its bytes. A notice — an
// internship call, a holiday circular, a policy announcement — is addressed to
// nobody in particular, is drafted and signed OUTSIDE the portal with the
// Director's DSC, and is meant to be shown to anyone. So the register keeps the
// signed file itself: it is the company's copy of record, and there is nothing
// in it this service is not allowed to hold.
//
// THREE RULES THIS FILE ENFORCES
//
// 1. ONLY A VALIDLY SIGNED PDF IS RECORDED. The signature is checked by
//    lib/pdfSignature.js, and who signed it is read from the certificate rather
//    than typed in. An unsigned file, a file changed after signing, or one with
//    pages appended after the last signature is refused with the reason.
//
// 2. THE REFERENCE NUMBER IS THE ONE PRINTED ON THE NOTICE. The portal does not
//    mint one, because the number was fixed before the Director signed and the
//    signature covers it. It must be unique: two register entries under one
//    reference would make "which one did we issue?" unanswerable.
//
// 3. NOTHING IS DELETED. A notice that should not have gone out is WITHDRAWN
//    with a reason — the entry and the file stay, because the question a
//    register answers is "what did the company say, and when", and a withdrawn
//    notice was still said.
//
// Storage follows lib/resumes.js: bytes beside the store under a generated
// name, never served statically, read back only through an audited route.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { inspect } = require("./pdfSignature");
const { humanSize } = require("./resumes");

const MAX_BYTES = Number(process.env.HR_NOTICE_MAX_BYTES || 10 * 1024 * 1024);

const DIR = process.env.HR_NOTICE_DIR
  || path.join(process.env.HR_DATA_DIR || path.join(__dirname, "..", "data"), "notices");

const REF_RE = /^[A-Za-z0-9][A-Za-z0-9/_.\- ]{1,59}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function fail(status, code, message) {
  const e = new Error(message);
  e.status = status;
  e.code = code;
  return e;
}

const clean = (s) => String(s ?? "").trim();
const collapse = (s) => clean(s).replace(/\s+/g, " ");

/** Case- and space-insensitive form of a reference, for the uniqueness check. */
const refKey = (ref) => collapse(ref).toUpperCase();

/** Check the typed-in fields. Returns them cleaned; throws a 400 naming the field. */
function validateMeta(body = {}) {
  const refNo = collapse(body.refNo);
  const subject = collapse(body.subject);
  const noticeDate = clean(body.noticeDate);
  const note = clean(body.note);

  if (!REF_RE.test(refNo))
    throw fail(400, "invalid", "Enter the reference number printed on the notice (letters, numbers and / - _ . only).");
  if (!subject || subject.length > 200) throw fail(400, "invalid", "Enter the notice's subject, up to 200 characters.");
  if (!DATE_RE.test(noticeDate) || Number.isNaN(Date.parse(`${noticeDate}T00:00:00Z`)))
    throw fail(400, "invalid", "Enter the date printed on the notice.");
  if (note.length > 500) throw fail(400, "invalid", "Keep the note under 500 characters.");
  return { refNo, subject, noticeDate, note: note || null };
}

/**
 * Check the file and its signature. Returns the signature summary to store;
 * throws a 4xx whose message says what is wrong with the document.
 */
function checkFile(buffer) {
  if (!buffer || !buffer.length) throw fail(400, "empty_file", "The file you attached is empty.");
  if (buffer.length > MAX_BYTES)
    throw fail(413, "too_large", `The file is larger than ${Math.floor(MAX_BYTES / 1024 / 1024)} MB.`);
  if (buffer.subarray(0, 5).toString("latin1") !== "%PDF-")
    throw fail(415, "unsupported_file", "Attach the signed notice as a PDF.");

  const result = inspect(buffer);
  if (!result.valid) throw fail(422, "signature_invalid", result.problem);

  const s = result.primary;
  return {
    signerName: s.signer.commonName || s.name,
    signerOrganisation: s.signer.organisation,
    signerUnit: s.signer.unit,
    signedAt: s.signedAt,
    issuer: s.signer.issuer,
    certSerial: s.signer.serial,
    certValidFrom: s.signer.validFrom,
    certValidTo: s.signer.validTo,
    certFingerprint256: s.signer.fingerprint256,
    digest: s.signer.digest,
    subFilter: s.subFilter,
    reason: s.reason,
    location: s.location,
    count: result.signatures.length,
    // Said plainly on the record so nobody reads more into "valid" than it
    // means. See the header of lib/pdfSignature.js.
    chainChecked: false,
  };
}

/** Write the signed file. Returns the file record — never the bytes, never a path. */
function save(buffer, filename) {
  fs.mkdirSync(DIR, { recursive: true });
  const id = crypto.randomUUID();
  const storedAs = `${id}.pdf`;
  fs.writeFileSync(path.join(DIR, storedAs), buffer, { mode: 0o600 });
  return {
    storedAs,
    originalName: String(filename || "notice.pdf").slice(0, 160),
    bytes: buffer.length,
    size: humanSize(buffer.length),
    sha256: sha256(buffer),
  };
}

const sha256 = (buffer) => crypto.createHash("sha256").update(buffer).digest("hex");

/** Absolute path of a stored notice, or null. Takes the RECORD, never a name. */
function pathOf(file) {
  if (!file || !/^[0-9a-f-]{36}\.pdf$/i.test(file.storedAs || "")) return null;
  const full = path.join(DIR, file.storedAs);
  return fs.existsSync(full) ? full : null;
}

/** A filename for the download, built from the reference rather than the upload's name. */
const downloadName = (notice) => `${notice.refNo.replace(/[^A-Za-z0-9._-]+/g, "-")}.pdf`;

module.exports = { MAX_BYTES, DIR, validateMeta, checkFile, save, pathOf, sha256, refKey, downloadName };
