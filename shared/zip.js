// A ZIP writer, store-only, no dependencies.
//
// J22 issues one letter to many people. The register keeps a SHA-256 per
// person, and that hash has to be the hash of a file somebody can actually
// produce later — so the batch cannot be handed back as one merged PDF whose
// bytes match nobody's register entry. Each letter is rendered as its own
// document and the archive carries those exact bytes, which makes "is this the
// letter you sent me?" answerable for a document pulled out of a batch of
// forty.
//
// WHY STORED AND NOT DEFLATED. A PDF is already compressed; deflating one
// again buys a percent or two for a whole implementation's worth of surface.
// Stored entries are a header, the bytes, and a directory — every unzip
// implementation in existence reads them, including Windows Explorer and
// macOS Archive Utility.
//
// WHAT THIS DELIBERATELY DOES NOT DO: Zip64, encryption, directories as
// entries, or anything requiring the data descriptor. Sizes are known before
// the entry is written because the caller hands over a complete Buffer, so the
// streaming path that needs descriptors never arises. An archive over 4 GB or
// with more than 65,535 members throws rather than silently writing a file
// that reads as corrupt.

const zlib = require("node:zlib");

const MAX_ENTRIES = 0xffff;
const MAX_BYTES = 0xffffffff;

/** MS-DOS date/time, which is what a ZIP stores. Seconds have 2-second resolution. */
function dosTime(date) {
  const d = date instanceof Date ? date : new Date();
  // Before 1980 is not representable; clamp rather than write a negative year.
  const year = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/**
 * Build a ZIP from [{ name, data, date? }].
 * `name` is stored UTF-8 with the language-encoding flag set, so a letter for
 * an employee whose name carries an accent does not arrive mojibake'd.
 */
function zip(entries, { date = new Date() } = {}) {
  if (!Array.isArray(entries) || !entries.length) throw new Error("A zip needs at least one entry.");
  if (entries.length > MAX_ENTRIES) throw new Error(`A zip here holds at most ${MAX_ENTRIES} entries.`);

  const chunks = [];
  const central = [];
  let offset = 0;
  const seen = new Set();

  for (const e of entries) {
    const name = String(e.name || "").replace(/^\/+/, "");
    if (!name) throw new Error("Every zip entry needs a name.");
    // Two members with one name is a valid archive that extracts to one file,
    // which for a batch of letters means somebody silently loses theirs.
    if (seen.has(name)) throw new Error(`Duplicate entry name in zip: ${name}`);
    seen.add(name);

    const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data || "");
    if (data.length > MAX_BYTES) throw new Error(`${name} is too large for a non-Zip64 archive.`);
    const nameBuf = Buffer.from(name, "utf8");
    const crc = zlib.crc32(data) >>> 0;
    const { time, date: ddate } = dosTime(e.date || date);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);   // local file header signature
    local.writeUInt16LE(20, 4);           // version needed (2.0)
    local.writeUInt16LE(0x0800, 6);       // flags: UTF-8 names
    local.writeUInt16LE(0, 8);            // method 0 = stored
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(ddate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18); // compressed size
    local.writeUInt32LE(data.length, 22); // uncompressed size
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);           // no extra field

    chunks.push(local, nameBuf, data);

    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);     // central directory signature
    dir.writeUInt16LE(20, 4);             // version made by
    dir.writeUInt16LE(20, 6);             // version needed
    dir.writeUInt16LE(0x0800, 8);
    dir.writeUInt16LE(0, 10);
    dir.writeUInt16LE(time, 12);
    dir.writeUInt16LE(ddate, 14);
    dir.writeUInt32LE(crc, 16);
    dir.writeUInt32LE(data.length, 20);
    dir.writeUInt32LE(data.length, 24);
    dir.writeUInt16LE(nameBuf.length, 28);
    dir.writeUInt16LE(0, 30);             // extra
    dir.writeUInt16LE(0, 32);             // comment
    dir.writeUInt16LE(0, 34);             // disk number
    dir.writeUInt16LE(0, 36);             // internal attributes
    dir.writeUInt32LE(0, 38);             // external attributes
    dir.writeUInt32LE(offset, 42);        // offset of local header
    central.push(dir, nameBuf);

    offset += local.length + nameBuf.length + data.length;
  }

  const dirBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);       // end of central directory
  end.writeUInt16LE(0, 4);                // this disk
  end.writeUInt16LE(0, 6);                // disk with central directory
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dirBuf.length, 12);
  end.writeUInt32LE(offset, 16);          // central directory offset
  end.writeUInt16LE(0, 20);               // no comment

  return Buffer.concat([...chunks, dirBuf, end]);
}

/** Make a filename safe for every desktop that will extract this archive. */
function safeName(s, fallback = "document") {
  const cleaned = String(s || "")
    // The characters Windows refuses in a filename. Spaces are kept — the
    // archive should read "Arun Kumar Verma.pdf", not "Arun-Kumar-Verma.pdf".
    .replace(/[/\\:*?"<>|]/g, "-")
    .replace(/\s+/g, " ")            // a run of whitespace is somebody's typo
    .replace(/^[. ]+|[. ]+$/g, "")   // a leading or trailing dot breaks Windows
    .slice(0, 120);
  return cleaned || fallback;
}

module.exports = { zip, safeName };
