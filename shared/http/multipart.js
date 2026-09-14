// multipart/form-data reader — the one upload path in the platform.
//
// WHY THIS EXISTS RATHER THAN `multer`
// The three portals run on express and nothing else. Every other primitive this
// codebase needed and did not have — TOTP, the PDF writer, the zip writer — was
// written here rather than pulled in, because a dependency on the upload path is
// a dependency that parses attacker-controlled bytes before any of our code runs.
// This file is ~150 lines and does exactly one thing.
//
// THE THREE PROPERTIES THAT MATTER, and each is a real failure mode:
//
//   1. THE CAP IS ENFORCED WHILE READING, NOT AFTER. The naive version buffers
//      the whole request and then checks the length — which means a 2 GB POST
//      has already been read into memory by the time it is rejected. Here the
//      running total is checked on every chunk and the socket is destroyed the
//      moment it is exceeded, so the cost of an oversized upload is bounded by
//      one chunk, not by the attacker's patience.
//
//   2. `Content-Length` IS NOT TRUSTED. It is a claim by the client. It is used
//      only as an early "don't even start" check; the real limit is the byte
//      counter. A request that lies about its length is still cut off.
//
//   3. A PART'S DECLARED CONTENT-TYPE IS NOT EVIDENCE. This module reports what
//      the client said; it does not believe it. Sniffing the actual bytes is the
//      caller's job (see hr-portal/lib/resumes.js), because what counts as an
//      acceptable file differs per call site.
//
// Filenames come back reduced to a display label (see safeFilename). They are
// display data — NEVER build a filesystem path out of one. The caller names the
// file it writes; hr-portal/lib/resumes.js uses a generated UUID.
const BOUNDARY_RE = /boundary=(?:"([^"]+)"|([^;]+))/i;

class UploadError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Pull the boundary out of the Content-Type header, or null if this is not multipart. */
function boundaryOf(contentType) {
  const ct = String(contentType || "");
  if (!/^multipart\/form-data/i.test(ct)) return null;
  const m = BOUNDARY_RE.exec(ct);
  const b = m && (m[1] || m[2]);
  return b ? b.trim() : null;
}

/**
 * Read the request body, capped.
 *
 * Resolves with a Buffer. Rejects with UploadError(413) the instant the cap is
 * passed — the request is destroyed rather than drained, so the sender stops.
 */
function readCapped(req, limitBytes) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers["content-length"] || 0);
    // An honest oversized upload is refused before a single byte is read. A
    // dishonest one is caught by the counter below.
    if (declared && declared > limitBytes)
      return reject(new UploadError(413, "too_large", `The upload is larger than the ${Math.floor(limitBytes / 1024 / 1024)} MB limit.`));

    const chunks = [];
    let total = 0;
    let done = false;
    const finish = (fn, arg) => {
      if (done) return;
      done = true;
      fn(arg);
    };

    req.on("data", (c) => {
      if (done) return;
      total += c.length;
      if (total > limitBytes) {
        // Stop the sender. Without this the client keeps pushing bytes at a
        // request nobody is reading any more.
        req.destroy();
        return finish(reject, new UploadError(413, "too_large", `The upload is larger than the ${Math.floor(limitBytes / 1024 / 1024)} MB limit.`));
      }
      chunks.push(c);
    });
    req.on("end", () => finish(resolve, Buffer.concat(chunks, total)));
    req.on("error", (e) => finish(reject, new UploadError(400, "read_failed", e.message)));
    req.on("aborted", () => finish(reject, new UploadError(400, "aborted", "The upload was interrupted.")));
  });
}

/** Parse one part's raw header block into a lower-cased map. */
function headersOf(raw) {
  const out = {};
  for (const line of raw.split("\r\n")) {
    const i = line.indexOf(":");
    if (i === -1) continue;
    out[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  return out;
}

/**
 * Reduce an uploaded filename to a safe DISPLAY label.
 *
 * This is belt and braces, not the control. The control is that no caller ever
 * builds a filesystem path out of this — hr-portal/lib/resumes.js writes every
 * file under a UUID it generates. But the label is shown to staff and written
 * into the CSV export, so it is cleaned rather than passed through: separators
 * and control characters go, and runs of dots collapse, which is what turns
 * `../../../../etc/passwd` into `etc.passwd` rather than `........etcpasswd`.
 */
function safeFilename(raw) {
  return String(raw)
    .replace(/[\\/\x00-\x1f\x7f]+/g, ".") // separators and control characters
    .replace(/\.{2,}/g, ".")              // nothing that reads as traversal
    .replace(/^[.\s]+|[.\s]+$/g, "")      // no leading or trailing dot or space
    .trim()
    .slice(0, 160);
}

/** `form-data; name="resume"; filename="cv.pdf"` → { name, filename } */
function dispositionOf(value) {
  const name = /;\s*name="([^"]*)"/i.exec(value || "");
  const file = /;\s*filename="([^"]*)"/i.exec(value || "");
  return {
    name: name ? name[1] : null,
    filename: file ? safeFilename(file[1]) : null,
  };
}

/**
 * Read a multipart/form-data request.
 *
 * @param req                  the express/node request (unread)
 * @param opts.limitBytes      hard cap on the WHOLE request
 * @param opts.maxFiles        how many file parts are allowed
 * @param opts.maxParts        how many parts in total
 * @param opts.maxFieldBytes   cap on any single non-file value
 * @returns { fields, files }  fields is { name: string }, files is
 *                             [{ field, filename, contentType, buffer }]
 */
async function readMultipart(req, opts = {}) {
  const {
    limitBytes = 5 * 1024 * 1024,
    maxFiles = 1,
    maxParts = 40,
    maxFieldBytes = 16 * 1024,
  } = opts;

  const boundary = boundaryOf(req.headers["content-type"]);
  if (!boundary)
    throw new UploadError(415, "not_multipart", "This endpoint expects a multipart/form-data submission.");

  const body = await readCapped(req, limitBytes);

  // Prefixing CRLF lets the first delimiter be found by the same search as
  // every other one, instead of special-casing the start of the body.
  const buf = Buffer.concat([Buffer.from("\r\n"), body]);
  const delim = Buffer.from(`\r\n--${boundary}`);

  const fields = Object.create(null);
  const files = [];
  let parts = 0;
  let at = buf.indexOf(delim);
  if (at === -1) throw new UploadError(400, "malformed", "The upload was not readable.");

  while (at !== -1) {
    let start = at + delim.length;
    // "--" here marks the closing delimiter: the body is finished.
    if (buf[start] === 0x2d && buf[start + 1] === 0x2d) break;
    // Skip the CRLF that follows the delimiter line.
    if (buf[start] === 0x0d && buf[start + 1] === 0x0a) start += 2;

    const next = buf.indexOf(delim, start);
    if (next === -1) throw new UploadError(400, "malformed", "The upload ended mid-part.");

    if (++parts > maxParts) throw new UploadError(400, "too_many_parts", "The submission has too many parts.");

    const headEnd = buf.indexOf("\r\n\r\n", start);
    if (headEnd === -1 || headEnd > next) throw new UploadError(400, "malformed", "A part of the upload had no headers.");

    const head = headersOf(buf.slice(start, headEnd).toString("utf8"));
    const { name, filename } = dispositionOf(head["content-disposition"]);
    const content = buf.slice(headEnd + 4, next);

    if (name) {
      if (filename !== null) {
        if (files.length >= maxFiles) throw new UploadError(400, "too_many_files", "Only one file may be attached.");
        // A file input submitted with nothing chosen still sends a part, with an
        // empty filename and no bytes. That is "no file", not a broken upload.
        if (filename || content.length) {
          files.push({
            field: name,
            filename: filename || "upload",
            // What the CLIENT claims. Never treated as proof of anything.
            contentType: (head["content-type"] || "application/octet-stream").split(";")[0].trim(),
            buffer: content,
          });
        }
      } else {
        if (content.length > maxFieldBytes)
          throw new UploadError(413, "field_too_large", `The value of "${name}" is too long.`);
        fields[name] = content.toString("utf8");
      }
    }
    at = next;
  }

  return { fields, files };
}

module.exports = { readMultipart, readCapped, boundaryOf, safeFilename, UploadError };
