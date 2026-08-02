#!/usr/bin/env node
/**
 * E08/E10 — end-of-line production tool.
 *
 * Drives one unit through: self-test → serial assignment → provisioning, and
 * appends the result to a batch file that the sales portal imports directly
 * (I06, POST /api/v1/serials/import). That import is the point: a unit that
 * leaves the line is already in the commercial system, with no re-keying.
 *
 *   node eol.js token                      # print this unit's factory token
 *   node eol.js test [--tile]              # run the EOL self-test, show the report
 *   node eol.js run  --seq 42 [--tile]     # test, assign a serial, provision
 *   node eol.js status
 *   node eol.js verify PHX-C2-2631-0042F   # check a serial's check character
 *   node eol.js import --portal https://sales.example --token <staff-jwt>
 *
 * The device must be reachable (join its SoftAP, or --host).
 * The factory token is derived from AP_KEY_SALT — pass --salt or set FACTORY_SALT.
 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

// ── serial scheme: MUST match firmware/include/SerialScheme.h ───────────────
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32

function checkChar(body) {
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    if (body[i] === "-") continue;
    sum += body.charCodeAt(i) * (i + 2);
  }
  return ALPHABET[sum % 32];
}
function compose(hwTag, year, week, seq) {
  const body = `PHX-${hwTag}-${String(year % 100).padStart(2, "0")}${String(week % 100).padStart(2, "0")}-${String(seq % 10000).padStart(4, "0")}`;
  return body + checkChar(body);
}
function validate(serial) {
  if (!serial || serial.length < 6 || !serial.startsWith("PHX-")) return false;
  return serial[serial.length - 1] === checkChar(serial.slice(0, -1));
}
function hwTagFor(hwRev) {
  const letter = (hwRev || "X")[0].toUpperCase();
  const digits = String(hwRev || "").match(/\d/g);
  return letter + (digits ? digits[digits.length - 1] : "0");
}
/** ISO-8601 week number — the WW half of the serial. */
function isoWeek(d = new Date()) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const start = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return { year: t.getUTCFullYear(), week: Math.ceil(((t - start) / 86400000 + 1) / 7) };
}

// ── factory token: sha256(salt || "FACTORY" || mac6), same as Factory.cpp ───
function factoryToken(salt, macHex) {
  const mac = Buffer.from(macHex.replace(/[^0-9a-f]/gi, "").padStart(12, "0"), "hex");
  const mac6 = Buffer.from([...mac].reverse()); // firmware feeds little-endian MAC bytes
  const d = crypto.createHash("sha256").update(Buffer.concat([Buffer.from(salt, "utf8"), Buffer.from("FACTORY", "utf8"), mac6])).digest();
  let t = "";
  for (let i = 0; i < 8; i++) t += ALPHABET[d[i] & 0x1f];
  return t;
}

// ── args ────────────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const cmd = argv[0];
const flag = (name, dflt = null) => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? dflt : (argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : true);
};
const HOST = flag("host", "192.168.4.1");
const SALT = flag("salt", process.env.FACTORY_SALT || "PHYTOSPEX-FACTORY-SALT-REPLACE-ME");
const BATCH_FILE = flag("out", path.join(__dirname, "eol-batch.json"));
const BATCH_NO = flag("batch", `B-${isoWeek().year}${String(isoWeek().week).padStart(2, "0")}`);
const TILE = argv.includes("--tile");

const base = `http://${HOST}`;
let TOKEN = null;

async function dev(method, url, body, { raw = false } = {}) {
  const res = await fetch(base + url, {
    method,
    headers: { "content-type": "application/json", ...(TOKEN ? { "X-Factory-Token": TOKEN } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  if (raw) return { status: res.status, json, text };
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status}: ${(json && json.message) || text.slice(0, 200)}`);
  return json;
}

/** /api/info is unauthenticated — used to learn the MAC so we can derive the token. */
async function identify() {
  const info = await dev("GET", "/api/info");
  // The report carries the MAC; before provisioning the serial embeds its low bytes.
  return info;
}

async function ensureToken() {
  if (TOKEN) return TOKEN;
  const probe = await dev("GET", "/api/factory/status", undefined, { raw: true });
  if (probe.status === 200) return (TOKEN = "");            // no gate (shouldn't happen)
  const mac = flag("mac", process.env.FACTORY_MAC);
  if (!mac) throw new Error("Cannot derive the factory token without the unit's MAC. Pass --mac <hex> (printed on the serial console at boot), or --token.");
  TOKEN = factoryToken(SALT, mac);
  return TOKEN;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function runTest() {
  await dev("POST", "/api/factory/selftest", { mode: TILE ? "golden_tile" : "basic" });
  // The device runs it on the main loop; poll for the report.
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    const r = await dev("GET", "/api/factory/report", undefined, { raw: true });
    if (r.status === 200 && r.json) return r.json;
  }
  throw new Error("Timed out waiting for the self-test report.");
}

function printReport(rep) {
  console.log(`\n  ${rep.pass ? "PASS" : "FAIL"}  ${rep.serial}   (${rep.mode}, fw ${rep.fw}, ${rep.hwRev})`);
  console.log(`  subsystems: adc=${rep.subsystems.adc} gauge=${rep.subsystems.fuelGauge} temp=${rep.subsystems.temperature} wifi=${rep.subsystems.wifiAp} ble=${rep.subsystems.ble}`);
  console.log(`  battery ${rep.subsystems.batteryVolts?.toFixed?.(2)} V, ${rep.subsystems.temperatureC?.toFixed?.(1)} C`);
  for (const c of rep.channels) {
    const bar = c.pass ? "ok  " : "FAIL";
    console.log(`    ${String(c.nm).padStart(4)} nm  ${bar}  delta=${String(c.delta).padStart(8)}${c.tileRefl !== undefined ? `  refl=${c.tileRefl.toFixed(3)}` : ""}  ${c.note}`);
  }
  console.log(`  channels ${rep.passedChannels}/${rep.ofChannels}`);
  if (rep.failures) console.log(`  failures: ${rep.failures}`);
}

function appendBatch(entry) {
  let batch = { productSku: flag("sku", "PHY-100"), batchNo: BATCH_NO, units: [] };
  if (fs.existsSync(BATCH_FILE)) batch = JSON.parse(fs.readFileSync(BATCH_FILE, "utf8"));
  if (batch.units.some((u) => u.serialNo === entry.serialNo))
    throw new Error(`${entry.serialNo} is already in ${path.basename(BATCH_FILE)}.`);
  batch.units.push(entry);
  fs.writeFileSync(BATCH_FILE, JSON.stringify(batch, null, 2));
  return batch;
}

// ── commands ────────────────────────────────────────────────────────────────
(async () => {
  try {
    if (cmd === "verify") {
      const s = argv[1];
      console.log(`${s}: ${validate(s) ? "VALID" : "INVALID — check character does not match"}`);
      process.exit(validate(s) ? 0 : 1);
    }

    if (cmd === "selftest-vectors") {
      // Cross-language guard: these must equal the C++ reference vectors printed
      // by tools/test_serial.cpp. If firmware and line tool ever disagree about
      // what a serial is, units get labelled with numbers the device rejects.
      const expect = [
        ["C2", 2026, 31, 1, "PHX-C2-2631-0001W"],
        ["C2", 2026, 31, 42, "PHX-C2-2631-0042F"],
        ["C2", 2027, 1, 9999, "PHX-C2-2701-99994"],
        ["R3", 2026, 52, 500, "PHX-R3-2652-0500T"],
      ];
      let bad = 0;
      for (const [hw, y, w, seq, want] of expect) {
        const got = compose(hw, y, w, seq);
        const ok = got === want && validate(got);
        console.log(`  ${ok ? "PASS" : "FAIL"} ${want}${ok ? "" : ` (got ${got})`}`);
        if (!ok) bad++;
      }
      console.log(bad ? `\n${bad} VECTOR(S) DIFFER FROM FIRMWARE` : "\nJS matches the firmware reference vectors");
      process.exit(bad ? 1 : 0);
    }

    if (cmd === "token") {
      const mac = flag("mac", process.env.FACTORY_MAC);
      if (!mac) throw new Error("Pass --mac <hex> (the unit prints it at boot).");
      console.log(factoryToken(SALT, mac));
      return;
    }

    if (cmd === "import") {
      const portal = flag("portal");
      const staffToken = flag("token");
      if (!portal || !staffToken) throw new Error("Pass --portal <url> and --token <staff bearer>.");
      const batch = JSON.parse(fs.readFileSync(BATCH_FILE, "utf8"));
      const passed = batch.units.filter((u) => u.pass);
      if (!passed.length) throw new Error("No PASSING units in the batch file — nothing to import.");
      const res = await fetch(`${portal.replace(/\/$/, "")}/api/v1/serials/import`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${staffToken}` },
        body: JSON.stringify({
          productId: batch.productSku,
          batchNo: batch.batchNo,
          units: passed.map((u) => ({ serialNo: u.serialNo, mfgDate: u.date, factoryCalRef: u.calRef, mac: u.mac })),
        }),
      });
      const j = await res.json().catch(() => null);
      if (!res.ok) throw new Error(`Import failed (${res.status}): ${(j && j.message) || ""}`);
      console.log(`Imported ${j.imported} unit(s) into the sales portal.`);
      // The portal's import is all-or-nothing, so on success the whole batch is in.
      return;
    }

    // Everything below talks to a device.
    TOKEN = flag("token") || null;
    const info = await identify();
    if (!TOKEN) await ensureToken();

    if (cmd === "status") {
      console.log(JSON.stringify(await dev("GET", "/api/factory/status"), null, 2));
      return;
    }

    if (cmd === "test") { printReport(await runTest()); return; }

    if (cmd === "run") {
      const seq = Number(flag("seq"));
      if (!Number.isInteger(seq) || seq < 0) throw new Error("Pass --seq <n>, the unit's sequence in this batch.");

      const rep = await runTest();
      printReport(rep);
      if (!rep.pass) {
        console.log("\nNOT provisioning: the unit failed test. Fix or scrap it.");
        process.exit(1);
      }

      const { year, week } = isoWeek();
      const serial = compose(hwTagFor(info.hardwareRev || rep.hwRev), year, week, seq);
      const date = new Date().toISOString().slice(0, 10);
      const out = await dev("POST", "/api/factory/provision", { serial, batch: BATCH_NO, date });
      console.log(`\n  provisioned: ${out.serial}   batch ${out.batch}`);

      const batch = appendBatch({
        serialNo: serial, pass: true, date, mac: rep.mac,
        calRef: rep.mode === "golden_tile" ? "tile-pass" : "basic",
        channels: rep.passedChannels, fw: rep.fw, hwRev: rep.hwRev,
      });
      console.log(`  batch file: ${BATCH_FILE} (${batch.units.length} unit(s))`);
      console.log(`  next: node eol.js import --portal <sales-url> --token <staff-bearer>`);
      return;
    }

    console.log(fs.readFileSync(__filename, "utf8").split("*/")[0].split("/**")[1].trim());
  } catch (e) {
    console.error(`\nerror: ${e.message}\n`);
    process.exit(1);
  }
})();
