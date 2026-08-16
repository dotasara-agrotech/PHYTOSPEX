// Tests for the shared static-asset path (shared/http/static.js) — R12.
//
// These run over a real node:http server making real requests, not against the
// module's internals, because every fault this replaces was a header fault and a
// header is only true on the wire. The three faults being pinned:
//
//   1. Nothing was compressed. All three portals shipped their UI uncompressed —
//      115,684 bytes for the grower portal — because express.static does not
//      compress and the sales portal's hand-rolled handler did not either.
//   2. The sales portal sent `cache-control: no-store` on its stylesheets and
//      scripts, so a warehouse on poor signal re-downloaded the entire UI on
//      every navigation. `no-store` is correct for the API responses that carry
//      customer data. It was never correct for these files.
//   3. `Vary: Accept-Encoding` was absent, which behind a shared load balancer
//      entitles a cache to serve brotli bytes to a client that asked for none.
//
// The assets under test are each portal's REAL public directory, so this also
// fails if a portal stops being wired to the shared module.
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const fs = require("node:fs");
const zlib = require("node:zlib");

const { createStaticHandler } = require("../static");

const ROOT = path.join(__dirname, "..", "..", "..");
const SHARED_UI = path.join(ROOT, "shared", "ui");
const PORTALS = ["portal", "hr-portal", "sales-portal"];

let passed = 0;
const groups = [];
function group(name, fn) { groups.push([name, fn]); }
function check(label, fn) {
  return { label, fn };
}

/** Start a server using the same handler shape the portals mount. */
function serve(publicDir) {
  const handler = createStaticHandler([
    { prefix: "/shared/", dir: SHARED_UI },
    { prefix: "/", dir: publicDir },
  ]);
  const server = http.createServer((req, res) => {
    req.path = req.url.split("?")[0];
    if (!handler(req, res)) { res.writeHead(404); res.end("not found"); }
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

/** One request. Returns status, headers and the raw (still-encoded) body. */
function req(port, urlPath, { method = "GET", headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request(
      { host: "127.0.0.1", port, path: urlPath, method, headers },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks),
        }));
      },
    );
    r.on("error", reject);
    r.end();
  });
}

const BR = { "accept-encoding": "br, gzip" };
const GZ = { "accept-encoding": "gzip" };
const NONE = { "accept-encoding": "identity" };

async function run() {
  console.log("\nShared static asset delivery (R12)\n");

  for (const name of PORTALS) {
    const publicDir = path.join(ROOT, name, "public");
    const { server, port } = await serve(publicDir);
    console.log(`${name}`);

    // Every stylesheet and script this portal's shell actually pulls in.
    const shell = fs.readFileSync(path.join(publicDir, "index.html"), "utf8");
    const urls = ["/"];
    for (const m of shell.matchAll(/(?:href|src)\s*=\s*["']([^"']+\.(?:css|js))["']/gi)) {
      urls.push(m[1].startsWith("/") ? m[1] : `/${m[1]}`);
    }

    const tests = [];

    // --- 1. compression, on every asset the page loads ---------------------
    tests.push(check(`all ${urls.length} shell assets are served brotli-compressed`, async () => {
      for (const u of urls) {
        const r = await req(port, u, { headers: BR });
        assert.equal(r.status, 200, `${u} status`);
        assert.equal(r.headers["content-encoding"], "br", `${u} content-encoding`);
        // The body must actually BE brotli, not merely labelled as such.
        const decoded = zlib.brotliDecompressSync(r.body);
        assert.ok(decoded.length > r.body.length, `${u} should shrink under brotli`);
      }
    }));

    tests.push(check("a gzip-only client gets gzip, and it decompresses", async () => {
      const r = await req(port, "/shared/kit.js", { headers: GZ });
      assert.equal(r.headers["content-encoding"], "gzip");
      assert.ok(zlib.gunzipSync(r.body).length > r.body.length);
    }));

    tests.push(check("a client accepting nothing gets identity bytes, not broken ones", async () => {
      const r = await req(port, "/shared/kit.js", { headers: NONE });
      assert.equal(r.headers["content-encoding"], undefined);
      const onDisk = fs.readFileSync(path.join(SHARED_UI, "kit.js"));
      assert.equal(r.body.length, onDisk.length);
      assert.ok(r.body.equals(onDisk), "identity response must be byte-identical to the file");
    }));

    // --- 2. cacheability: no-store was the bug ----------------------------
    tests.push(check("no shell asset is sent no-store", async () => {
      for (const u of urls) {
        const r = await req(port, u, { headers: BR });
        const cc = String(r.headers["cache-control"] || "");
        assert.ok(!cc.includes("no-store"),
          `${u} sent cache-control: ${cc} — no-store forces a full re-download every navigation`);
        assert.ok(cc.includes("no-cache"), `${u} should be revalidatable, got: ${cc}`);
      }
    }));

    tests.push(check("an ETag is offered and a matching one gets a 304 with no body", async () => {
      const first = await req(port, "/shared/kit.js", { headers: BR });
      const etag = first.headers.etag;
      assert.ok(etag && etag.startsWith('"'), `expected a strong ETag, got ${etag}`);
      const second = await req(port, "/shared/kit.js", { headers: { ...BR, "if-none-match": etag } });
      assert.equal(second.status, 304);
      assert.equal(second.body.length, 0, "a 304 must carry no body");
    }));

    tests.push(check("the ETag is content-derived, so replicas of one build agree", async () => {
      // Two container replicas hold identical BYTES with different mtimes: the
      // image is built once, but each container's filesystem stamps its own
      // timestamps. An mtime- or size-derived ETag would differ between them and
      // miss the cache on every request the load balancer moved.
      //
      // Serving the same file twice would NOT test this — both reads would see
      // one mtime and any ETag scheme would agree. So the second copy is a real
      // copy with a deliberately different mtime.
      const replica = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "r12-replica-"));
      const src = path.join(publicDir, "index.html");
      fs.copyFileSync(src, path.join(replica, "index.html"));
      const old = new Date(Date.now() - 7 * 24 * 3600 * 1000);
      fs.utimesSync(path.join(replica, "index.html"), old, old);
      assert.notEqual(
        fs.statSync(src).mtimeMs,
        fs.statSync(path.join(replica, "index.html")).mtimeMs,
        "test setup: the two copies must have different mtimes for this to prove anything",
      );

      const other = await serve(replica);
      const a = await req(port, "/index.html", { headers: BR });
      const b = await req(other.port, "/index.html", { headers: BR });
      other.server.close();
      fs.rmSync(replica, { recursive: true, force: true });
      assert.equal(a.headers.etag, b.headers.etag,
        "identical bytes with different mtimes must produce the same ETag");
    }));

    // --- 3. Vary --------------------------------------------------------------
    tests.push(check("Vary: Accept-Encoding is set on every asset", async () => {
      for (const u of urls) {
        const r = await req(port, u, { headers: BR });
        assert.match(String(r.headers.vary || ""), /accept-encoding/i, `${u} is missing Vary`);
      }
    }));

    // --- 4. correctness of the handler itself --------------------------------
    tests.push(check("content-length matches the bytes actually sent", async () => {
      for (const u of urls) {
        for (const h of [BR, GZ, NONE]) {
          const r = await req(port, u, { headers: h });
          assert.equal(Number(r.headers["content-length"]), r.body.length,
            `${u} content-length disagrees with the body`);
        }
      }
    }));

    tests.push(check("stylesheets and scripts carry the right content-type", async () => {
      const css = await req(port, "/shared/kit.css", { headers: BR });
      assert.match(css.headers["content-type"], /^text\/css/);
      const js = await req(port, "/shared/kit.js", { headers: BR });
      assert.match(js.headers["content-type"], /^text\/javascript/);
      const html = await req(port, "/", { headers: BR });
      assert.match(html.headers["content-type"], /^text\/html/);
    }));

    tests.push(check("HEAD returns the headers and no body", async () => {
      const r = await req(port, "/shared/kit.js", { method: "HEAD", headers: BR });
      assert.equal(r.status, 200);
      assert.equal(r.body.length, 0);
      assert.ok(Number(r.headers["content-length"]) > 0, "HEAD should still declare a length");
    }));

    tests.push(check("`/` resolves to index.html", async () => {
      const slash = await req(port, "/", { headers: NONE });
      const direct = await req(port, "/index.html", { headers: NONE });
      assert.equal(slash.status, 200);
      assert.ok(slash.body.equals(direct.body));
    }));

    // --- 5. traversal --------------------------------------------------------
    tests.push(check("path traversal cannot escape either mount", async () => {
      // Sent unnormalised on purpose: a browser would collapse these, curl and
      // any attacker would not.
      const attempts = [
        "/../package.json",
        "/../../package.json",
        "/../server.js",
        "/shared/../../portal/db.js",
        "/%2e%2e/package.json",
        "/%2e%2e%2f%2e%2e%2fpackage.json",
        "/shared/..%2fapp.js",
        "/....//package.json",
      ];
      for (const a of attempts) {
        const r = await req(port, a, { headers: BR });
        assert.equal(r.status, 404, `${a} must not be served (got ${r.status})`);
      }
    }));

    tests.push(check("a directory is not served as a file", async () => {
      const r = await req(port, "/shared", { headers: BR });
      assert.equal(r.status, 404);
    }));

    for (const t of tests) {
      try { await t.fn(); console.log(`  ✓ ${t.label}`); passed++; }
      catch (err) { console.log(`  ✗ ${t.label}\n    ${err.message}`); process.exitCode = 1; }
    }
    console.log("");
    server.close();
  }

  // --- 6. the wiring. The module working proves nothing if a portal has drifted
  // back to express.static, which is exactly how the palette drifted into four
  // copies before R01.
  console.log("wiring");
  const wiring = [];
  for (const name of PORTALS) {
    wiring.push(check(`${name} serves its assets through shared/http/static`, () => {
      const src = fs.readFileSync(path.join(ROOT, name, "server.js"), "utf8");
      assert.match(src, /require\(["'][./]*\.\.\/shared\/http\/static["']\)/,
        `${name}/server.js does not require the shared static module`);
      // Comments stripped first: these files explain in prose why they moved OFF
      // express.static, and matching that sentence would fail the very change it
      // describes.
      const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      assert.ok(!/express\.static/.test(code),
        `${name}/server.js still uses express.static, which does not compress`);
    }));
  }
  for (const t of wiring) {
    try { await t.fn(); console.log(`  ✓ ${t.label}`); passed++; }
    catch (err) { console.log(`  ✗ ${t.label}\n    ${err.message}`); process.exitCode = 1; }
  }

  // --- 7. the OTHER half of fault 2. Section 2 pins that shell assets are NOT
  // no-store; this pins the converse, that API responses ARE.
  //
  // Both directions belong in one file because they are a single decision made
  // twice, and getting either wrong is silent. The grower portal set no
  // Cache-Control on /api/ at all while HR and sales both sent
  // `no-store, private`. Measured on a running instance: /api/v1/scans,
  // /api/v1/growers and /api/v1/staff/me each answered 200 with the header
  // absent, leaving scan results and grower contact details cacheable by the
  // browser and by any intermediary.
  //
  // READ FROM SOURCE, NOT FROM THE WIRE, and that is a real limitation worth
  // stating rather than hiding. Everything above this point makes real requests,
  // which is this file's whole premise. Booting the three servers to do the same
  // here needs express and pg, and the job that runs this file checks out the
  // repo WITHOUT installing anything — deliberately, because that is what keeps
  // the sales portal's one-dependency rule (D01) honest and this suite runnable
  // anywhere. The first version of this section did boot them, and it failed in
  // CI with "Cannot find module 'express'" while passing locally.
  //
  // So this is the same kind of check as the wiring section above it: it proves
  // the instruction is present in the code, not that the header reached a
  // client. It catches the regression that actually happened — the line being
  // absent — and it is why the sentence it greps for is matched against code
  // with comments stripped, so prose about no-store cannot satisfy it.
  console.log("\napi cacheability");
  const apiCache = [];
  for (const [name, file, why] of [
    ["portal", "server.js", "express middleware"],
    ["hr-portal", "server.js", "express middleware"],
    ["sales-portal", "lib/http.js", "the shared json() writer"],
  ]) {
    apiCache.push(check(`${name} sets no-store, private on API responses (${why})`, () => {
      const src = fs.readFileSync(path.join(ROOT, name, file), "utf8");
      const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      assert.match(code, /["']?[Cc]ache-[Cc]ontrol["']?\s*[:,]\s*["']no-store, private["']/,
        `${name}/${file} does not set Cache-Control: no-store, private on API responses`);
    }));
  }
  for (const t of apiCache) {
    try { await t.fn(); console.log(`  ✓ ${t.label}`); passed++; }
    catch (err) { console.log(`  ✗ ${t.label}\n    ${err.message}`); process.exitCode = 1; }
  }

  const line = "─".repeat(52);
  console.log(`\n${line}`);
  console.log(process.exitCode ? "SOME CHECKS FAILED" : `ALL ${passed} CHECKS PASSED`);
  console.log(line);
}

run().catch((e) => { console.error(e); process.exit(1); });
