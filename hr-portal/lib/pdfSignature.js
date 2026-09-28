// J25 — read and check the digital signatures inside a PDF.
//
// WHY THIS EXISTS. The notices register records documents that were signed
// OUTSIDE this service, with a DSC on a USB token in Acrobat. The register is
// only worth keeping if what it says about the signature is true, so the
// signature is checked here rather than typed in by whoever uploads the file.
// A register that believed "signed by the Director" because a form said so
// would record exactly the forgery it exists to catch.
//
// WHAT IS CHECKED, in the order a failure would matter:
//
//  1. THE SIGNED BYTES ARE THE FILE. Every signature names the byte ranges it
//     covers (/ByteRange). The LAST signature must start at byte 0 and end at
//     the last byte, with only its own /Contents hole between. Anything else
//     means bytes were appended after signing — an incremental update that
//     can change what the page shows while leaving the signature "valid".
//  2. THE DIGEST MATCHES. The hash of those ranges must equal the
//     messageDigest the signer signed. One changed byte anywhere fails here.
//  3. THE SIGNATURE VERIFIES against the public key of the certificate the
//     signer embedded, using Node's own crypto — no dependency.
//
// WHAT IS NOT CHECKED, said out loud so nobody reads more into "valid" than it
// means: the certificate CHAIN is not walked up to the CCA India root, and
// revocation (CRL / OCSP) is not queried. "valid" here means "these exact bytes
// were signed by the holder of this certificate's key". Whether that
// certificate is trustworthy is what the recorded issuer and validity dates
// are for, and what Acrobat's own panel shows against its trust store.
//
// Only the CMS subfilters a DSC actually produces are read:
// adbe.pkcs7.detached (Acrobat, emSigner) and ETSI.CAdES.detached (PAdES).
// Anything else is reported as unsupported rather than guessed at.
const crypto = require("node:crypto");

const SUPPORTED_SUBFILTERS = new Set(["adbe.pkcs7.detached", "ETSI.CAdES.detached"]);

const OID = {
  signedData: "1.2.840.113549.1.7.2",
  messageDigest: "1.2.840.113549.1.9.4",
  signingTime: "1.2.840.113549.1.9.5",
};
const DIGESTS = {
  "1.3.14.3.2.26": "sha1",
  "2.16.840.1.101.3.4.2.1": "sha256",
  "2.16.840.1.101.3.4.2.2": "sha384",
  "2.16.840.1.101.3.4.2.3": "sha512",
};
// Signature algorithms that crypto.verify() handles with the digest named
// separately. RSA-PSS is absent on purpose: it needs its parameters decoded,
// and no Indian DSC issued today uses it.
const SIG_ALGS = new Set([
  "1.2.840.113549.1.1.1", // rsaEncryption
  "1.2.840.113549.1.1.5", "1.2.840.113549.1.1.11", "1.2.840.113549.1.1.12", "1.2.840.113549.1.1.13",
  "1.2.840.10045.2.1", // ecPublicKey
  "1.2.840.10045.4.3.2", "1.2.840.10045.4.3.3", "1.2.840.10045.4.3.4",
]);

class SignatureError extends Error {}

// ── a DER reader: just enough ASN.1 for CMS SignedData ────────────────────
function tlv(buf, pos) {
  if (pos + 2 > buf.length) throw new SignatureError("The signature data is truncated.");
  const tag = buf[pos];
  let len = buf[pos + 1];
  let start = pos + 2;
  if (len === 0x80) throw new SignatureError("The signature uses indefinite-length encoding, which is not DER.");
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n > 4 || start + n > buf.length) throw new SignatureError("The signature data is malformed.");
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + buf[start + i];
    start += n;
  }
  const end = start + len;
  if (end > buf.length) throw new SignatureError("The signature data is truncated.");
  return { tag, start, end, pos };
}

/** The TLVs directly inside a constructed value. */
function children(buf, node) {
  const out = [];
  for (let p = node.start; p < node.end;) {
    const c = tlv(buf, p);
    out.push(c);
    p = c.end;
  }
  return out;
}

function oidOf(buf, node) {
  const b = buf.subarray(node.start, node.end);
  const parts = [Math.floor(b[0] / 40), b[0] % 40];
  let v = 0;
  for (let i = 1; i < b.length; i++) {
    v = v * 128 + (b[i] & 0x7f);
    if (!(b[i] & 0x80)) { parts.push(v); v = 0; }
  }
  return parts.join(".");
}

const bytesOf = (buf, node) => buf.subarray(node.start, node.end);
const whole = (buf, node) => buf.subarray(node.pos, node.end);

/** Parse a CMS SignedData blob into the pieces verification needs. */
function parseCms(der) {
  const ci = tlv(der, 0);
  const [typeNode, wrapped] = children(der, ci);
  if (!typeNode || oidOf(der, typeNode) !== OID.signedData)
    throw new SignatureError("The signature is not a CMS SignedData structure.");
  const sd = children(der, children(der, wrapped)[0]);

  // version, digestAlgorithms, encapContentInfo, [0] certs?, [1] crls?, signerInfos
  let i = 3;
  const certs = [];
  if (sd[i] && sd[i].tag === 0xa0) {
    for (const c of children(der, sd[i])) {
      try { certs.push(new crypto.X509Certificate(whole(der, c))); } catch { /* not an X.509 cert */ }
    }
    i++;
  }
  if (sd[i] && sd[i].tag === 0xa1) i++;
  const signerInfos = sd[i] ? children(der, sd[i]) : [];
  if (signerInfos.length !== 1)
    throw new SignatureError(`Expected one signer in the signature, found ${signerInfos.length}.`);

  const si = children(der, signerInfos[0]);
  // version, sid, digestAlgorithm, [0] signedAttrs?, signatureAlgorithm, signature
  const sid = si[1];
  let serialHex = null;
  if (sid.tag === 0x30) {
    const serial = bytesOf(der, children(der, sid)[1]);
    serialHex = Buffer.from(serial).toString("hex").replace(/^(00)+(?=.)/, "").toUpperCase();
  }
  const digestOid = oidOf(der, children(der, si[2])[0]);
  let j = 3;
  let signedAttrs = null;
  const attrs = {};
  if (si[j].tag === 0xa0) {
    signedAttrs = Buffer.from(whole(der, si[j]));
    signedAttrs[0] = 0x31; // signed as a SET OF, not as the [0] it is stored under
    for (const a of children(der, si[j])) {
      const [t, set] = children(der, a);
      attrs[oidOf(der, t)] = children(der, set)[0];
    }
    j++;
  }
  const sigAlgOid = oidOf(der, children(der, si[j])[0]);
  const signature = bytesOf(der, si[j + 1]);

  let messageDigest = null;
  let signingTime = null;
  if (attrs[OID.messageDigest]) messageDigest = Buffer.from(bytesOf(der, attrs[OID.messageDigest]));
  if (attrs[OID.signingTime]) signingTime = asn1Time(bytesOf(der, attrs[OID.signingTime]).toString("latin1"));

  return { certs, serialHex, digestOid, signedAttrs, messageDigest, signingTime, sigAlgOid, signature };
}

/** UTCTime / GeneralizedTime → ISO string. */
function asn1Time(s) {
  const m = s.match(/^(\d{2}|\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?Z$/);
  if (!m) return null;
  let y = Number(m[1]);
  if (m[1].length === 2) y += y < 50 ? 2000 : 1900;
  return new Date(Date.UTC(y, m[2] - 1, m[3], m[4], m[5], m[6] || 0)).toISOString();
}

// ── the PDF side ──────────────────────────────────────────────────────────

/** A PDF literal or hex string → text. Handles the UTF-16BE BOM Acrobat uses for non-ASCII names. */
function pdfString(raw) {
  if (raw == null) return null;
  let bytes;
  if (raw.startsWith("<")) {
    bytes = Buffer.from(raw.slice(1, -1).replace(/\s+/g, ""), "hex");
  } else {
    const s = raw.slice(1, -1).replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_, e) => {
      const map = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", "(": "(", ")": ")", "\\": "\\" };
      return map[e] ?? String.fromCharCode(parseInt(e, 8));
    });
    bytes = Buffer.from(s, "latin1");
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    const le = Buffer.from(bytes.subarray(2));
    le.swap16();
    return le.toString("utf16le");
  }
  return bytes.toString("latin1");
}

/** D:20260928144244+05'30' → ISO string, or null. */
function pdfDate(s) {
  const m = s && s.match(/^D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?([+\-Z])?(\d{2})?'?(\d{2})?/);
  if (!m) return null;
  const [, y, mo = "01", d = "01", h = "00", mi = "00", se = "00", sign, oh = "00", om = "00"] = m;
  let t = Date.UTC(+y, +mo - 1, +d, +h, +mi, +se);
  if (sign === "+" || sign === "-") t -= (sign === "+" ? 1 : -1) * (+oh * 60 + +om) * 60000;
  return new Date(t).toISOString();
}

const dictValue = (dict, key) => {
  const m = dict.match(new RegExp(`/${key}\\s*(\\((?:\\\\.|[^\\\\)])*\\)|<[0-9A-Fa-f\\s]*>)`));
  return m ? pdfString(m[1]) : null;
};

/** "CN=A\nO=B" (Node's subject format) → { CN: "A", O: "B" }. */
function nameFields(s) {
  const out = {};
  for (const line of String(s || "").split("\n")) {
    const k = line.indexOf("=");
    if (k > 0) out[line.slice(0, k)] = line.slice(k + 1);
  }
  return out;
}

function checkOne(pdf, range, dict) {
  const [a, b, c, d] = range;
  const result = {
    byteRange: range,
    coversWholeFile: a === 0 && c + d === pdf.length,
    subFilter: (dict.match(/\/SubFilter\s*\/([A-Za-z0-9.#_-]+)/) || [])[1] || null,
    name: dictValue(dict, "Name"),
    reason: dictValue(dict, "Reason"),
    location: dictValue(dict, "Location"),
    signedAt: pdfDate(dictValue(dict, "M")),
    valid: false,
    problem: null,
    signer: null,
  };
  try {
    if (a !== 0 || b <= a || c <= b || c + d > pdf.length)
      throw new SignatureError("The signature's byte range does not describe this file.");
    const hole = pdf.subarray(b, c).toString("latin1");
    if (!/^<[0-9A-Fa-f\s]*>$/.test(hole)) throw new SignatureError("The signature contents are not where its byte range says.");
    if (!SUPPORTED_SUBFILTERS.has(result.subFilter))
      throw new SignatureError(`Signature type ${result.subFilter || "(none)"} is not supported.`);

    const cms = parseCms(Buffer.from(hole.slice(1, -1).replace(/\s+/g, ""), "hex"));
    const hashName = DIGESTS[cms.digestOid];
    if (!hashName) throw new SignatureError(`Digest algorithm ${cms.digestOid} is not supported.`);
    if (!SIG_ALGS.has(cms.sigAlgOid)) throw new SignatureError(`Signature algorithm ${cms.sigAlgOid} is not supported.`);

    const signed = Buffer.concat([pdf.subarray(a, a + b), pdf.subarray(c, c + d)]);
    const digest = crypto.createHash(hashName).update(signed).digest();

    const cert = cms.certs.find((x) => cms.serialHex && x.serialNumber.toUpperCase() === cms.serialHex)
      || (cms.certs.length === 1 ? cms.certs[0] : null);
    if (!cert) throw new SignatureError("The signer's certificate is not embedded in the signature.");

    let ok;
    if (cms.signedAttrs) {
      if (!cms.messageDigest || !cms.messageDigest.equals(digest))
        throw new SignatureError("The document has been changed since it was signed.");
      ok = crypto.verify(hashName, cms.signedAttrs, cert.publicKey, cms.signature);
    } else {
      ok = crypto.verify(hashName, signed, cert.publicKey, cms.signature);
    }
    if (!ok) throw new SignatureError("The signature does not verify against the signer's certificate.");

    const subject = nameFields(cert.subject);
    const issuer = nameFields(cert.issuer);
    result.valid = true;
    result.signedAt = result.signedAt || cms.signingTime;
    result.signer = {
      commonName: subject.CN || null,
      organisation: subject.O || null,
      unit: subject.OU || null,
      issuer: issuer.CN || issuer.O || null,
      serial: cert.serialNumber,
      validFrom: new Date(cert.validFrom).toISOString(),
      validTo: new Date(cert.validTo).toISOString(),
      fingerprint256: cert.fingerprint256,
      digest: hashName,
    };
  } catch (e) {
    if (!(e instanceof SignatureError)) e = new SignatureError("The signature could not be read.");
    result.problem = e.message;
  }
  return result;
}

/**
 * Every signature in the PDF, checked, plus a verdict on the file as a whole.
 * Never throws for a bad signature — a bad signature is a RESULT, and the
 * caller decides what to do with it.
 */
function inspect(pdf) {
  const text = pdf.toString("latin1");
  const signatures = [];
  const re = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g;
  for (let m; (m = re.exec(text));) {
    const range = m.slice(1, 5).map(Number);
    // The signature dictionary is the object holding this /ByteRange. Its
    // /Contents hex is cut out so a stray "/Name" inside the blob cannot match.
    const objStart = text.lastIndexOf(" obj", m.index);
    const objEnd = text.indexOf("endobj", range[1]);
    const dict = (text.slice(Math.max(0, objStart), range[1]) + text.slice(range[2], objEnd === -1 ? undefined : objEnd));
    signatures.push(checkOne(pdf, range, dict));
  }
  const last = signatures[signatures.length - 1] || null;
  let problem = null;
  if (!signatures.length) problem = "This PDF carries no digital signature.";
  else if (signatures.some((s) => !s.valid)) problem = signatures.find((s) => !s.valid).problem;
  else if (!last.coversWholeFile) problem = "Content was added to this PDF after it was last signed.";
  return { signed: signatures.length > 0, valid: !problem, problem, signatures, primary: last };
}

module.exports = { inspect, pdfDate, pdfString, SignatureError, SUPPORTED_SUBFILTERS };
