// J09 / K11 — the PUBLIC half of the careers feature.
//
// ─────────────────────────────────────────────────────────────────────────────
// READ THIS BEFORE CHANGING ANYTHING IN THIS FILE.
//
// These two routes are the only ones in the HR portal reachable by somebody who
// is not signed in, and the POST is the only route in the company that accepts a
// FILE from a stranger. The portal is tier T4 — the most sensitive service we
// run. That combination is why this is a separate file on a separate path
// prefix (`/api/v1/careers/public/*`) rather than three more handlers in
// routes/careers.js: when B12 puts IAP or an IP allowlist in front of this
// service, this prefix is the one thing that has to stay open, and it must be
// possible to see that at a glance instead of auditing every handler.
//
// WHAT IS DELIBERATELY REFUSED HERE
//   • Reads. There is no public GET for an application, by id or otherwise.
//     An applicant cannot check their own status, which is a real cost and the
//     right trade — a public read of a record keyed by a guessable id is how
//     these things leak.
//   • Anything the form does not ask. Unknown keys are dropped by
//     lib/careers.js, so a crafted POST cannot grow the stored record.
//
// ANTI-ABUSE, and an honest account of each control's strength
// SECURITY_ARCHITECTURE §3 makes anti-abuse mandatory before a public form is
// accepted, and names Turnstile (B15), rate limits and a honeypot. Three of the
// four are here and unconditional. Turnstile is WIRED BUT NOT CONFIGURED: the
// verification runs whenever TURNSTILE_SECRET is set and is skipped when it is
// not, because B15 has not landed. /api/v1/capabilities reports which state this
// deployment is in rather than leaving it to be assumed.
//
//   • Global ceiling — the only limit that cannot be evaded. `trust proxy` is on
//     (Cloud Run), which makes req.ip client-controlled via X-Forwarded-For, so
//     a purely IP-keyed limiter is dodged by rotating one header. The per-IP and
//     per-email counters below are therefore best-effort shaping; the global
//     cap is the backstop that holds regardless.
//   • Honeypot — a field no human sees and no honest client fills.
//   • Size — capped while reading, not after (see shared/http/multipart.js).
const { readMultipart, UploadError } = require("../../shared/http/multipart");
const db = require("../lib/db");
const careers = require("../lib/careers");
const resumes = require("../lib/resumes");
const notify = require("../lib/notify");
const { createMailer } = require("../../shared/email");

// One mailer for the process. Un-configured it records instead of sending, so
// there is no branch here that only runs in production.
const mailer = createMailer();

const HOUR = 60 * 60 * 1000;

/** Per-IP (best effort), per-email, and a global ceiling that cannot be dodged. */
const LIMITS = {
  perIpPerHour: Number(process.env.CAREERS_MAX_PER_IP_HOUR || 5),
  perEmailPerDay: Number(process.env.CAREERS_MAX_PER_EMAIL_DAY || 3),
  globalPerHour: Number(process.env.CAREERS_MAX_PER_HOUR || 120),
};

/**
 * Browser origins allowed to POST here.
 *
 * The public website is a different origin by design (standing principle 2 —
 * public and staff properties never share one), so the careers page has to be
 * allowed explicitly. Defaults cover the real site and local development; set
 * CAREERS_ORIGINS to override. An origin that is not on this list gets no CORS
 * headers and the browser refuses the request — which is the intended outcome,
 * not a bug to work around with a wildcard.
 */
const ORIGINS = (process.env.CAREERS_ORIGINS
  || "https://www.dotasaraagrotech.in,https://dotasaraagrotech.in,http://localhost:4321,http://localhost:4322")
  .split(",").map((o) => o.trim()).filter(Boolean);

const turnstileConfigured = () => !!process.env.TURNSTILE_SECRET;

// Process-local, like lib/ratelimit.js and for the same reason: the portal runs
// single-instance, and persisting every attempt into a store that rewrites the
// whole JSON file on each write would itself be the denial of service.
const hits = { ip: new Map(), email: new Map(), global: [] };

function tooMany(key, map, max, windowMs, now) {
  const recent = (map.get(key) || []).filter((t) => now - t < windowMs);
  if (recent.length >= max) return true;
  recent.push(now);
  map.set(key, recent);
  if (map.size > 10_000) for (const [k, v] of map) if (v.every((t) => now - t >= windowMs)) map.delete(k);
  return false;
}

/** Best-effort client address. Display and shaping only — never authorisation. */
const ipOf = (req) => (req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.ip || "unknown";

/** Cloudflare Turnstile (B15). Only called when a secret is configured. */
async function verifyTurnstile(token, ip) {
  try {
    const body = new URLSearchParams({ secret: process.env.TURNSTILE_SECRET, response: token || "" });
    if (ip && ip !== "unknown") body.set("remoteip", ip);
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(5000),
    });
    const json = await res.json();
    return json && json.success === true;
  } catch {
    // Fail CLOSED. If the check cannot run, the submission is not accepted —
    // an anti-abuse control that passes when the verifier is unreachable is not
    // a control, it is a switch an attacker can flip by causing a timeout.
    return false;
  }
}

function activeForm() {
  return db.activeCareerForm() || careers.DEFAULT_FORM;
}

function register(app, audit) {
  /** CORS, narrowly: these two paths, these origins, these methods. */
  const cors = (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && ORIGINS.includes(origin)) {
      res.set({
        "Access-Control-Allow-Origin": origin,
        // The list is not a single value, so caches must key on the origin.
        Vary: "Origin",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "content-type",
        "Access-Control-Max-Age": "600",
      });
    }
    // No credentials, ever: this endpoint must not be reachable with somebody's
    // HR session attached. Access-Control-Allow-Credentials is absent on purpose.
    if (req.method === "OPTIONS") return res.status(204).end();
    next();
  };

  app.options("/api/v1/careers/public/*", cors);

  /** The form to render. Published shape only — no versions, no authorship. */
  app.get("/api/v1/careers/public/form", cors, (req, res) => {
    const form = activeForm();
    res.json({
      form: careers.publicView(form),
      resume: {
        maxBytes: resumes.MAX_BYTES,
        accept: resumes.ACCEPT_ATTR,
        types: resumes.ACCEPTED.map((a) => a.ext),
      },
      // The page renders the widget only when this is present — so an operator
      // turns Turnstile on in one place (the secret) and the front end follows.
      turnstileSiteKey: process.env.TURNSTILE_SITE_KEY || null,
    });
  });

  app.post("/api/v1/careers/public/apply", cors, async (req, res) => {
    const now = Date.now();
    const ip = ipOf(req);

    // Security phase 4 (#20): refuse a browser POST from any other site.
    //
    // CORS alone does not do this. A multipart form POST is a "simple" request:
    // the browser sends it without asking first, and CORS only stops the other
    // site READING the answer — the application is already stored by then. So a
    // page anywhere could have every visitor's browser file applications here,
    // each from a different address, which walks straight past the per-address
    // limit. Browsers always send Origin on a cross-site POST, so a present
    // Origin that is not ours is refused before anything is read.
    //
    // A request with no Origin at all (curl, a script) still gets through, and
    // honestly cannot be stopped by a header check: the rate limits, honeypot and
    // Turnstile are the controls for that.
    const origin = req.headers.origin;
    if (origin && !ORIGINS.includes(origin)) {
      audit.record(req, { action: "careers.apply.bad_origin", outcome: "denied", ip, detail: `origin ${String(origin).slice(0, 100)}` });
      return res.status(403).json({ error: "bad_origin", message: "Applications are accepted from the Dotasara Agrotech careers page." });
    }
    const form = activeForm();

    // A closed form refuses at the API, not only in the page. The page is a
    // convenience; this is the rule.
    if (form.status === "closed")
      return res.status(409).json({ error: "closed", message: form.closedMessage });

    hits.global = hits.global.filter((t) => now - t < HOUR);
    if (hits.global.length >= LIMITS.globalPerHour) {
      audit.record(req, { action: "careers.apply.throttled", outcome: "denied", ip, detail: "global hourly ceiling" });
      return res.status(429).json({ error: "rate_limited", message: "We are receiving a lot of applications right now. Please try again in an hour." });
    }
    if (tooMany(ip, hits.ip, LIMITS.perIpPerHour, HOUR, now)) {
      audit.record(req, { action: "careers.apply.throttled", outcome: "denied", ip, detail: "per-address hourly limit" });
      return res.status(429).json({ error: "rate_limited", message: "You have sent several applications already. Please try again later." });
    }

    let parsed;
    try {
      parsed = await readMultipart(req, {
        // One résumé, plus headroom for the text fields around it.
        limitBytes: resumes.MAX_BYTES + 256 * 1024,
        maxFiles: 1,
        maxParts: careers.MAX_FIELDS + 12,
        maxFieldBytes: 8 * 1024,
      });
    } catch (e) {
      const status = e instanceof UploadError ? e.status : 400;
      return res.status(status).json({ error: e.code || "invalid_upload", message: e.message });
    }

    const fields = parsed.fields;

    // Honeypot. A real applicant never sees this input and never fills it. The
    // answer is a plain 200 with nothing stored: telling a bot it was detected
    // just teaches whoever wrote it which field to leave alone next time.
    if (String(fields.website || "").trim()) {
      audit.record(req, { action: "careers.apply.honeypot", outcome: "denied", ip, detail: "honeypot field filled" });
      return res.status(200).json({ ok: true, id: null });
    }

    if (turnstileConfigured()) {
      const ok = await verifyTurnstile(fields["cf-turnstile-response"], ip);
      if (!ok) {
        audit.record(req, { action: "careers.apply.captcha_failed", outcome: "denied", ip });
        return res.status(400).json({ error: "captcha", message: "The anti-spam check did not pass. Please reload the page and try again." });
      }
    }

    const checked = careers.validateSubmission(form, fields);
    if (!checked.ok) return res.status(400).json({ error: "invalid", message: checked.errors[0], errors: checked.errors });

    if (tooMany(checked.applicant.email, hits.email, LIMITS.perEmailPerDay, 24 * HOUR, now)) {
      audit.record(req, { action: "careers.apply.throttled", outcome: "denied", ip, detail: "per-email daily limit" });
      return res.status(429).json({ error: "rate_limited", message: "You have already applied a few times today. We have your application — we will be in touch." });
    }

    const file = parsed.files.find((f) => f.field === "resume") || parsed.files[0] || null;
    if (form.resume.required && !file)
      return res.status(400).json({ error: "invalid", message: `${form.resume.label} is required.` });

    let stored = null;
    if (file) {
      try {
        stored = resumes.save(file.buffer, file.filename, file.contentType);
      } catch (e) {
        return res.status(e.status || 400).json({ error: e.code || "invalid_file", message: e.message });
      }
    }

    const application = {
      id: db.uid(),
      formVersion: form.version,
      name: checked.applicant.name,
      email: checked.applicant.email,
      phone: checked.applicant.phone,
      // Denormalised so the portal can group and sort without digging into the
      // answers bag — see lib/careers.js for why it survives a renamed question.
      domain: careers.domainOf(form, checked.answers),
      answers: checked.answers,
      resume: stored,
      status: "new",
      notes: [],
      decidedBy: null,
      decidedAt: null,
      // DPDP — consent is collected and recorded, not assumed. The timestamp is
      // the evidence that it was given before anything was stored.
      consentAt: db.nowIso(),
      // Not an identifier we need: kept because a spam wave is investigated by
      // address, and it is already in the audit entry beside this record.
      sourceIp: ip,
      createdAt: db.nowIso(),
      updatedAt: db.nowIso(),
    };
    db.addApplication(application);
    hits.global.push(now);

    const repeats = db.applicationsByEmail(application.email).length;
    audit.record(req, {
      action: "careers.application.received",
      subjectType: "application",
      subjectId: application.id,
      ip,
      // The audit trail records THAT an application arrived and for what. It
      // does not restate the applicant's contact details — those are in the
      // record itself, and duplicating personal data into an append-only log
      // that is never trimmed is the opposite of data minimisation.
      detail:
        `${application.domain || "no domain"}; form v${form.version}` +
        `; résumé ${stored ? `${stored.size} ${stored.mime}` : "none"}` +
        (repeats > 1 ? `; ${repeats} applications from this address` : ""),
    });

    // The response says nothing an attacker could use to enumerate: no count,
    // no duplicate warning, no record beyond the id we just minted.
    res.status(201).json({ ok: true, id: application.id });

    // K13 — told AFTER the response, deliberately.
    //
    // The applicant's submission is already stored and already acknowledged on
    // screen by this point. Mail is slow, and it is the part most likely to be
    // broken: a token exchange, somebody else's server, a scope an admin
    // revoked. None of that is the applicant's problem, and none of it should
    // hold a request open or turn a stored application into a 500. So this runs
    // after, resolves either way, and records what happened.
    // .catch() is not decoration. This is fired and not awaited, so a throw
    // inside it is an UNHANDLED REJECTION, which takes the process down — and
    // an applicant losing the service because our mail was broken is the exact
    // thing sending after the response was supposed to prevent.
    deliverNotifications(req, application, form).catch((e) => {
      try {
        audit.record(req, {
          action: "careers.application.notify_failed",
          subjectType: "application",
          subjectId: application.id,
          outcome: "error",
          detail: `notification raised: ${e && e.message}`,
        });
      } catch { /* the audit write is the last thing that can fail; never rethrow here */ }
    });
  });

  /** Tell the applicant we have it, and tell whoever is hiring. Never throws. */
  async function deliverNotifications(req, application, form) {
    const staffTo = (process.env.CAREERS_NOTIFY_TO || "").split(",").map((s) => s.trim()).filter(Boolean);
    const portalUrl = process.env.PORTAL_PUBLIC_URL || null;

    const toApplicant = notify.applicationReceived({ name: application.name, formTitle: form.title });
    const toStaff = notify.applicationForStaff({
      name: application.name,
      domain: application.domain,
      openingType: (application.answers || {}).opening_type,
      portalUrl,
      applicationId: application.id,
    });

    // allSettled, not all: one recipient failing must not cancel the other.
    // With Promise.all, a throw from the applicant's send would mean nobody
    // told the people hiring either.
    const attempt = (p) => Promise.resolve(p).then((r) => r, (e) => ({ ok: false, error: e && e.message }));
    const [applicant, staff] = await Promise.all([
      attempt(mailer.send({ to: application.email, ...toApplicant })),
      staffTo.length
        ? attempt(mailer.send({ to: staffTo, replyTo: application.email, ...toStaff }))
        : Promise.resolve({ ok: false, skipped: "CAREERS_NOTIFY_TO is not set" }),
    ]);

    // ALSO to stdout, not only the audit trail.
    //
    // The first real send failed because the Gmail API was not enabled in the
    // project, and finding that out meant pulling the whole HR store out of its
    // bucket to read one audit entry — a store that holds every employee record
    // and every applicant's contact details. Diagnosing a mail problem must not
    // require handling personal data. The audit entry stays, because "who was
    // told what, when" is a record; this line is for whoever is on the end of a
    // log query. Neither carries an address.
    const line = {
      severity: applicant.ok || staff.ok ? "INFO" : "ERROR",
      event: "careers.notify",
      applicationId: application.id,
      applicantSent: !!applicant.ok,
      staffSent: !!staff.ok,
      staffRecipients: staffTo.length,
      // Truncated: a provider error can be a whole HTML page, and the first
      // line is always the part that says what to fix.
      applicantError: applicant.ok ? null : String(applicant.error || applicant.skipped || "").slice(0, 180),
      staffError: staff.ok ? null : String(staff.error || staff.skipped || "").slice(0, 180),
    };
    console.log(JSON.stringify(line));

    // Audited either way. A silent mail failure is how a pipeline quietly stops
    // reaching anybody, and the integrity job taught that lesson already.
    audit.record(req, {
      action: applicant.ok || staff.ok ? "careers.application.notified" : "careers.application.notify_failed",
      subjectType: "application",
      subjectId: application.id,
      outcome: applicant.ok || staff.ok ? "ok" : "error",
      detail:
        `applicant ${applicant.ok ? "sent" : `not sent (${applicant.error || applicant.skipped})`}; ` +
        `staff ${staff.ok ? `sent to ${staffTo.length} address(es)` : `not sent (${staff.error || staff.skipped})`}`,
    });
  }

  return { ORIGINS, LIMITS, turnstileConfigured, mailer };
}

module.exports = { register, ORIGINS, LIMITS, turnstileConfigured, mailer };
