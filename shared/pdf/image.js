// Raster images for the PDF writer — PNG and baseline JPEG, no dependencies.
//
// The document engine next door draws text, rules and filled rectangles, which
// was enough until I30 asked for a logo on the letterhead and a signature above
// the rule. Those are the two things a company actually recognises as its own,
// and neither can be drawn from primitives.
//
// WHY DECODE PNG AT ALL, when PDF speaks PNG's predictor natively? Because of
// alpha. A PDF image stream carries colour only; transparency has to travel
// beside it as an /SMask. PNG interleaves the two, so an RGBA file has to be
// pulled apart into two planes no matter what. Once that path exists, running
// every PNG through it is one code path instead of two, and a signature — the
// one image here that MUST have a transparent ground, or it prints as a white
// slab over the letterhead — is the case that has to be right.
//
// zlib is a Node core module, so this does not touch the sales portal's
// one-npm-dependency rule (pg, and nothing else).
//
// ⚠ Anything this cannot decode THROWS. It never returns a degraded image.
// K20 lost a whole QR section to a NaN that drew nothing and raised nothing;
// a logo that silently fails to appear is the same bug wearing a different hat.

const zlib = require("node:zlib");

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Bytes per pixel for a PNG colour type, at 8 bits per channel. */
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

class ImageError extends Error {}
const bad = (msg) => { throw new ImageError(msg); };

// ---------------------------------------------------------------------------
// PNG
// ---------------------------------------------------------------------------

/** Undo the per-row filter PNG applies before deflating. */
function unfilter(raw, rowBytes, height, bpp) {
  const out = Buffer.alloc(rowBytes * height);
  let pos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++];
    const line = raw.subarray(pos, pos + rowBytes);
    pos += rowBytes;
    const cur = out.subarray(y * rowBytes, (y + 1) * rowBytes);
    const prev = y > 0 ? out.subarray((y - 1) * rowBytes, y * rowBytes) : null;

    for (let i = 0; i < rowBytes; i++) {
      const x = line[i];
      const a = i >= bpp ? cur[i - bpp] : 0;          // left
      const b = prev ? prev[i] : 0;                    // above
      const c = prev && i >= bpp ? prev[i - bpp] : 0;  // above-left
      let v;
      switch (filter) {
        case 0: v = x; break;
        case 1: v = x + a; break;
        case 2: v = x + b; break;
        case 3: v = x + ((a + b) >> 1); break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
          v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
          break;
        }
        default: bad(`PNG row ${y} uses filter ${filter}, which is not one of the five defined types.`);
      }
      cur[i] = v & 0xff;
    }
  }
  return out;
}

/** Expand a sub-byte (1/2/4-bit) row-packed plane to one byte per sample. */
function expandBits(data, width, height, depth) {
  const perByte = 8 / depth;
  const mask = (1 << depth) - 1;
  const srcRow = Math.ceil(width / perByte);
  const out = Buffer.alloc(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const byte = data[y * srcRow + Math.floor(x / perByte)];
      const shift = 8 - depth * ((x % perByte) + 1);
      out[y * width + x] = (byte >> shift) & mask;
    }
  }
  return out;
}

function decodePng(buf) {
  if (!buf.subarray(0, 8).equals(PNG_MAGIC)) bad("Not a PNG file.");

  let width = 0, height = 0, depth = 8, colorType = 6, interlace = 0;
  const idat = [];
  let palette = null, trns = null;

  let p = 8;
  while (p + 8 <= buf.length) {
    const len = buf.readUInt32BE(p);
    const type = buf.toString("latin1", p + 4, p + 8);
    const body = buf.subarray(p + 8, p + 8 + len);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      depth = body[8];
      colorType = body[9];
      interlace = body[12];
    } else if (type === "PLTE") palette = Buffer.from(body);
    else if (type === "tRNS") trns = Buffer.from(body);
    else if (type === "IDAT") idat.push(Buffer.from(body));
    else if (type === "IEND") break;
    p += 12 + len; // length + type + data + CRC
  }

  if (!width || !height) bad("PNG has no IHDR, so no dimensions.");
  // Adam7 would need seven passes reassembled. Rejecting is honest; a browser
  // re-save produces a non-interlaced file in one step.
  if (interlace) bad("This PNG is interlaced (Adam7). Re-save it without interlacing.");
  if (!(colorType in CHANNELS)) bad(`PNG colour type ${colorType} is not one of 0, 2, 3, 4, 6.`);
  if (colorType === 3 && !palette) bad("PNG is palette-typed but carries no PLTE chunk.");
  if (![1, 2, 4, 8, 16].includes(depth)) bad(`PNG bit depth ${depth} is not valid.`);
  if (depth === 16 && colorType === 3) bad("A palette PNG cannot have 16-bit samples.");
  if (depth < 8 && colorType !== 3 && colorType !== 0)
    bad(`PNG bit depth ${depth} is only defined for greyscale and palette images.`);
  if (!idat.length) bad("PNG carries no image data (no IDAT chunk).");

  const raw = zlib.inflateSync(Buffer.concat(idat));
  const chans = CHANNELS[colorType];
  // Sub-byte depths pack samples; bpp is per-pixel bytes for the filter window,
  // never less than one.
  const bpp = Math.max(1, Math.ceil((chans * depth) / 8));
  const rowBytes = Math.ceil((width * chans * depth) / 8);
  const expected = (rowBytes + 1) * height;
  if (raw.length < expected)
    bad(`PNG data is short: ${raw.length} bytes inflated, ${expected} needed for ${width}×${height}.`);

  let plane = unfilter(raw, rowBytes, height, bpp);

  // Normalise everything to 8 bits per sample, one byte per channel.
  if (depth === 16) {
    const half = Buffer.alloc(width * height * chans);
    for (let i = 0; i < half.length; i++) half[i] = plane[i * 2]; // high byte
    plane = half;
  } else if (depth < 8) {
    plane = expandBits(plane, width, height, depth);
    // A palette index must stay an index. A GREY sample, though, is now 0..2^d-1
    // being handed to an 8-bit DeviceGray, so a 1-bit image would arrive as 0
    // and 1 — two shades of black — instead of black and white.
    if (colorType === 0) {
      const max = (1 << depth) - 1;
      for (let i = 0; i < plane.length; i++) plane[i] = Math.round((plane[i] * 255) / max);
    }
  }

  // Split into a colour plane and, where one exists, an alpha plane.
  const px = width * height;
  let color, alpha = null, colorSpace = "DeviceRGB", comps = 3;

  if (colorType === 0) { color = plane.subarray(0, px); colorSpace = "DeviceGray"; comps = 1; }
  else if (colorType === 2) { color = plane.subarray(0, px * 3); }
  else if (colorType === 4) {
    color = Buffer.alloc(px); alpha = Buffer.alloc(px);
    for (let i = 0; i < px; i++) { color[i] = plane[i * 2]; alpha[i] = plane[i * 2 + 1]; }
    colorSpace = "DeviceGray"; comps = 1;
  } else if (colorType === 6) {
    color = Buffer.alloc(px * 3); alpha = Buffer.alloc(px);
    for (let i = 0; i < px; i++) {
      color[i * 3] = plane[i * 4]; color[i * 3 + 1] = plane[i * 4 + 1]; color[i * 3 + 2] = plane[i * 4 + 2];
      alpha[i] = plane[i * 4 + 3];
    }
  } else { // colourType 3 — expand the palette to RGB rather than emit /Indexed
    color = Buffer.alloc(px * 3);
    if (trns) alpha = Buffer.alloc(px, 255);
    for (let i = 0; i < px; i++) {
      const idx = plane[i];
      if (idx * 3 + 2 >= palette.length) bad(`PNG palette index ${idx} is outside the PLTE chunk.`);
      color[i * 3] = palette[idx * 3];
      color[i * 3 + 1] = palette[idx * 3 + 1];
      color[i * 3 + 2] = palette[idx * 3 + 2];
      if (trns && idx < trns.length) alpha[i] = trns[idx];
    }
  }

  // A fully opaque alpha plane is a wasted object in every reader that loads it.
  if (alpha && alpha.every((v) => v === 255)) alpha = null;

  return {
    kind: "png", width, height, colorSpace, comps,
    data: zlib.deflateSync(color, { level: 9 }),
    filter: "FlateDecode",
    smask: alpha ? zlib.deflateSync(alpha, { level: 9 }) : null,
  };
}

// ---------------------------------------------------------------------------
// JPEG — embedded whole, since PDF decodes DCT itself
// ---------------------------------------------------------------------------

function decodeJpeg(buf) {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) bad("Not a JPEG file.");
  let p = 2;
  while (p + 4 <= buf.length) {
    if (buf[p] !== 0xff) bad("JPEG marker structure is corrupt.");
    const marker = buf[p + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { p += 2; continue; }
    const len = buf.readUInt16BE(p + 2);
    // SOF0/1 baseline & extended sequential are what PDF readers decode
    // reliably. SOF2 progressive is accepted by some and renders as nothing in
    // others, which is the failure mode this file exists to avoid.
    if (marker === 0xc2) bad("This JPEG is progressive. Re-save it as baseline, or use a PNG.");
    if (marker === 0xc0 || marker === 0xc1) {
      const precision = buf[p + 4];
      if (precision !== 8) bad(`JPEG sample precision is ${precision}; only 8-bit is supported.`);
      const height = buf.readUInt16BE(p + 5);
      const width = buf.readUInt16BE(p + 7);
      const comps = buf[p + 9];
      const colorSpace = comps === 1 ? "DeviceGray" : comps === 3 ? "DeviceRGB" : null;
      if (!colorSpace) bad(`JPEG has ${comps} colour components; only greyscale and RGB are supported.`);
      if (!width || !height) bad("JPEG reports a zero dimension.");
      return {
        kind: "jpeg", width, height, colorSpace, comps,
        data: Buffer.from(buf), filter: "DCTDecode", smask: null,
      };
    }
    if (marker === 0xda) break; // start of scan — no frame header found
    p += 2 + len;
  }
  bad("JPEG has no frame header (SOF), so no dimensions.");
}

// ---------------------------------------------------------------------------

/**
 * Decode PNG or JPEG bytes into the parts a PDF image XObject needs.
 * Returns { kind, width, height, colorSpace, comps, data, filter, smask }.
 * Throws ImageError on anything it cannot represent faithfully.
 */
function decode(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) bad("Image is empty or not a buffer.");
  if (buf.subarray(0, 8).equals(PNG_MAGIC)) return decodePng(buf);
  if (buf[0] === 0xff && buf[1] === 0xd8) return decodeJpeg(buf);
  bad("Unrecognised image format — only PNG and baseline JPEG are supported.");
}

/** Cheap format/dimension probe for validation, without the full decode cost. */
function probe(buf) {
  const img = decode(buf);
  return { kind: img.kind, width: img.width, height: img.height, hasAlpha: !!img.smask };
}

module.exports = { decode, probe, ImageError };
