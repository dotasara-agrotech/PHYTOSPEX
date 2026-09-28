#!/usr/bin/env node
// Regenerates test/fixtures/signed-notice.pdf — a one-page PDF signed the way
// Acrobat signs with a DSC (adbe.pkcs7.detached, SHA-256, signed attributes),
// but with a THROWAWAY self-signed key made on the spot. No real certificate,
// and no real person's name, goes anywhere near the repository.
//
//   node test/fixtures/make-signed-pdf.js
//
// Needs the `openssl` CLI (OpenSSL or LibreSSL). The test suite does NOT run
// this: it reads the committed fixture, so CI needs no openssl at all.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const OUT = path.join(__dirname, "signed-notice.pdf");
const HOLE = 8192; // hex digits reserved for the signature

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sigfx-"));
const key = path.join(tmp, "key.pem");
const cert = path.join(tmp, "cert.pem");
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert,
  "-days", "3650", "-subj", "/C=IN/O=Example Signing Co/OU=Director/CN=Test Signatory"], { stdio: "ignore" });

const objs = [
  "<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [5 0 R] /SigFlags 3 >> >>",
  "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
  "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Annots [5 0 R] >>",
  null, // content stream, below
  "<< /Type /Annot /Subtype /Widget /FT /Sig /Rect [0 0 0 0] /V 6 0 R /T (Signature1) /F 132 /P 3 0 R >>",
  null, // signature dictionary, below
];
const stream = "BT /F1 12 Tf 72 760 Td (Test notice) Tj ET";
objs[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
const BR = "/ByteRange [0 0000000000 0000000000 0000000000]";
objs[5] = `<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /adbe.pkcs7.detached /Name (Test Signatory) `
  + `/M (D:20260928144244+05'30') ${BR} /Contents <${"0".repeat(HOLE)}> >>`;

let body = "%PDF-1.7\n%\xe2\xe3\xcf\xd3\n";
const offsets = [];
objs.forEach((o, i) => { offsets.push(body.length); body += `${i + 1} 0 obj\n${o}\nendobj\n`; });
const xref = body.length;
body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`
  + offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")
  + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

let pdf = Buffer.from(body, "latin1");
const holeStart = pdf.indexOf("/Contents <") + "/Contents ".length;
const holeEnd = holeStart + HOLE + 2;
const range = [0, holeStart, holeEnd, pdf.length - holeEnd];
const brText = `/ByteRange [0 ${String(range[1]).padStart(10, "0")} ${String(range[2]).padStart(10, "0")} ${String(range[3]).padStart(10, "0")}]`;
pdf = Buffer.from(pdf.toString("latin1").replace(BR, brText), "latin1");

const data = path.join(tmp, "data.bin");
fs.writeFileSync(data, Buffer.concat([pdf.subarray(0, range[1]), pdf.subarray(range[2])]));
const sig = execFileSync("openssl", ["smime", "-sign", "-binary", "-md", "sha256", "-outform", "DER",
  "-signer", cert, "-inkey", key, "-in", data]);
const hex = sig.toString("hex");
if (hex.length > HOLE) throw new Error("signature larger than the reserved hole");
pdf.write(hex.padEnd(HOLE, "0"), holeStart + 1, "latin1");

fs.writeFileSync(OUT, pdf);
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`wrote ${OUT} (${pdf.length} bytes)`);
