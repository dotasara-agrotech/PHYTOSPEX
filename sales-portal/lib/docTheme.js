// I30 — the deployment's own marks on its documents: a logo for the letterhead,
// a signature for the panel above the rule, and a per-document footer note.
//
// WHY THE BYTES LIVE IN THEIR OWN SETTING ROWS. A logo is a few hundred
// kilobytes; footer notes are a few hundred bytes. Putting them in one JSON
// value would mean every rendered document dragging the images out of Postgres
// to read a jurisdiction line. So `docTheme` holds the small stuff plus a
// content hash per image, and `docThemeLogo` / `docThemeSignature` hold the
// base64 alone — fetched only when the hash is one the decode cache has not
// already seen.
//
// BANK DETAILS ARE NOT HERE. `company.bank` has existed on PUT /api/v1/company
// since I01; it was simply never rendered. Giving it a second home in the theme
// would have made two places to change it and one of them wrong. I30 renders
// the field that already exists.
//
// ⚠ THE SIGNATURE IS THE SENSITIVE ONE. It is a person's actual mark, stored so
// it can be stamped on documents automatically. Anyone who can read this table
// can lift it and sign anything. Hence: writing it needs `staff:manage`, it is
// never included in any public projection (K20's warranty card is built from
// publicFields and cannot reach it), and the API returns metadata — never the
// bytes — unless the caller explicitly asks for the image itself.

const crypto = require("node:crypto");
const { getSetting, setSetting } = require("./db");
const { decode, probe, ImageError } = require("../../shared/pdf/image");

/** Hard ceilings. A letterhead does not need a 4000px logo, and a settings row
 *  is not a file store — anything bigger is a mistake, not a preference.
 *
 *  320 kB is not a round number by accident. The router caps a request body at
 *  512 kB (lib/http.js MAX_BODY) and base64 inflates by 4/3, so a raw cap of
 *  512 kB could never be reached: the upload would 413 in the router before any
 *  of the checks below ran, and the person uploading would get "Body too large"
 *  instead of a message telling them the actual limit. 320 kB raw is ~427 kB
 *  encoded, which leaves room for the JSON envelope. */
const MAX_BYTES = 320 * 1024;
const MAX_DIM = 3000;

/** The documents that can carry their own footer note. */
const DOC_KINDS = ["default", "invoice", "challan", "packing", "warranty", "receipt", "statement"];
const MAX_NOTE = 300;

const SLOTS = { logo: "docThemeLogo", signature: "docThemeSignature" };
// Security phase 4 (#24): SLOTS is indexed by values that arrive in a
// request. With Object.prototype behind it, "constructor" or "toString" would
// pass as valid keys. No prototype, no inherited keys.
// `slot in SLOTS` was true for "constructor" and "__proto__", so either could be
// written as an image slot. Object.hasOwn is the check now.
Object.setPrototypeOf(SLOTS, null);
const isSlot = (slot) => Object.hasOwn(SLOTS, String(slot));

// Decoded images are cached by content hash: a document render should not pay
// an inflate + unfilter for a logo that has not changed since the last one.
const cache = new Map();

class ThemeError extends Error {}

/**
 * Validate an uploaded image and return the record to store.
 * Accepts a data: URL or bare base64. Throws ThemeError with a message meant
 * to be shown to whoever is uploading.
 */
function prepareUpload(input) {
  if (typeof input !== "string" || !input.trim()) throw new ThemeError("No image was supplied.");
  const b64 = input.replace(/^data:[^;,]*;base64,/, "").replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) throw new ThemeError("That does not decode as base64 image data.");

  let buf;
  try { buf = Buffer.from(b64, "base64"); } catch { throw new ThemeError("That does not decode as base64 image data."); }
  if (!buf.length) throw new ThemeError("The image is empty.");
  if (buf.length > MAX_BYTES)
    throw new ThemeError(`That image is ${Math.round(buf.length / 1024)} kB. The limit is ${MAX_BYTES / 1024} kB.`);

  let meta;
  try { meta = probe(buf); } catch (e) {
    // ImageError messages already say what to do about it ("re-save without
    // interlacing"), so they are worth passing through verbatim.
    throw new ThemeError(e instanceof ImageError ? e.message : "That image could not be read.");
  }
  if (meta.width > MAX_DIM || meta.height > MAX_DIM)
    throw new ThemeError(`That image is ${meta.width}×${meta.height}px. The limit is ${MAX_DIM}px on a side.`);

  return {
    b64,
    record: {
      mime: meta.kind === "png" ? "image/png" : "image/jpeg",
      width: meta.width,
      height: meta.height,
      bytes: buf.length,
      hasAlpha: meta.hasAlpha,
      hash: crypto.createHash("sha256").update(buf).digest("hex").slice(0, 16),
    },
  };
}

/** The stored theme, images as metadata only. Safe to hand to the UI. */
async function getTheme() {
  const t = (await getSetting("docTheme", null)) || {};
  return {
    logo: t.logo || null,
    signature: t.signature || null,
    signatory: t.signatory || null,
    footerNotes: t.footerNotes || {},
  };
}

/** Replace one image slot, or clear it when `input` is null. */
async function setImage(slot, input) {
  if (!isSlot(slot)) throw new ThemeError(`Unknown image slot "${slot}".`);
  const theme = (await getSetting("docTheme", null)) || {};
  if (input == null) {
    delete theme[slot];
    await setSetting("docTheme", theme);
    await setSetting(SLOTS[slot], null);
    return null;
  }
  const { b64, record } = prepareUpload(input);
  theme[slot] = record;
  await setSetting(SLOTS[slot], b64);
  await setSetting("docTheme", theme);
  return record;
}

/** The raw base64 for a slot — for the settings screen's own preview. */
async function getImageData(slot) {
  if (!isSlot(slot)) throw new ThemeError(`Unknown image slot "${slot}".`);
  return (await getSetting(SLOTS[slot], null)) || null;
}

/** Footer notes and the signatory's printed name/role. */
async function setText({ footerNotes, signatory }) {
  const theme = (await getSetting("docTheme", null)) || {};
  if (footerNotes !== undefined) {
    const clean = {};
    for (const [k, v] of Object.entries(footerNotes || {})) {
      if (!DOC_KINDS.includes(k)) throw new ThemeError(`"${k}" is not a document kind.`);
      const s = String(v ?? "").replace(/\s+/g, " ").trim();
      if (s.length > MAX_NOTE) throw new ThemeError(`The ${k} footer note is ${s.length} characters; the limit is ${MAX_NOTE}.`);
      if (s) clean[k] = s;
    }
    theme.footerNotes = clean;
  }
  if (signatory !== undefined) {
    theme.signatory = signatory
      ? {
        name: String(signatory.name || "").trim().slice(0, 80) || null,
        role: String(signatory.role || "").trim().slice(0, 80) || null,
      }
      : null;
  }
  await setSetting("docTheme", theme);
  return getTheme();
}

/** Decode one slot's image, using the content-hash cache. */
async function decodedImage(slot, theme) {
  const rec = theme && theme[slot];
  if (!rec || !rec.hash) return null;
  if (cache.has(rec.hash)) return cache.get(rec.hash);
  const b64 = await getImageData(slot);
  if (!b64) return null;
  let img = null;
  try { img = decode(Buffer.from(b64, "base64")); } catch { img = null; }
  // A stored image that no longer decodes is cached as null too, so a broken
  // upload costs one failed decode rather than one per document forever.
  cache.set(rec.hash, img);
  return img;
}

/**
 * Everything a renderer needs, images already decoded:
 *   { logo, signature, signatory, note(kind) }
 * `kind` falls back to the `default` note, so a deployment can set one line for
 * every document and override only where it differs.
 */
async function forRender() {
  const theme = await getTheme();
  const [logo, signature] = await Promise.all([
    decodedImage("logo", theme),
    decodedImage("signature", theme),
  ]);
  const notes = theme.footerNotes || {};
  return {
    logo,
    signature,
    signatory: theme.signatory || null,
    note: (kind) => notes[kind] || notes.default || null,
  };
}

/** Drop the decode cache — used by tests, and after a slot is replaced. */
const clearCache = () => cache.clear();

module.exports = {
  getTheme, setImage, getImageData, setText, forRender, prepareUpload, clearCache,
  ThemeError, DOC_KINDS, MAX_BYTES, MAX_DIM, MAX_NOTE,
};
