// Minimal HTTP router on node:http. No Express — package.json commits this
// portal to zero dependencies, and a router is ~80 lines.
//
// Routes are matched in registration order. `:param` segments are captured into
// req.params. JSON bodies are parsed with a size cap.
const { URL } = require("node:url");

const MAX_BODY = 512 * 1024; // 512 kB — invoices are small; anything larger is abuse

function parsePattern(pattern) {
  const parts = pattern.split("/").filter(Boolean);
  return { parts, hasParams: parts.some((p) => p.startsWith(":")) };
}

function matchPath(parsed, pathname) {
  const segs = pathname.split("/").filter(Boolean);
  if (segs.length !== parsed.parts.length) return null;
  const params = {};
  for (let i = 0; i < parsed.parts.length; i++) {
    const p = parsed.parts[i];
    if (p.startsWith(":")) params[p.slice(1)] = decodeURIComponent(segs[i]);
    else if (p !== segs[i]) return null;
  }
  return params;
}

function createRouter() {
  const routes = [];
  const add = (method, pattern, ...handlers) =>
    routes.push({ method, pattern: parsePattern(pattern), handlers });

  const router = {
    get: (p, ...h) => add("GET", p, ...h),
    post: (p, ...h) => add("POST", p, ...h),
    patch: (p, ...h) => add("PATCH", p, ...h),
    put: (p, ...h) => add("PUT", p, ...h),
    delete: (p, ...h) => add("DELETE", p, ...h),
    routes,
  };
  return router;
}

const json = (res, status, body) => {
  const s = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(s),
    "cache-control": "no-store, private",
  });
  res.end(s);
};

const fail = (res, status, error, message, extra = {}) =>
  json(res, status, { error, message, ...extra });

function readBody(req) {
  return new Promise((resolve, reject) => {
    if (req.method === "GET" || req.method === "DELETE") return resolve(null);
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error("Body too large"), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      const raw = Buffer.concat(chunks).toString("utf8");
      try { resolve(JSON.parse(raw)); }
      catch { reject(Object.assign(new Error("Body is not valid JSON"), { status: 400 })); }
    });
    req.on("error", reject);
  });
}

/** Run a chain of (req,res,next)-style handlers; stops when a handler responds. */
async function runChain(handlers, req, res) {
  for (const h of handlers) {
    let advanced = false;
    await h(req, res, () => { advanced = true; });
    if (!advanced) return true;   // handler responded (or refused) — stop
    if (res.writableEnded) return true;
  }
  return false;
}

function createServerHandler(router, { onError, staticHandler } = {}) {
  return async function handle(req, res) {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    req.path = url.pathname;
    req.query = Object.fromEntries(url.searchParams);

    // Security headers on everything.
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );

    try {
      for (const r of router.routes) {
        if (r.method !== req.method) continue;
        const params = matchPath(r.pattern, url.pathname);
        if (!params) continue;
        req.params = params;
        req.body = await readBody(req);
        await runChain(r.handlers, req, res);
        if (!res.writableEnded) fail(res, 500, "no_response", "Handler produced no response.");
        return;
      }
      if (staticHandler && req.method === "GET" && (await staticHandler(req, res))) return;
      fail(res, 404, "not_found", "No such endpoint.");
    } catch (e) {
      if (onError) onError(e, req);
      const status = e.status || 500;
      // A thrown error with a status was raised on purpose and its message is
      // written for the user. Anything else is unexpected (a database or code
      // error) and its text can name tables, columns or file paths, so it goes
      // to the log via onError and the client gets a generic line.
      if (!res.writableEnded)
        fail(res, status, status >= 500 ? "server_error" : "bad_request",
          e.status && status < 500 ? (e.message || "Bad request.") : "Something went wrong. Please try again.");
    }
  };
}

/**
 * Security phase 4 (#27): a Content-Disposition value for a download name.
 *
 * Names here can carry customer text (a statement is named after the customer's
 * legal name). Node refuses any header character above U+00FF, so a Hindi
 * business name made the response throw, and a double quote ended the filename
 * early. RFC 6266: an ASCII `filename=` for old clients, and
 * `filename*=UTF-8''…` carrying the real name.
 */
function contentDisposition(name, type = "inline") {
  const raw = String(name || "document").replace(/[\x00-\x1f\x7f]/g, "").replace(/[\/\\\s]+/g, "-").slice(0, 180) || "document";
  const ascii = raw.replace(/[^\x20-\x7e]/g, "_").replace(/["]/g, "_");
  const encoded = encodeURIComponent(raw).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

module.exports = { createRouter, createServerHandler, json, fail, readBody, contentDisposition };
