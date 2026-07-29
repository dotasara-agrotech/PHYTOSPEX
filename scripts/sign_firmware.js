#!/usr/bin/env node
// PHYTOSPEX firmware signing tool. Produces a signed OTA manifest for a .bin.
//
// Scheme: ECDSA P-256 (secp256r1) signature over SHA-256(image), DER-encoded,
// base64. The device firmware (mbedTLS) and the portal verify with the matching
// public key baked into config.h / the portal. The PRIVATE key is the release
// secret — keep it offline, never commit it.
//
// Usage:
//   node sign_firmware.js sign  --image fw.bin --version 0.2.0 --hw combined_v2 \
//        [--channel stable] [--key release_priv.pem] [--notes "..."] [--out manifest.json]
//        (no --key ⇒ generate a keypair, write release_priv.pem + release_pub.pem)
//   node sign_firmware.js verify --image fw.bin --manifest manifest.json --pub release_pub.pem
//   node sign_firmware.js keygen [--out-prefix release]
"use strict";
const crypto = require("crypto");
const fs = require("fs");

function args(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) o[argv[i].slice(2)] = argv[i + 1]?.startsWith("--") || argv[i + 1] === undefined ? true : argv[++i];
  }
  return o;
}
const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest();
// Sign / verify the 32-byte SHA-256 digest (matches mbedtls_pk_verify(pk, MD_SHA256, hash, 32, sig)).
const signDigest = (digest, privPem) => crypto.sign(null, digest, { key: privPem, dsaEncoding: "der" });
const verifyDigest = (digest, sigDer, pubPem) => crypto.verify(null, digest, { key: pubPem, dsaEncoding: "der" }, sigDer);

function keygen(prefix) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const priv = privateKey.export({ type: "sec1", format: "pem" });
  const pub = publicKey.export({ type: "spki", format: "pem" });
  fs.writeFileSync(`${prefix}_priv.pem`, priv);
  fs.writeFileSync(`${prefix}_pub.pem`, pub);
  return { priv, pub };
}

function cmdSign(o) {
  if (!o.image || !o.version || !o.hw) { console.error("sign needs --image --version --hw"); process.exit(2); }
  const image = fs.readFileSync(o.image);
  let privPem;
  if (o.key) privPem = fs.readFileSync(o.key, "utf8");
  else { const k = keygen("release"); privPem = k.priv; console.error("Generated release_priv.pem + release_pub.pem (keep the private key offline)."); }
  const digest = sha256(image);
  const sig = signDigest(digest, privPem);
  const manifest = {
    version: String(o.version),
    hwRev: String(o.hw),
    channel: o.channel ? String(o.channel) : "stable",
    size: image.length,
    sha256: digest.toString("hex"),
    sig: sig.toString("base64"),
    notes: o.notes ? String(o.notes) : "",
    createdAt: new Date().toISOString(),
  };
  const out = o.out || "manifest.json";
  fs.writeFileSync(out, JSON.stringify(manifest, null, 2));
  console.log(`Wrote ${out} — v${manifest.version} ${manifest.hwRev}/${manifest.channel}, ${manifest.size} bytes, sha256 ${manifest.sha256.slice(0, 16)}…`);
}

function cmdVerify(o) {
  if (!o.image || !o.manifest || !o.pub) { console.error("verify needs --image --manifest --pub"); process.exit(2); }
  const image = fs.readFileSync(o.image);
  const m = JSON.parse(fs.readFileSync(o.manifest, "utf8"));
  const digest = sha256(image);
  const shaOk = digest.toString("hex") === m.sha256;
  const sizeOk = image.length === m.size;
  const sigOk = verifyDigest(digest, Buffer.from(m.sig, "base64"), fs.readFileSync(o.pub, "utf8"));
  console.log(`size ${sizeOk ? "✅" : "❌"}  sha256 ${shaOk ? "✅" : "❌"}  signature ${sigOk ? "✅" : "❌"}`);
  process.exit(shaOk && sizeOk && sigOk ? 0 : 1);
}

const cmd = process.argv[2];
const o = args(process.argv.slice(3));
if (cmd === "sign") cmdSign(o);
else if (cmd === "verify") cmdVerify(o);
else if (cmd === "keygen") { keygen(o["out-prefix"] || "release"); console.log("Wrote <prefix>_priv.pem + <prefix>_pub.pem"); }
else { console.error("usage: sign_firmware.js <sign|verify|keygen> ..."); process.exit(2); }

module.exports = { sha256, signDigest, verifyDigest, keygen };
