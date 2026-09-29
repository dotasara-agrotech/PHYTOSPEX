// K13 — transactional email. The first thing in this platform that can send any.
//
// WHY IT LOOKS LIKE THIS
//
// The domain's MX points at Google Workspace and its SPF authorises Google and
// nothing else, so mail sent through Workspace is SPF- and DKIM-aligned with no
// DNS change. A third-party sender would need an SPF include and DKIM records,
// which means touching the mail posture the security architecture cares about
// (it wants DMARC p=reject) to send an acknowledgement to a job applicant. So
// this goes through Workspace.
//
// NO KEY FILE, ANYWHERE. Domain-wide delegation is usually wired up by
// downloading a service-account JSON key and shipping it, which is a permanent
// credential sitting in a repo or a secret, and the thing every incident report
// mentions. Instead the service account signs its own assertion through the IAM
// Credentials API using the identity Cloud Run already gives it, exchanges that
// for a gmail.send token, and sends. There is no key to leak, rotate or forget.
//
// SENDING NEVER FAILS THE THING THAT TRIGGERED IT. Every call here resolves —
// it does not throw — and reports what happened. An applicant must not lose
// their application because our mail was down, and a leave request must not be
// rejected because a manager could not be told about it. The caller records the
// outcome; it does not branch on it.
//
// WHAT THIS IS NOT. There is no queue, no retry, no bounce handling and no
// unsubscribe, because none of those belong in a first version that sends two
// kinds of message to people who asked for them. A failed send is audited and
// that is the whole recovery story today — which is honest, and stated, rather
// than a reliability claim nobody checked.
const crypto = require("node:crypto");

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const GMAIL_SEND = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const SCOPE = "https://www.googleapis.com/auth/gmail.send";
const METADATA = "http://metadata.google.internal/computeMetadata/v1";

/**
 * Encode a header value that may contain non-ASCII.
 *
 * A name like "Aasha Kumari" is fine as-is; "आशा" is not — a raw UTF-8 byte in a
 * header is a protocol violation and gets mangled or dropped. RFC 2047 is the
 * encoding that fixes it, and applicant names are exactly the field where this
 * shows up.
 */
function encodeHeader(value) {
  const s = String(value ?? "");
  if (/^[\x20-\x7e]*$/.test(s)) return s;
  return `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`;
}

/** An address as a header: display name encoded, address left alone. */
function addressHeader(address, name) {
  if (!name) return address;
  return `${encodeHeader(name)} <${address}>`;
}

/**
 * Build an RFC 5322 message.
 *
 * Plain text only, deliberately. These are short operational notes; HTML would
 * add a rendering surface, a second copy of every message to keep in step, and
 * nothing a reader wants.
 *
 * `attachments` ([{ filename, contentType, data: Buffer }]) turns it into
 * multipart/mixed — how an issued letter reaches the person it is addressed
 * to. `autoSubmitted: false` is for a message a person wrote and expects a
 * reply to; left on, an out-of-office would rightly ignore it.
 */
function buildMessage({ to, from, fromName, subject, text, replyTo, attachments = [], autoSubmitted = true }) {
  const headers = [
    `From: ${addressHeader(from, fromName)}`,
    `To: ${Array.isArray(to) ? to.join(", ") : to}`,
    replyTo ? `Reply-To: ${replyTo}` : null,
    `Subject: ${encodeHeader(subject)}`,
    "MIME-Version: 1.0",
    // Marks this as transactional so it is not treated as bulk, and so an
    // auto-responder on the other end does not reply to it forever.
    autoSubmitted ? "Auto-Submitted: auto-generated" : null,
  ].filter(Boolean);
  const b64 = (buf) => buf.toString("base64").replace(/.{76}/g, "$&\r\n");
  const textPart = [
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    b64(Buffer.from(String(text ?? ""), "utf8")),
  ].join("\r\n");

  if (!attachments.length) return `${headers.join("\r\n")}\r\n${textPart}`;

  const boundary = `=_dotasara_${require("node:crypto").randomBytes(12).toString("hex")}`;
  const parts = [textPart, ...attachments.map((a) => {
    // A filename is the one attacker-shapeable header here; quotes and line
    // breaks in it would end the header early.
    const name = String(a.filename || "attachment").replace(/["\r\n\\]/g, "_");
    return [
      `Content-Type: ${a.contentType || "application/octet-stream"}; name="${name}"`,
      "Content-Transfer-Encoding: base64",
      `Content-Disposition: attachment; filename="${name}"`,
      "",
      b64(Buffer.from(a.data)),
    ].join("\r\n");
  })];
  return `${headers.join("\r\n")}\r\nContent-Type: multipart/mixed; boundary="${boundary}"\r\n\r\n`
    + parts.map((p) => `--${boundary}\r\n${p}\r\n`).join("") + `--${boundary}--\r\n`;
}

/** Gmail wants the raw message base64url-encoded. */
const base64url = (s) => Buffer.from(s, "utf8").toString("base64")
  .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function metadata(path, fetchImpl) {
  const res = await fetchImpl(`${METADATA}/${path}`, { headers: { "Metadata-Flavor": "Google" } });
  if (!res.ok) throw new Error(`metadata ${path}: ${res.status}`);
  return res.text();
}

/**
 * Mint a gmail.send access token for `sender`, without a key file.
 *
 * Three hops: the runtime identity's own token from the metadata server, used
 * to ask IAM Credentials to sign a delegation assertion, which the OAuth
 * endpoint exchanges for the scoped token. The service account must hold
 * roles/iam.serviceAccountTokenCreator on ITSELF for the middle step, and the
 * Workspace admin must have authorised its client id for exactly this scope.
 */
async function mintToken({ sender, serviceAccount, fetchImpl }) {
  const own = JSON.parse(await metadata("instance/service-accounts/default/token", fetchImpl));
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    iss: serviceAccount,
    // The Workspace user being acted for. Delegation is what makes this send
    // as a real mailbox rather than as a robot nobody can reply to.
    sub: sender,
    scope: SCOPE,
    aud: TOKEN_URL,
    iat: now,
    exp: now + 3600,
  };

  const signRes = await fetchImpl(
    `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(serviceAccount)}:signJwt`,
    {
      method: "POST",
      headers: { authorization: `Bearer ${own.access_token}`, "content-type": "application/json" },
      body: JSON.stringify({ payload: JSON.stringify(claims) }),
    },
  );
  if (!signRes.ok) throw new Error(`signJwt failed (${signRes.status}): ${(await signRes.text()).slice(0, 200)}`);
  const { signedJwt } = await signRes.json();

  const tokenRes = await fetchImpl(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: signedJwt }),
  });
  if (!tokenRes.ok) {
    const body = (await tokenRes.text()).slice(0, 300);
    // The overwhelmingly common cause, and worth naming rather than leaving
    // somebody to decode "unauthorized_client".
    const hint = /unauthorized_client/.test(body)
      ? " — the Workspace admin console has probably not authorised this service account's client id for the gmail.send scope"
      : "";
    throw new Error(`token exchange failed (${tokenRes.status}): ${body}${hint}`);
  }
  const token = await tokenRes.json();
  return token.access_token;
}

/**
 * Build a mailer.
 *
 * `transport: "log"` is the default and sends nothing — it reports what it
 * would have sent. That is what an un-configured deployment does, and what the
 * test suite uses, so the calling code has one path rather than a branch that
 * is only exercised in production.
 */
function createMailer(options = {}) {
  const env = options.env || process.env;
  const fetchImpl = options.fetch || globalThis.fetch;
  const transport = options.transport || env.MAIL_TRANSPORT || "log";
  const sender = options.sender || env.MAIL_SENDER || null;
  const serviceAccount = options.serviceAccount || env.MAIL_SERVICE_ACCOUNT || null;
  const fromName = options.fromName || env.MAIL_FROM_NAME || "Dotasara Agrotech";

  const configured = transport === "gmail" && !!sender && !!serviceAccount;
  const sent = []; // what the log transport recorded, for tests and for dev

  async function send({ to, subject, text, replyTo, attachments, autoSubmitted }) {
    const recipients = (Array.isArray(to) ? to : [to]).filter(Boolean);
    if (!recipients.length) return { ok: false, skipped: "no recipient" };
    if (!subject || !text) return { ok: false, skipped: "nothing to send" };

    if (!configured) {
      const note = transport === "gmail"
        ? "MAIL_SENDER and MAIL_SERVICE_ACCOUNT must both be set"
        : "mail transport is 'log' — nothing is sent";
      sent.push({ to: recipients, subject, attachments: (attachments || []).map((a) => a.filename), at: new Date().toISOString() });
      return { ok: false, skipped: note, wouldSend: { to: recipients, subject } };
    }

    try {
      const token = await mintToken({ sender, serviceAccount, fetchImpl });
      const raw = base64url(buildMessage({
        to: recipients, from: sender, fromName, subject, text, replyTo, attachments, autoSubmitted,
      }));
      const res = await fetchImpl(GMAIL_SEND, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ raw }),
      });
      if (!res.ok) return { ok: false, error: `gmail send failed (${res.status}): ${(await res.text()).slice(0, 200)}` };
      const body = await res.json();
      return { ok: true, id: body.id };
    } catch (e) {
      // Resolves, never throws — see the header. The caller audits this.
      return { ok: false, error: e.message };
    }
  }

  return {
    configured,
    transport,
    sender,
    /** What a capability report should say about this deployment. */
    describe: () => (configured
      ? `configured — sending through Google Workspace as ${sender}`
      : transport === "gmail"
        ? "NOT CONFIGURED — transport is gmail but MAIL_SENDER / MAIL_SERVICE_ACCOUNT are unset, so nothing is sent"
        : "NOT CONFIGURED (K13). Messages are recorded and not sent; set MAIL_TRANSPORT=gmail with a delegated service account to turn it on."),
    send,
    _sent: sent,
  };
}

module.exports = { createMailer, buildMessage, encodeHeader, addressHeader, base64url };
