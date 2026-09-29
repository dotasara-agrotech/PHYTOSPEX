// I30 for this portal — the company's own mark at the top of its letters.
//
// shared/pdf/layout.js has drawn `org.logo` since I30. Nothing here ever set
// it, so every letter this service has issued went out on a text-only
// letterhead. This is the missing half.
//
// ── WHY NOT THE SALES PORTAL'S docTheme VERBATIM ───────────────────────────
// That module keeps the image bytes in a settings ROW. On Postgres that is
// right. Here it would be wrong for a reason this service has already written
// down once: `data/hr-store.json` is rewritten IN FULL on every write, so a
// base64 logo in a setting would be re-serialised on every leave approval,
// every letter and every audit entry. lib/resumes.js made exactly this call,
// about exactly this store — the store is a few kilobytes and a logo is a few
// hundred, so putting one inside the other multiplies the cost of every write
// by a hundred and nobody would connect the slowness back to a logo upload.
//
// So: bytes beside the store like a résumé, metadata and a hash in the setting.
//
// ── WHY ITS OWN SETTING KEY, NOT A FIELD ON `organisation` ─────────────────
// PUT /api/v1/organisation rebuilds the record from the request body field by
// field. A `logo` living on that object would be silently dropped the first
// time somebody corrected a typo in the address — a trap that would look like
// "the logo disappeared by itself". Separate keys cannot collide.
//
// ── THE SIZE CEILING IS NOT ARBITRARY ──────────────────────────────────────
// server.js caps a JSON body at 256 kB and base64 inflates by 4/3. A raw cap
// above ~192 kB could therefore never be reached: the upload would 413 in
// express before any check below ran, and whoever uploaded would be told
// "request entity too large" instead of the actual limit. 160 kB raw is
// ~213 kB encoded and leaves room for the JSON envelope.
//
// A letterhead logo is drawn into 120×40pt. The real mark is 13 kB.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { decode, probe, ImageError } = require("../../shared/pdf/image");

const MAX_BYTES = 160 * 1024;
const MAX_DIM = 2000;

const DIR = process.env.HR_BRAND_DIR
  || path.join(process.env.HR_DATA_DIR || path.join(__dirname, "..", "data"), "brand");

class BrandMarkError extends Error {}

/**
 * One stored image: the logo, or the signatory's scanned signature. Same rules
 * for both — bytes beside the store, metadata under its own setting key, a
 * content-addressed filename — so the second is not a copy of the first that
 * drifts. `prefix` is part of the filename and of the path check in pathOf().
 */
function createStore({ setting, prefix }) {
  // Decoded images are cached by content hash: issuing a letter should not pay an
  // inflate and unfilter for a mark that has not changed since the last one.
  const cache = new Map();
  const SETTING = setting;

  /**
   * Validate an uploaded image. Accepts a data: URL or bare base64.
   * Throws BrandMarkError with a message meant to be read by whoever uploaded.
   */
  function prepare(input) {
    if (typeof input !== "string" || !input.trim()) throw new BrandMarkError("No image was supplied.");
    const b64 = input.replace(/^data:[^;,]*;base64,/, "").replace(/\s+/g, "");
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) throw new BrandMarkError("That does not decode as base64 image data.");

    let buf;
    try { buf = Buffer.from(b64, "base64"); } catch { throw new BrandMarkError("That does not decode as base64 image data."); }
    if (!buf.length) throw new BrandMarkError("The image is empty.");
    if (buf.length > MAX_BYTES)
      throw new BrandMarkError(`That image is ${Math.round(buf.length / 1024)} kB. The limit is ${MAX_BYTES / 1024} kB.`);

    let meta;
    try { meta = probe(buf); } catch (e) {
      // ImageError messages already say what to do about it ("re-save without
      // interlacing"), so they are worth passing through verbatim.
      throw new BrandMarkError(e instanceof ImageError ? e.message : "That image could not be read.");
    }
    if (meta.width > MAX_DIM || meta.height > MAX_DIM)
      throw new BrandMarkError(`That image is ${meta.width}x${meta.height}px. The limit is ${MAX_DIM}px on a side.`);

    const hash = crypto.createHash("sha256").update(buf).digest("hex");
    return {
      buf,
      record: {
        storedAs: `${prefix}-${hash.slice(0, 16)}.${meta.kind === "png" ? "png" : "jpg"}`,
        mime: meta.kind === "png" ? "image/png" : "image/jpeg",
        width: meta.width,
        height: meta.height,
        bytes: buf.length,
        hasAlpha: meta.hasAlpha,
        sha256: hash,
        uploadedAt: new Date().toISOString(),
      },
    };
  }

  /** The stored record, or null. Metadata only — never the bytes. */
  function current(db) {
    return db.getSetting(SETTING, null);
  }

  /**
   * Absolute path of the stored mark, or null.
   *
   * Takes the RECORD and re-checks the name it carries. The name is one we
   * generated, but it is read back out of a JSON file that other code writes, so
   * it is not trusted on the way out — the same rule resumes.js follows, and for
   * the same reason: this is where path traversal lives.
   */
  function pathOf(record) {
    if (!record || !record.storedAs) return null;
    if (!new RegExp(`^${prefix}-[0-9a-f]{16}\\.(png|jpg)$`).test(record.storedAs)) return null;
    const full = path.join(DIR, record.storedAs);
    return fs.existsSync(full) ? full : null;
  }

  /** Replace the mark, or clear it when `input` is null. Returns the record. */
  function set(db, input) {
    const previous = current(db);

    if (input == null) {
      if (previous) { const p = pathOf(previous); if (p) fs.rmSync(p, { force: true }); }
      db.setSetting(SETTING, null);
      cache.clear();
      return null;
    }

    const { buf, record } = prepare(input);
    fs.mkdirSync(DIR, { recursive: true });
    // mode 0600: readable by the service and nothing else on the box, as résumés are.
    fs.writeFileSync(path.join(DIR, record.storedAs), buf, { mode: 0o600 });

    // Remove the one it replaces, unless the same bytes were uploaded again —
    // the filename is content-addressed, so that is the same file.
    if (previous && previous.storedAs !== record.storedAs) {
      const old = pathOf(previous);
      if (old) fs.rmSync(old, { force: true });
    }

    db.setSetting(SETTING, record);
    cache.clear();
    return record;
  }

  /** The raw base64, for the settings screen's own preview. */
  function dataUrl(db) {
    const rec = current(db);
    const full = pathOf(rec);
    if (!full) return null;
    return `data:${rec.mime};base64,${fs.readFileSync(full).toString("base64")}`;
  }

  /**
   * The decoded image for a renderer, or null.
   *
   * A stored mark that no longer decodes is cached as null too, so a broken
   * upload costs one failed decode rather than one per letter forever.
   */
  function decoded(db) {
    const rec = current(db);
    if (!rec || !rec.sha256) return null;
    if (cache.has(rec.sha256)) return cache.get(rec.sha256);
    const full = pathOf(rec);
    let img = null;
    if (full) { try { img = decode(fs.readFileSync(full)); } catch { img = null; } }
    cache.set(rec.sha256, img);
    return img;
  }

  /** Drop the decode cache — used by tests. */
  const clearCache = () => cache.clear();

  return { SETTING, prepare, current, pathOf, set, dataUrl, decoded, clearCache };
}

const logo = createStore({ setting: "brandMark", prefix: "logo" });

/**
 * The authorised signatory's scanned signature, drawn on the signature rule of
 * every letter the company signs. Held apart from the logo because it is a
 * different thing to lose: whoever can replace it can change whose signature
 * the company's letters carry, so the route that sets it is audited on its own.
 */
const signature = createStore({ setting: "signatureMark", prefix: "sign" });

module.exports = {
  ...logo, DIR, MAX_BYTES, MAX_DIM, BrandMarkError, signature,
};
