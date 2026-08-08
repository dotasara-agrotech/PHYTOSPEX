// B02 — QR rendering for authenticator enrolment (ISO/IEC 18004). Zero deps.
//
// Why this file exists at all: enrolment used to print the raw base32 secret and
// ask staff to TYPE it into Google Authenticator. Thirty-two characters typed by
// hand, on a phone, from a screen — people mistype it, blame the app, and end up
// asking an admin to reset a factor that was never broken. Every authenticator
// app scans a QR; not offering one was the single biggest reason enrolment
// failed. The manual key stays as a fallback, where it belongs.
//
// Why not the `qrcode` npm package (what the NSS site uses): the sales portal
// runs on node:http with ZERO dependencies, deliberately — it moves money and
// its supply chain is meant to be auditable by reading it. Adding a transitive
// tree to all three portals to draw a square grid is a bad trade, so the encoder
// lives here next to the TOTP implementation it serves, same as `totp.js`.
//
// Scope is deliberately narrow: byte mode, error-correction level M, versions
// 1–10. An otpauth:// URI is ~100–160 ASCII characters and version 10-M holds
// 213, so the ceiling is roughly double the longest thing this will ever encode.
// Anything larger throws rather than silently degrading.
//
// NEVER send the secret to an external QR service (the `chart.googleapis.com`
// trick). That posts a working second factor to a third party inside a URL, in
// their logs, forever. Rendering locally is the whole point.

// --- capacity tables, error-correction level M (spec table 9) ---
// [total codewords, EC codewords per block, group1 blocks, group1 data cw,
//  group2 blocks, group2 data cw]
const VERSIONS = {
  1: [26, 10, 1, 16, 0, 0],
  2: [44, 16, 1, 28, 0, 0],
  3: [70, 26, 1, 44, 0, 0],
  4: [100, 18, 2, 32, 0, 0],
  5: [134, 24, 2, 43, 0, 0],
  6: [172, 16, 4, 27, 0, 0],
  7: [196, 18, 4, 31, 0, 0],
  8: [242, 22, 2, 38, 2, 39],
  9: [292, 22, 3, 36, 2, 37],
  10: [346, 26, 4, 43, 1, 44],
};

// Alignment-pattern centre coordinates per version (empty for version 1).
const ALIGNMENT = {
  1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30],
  6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50],
};

const dataCodewords = (v) => {
  const [, ec, b1, d1, b2, d2] = VERSIONS[v];
  return b1 * d1 + b2 * d2;
};

// --- GF(256) arithmetic for Reed–Solomon, primitive polynomial 0x11D ---
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
})();

const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

/** Generator polynomial for `degree` EC codewords: ∏(x - α^i). */
function rsGenerator(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], EXP[i]);
    }
    poly = next;
  }
  return poly;
}

/** Remainder of `data` divided by the generator — the EC codewords. */
function rsEncode(data, ecLen) {
  const gen = rsGenerator(ecLen);
  const rem = new Array(ecLen).fill(0);
  for (const byte of data) {
    const factor = byte ^ rem[0];
    rem.shift();
    rem.push(0);
    for (let i = 0; i < ecLen; i++) rem[i] ^= gfMul(gen[i + 1], factor);
  }
  return rem;
}

// --- bit stream ---
class Bits {
  constructor() { this.bits = []; }
  push(value, length) {
    for (let i = length - 1; i >= 0; i--) this.bits.push((value >>> i) & 1);
  }
  get length() { return this.bits.length; }
}

/**
 * Encode `text` (UTF-8 bytes) into the interleaved final codeword sequence.
 * Byte mode only — an otpauth URI mixes case, digits and punctuation, so
 * alphanumeric mode cannot represent it and there is nothing to gain by trying.
 */
function encodeData(text, version) {
  const bytes = Buffer.from(text, "utf8");
  const capacity = dataCodewords(version);
  // Versions 1–9 use an 8-bit character count in byte mode; 10+ uses 16.
  const countBits = version < 10 ? 8 : 16;

  const bs = new Bits();
  bs.push(0b0100, 4);              // mode indicator: byte
  bs.push(bytes.length, countBits);
  for (const b of bytes) bs.push(b, 8);

  // Terminator: up to four zero bits, fewer if the capacity is nearly full.
  const capacityBits = capacity * 8;
  bs.push(0, Math.min(4, capacityBits - bs.length));
  while (bs.length % 8 !== 0) bs.bits.push(0);

  const codewords = [];
  for (let i = 0; i < bs.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bs.bits[i + j];
    codewords.push(byte);
  }
  // Alternating pad bytes, as the spec mandates — not zeros.
  const PAD = [0xec, 0x11];
  for (let i = 0; codewords.length < capacity; i++) codewords.push(PAD[i % 2]);

  return interleave(codewords, version);
}

/**
 * Split into blocks, compute EC per block, then interleave.
 * Interleaving is what makes the error correction useful: a smudge that destroys
 * a contiguous run of modules is spread across every block instead of wiping one
 * block past its correction capacity.
 */
function interleave(codewords, version) {
  const [total, ecLen, b1, d1, b2, d2] = VERSIONS[version];
  const blocks = [];
  let at = 0;
  for (let i = 0; i < b1; i++) { blocks.push(codewords.slice(at, at + d1)); at += d1; }
  for (let i = 0; i < b2; i++) { blocks.push(codewords.slice(at, at + d2)); at += d2; }
  const ecBlocks = blocks.map((b) => rsEncode(b, ecLen));

  const out = [];
  const maxData = Math.max(d1, d2);
  for (let i = 0; i < maxData; i++)
    for (const b of blocks) if (i < b.length) out.push(b[i]);
  for (let i = 0; i < ecLen; i++) for (const e of ecBlocks) out.push(e[i]);

  // Sanity: the interleaved stream must be exactly the version's codeword count.
  if (out.length !== total) throw new Error(`qr: codeword count ${out.length} != ${total} for version ${version}`);
  return out;
}

// --- matrix construction ---
// Cells are 0/1 for data; `reserved` marks function patterns that masking and
// data placement must not touch.
function newMatrix(size) {
  return {
    size,
    cells: Array.from({ length: size }, () => new Uint8Array(size)),
    reserved: Array.from({ length: size }, () => new Uint8Array(size)),
  };
}

function place(m, r, c, value, reserve = true) {
  m.cells[r][c] = value ? 1 : 0;
  if (reserve) m.reserved[r][c] = 1;
}

function drawFinder(m, row, col) {
  // 7×7 finder plus its one-module separator, clipped at the matrix edge.
  for (let r = -1; r <= 7; r++) {
    for (let c = -1; c <= 7; c++) {
      const rr = row + r, cc = col + c;
      if (rr < 0 || rr >= m.size || cc < 0 || cc >= m.size) continue;
      const inRing = (r >= 0 && r <= 6 && (c === 0 || c === 6)) || (c >= 0 && c <= 6 && (r === 0 || r === 6));
      const inCore = r >= 2 && r <= 4 && c >= 2 && c <= 4;
      place(m, rr, cc, inRing || inCore);
    }
  }
}

function drawAlignment(m, version) {
  const centres = ALIGNMENT[version];
  if (!centres.length) return;
  const last = centres[centres.length - 1];

  for (const r of centres) {
    for (const c of centres) {
      // Exactly three combinations are omitted: the ones that would land on a
      // finder pattern. NOT "any centre that is already reserved" — from version
      // 7 the centres at (6, mid) and (mid, 6) sit ON the timing line, and
      // skipping those drops two real alignment patterns, leaves their modules
      // unreserved, and shifts every data bit placed after them.
      const onFinder = (r === 6 && c === 6) || (r === 6 && c === last) || (r === last && c === 6);
      if (onFinder) continue;

      for (let dr = -2; dr <= 2; dr++)
        for (let dc = -2; dc <= 2; dc++)
          place(m, r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
    }
  }
}

function drawFunctionPatterns(m, version) {
  drawFinder(m, 0, 0);
  drawFinder(m, 0, m.size - 7);
  drawFinder(m, m.size - 7, 0);

  // Timing patterns: alternating modules along row 6 and column 6.
  for (let i = 8; i < m.size - 8; i++) {
    place(m, 6, i, i % 2 === 0);
    place(m, i, 6, i % 2 === 0);
  }

  drawAlignment(m, version);

  // The dark module — always set, always at this position. Reserved here so
  // data placement skips it; the value is (re)written by drawFormat, which owns
  // the run of modules it sits in.
  place(m, m.size - 8, 8, 1);

  // Reserve the format-information areas; the values are written after masking.
  for (let i = 0; i < 9; i++) {
    if (!m.reserved[8][i] || i === 8) place(m, 8, i, 0);
    if (!m.reserved[i][8] || i === 8) place(m, i, 8, 0);
  }
  for (let i = 0; i < 8; i++) {
    place(m, 8, m.size - 1 - i, 0);
    place(m, m.size - 1 - i, 8, 0);
  }

  // Version information (versions 7+), duplicated in two corners.
  if (version >= 7) {
    const bits = versionBits(version);
    for (let i = 0; i < 18; i++) {
      const bit = (bits >>> i) & 1;
      const r = Math.floor(i / 3), c = i % 3;
      place(m, r, m.size - 11 + c, bit);
      place(m, m.size - 11 + c, r, bit);
    }
  }
}

/** 18-bit version information: 6 data bits + BCH(18,6). */
function versionBits(version) {
  let rem = version;
  for (let i = 0; i < 12; i++) {
    rem <<= 1;
    if (rem & (1 << 12)) rem ^= 0b1111100100101;
  }
  return (version << 12) | rem;
}

/** 15-bit format information for level M (0b00) and the given mask. */
function formatBits(mask) {
  const data = (0b00 << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) {
    rem <<= 1;
    if (rem & (1 << 10)) rem ^= 0b10100110111;
  }
  return ((data << 10) | rem) ^ 0b101010000010010;
}

/**
 * Write both copies of the 15-bit format information.
 *
 * The coordinates are spelled out as tables rather than derived arithmetically.
 * The order is the fiddly part — the bits run MSB (bit 14) FIRST, and both runs
 * step around the timing row/column — and an off-by-one here produces a symbol
 * that looks perfect to the eye and fails to scan, because a reader cannot
 * recover the mask. Two literal lists are checkable against the spec figure by
 * reading them; a chain of `if (i < 6)` branches is not.
 */
function formatPositions(n) {
  return {
    // Around the top-left finder: along row 8, then up column 8.
    copy1: [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
            [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]],
    // Split between the other two finders, so a damaged corner still leaves a
    // readable copy of the mask and EC level.
    copy2: [[n - 1, 8], [n - 2, 8], [n - 3, 8], [n - 4, 8], [n - 5, 8], [n - 6, 8], [n - 7, 8],
            [8, n - 8], [8, n - 7], [8, n - 6], [8, n - 5], [8, n - 4], [8, n - 3], [8, n - 2], [8, n - 1]],
  };
}

function drawFormat(m, mask) {
  const bits = formatBits(mask);
  const { copy1, copy2 } = formatPositions(m.size);
  for (let i = 0; i < 15; i++) {
    const bit = (bits >>> (14 - i)) & 1; // bit 14 first
    place(m, copy1[i][0], copy1[i][1], bit);
    place(m, copy2[i][0], copy2[i][1], bit);
  }
  // The dark module sits inside copy 2's column run, so it is written LAST or
  // the format bit above would silently clear it.
  place(m, m.size - 8, 8, 1);
}

const MASKS = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

/** Zigzag data placement, bottom-right upwards, two columns at a time. */
function placeData(m, codewords, mask) {
  let bitIndex = 0;
  let upward = true;
  for (let right = m.size - 1; right >= 1; right -= 2) {
    // Column 6 is the vertical timing pattern; the pairing skips over it.
    if (right === 6) right = 5;
    for (let step = 0; step < m.size; step++) {
      const row = upward ? m.size - 1 - step : step;
      for (const col of [right, right - 1]) {
        if (m.reserved[row][col]) continue;
        const byte = codewords[bitIndex >>> 3];
        // Past the data stream the remainder bits are zero — still masked.
        const bit = byte === undefined ? 0 : (byte >>> (7 - (bitIndex & 7))) & 1;
        bitIndex++;
        m.cells[row][col] = MASKS[mask](row, col) ? bit ^ 1 : bit;
      }
    }
    upward = !upward;
  }
}

/** Spec penalty score — lower is more reliably scannable. */
function penalty(m) {
  const n = m.size;
  let score = 0;

  // Rule 1: runs of five or more same-coloured modules in a row or column.
  const runScore = (get) => {
    let total = 0;
    for (let a = 0; a < n; a++) {
      let run = 1;
      for (let b = 1; b < n; b++) {
        if (get(a, b) === get(a, b - 1)) run++;
        else { if (run >= 5) total += run - 2; run = 1; }
      }
      if (run >= 5) total += run - 2;
    }
    return total;
  };
  score += runScore((r, c) => m.cells[r][c]);
  score += runScore((c, r) => m.cells[r][c]);

  // Rule 2: every 2×2 block of one colour.
  for (let r = 0; r < n - 1; r++)
    for (let c = 0; c < n - 1; c++) {
      const v = m.cells[r][c];
      if (v === m.cells[r][c + 1] && v === m.cells[r + 1][c] && v === m.cells[r + 1][c + 1]) score += 3;
    }

  // Rule 3: the 1:1:3:1:1 finder-lookalike pattern with four light modules
  // either side — the thing most likely to confuse a scanner.
  const A = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
  const B = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
  const matches = (get, a, start) =>
    A.every((v, i) => get(a, start + i) === v) || B.every((v, i) => get(a, start + i) === v);
  for (let a = 0; a < n; a++)
    for (let start = 0; start + 11 <= n; start++) {
      if (matches((x, y) => m.cells[x][y], a, start)) score += 40;
      if (matches((x, y) => m.cells[y][x], a, start)) score += 40;
    }

  // Rule 4: deviation from an even balance of dark and light.
  //
  // The spec (clause 8.8.2) asks which 5% band around 50% the ratio falls in —
  // 50–55% is band 0, 55–60% band 1, and so on — which is what `floor` gives.
  // The popular `qrcode` npm package uses `ceil(pct/5) - 10` instead, scoring
  // 52% as band 1; the two therefore pick different masks on a small fraction of
  // inputs. Both symbols scan. This one follows the spec, and the difference is
  // recorded here so it is not "corrected" into the other behaviour later.
  let dark = 0;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) dark += m.cells[r][c];
  const pct = (dark * 100) / (n * n);
  score += Math.floor(Math.abs(pct - 50) / 5) * 10;

  return score;
}

/** Smallest version at level M that fits `text` in byte mode. */
function pickVersion(text) {
  const len = Buffer.byteLength(text, "utf8");
  for (const v of Object.keys(VERSIONS).map(Number)) {
    const headerBits = 4 + (v < 10 ? 8 : 16);
    if (dataCodewords(v) * 8 - headerBits >= len * 8) return v;
  }
  throw new Error(`qr: ${len} bytes exceeds the version-10 level-M capacity of this encoder`);
}

/**
 * Encode `text` into a boolean module matrix, choosing the version and the
 * lowest-penalty mask. Exported mainly so tests can assert on the grid itself.
 */
function encodeMatrix(text, { mask: forced = null } = {}) {
  const version = pickVersion(text);
  const size = version * 4 + 17;
  const codewords = encodeData(text, version);

  let best = null;
  for (let mask = forced ?? 0; mask <= (forced ?? 7); mask++) {
    const m = newMatrix(size);
    drawFunctionPatterns(m, version);
    placeData(m, codewords, mask);
    drawFormat(m, mask);
    const score = penalty(m);
    if (!best || score < best.score) best = { m, score, mask };
  }
  return { matrix: best.m.cells, size, version, mask: best.mask };
}

/**
 * Render `text` as an SVG string.
 *
 * Drawn as ONE path of rectangles rather than a few hundred <rect> elements:
 * the markup is ~10× smaller and renders identically. The quiet zone is four
 * modules, as the spec requires — scanners genuinely fail without it, and it is
 * the most common mistake in hand-rolled QR output.
 */
function svg(text, { size = 220, margin = 4, dark = "#111111", light = "#ffffff", label = "QR code" } = {}) {
  const { matrix, size: modules } = encodeMatrix(text);
  const dim = modules + margin * 2;

  // The label carries an account email chosen by whoever created the account,
  // and every caller injects this string with innerHTML. Unescaped, an address
  // containing a quote closes the attribute and the rest becomes markup in the
  // enrolling person's page — an admin-to-staff XSS on the sign-in screen.
  const safeLabel = String(label).replace(/[&<>"']/g, (ch) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));

  let path = "";
  for (let r = 0; r < modules; r++)
    for (let c = 0; c < modules; c++)
      if (matrix[r][c]) path += `M${c + margin} ${r + margin}h1v1h-1z`;

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" ` +
    `viewBox="0 0 ${dim} ${dim}" shape-rendering="crispEdges" role="img" aria-label="${safeLabel}">` +
    `<rect width="${dim}" height="${dim}" fill="${light}"/>` +
    `<path d="${path}" fill="${dark}"/>` +
    `</svg>`
  );
}

module.exports = { svg, encodeMatrix, VERSIONS };
