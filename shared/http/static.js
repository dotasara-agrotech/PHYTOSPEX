// R12 — one static-asset path for all three portals.
//
// What was broken. Measured against the three portals as they shipped:
//
//   grower   115,684 bytes  content-encoding: none   cache-control: public, max-age=0
//   hr       112,370 bytes  content-encoding: none   cache-control: public, max-age=0
//   sales     99,341 bytes  content-encoding: none   cache-control: no-store
//
// Two separate faults. First, nothing was ever compressed: `express.static` does
// not compress, and the sales portal's hand-rolled handler did not either, so
// every staff member downloaded 25 kB of kit.js that gzips to 8.8 kB. Second,
// the sales portal sent `no-store` on its stylesheets and scripts — not merely
// "revalidate", but "never keep this" — so a warehouse on poor signal re-fetched
// the entire 99 kB UI on every single navigation. `no-store` belongs on the API
// responses that carry customer and employee data. It was never right for the
// three files that are identical for every user and fetched before login.
//
// Why the headers are shaped this way. The portals have no build step, so no
// asset fingerprinting, so `max-age=31536000, immutable` is not available to us:
// a deploy would leave staff running yesterday's app.js against today's server
// with no way to tell them. `no-cache` is the honest setting for an unfingerprinted
// asset — it means "keep it, but ask me before using it", which turns a warm
// navigation into six conditional requests answered with 304s (~1.8 kB) instead
// of a 99 kB re-download. Correctness first; the round trip is the price of not
// having a build step, and it is a price worth 97 kB.
//
// The ETag is a hash of the bytes, not of mtime and size. mtime differs between
// container replicas built from the same commit, so an mtime ETag would miss the
// cache every time the load balancer moved a request to another instance.
//
// `Vary: Accept-Encoding` is not decoration either: the portals sit behind a
// shared HTTPS load balancer, and without it a cache is entitled to hand
// brotli-encoded bytes to a client that asked for none.
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const crypto = require("node:crypto");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

// Only text compresses usefully. png/webp/woff2 are already compressed and
// gzipping them costs CPU to make them very slightly larger.
const COMPRESSIBLE = new Set([".html", ".css", ".js", ".json", ".svg"]);

// Below about a kilobyte the gzip header and the extra branch cost more than the
// saving, and a single MTU carries it either way.
const MIN_COMPRESS = 1024;

// path -> { mtimeMs, size, raw, gz, br, etag, type }
// Compression runs once per file per process. These files are a few tens of
// kilobytes and never change under a running server outside development, so the
// cache is bounded by the number of static files (six) rather than by traffic.
const cache = new Map();

function load(file, ext) {
  const st = fs.statSync(file);
  const hit = cache.get(file);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit;

  const raw = fs.readFileSync(file);
  const entry = {
    mtimeMs: st.mtimeMs,
    size: st.size,
    mtime: st.mtime.toUTCString(),
    raw,
    gz: null,
    br: null,
    type: MIME[ext] || "application/octet-stream",
    // Strong ETag over the identity bytes. The same value is used for every
    // encoding of the file, which is what lets a client that switched from gzip
    // to brotli still revalidate rather than re-download.
    etag: `"${crypto.createHash("sha256").update(raw).digest("hex").slice(0, 24)}"`,
  };
  if (COMPRESSIBLE.has(ext) && raw.length >= MIN_COMPRESS) {
    entry.gz = zlib.gzipSync(raw, { level: 9 });
    entry.br = zlib.brotliCompressSync(raw, {
      params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
        [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length,
      },
    });
  }
  cache.set(file, entry);
  return entry;
}

/**
 * Resolve a URL path against an ordered list of mounts.
 * @param {string} pathname decoded URL path
 * @param {Array<{prefix: string, dir: string}>} mounts longest prefix first
 * @returns {{file: string, ext: string}|null}
 */
function resolve(pathname, mounts) {
  if (pathname.includes("\0")) return null;
  let p;
  try {
    p = decodeURIComponent(pathname);
  } catch {
    return null; // malformed percent-encoding
  }
  if (p.endsWith("/")) p += "index.html";

  for (const { prefix, dir: rawDir } of mounts) {
    if (!p.startsWith(prefix)) continue;
    // Normalised so the boundary check below compares like with like, whatever
    // the caller passed in.
    const dir = path.resolve(rawDir);
    const rel = p.slice(prefix.length);
    const file = path.resolve(dir, rel);
    // The resolve above collapses `..`; this is what makes traversal fail rather
    // than escape. The separator check stops `/publicsecrets` matching `/public`.
    if (file !== dir && !file.startsWith(dir + path.sep)) return null;
    let st;
    try {
      st = fs.statSync(file);
    } catch {
      continue; // not in this mount — a later mount may have it
    }
    if (!st.isFile()) continue;
    return { file, ext: path.extname(file).toLowerCase() };
  }
  return null;
}

function pickEncoding(accept) {
  // Deliberately simple: honour br, then gzip, and ignore q-values. No portal
  // client sends `br;q=0`, and guessing wrong only costs a few kilobytes.
  const a = String(accept || "").toLowerCase();
  if (a.includes("br")) return "br";
  if (a.includes("gzip")) return "gzip";
  return null;
}

/**
 * Serve one asset. Returns true if a response was written.
 * Works on a bare node:http response — no Express API is used.
 */
function send(req, res, entry) {
  const headers = {
    "content-type": entry.type,
    "cache-control": "no-cache",
    etag: entry.etag,
    "last-modified": entry.mtime,
    vary: "Accept-Encoding",
  };

  // A revalidation that matches costs headers only. This is the whole point of
  // the ETag: 304 instead of 25 kB.
  const inm = req.headers["if-none-match"];
  if (inm && inm.split(",").some((t) => t.trim() === entry.etag)) {
    res.writeHead(304, headers);
    res.end();
    return true;
  }

  const enc = pickEncoding(req.headers["accept-encoding"]);
  let body = entry.raw;
  if (enc === "br" && entry.br) {
    body = entry.br;
    headers["content-encoding"] = "br";
  } else if (enc === "gzip" && entry.gz) {
    body = entry.gz;
    headers["content-encoding"] = "gzip";
  }
  headers["content-length"] = body.length;

  res.writeHead(200, headers);
  if (req.method === "HEAD") res.end();
  else res.end(body);
  return true;
}

/**
 * Zero-dependency handler for the sales portal's node:http router.
 * @returns {(req, res) => boolean} true when it served the request
 */
function createStaticHandler(mounts) {
  return function staticHandler(req, res) {
    if (req.method !== "GET" && req.method !== "HEAD") return false;
    const hit = resolve(req.path, mounts);
    if (!hit) return false;
    return send(req, res, load(hit.file, hit.ext));
  };
}

/** Express middleware form, for the grower and HR portals. */
function staticMiddleware(mounts) {
  const handler = createStaticHandler(mounts);
  return function serveStatic(req, res, next) {
    // req.path exists on Express; fall back for a bare server.
    const p = req.path || req.url.split("?")[0];
    if (!handler({ method: req.method, path: p, headers: req.headers }, res)) next();
  };
}

module.exports = { createStaticHandler, staticMiddleware, resolve, load, MIME, COMPRESSIBLE };
