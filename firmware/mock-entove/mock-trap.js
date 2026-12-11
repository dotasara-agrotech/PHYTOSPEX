#!/usr/bin/env node
// Mock ENTOVE trap: speaks the trap side of API_CONTRACT.md Part G so the portal
// (and later the farmer app) can be built before P1 hardware reports.
//
//   node mock-trap.js keygen   ENT-000001          make the trap's key pair (RSA-3072, like the DS peripheral)
//   node mock-trap.js register ENT-000001          HQ registers the public key (needs ENTOVE_STAFF_TOKEN)
//   node mock-trap.js run      ENT-000001 [--every 30] [--times 1] [--at 29.99,75.40] [--photo plate.jpg]
//
// PORTAL (default http://localhost:4100) picks the server. Node 18+, no packages.
// Keys and state live in ./keys (gitignored). plate.jpg is a synthetic stand-in
// for a bench photo of the sticky plate, not a real catch.
"use strict";
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const PORTAL = (process.env.PORTAL || "http://localhost:4100").replace(/\/+$/, "");
const KEYS = path.join(__dirname, "keys");
const [cmd, serial, ...rest] = process.argv.slice(2);
const opt = (name, dflt) => { const i = rest.indexOf(`--${name}`); return i >= 0 ? rest[i + 1] : dflt; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toTimeString().slice(0, 8), serial, ...a);

if (!/^ENT-\d{6}$/.test(serial || "") || !["keygen", "register", "run"].includes(cmd)) {
  console.error("usage: node mock-trap.js keygen|register|run ENT-000001 [--every s] [--times n] [--at lat,lon] [--photo file]");
  process.exit(2);
}
const keyFile = path.join(KEYS, `${serial}.key.pem`);
const pubFile = path.join(KEYS, `${serial}.pub.pem`);
const stateFile = path.join(KEYS, `${serial}.state.json`);

function keygen() {
  fs.mkdirSync(KEYS, { recursive: true });
  if (fs.existsSync(keyFile)) return console.log(`key exists: ${pubFile}`);
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 3072 });
  fs.writeFileSync(keyFile, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  fs.writeFileSync(pubFile, publicKey.export({ type: "spki", format: "pem" }));
  console.log(`wrote ${pubFile}`);
}

async function register() {
  const token = process.env.ENTOVE_STAFF_TOKEN;
  if (!token) throw new Error("set ENTOVE_STAFF_TOKEN to an HQ (superadmin) session token");
  const r = await fetch(`${PORTAL}/api/v1/entove/traps/${serial}/key`, {
    method: "PUT",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ publicKeyPem: fs.readFileSync(pubFile, "utf8") }),
  });
  console.log(r.status, await r.text());
}

/** The short JWT the firmware signs with the DS peripheral before each session. */
function jwt() {
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const iat = Math.floor(Date.now() / 1000);
  const head = `${enc({ alg: "RS256", typ: "JWT" })}.${enc({ iss: serial, aud: "entove-session", iat, exp: iat + 300, jti: crypto.randomBytes(12).toString("base64url") })}`;
  return `${head}.${crypto.sign("sha256", Buffer.from(head), fs.readFileSync(keyFile, "utf8")).toString("base64url")}`;
}

/** Plausible health for the time of day: solar by day, battery sagging overnight. */
function health(state) {
  const h = new Date().getHours() + new Date().getMinutes() / 60;
  const sun = Math.max(0, Math.sin(((h - 6) / 12) * Math.PI));
  const soc = Math.round(70 + 22 * Math.sin(((h - 10) / 24) * 2 * Math.PI));
  return {
    batteryMv: Math.round(3300 + soc * 8.5),
    socPct: soc,
    solarWhToday: Math.round(Math.min(h, 18) > 6 ? 38 * (1 - Math.cos(((Math.min(h, 18) - 6) / 12) * Math.PI)) : 0),
    powerLevel: soc > 50 ? "L0" : soc > 30 ? "L1" : soc > 15 ? "L2" : "L3",
    boxTempC: Math.round((29 + 17 * sun + Math.random()) * 10) / 10,
    boxRhPct: Math.round(55 - 20 * sun),
    rain: false,
    rssiDbm: -85 + Math.round(Math.random() * 12 - 6),
    tiltDeg: 1.5,
    gridFault: false,
    servoFault: false,
    lureAgeH: Math.round((Date.now() - state.lureSince) / 3_600_000),
    uptimeS: Math.round(process.uptime()),
  };
}

async function session(state, at) {
  const photos = state.pending.map(({ ref, kind, commandId, takenAt, bytes }) => ({ ref, kind, commandId, takenAt, bytes }));
  const jitter = () => (Math.random() - 0.5) * 0.0001; // ~5 m
  const body = {
    fw: "0.2.0-mock",
    health: health(state),
    gnss: { lat: at[0] + jitter(), lon: at[1] + jitter(), accuracyM: 6 + Math.round(Math.random() * 6), fixAt: new Date().toISOString() },
    photos,
  };
  const r = await fetch(`${PORTAL}/v1/entove/session`, {
    method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${jwt()}` }, body: JSON.stringify(body),
  });
  const res = await r.json().catch(() => ({}));
  if (!r.ok) { log(`session ${r.status}`, res.error || ""); return null; }
  log(`session ok · light ${res.registered ? "GREEN (installed" + (res.config ? `, ${res.config.crop}: ${res.config.pests.join(", ")}` : "") + ")" : "BLUE (waiting to be installed)"}`);
  return res;
}

async function run() {
  const every = Number(opt("every", 30)) * 1000;
  const times = Number(opt("times", 1));
  const at = String(opt("at", "29.9875,75.4020")).split(",").map(Number); // Mansa district, Punjab
  const photo = fs.readFileSync(opt("photo", path.join(__dirname, "plate.jpg")));
  const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, "utf8"))
    : { handled: [], pending: [], lureSince: Date.now() };
  const save = () => fs.writeFileSync(stateFile, JSON.stringify(state, null, 1));

  for (let n = 0; n < times; n++) {
    let res = await session(state, at);
    // A test photo command: take the photo now, then call back for its upload URL.
    const fresh = res ? res.commands.filter((c) => c.type === "test_photo" && !state.handled.includes(c.id)) : [];
    for (const c of fresh) {
      state.handled.push(c.id);
      state.pending.push({ ref: `t-${c.id.slice(0, 8)}`, kind: "test", commandId: c.id, takenAt: new Date().toISOString(), bytes: photo.length });
      log(`test photo taken for command ${c.id.slice(0, 8)}`);
    }
    save();
    if (fresh.length) { await sleep(6000); res = await session(state, at); }
    for (const u of (res && res.uploads) || []) {
      if (u.state === "stored") { state.pending = state.pending.filter((p) => p.ref !== u.ref); continue; }
      if (!u.url) { log(`upload refused for ${u.ref}: ${u.error}`); continue; }
      const put = await fetch(u.url, { method: "PUT", headers: u.headers, body: photo });
      log(`photo ${u.ref} PUT ${put.status}`);
      if (put.status === 201 || put.status === 409) state.pending = state.pending.filter((p) => p.ref !== u.ref);
    }
    save();
    if (n < times - 1) await sleep(every);
  }
}

Promise.resolve().then(() => ({ keygen, register, run })[cmd]()).catch((e) => { console.error(e.message); process.exit(1); });
