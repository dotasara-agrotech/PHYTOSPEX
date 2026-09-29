// HR mail — the portal writing to an employee as hr@, not as a robot.
//
// Two ways in: a message somebody composes on the Documents screen, and an
// issued letter sent straight to the person it is addressed to (routes/
// letters.js calls sendLetter()). Both go through the same Workspace mailer as
// the careers acknowledgements (shared/email), as a different mailbox:
// HR_MAIL_SENDER, default hr@dotasaraagrotech.in. Domain-wide delegation
// covers every user in the domain, so no new credential is involved — only the
// mailbox has to exist in Workspace.
//
// WHO IT GOES TO. Only an address already on the employee's record, chosen as
// "work" or "personal". There is no free-text recipient: this is a way to
// reach our own people from the HR mailbox, not a way to mail the letterhead
// to anybody.
//
// WHAT THE AUDIT KEEPS. Recipient employee, which address, subject, outcome.
// Not the body — an HR message is exactly the sort of thing that should not be
// copied into a second store — and never the address itself, which for a
// personal email is sensitive (lib/pii.js).
const db = require("../lib/db");
const rbac = require("../lib/rbac");
const { createMailer } = require("../../shared/email");

const DEFAULT_SENDER = "hr@dotasaraagrotech.in";
const mailer = createMailer({
  sender: process.env.HR_MAIL_SENDER || DEFAULT_SENDER,
  fromName: process.env.HR_MAIL_FROM_NAME || "Dotasara Agrotech HR",
});

const clean = (s) => String(s ?? "").trim();
const MAX_SUBJECT = 200;
const MAX_BODY = 20000;
const PER_HOUR = 60;
const sentBy = new Map(); // actor id -> timestamps within the hour

function overLimit(actorId) {
  const now = Date.now();
  const recent = (sentBy.get(actorId) || []).filter((t) => now - t < 3600e3);
  if (recent.length >= PER_HOUR) return true;
  recent.push(now);
  sentBy.set(actorId, recent);
  return false;
}

/** The employee's address of the chosen kind, or an error the UI can show. */
function addressFor(emp, which) {
  if (which !== "work" && which !== "personal")
    return { error: 'Choose "work" or "personal" as the address to send to.' };
  const address = clean(which === "work" ? emp.workEmail : emp.personalEmail);
  if (!/^[^\s@<>",]+@[^\s@<>",]+\.[^\s@<>",]+$/.test(address))
    return { error: `${emp.name} has no ${which} email address on record.` };
  return { address };
}

/** Explain a send that did not happen, in words HR can act on. */
function failureMessage(r) {
  if (r.skipped) return `Not sent: ${r.skipped}. Ask whoever runs the deployment to configure email.`;
  return `Not sent: ${r.error}`;
}

/**
 * Send an issued letter to the employee it is addressed to. Resolves with
 * { ok, message } and never throws: the letter is issued whether or not the
 * mail goes, and the caller reports both.
 */
async function sendLetter(req, audit, { emp, which, pdf, filename, docNo, kindLabel, orgName, message = null }) {
  const to = addressFor(emp, which);
  if (to.error) return { ok: false, message: to.error };
  const first = String(emp.name || "").split(/\s+/)[0] || "there";
  // `message` is a letter-specific covering email (an internship offer asks
  // for joining documents); anything else gets the plain one below.
  const r = await mailer.send({
    to: to.address,
    subject: message ? message.subject : `${kindLabel} — ${docNo}`,
    text: message ? message.text : [
      `Dear ${first},`,
      "",
      `Please find attached your ${kindLabel.toLowerCase()} from ${orgName}, reference ${docNo}.`,
      "",
      "If anything in it needs correcting, reply to this email and we will reissue it.",
      "",
      "Regards,",
      "HR, " + orgName,
    ].join("\n"),
    attachments: [{ filename, contentType: "application/pdf", data: pdf }],
    autoSubmitted: false,
  });
  audit.record(req, {
    action: r.ok ? "mail.letter_sent" : "mail.failed",
    subjectType: "employee",
    subjectId: emp.id,
    detail: `${docNo} to ${which} address` + (r.ok ? "" : ` — ${r.skipped || r.error}`),
  });
  return r.ok
    ? { ok: true, message: `Emailed to ${emp.name}'s ${which} address from ${mailer.sender}.` }
    : { ok: false, message: failureMessage(r) };
}

function register(app, audit, requireAuth) {
  app.get("/api/v1/mail/status", requireAuth, rbac.require("mail:send"), (req, res) =>
    res.json({ configured: mailer.configured, sender: mailer.sender, status: mailer.describe() }));

  app.post("/api/v1/mail/employee", requireAuth, rbac.require("mail:send"), async (req, res) => {
    const b = req.body || {};
    const emp = db.findEmployee(clean(b.employeeId));
    if (!emp) return res.status(400).json({ error: "invalid", message: "employeeId does not match an employee." });
    if (!rbac.visibleTo(req.actor, emp)) {
      audit.denied(req, "mail.send", `Attempted mail to ${emp.empCode}`);
      return res.status(403).json({ error: "forbidden", message: "You may not email this employee." });
    }

    const subject = clean(b.subject).replace(/[\r\n]+/g, " ");
    const text = String(b.body ?? "").replace(/\r\n/g, "\n").trim();
    if (!subject || !text)
      return res.status(400).json({ error: "invalid", message: "A subject and a message are both required." });
    if (subject.length > MAX_SUBJECT || text.length > MAX_BODY)
      return res.status(400).json({ error: "invalid", message: `Keep the subject under ${MAX_SUBJECT} and the message under ${MAX_BODY} characters.` });

    const to = addressFor(emp, b.to);
    if (to.error) return res.status(400).json({ error: "no_address", message: to.error });
    if (overLimit(req.actor.id || req.actor.email))
      return res.status(429).json({ error: "rate_limited", message: `No more than ${PER_HOUR} emails an hour from one account.` });

    const r = await mailer.send({ to: to.address, subject, text, autoSubmitted: false });
    audit.record(req, {
      action: r.ok ? "mail.sent" : "mail.failed",
      subjectType: "employee",
      subjectId: emp.id,
      detail: `"${subject.slice(0, 80)}" to ${b.to} address` + (r.ok ? "" : ` — ${r.skipped || r.error}`),
    });
    if (!r.ok) return res.status(502).json({ error: "not_sent", message: failureMessage(r) });
    res.json({ sent: true, from: mailer.sender, message: `Sent to ${emp.name} from ${mailer.sender}.` });
  });
}

module.exports = { register, sendLetter, mailer, addressFor };
