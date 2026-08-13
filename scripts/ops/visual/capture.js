// R13 — capture side of the visual regression harness.
//
// Drives headless Chromium over the DevTools Protocol with no npm dependency:
// node:child_process to launch it, the built-in WebSocket for the protocol
// socket, and fetch for the /json handshake. The repo has a standing rule
// against dependencies in the services; a tool that only runs in CI could
// reasonably have them, but puppeteer pulls its own browser build and that is
// precisely the thing this harness must pin rather than float.
//
// WHY CDP AND NOT THE COMMAND LINE. `chromium --headless --screenshot --dump-dom`
// would need neither a socket nor a protocol, and was the first attempt. It
// cannot do this job: headless Chrome clamps `--window-size` to a 500px minimum
// width, measured — 320, 360 and 390 all render at 500. The mobile viewport is
// the one that matters most here (R06 was sized against 245px of overflow at
// phone width), so the harness needs Emulation.setDeviceMetricsOverride, and
// that means CDP.
//
// WHY IT RUNS IN A PINNED CONTAINER. Rendering is not portable. The same fixture
// measured on macOS and on Alpine Linux gave different pixels (9,638 vs 11,070
// byte PNGs, different hashes) and different text-driven geometry — a card 153px
// tall against 156px, a button 72.77x35 against 71.67x38. Block widths agreed;
// anything sized by font metrics did not. So the baseline is only meaningful if
// the browser is pinned, which is why check-visual-regression.js runs this inside
// one digest-pinned image and why there is no tolerance in the comparison — with
// the environment fixed, the fingerprint is exact and the honest tolerance is zero.
//
// The screenshots are NOT exact in the same way, and the numbers are worth
// keeping. Two runs of this harness in the same pinned image differed in 13 of 18
// PNGs while every fingerprint matched — the skeleton's 1.1s shimmer landing at a
// different phase each time. Emulating reduced motion (below) took that to 2 of
// 18, and those two have identical dimensions and differ by about 50 bytes of
// compressed data, so the layout is the same and something narrower is moving;
// gradient dithering is the likely candidate. It was not chased further, because
// the conclusion does not depend on it: 18 of 18 fingerprints are stable and the
// pixels are not, which is the whole argument for gating on the fingerprint. A
// pixel gate would have failed 72% of its captures on a no-op commit before
// reduced motion and 11% after. Screenshots here are evidence, never the
// assertion.
//
// Node 20 (the pinned image) needs --experimental-websocket for the global
// WebSocket; Node 22 has it unflagged. The runner script passes the flag.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const CHROME = process.env.CHROME_BIN || "/usr/bin/chromium-browser";
const OUT = process.env.VR_OUT || path.join(os.tmpdir(), "vr-out");
const PORT = Number(process.env.VR_CDP_PORT || 9722);

const PORTALS = ["portal", "hr-portal", "sales-portal"];
const VIEWPORTS = [
  { name: "mobile", width: 390, height: 844 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "desktop", width: 1280, height: 800 },
];
const THEMES = ["light", "dark"];

if (typeof WebSocket === "undefined") {
  console.error(
    "No global WebSocket. Run node 22+, or node 20 with --experimental-websocket.",
  );
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url, tries = 100) {
  for (let i = 0; ; i++) {
    try { return await (await fetch(url)).json(); }
    catch (e) { if (i >= tries) throw e; await sleep(150); }
  }
}

class Cdp {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); }

  static async connect(wsUrl) {
    const ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = () => reject(new Error(`could not open ${wsUrl}`));
    });
    const c = new Cdp(ws);
    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (!msg.id || !c.pending.has(msg.id)) return; // an event, not a reply
      const { resolve, reject } = c.pending.get(msg.id);
      c.pending.delete(msg.id);
      if (msg.error) reject(new Error(`${msg.error.message} (${JSON.stringify(msg.error)})`));
      else resolve(msg.result);
    };
    return c;
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      // A hung protocol call would otherwise hang CI until the job timeout,
      // reported as nothing at all.
      setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`CDP ${method} timed out`));
      }, 30000);
    });
  }

  async eval(expression) {
    const r = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(`page threw: ${r.exceptionDetails.text}`);
    return r.result.value;
  }
}

function launch(profileDir) {
  const chrome = spawn(CHROME, [
    "--headless=new",
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profileDir}`,
    "--no-sandbox",                    // required in the container; it has no user namespaces
    "--no-first-run", "--no-default-browser-check",
    "--hide-scrollbars",               // a scrollbar is a platform detail, not a layout fact
    "--force-device-scale-factor=1",
    "--disable-gpu",
    "--disable-lcd-text",              // subpixel AA differs by platform; kill it
    "--font-render-hinting=none",      // hinting differs by fontconfig; kill it
    "--disable-remote-fonts",          // nothing here should reach the network
    "--allow-file-access-from-files",  // the fixture pulls tokens.css over file://
    "--disable-extensions", "--disable-background-networking",
    "--disable-features=Translate,BackForwardCache",
    "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe"] });

  let stderr = "";
  chrome.stderr.on("data", (d) => { stderr += d.toString(); });
  chrome.on("exit", (code) => {
    if (code && code !== 0 && !chrome.killedByUs) {
      console.error(`chromium exited ${code}:\n${stderr.split("\n").slice(-8).join("\n")}`);
    }
  });
  return chrome;
}

let captureSeq = 0;

async function capture(cdp, fixtureUrl, portal, viewport, theme, media = "screen") {
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: viewport.width,
    height: viewport.height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  // prefers-reduced-motion is forced for every capture, and that is a decision
  // worth explaining. UI.skeleton shimmers on a 1.1s loop, so a screenshot lands
  // at an arbitrary point in the animation: two identical runs of this harness
  // produced 13 of 18 differing PNGs before this line existed. Reduced motion is
  // the only state a screenshot can describe truthfully, kit.css already honours
  // it by setting `animation: none` (R07), and pinning it means the fingerprint
  // also pins that reduced-motion contract — if the media block were deleted, the
  // recorded animationName would change from none to k-shimmer and this gate
  // would say so. The animated state is deliberately not screenshot-tested,
  // because it cannot be.
  await cdp.send("Emulation.setEmulatedMedia", {
    media,
    features: [
      { name: "prefers-color-scheme", value: theme },
      { name: "prefers-reduced-motion", value: "reduce" },
    ],
  });

  // A nonce per capture. All 18 run through one reused page, so without it a
  // read that lands before the new document has replaced the old one returns the
  // PREVIOUS capture's fingerprint — data-vr-ready is still "1" from that page.
  // The nonce makes every navigation a distinct URL and, more importantly, lets
  // the assertion below prove the fingerprint belongs to this navigation.
  const nonce = `${++captureSeq}`;
  await cdp.send("Page.navigate", { url: `${fixtureUrl}?portal=${portal}&n=${nonce}` });

  // The fixture sets data-vr-ready when it has measured itself. Polling that is
  // what makes this deterministic rather than a race against a fixed sleep.
  let state = null;
  for (let i = 0; i < 200; i++) {
    // Both values in one round trip: a ready flag paired with the wrong nonce is
    // the previous document still being live, not this one being finished.
    const probe = await cdp.eval(
      "JSON.stringify([document.documentElement.getAttribute('data-vr-ready'),"
      + " new URLSearchParams(location.search).get('n')])",
    ).catch(() => null);
    if (probe) {
      const [ready, seen] = JSON.parse(probe);
      if (ready && seen === nonce) { state = ready; break; }
    }
    await sleep(50);
  }
  if (state !== "1") {
    const err = await cdp.eval("document.getElementById('vr-fingerprint')?.textContent || '(no output)'").catch(() => "(unreadable)");
    throw new Error(`fixture did not become ready for ${portal}/${viewport.name}/${theme}: ${err}`);
  }

  const fingerprint = JSON.parse(await cdp.eval("document.getElementById('vr-fingerprint').textContent"));

  // Sanity: the emulation must actually have taken. Baking a light-mode
  // measurement into a file called "dark" would make the gate worse than absent.
  if (fingerprint.dark !== (theme === "dark")) {
    throw new Error(`theme emulation did not apply: asked ${theme}, page reports dark=${fingerprint.dark}`);
  }
  if (fingerprint.nonce !== nonce) {
    throw new Error(
      `stale fingerprint: expected nonce ${nonce}, got ${fingerprint.nonce || "(none)"}`,
    );
  }
  if (fingerprint.reducedMotion !== true) {
    throw new Error("reduced-motion emulation did not apply; screenshots would not be reproducible");
  }
  if (fingerprint.viewport.width !== viewport.width) {
    throw new Error(`viewport did not apply: asked ${viewport.width}, page reports ${fingerprint.viewport.width}`);
  }

  const { cssContentSize } = await cdp.send("Page.getLayoutMetrics");
  const shot = await cdp.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: true,
    clip: {
      x: 0, y: 0,
      width: viewport.width,
      height: Math.ceil(cssContentSize.height),
      scale: 1,
    },
  });

  return { fingerprint, png: Buffer.from(shot.data, "base64") };
}

(async () => {
  const fixtureUrl = `file://${path.join(__dirname, "fixture.html")}`;
  fs.mkdirSync(OUT, { recursive: true });

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "vr-profile-"));
  const chrome = launch(profile);
  const results = {};

  try {
    const version = await getJson(`http://127.0.0.1:${PORT}/json/version`);
    const targets = await getJson(`http://127.0.0.1:${PORT}/json/list`);
    const page = targets.find((t) => t.type === "page");
    if (!page) throw new Error("chromium exposed no page target");
    const cdp = await Cdp.connect(page.webSocketDebuggerUrl);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");

    for (const portal of PORTALS) {
      for (const viewport of VIEWPORTS) {
        for (const theme of THEMES) {
          const key = `${portal}.${viewport.name}.${theme}`;
          const { fingerprint, png } = await capture(cdp, fixtureUrl, portal, viewport, theme);
          results[key] = fingerprint;
          fs.writeFileSync(path.join(OUT, `${key}.png`), png);
          process.stderr.write(`  captured ${key} (${png.length} B)\n`);
        }
      }
    }

    // R11 — one print capture per portal. The print stylesheet is media-gated, so
    // nothing above exercises it: without this pass, deleting print.css or any rule
    // in it changes what staff get on paper and no gate anywhere notices. Desktop
    // width only, because @page decides the paper size, not the viewport.
    for (const portal of PORTALS) {
      const key = `${portal}.print`;
      const { fingerprint, png } = await capture(
        cdp, fixtureUrl, portal, { name: "print", width: 1280, height: 800 }, "light", "print",
      );
      results[key] = fingerprint;
      fs.writeFileSync(path.join(OUT, `${key}.png`), png);
      process.stderr.write(`  captured ${key} (${png.length} B)\n`);
    }

    // The browser identity travels with the fingerprints. A baseline compared
    // against a different Chromium is not a comparison, and this is what lets
    // the checker say so instead of reporting phantom layout changes.
    const out = {
      browser: version.Browser,
      platform: `${os.platform()}-${os.arch()}`,
      captures: results,
    };
    fs.writeFileSync(path.join(OUT, "fingerprints.json"), `${JSON.stringify(out, null, 2)}\n`);
    process.stderr.write(`  wrote ${Object.keys(results).length} fingerprints to ${OUT}\n`);
  } finally {
    chrome.killedByUs = true;
    chrome.kill("SIGKILL");
    // Chromium keeps writing to its profile briefly after SIGKILL returns, so a
    // plain rmSync here fails with ENOTEMPTY often enough to break the run.
    await sleep(300);
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* a temp dir */ }
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
