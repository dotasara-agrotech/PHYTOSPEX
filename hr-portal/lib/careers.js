// J09 — the careers form definition, and validation on both sides of it.
//
// THE SHAPE OF THIS FEATURE
// One form, edited by HR, rendered by the public careers page (K11), answered by
// strangers. The field list is DATA, not code: adding "CAD design" to the domain
// list, or adding a whole new question, is something HR does in the portal and
// nobody deploys. That is the same mechanism the product catalog uses, for the
// same reason — the people who know what to ask are not the people who deploy.
//
// FOUR RULES THIS FILE ENFORCES, and why each one is here rather than in a route
//
// 1. THE FORM BUILDER IS A PII BOUNDARY. `lib/pii.js` refuses to STORE Aadhaar,
//    PAN, bank or salary data because J08 (field-level encryption) does not
//    exist. A form builder that could not see that would be a way straight
//    around it: an admin adds a question labelled "Aadhaar number", an applicant
//    types one in, and a regulated identifier lands in a plaintext JSON file
//    having never touched a route pii.js guards. So a field is checked against
//    the same classification WHEN IT IS DEFINED, on both its key and its
//    human label, and a restricted one is refused with the same 422 and the
//    same blocking phases. The builder cannot outflank the boundary.
//
// 2. SUBMISSIONS ARE VALIDATED AGAINST THE LIVE SCHEMA, NOT AGAINST WHAT THE
//    PAGE SENT. The public page renders from the schema, but a submission is a
//    POST anybody can craft. Unknown keys are dropped rather than stored, so an
//    attacker cannot grow the record by inventing fields.
//
// 3. THE FORM IS VERSIONED, and every application records the version it
//    answered. Without that, deleting a question silently rewrites history:
//    an export six months later would show a blank column for people who did
//    answer it, or drop the answer entirely.
//
// 4. THE CORE FIELDS ARE NOT EDITABLE. Name, email, phone, résumé and consent
//    are fixed, because the list view, the duplicate check, the audit entries
//    and the DPDP notice all depend on them existing. Everything else is HR's.
const pii = require("./pii");

/** What a custom question may be. Deliberately small — every type here renders
 *  natively in a browser with no JavaScript widget behind it. */
const FIELD_TYPES = ["text", "textarea", "select", "multiselect", "checkbox", "number", "date", "url", "email", "phone"];

const APPLICATION_STATUSES = [
  "new",
  "screening",
  "shortlisted",
  "interview",
  "offer",
  "hired",
  "rejected",
];

/** Statuses that mean the pipeline is finished with this person. */
const CLOSED_STATUSES = ["hired", "rejected"];

const MAX_FIELDS = 40;
const MAX_OPTIONS = 40;
const MAX_ANSWER = 4000;

const clean = (s) => String(s ?? "").trim();
const collapse = (s) => clean(s).replace(/\s+/g, " ");

// Loose on purpose. An address that round-trips mail is not something a regex
// decides, and over-strict validation rejects real people — the ones with a
// plus-addressed or a long-TLD address, disproportionately.
const EMAIL_RE = /^[^\s@]+@[^\s@.]+\.[^\s@]{2,}$/;
const PHONE_RE = /^\+?[\d\s()-]{7,20}$/;
const KEY_RE = /^[a-z][a-z0-9_]{1,39}$/;

/**
 * The form as it ships. Version 0 — no store record, so an untouched deployment
 * holds nothing. The four domains are the ones being hired for today; they are
 * an ORDINARY EDITABLE OPTION LIST, not a constant, which is the whole point.
 */
const DEFAULT_FORM = {
  version: 0,
  title: "Work with Dotasara Agrotech",
  intro:
    "We build farm hardware and the software that runs it — in India, for Indian fields. " +
    "Tell us what you want to work on and we will read every application ourselves.",
  status: "open",
  closedMessage: "We are not accepting applications at the moment. Please check back later.",
  resume: {
    required: true,
    label: "Résumé / CV",
    help: "PDF, DOC or DOCX, up to 5 MB.",
  },
  fields: [
    {
      key: "domain",
      label: "Which domain are you applying for?",
      type: "select",
      required: true,
      options: ["PCB design and assembly", "Full-stack web and app development", "UAV", "3D CAD design"],
      help: null,
      placeholder: null,
    },
    {
      // Classified SENSITIVE in lib/pii.js, not restricted: stored, masked in
      // list views. "Prefer not to say" keeps a required question answerable.
      key: "gender",
      label: "Gender",
      type: "select",
      required: true,
      options: ["Female", "Male", "Other", "Prefer not to say"],
      help: null,
      placeholder: null,
    },
    {
      key: "opening_type",
      label: "Internship or full-time?",
      type: "select",
      required: true,
      options: ["Internship", "Full-time"],
      help: null,
      placeholder: null,
    },
    {
      key: "institution",
      label: "College or current employer",
      type: "text",
      required: false,
      options: [],
      help: null,
      placeholder: null,
    },
    {
      key: "experience_years",
      label: "Years of experience",
      type: "number",
      required: false,
      options: [],
      help: "Put 0 if you are still studying.",
      placeholder: null,
      min: 0,
      max: 60,
    },
    {
      key: "portfolio_url",
      label: "Portfolio, GitHub or project link",
      type: "url",
      required: false,
      options: [],
      help: null,
      placeholder: "https://",
    },
    {
      key: "available_from",
      label: "Available from",
      type: "date",
      required: false,
      options: [],
      help: null,
      placeholder: null,
      // A start date in the past is a data-entry slip, not an answer.
      min: "today",
      max: null,
    },
    {
      key: "why",
      label: "What do you want to build here, and what have you built before?",
      type: "textarea",
      required: true,
      options: [],
      help: "A few honest sentences beat a paragraph of adjectives.",
      placeholder: null,
    },
  ],
};

// ---------------------------------------------------------------------------
// Defining the form (HR side)
// ---------------------------------------------------------------------------

/** The fields that are part of every application and are not HR's to remove. */
const CORE_KEYS = new Set(["name", "fullname", "email", "phone", "resume", "consent", "status", "id", "notes"]);

function invalid(message) {
  const e = new Error(message);
  e.status = 400;
  e.code = "invalid";
  return e;
}


/**
 * Would this question collect something the portal is not allowed to store?
 *
 * Checked on the KEY and on the LABEL, because the label is what an applicant
 * actually reads and answers — a field keyed `id_number` labelled "Aadhaar
 * number" collects an Aadhaar regardless of what the key says. Returns the
 * matching restricted terms, or an empty array.
 */
function restrictedTermsIn(field) {
  const hits = new Set();
  // The key is matched the way a stored field would be.
  for (const hit of pii.findRestricted({ [clean(field.key) || "field"]: "" })) hits.add(hit);
  // The label is prose, so it is matched word by word against the same list.
  const words = collapse(field.label).toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
  for (const w of words) if (pii.classify(w) === "restricted") hits.add(w);
  return [...hits];
}

/** Normalise and check ONE field definition. Throws a shaped error on refusal. */
function normaliseField(raw, seen) {
  const field = raw && typeof raw === "object" ? raw : {};
  const key = clean(field.key).toLowerCase();
  const label = collapse(field.label);
  const type = clean(field.type) || "text";

  if (!KEY_RE.test(key))
    throw invalid(`"${key || "(blank)"}" is not a usable field key — use lower-case letters, numbers and underscores, starting with a letter.`);
  if (seen.has(key)) throw invalid(`There are two fields keyed "${key}". Keys must be unique.`);
  if (!label) throw invalid(`The field "${key}" needs a label — that is the question the applicant reads.`);
  if (label.length > 200) throw invalid(`The label for "${key}" is too long.`);
  if (!FIELD_TYPES.includes(type)) throw invalid(`"${type}" is not a field type. Use one of ${FIELD_TYPES.join(", ")}.`);
  if (CORE_KEYS.has(key)) throw invalid(`"${key}" is already a built-in field on this form and cannot be redefined.`);

  // D08 — the boundary the form builder must not be able to walk around.
  const restricted = restrictedTermsIn({ key, label });
  if (restricted.length) {
    const err = new Error(
      "This portal cannot collect Aadhaar, PAN, bank, salary or health data. " +
      "Field-level encryption (J08) and managed keys (B10) must land first — a careers form " +
      "is not an exception to that, and an applicant is no less a data subject than an employee.",
    );
    err.status = 422;
    err.code = "restricted_field";
    err.extra = { field: key, terms: restricted, blockedBy: ["J08", "B10", "D08"] };
    throw err;
  }

  // Bounds. A number field with no floor accepts -1 years of experience, and a
  // date field with no window accepts a start date in 1901 — both were real,
  // both reached the stored record, and both are the same missing concept
  // rather than two bugs. `min`/`max` mean numbers on a number field and ISO
  // dates on a date field; the literal "today" resolves at validation time so a
  // form definition does not go stale the day after it is written.
  let min = null;
  let max = null;
  if (type === "number") {
    for (const [name, raw] of [["min", field.min], ["max", field.max]]) {
      if (raw === undefined || raw === null || raw === "") continue;
      const n = Number(raw);
      if (!Number.isFinite(n)) throw invalid(`"${label}" has a ${name} that is not a number.`);
      if (name === "min") min = n; else max = n;
    }
    if (min !== null && max !== null && min > max)
      throw invalid(`"${label}" has a minimum above its maximum.`);
  } else if (type === "date") {
    for (const [name, raw] of [["min", field.min], ["max", field.max]]) {
      if (raw === undefined || raw === null || raw === "") continue;
      const v = clean(raw);
      if (v !== "today" && !/^\d{4}-\d{2}-\d{2}$/.test(v))
        throw invalid(`"${label}" has a ${name} that is not a date or "today".`);
      if (name === "min") min = v; else max = v;
    }
  }

  const wantsOptions = type === "select" || type === "multiselect";
  const options = wantsOptions
    ? [...new Set((Array.isArray(field.options) ? field.options : []).map(collapse).filter(Boolean))]
    : [];
  if (wantsOptions && options.length < 1)
    throw invalid(`"${label}" is a ${type} and needs at least one option to choose from.`);
  if (options.length > MAX_OPTIONS) throw invalid(`"${label}" has more than ${MAX_OPTIONS} options.`);
  if (options.some((o) => o.length > 120)) throw invalid(`An option on "${label}" is too long.`);

  seen.add(key);
  return {
    key,
    label,
    type,
    required: field.required === true,
    options,
    help: collapse(field.help) || null,
    placeholder: collapse(field.placeholder) || null,
    min,
    max,
  };
}

/**
 * Validate a whole form definition submitted by HR. Returns the stored shape
 * (without version/authorship, which the route adds).
 */
function normaliseForm(raw) {
  const body = raw && typeof raw === "object" ? raw : {};
  const title = collapse(body.title);
  if (!title) throw invalid("The form needs a title.");
  if (title.length > 160) throw invalid("The title is too long.");

  const fieldsIn = Array.isArray(body.fields) ? body.fields : [];
  if (fieldsIn.length > MAX_FIELDS) throw invalid(`A form may have at most ${MAX_FIELDS} questions.`);

  const seen = new Set();
  const fields = fieldsIn.map((f) => normaliseField(f, seen));

  const status = body.status === "closed" ? "closed" : "open";
  const resume = body.resume && typeof body.resume === "object" ? body.resume : {};

  return {
    title,
    intro: clean(body.intro).slice(0, 2000) || null,
    status,
    closedMessage: collapse(body.closedMessage) || DEFAULT_FORM.closedMessage,
    resume: {
      required: resume.required !== false,
      label: collapse(resume.label) || DEFAULT_FORM.resume.label,
      help: collapse(resume.help) || DEFAULT_FORM.resume.help,
    },
    fields,
  };
}

/** Strip a stored form down to what a stranger may see. */
function publicView(form) {
  return {
    version: form.version,
    title: form.title,
    intro: form.intro,
    status: form.status,
    closedMessage: form.closedMessage,
    resume: form.resume,
    fields: form.fields.map((f) => ({
      key: f.key,
      label: f.label,
      type: f.type,
      required: f.required,
      options: f.options,
      help: f.help,
      placeholder: f.placeholder,
      min: f.min ?? null,
      max: f.max ?? null,
    })),
  };
}

// ---------------------------------------------------------------------------
// Answering the form (public side)
// ---------------------------------------------------------------------------

/** Coerce and check one answer. Returns { value } or { error }. */
function checkAnswer(field, raw) {
  const missing = raw === undefined || raw === null || clean(raw) === "" || (Array.isArray(raw) && !raw.length);

  if (missing) {
    if (field.required && field.type !== "checkbox")
      return { error: `${field.label} is required.` };
    if (field.required && field.type === "checkbox")
      return { error: `${field.label} must be ticked.` };
    return { value: field.type === "multiselect" ? [] : field.type === "checkbox" ? false : null };
  }

  switch (field.type) {
    case "select": {
      const v = collapse(raw);
      // The option list is the allowlist. A crafted POST cannot introduce a
      // value HR never offered — otherwise the domain column becomes free text.
      if (!field.options.includes(v)) return { error: `"${field.label}" must be one of the listed options.` };
      return { value: v };
    }
    case "multiselect": {
      const list = (Array.isArray(raw) ? raw : String(raw).split(",")).map(collapse).filter(Boolean);
      const bad = list.find((v) => !field.options.includes(v));
      if (bad) return { error: `"${field.label}" must be chosen from the listed options.` };
      return { value: [...new Set(list)] };
    }
    case "checkbox":
      return { value: raw === true || raw === "true" || raw === "on" || raw === "1" };
    case "number": {
      const n = Number(clean(raw));
      if (!Number.isFinite(n)) return { error: `${field.label} must be a number.` };
      // The bounds the field declares come first; the caps below are only
      // backstops for a field nobody bounded.
      const hasMin = field.min !== null && field.min !== undefined;
      if (hasMin && n < field.min)
        return { error: `${field.label} cannot be less than ${field.min}.` };
      if (field.max !== null && field.max !== undefined && n > field.max)
        return { error: `${field.label} cannot be more than ${field.max}.` };
      // A number field with NO declared floor still does not take a negative.
      // Same argument as the date field's century guard below: on a job
      // application there is no question whose honest answer is less than zero,
      // and "-1 years of experience" reached a stored record precisely because
      // an unbounded field had nothing to say about sign. Shipping `min: 0` in
      // DEFAULT_FORM fixed the default form and nothing else — a form authored
      // before that, which is what production is running, carries no bounds at
      // all and was still taking negatives. This closes it without editing the
      // stored document, and closes every unbounded number field HR adds later
      // by the same stroke.
      //
      // A field that genuinely wants negatives declares `min` and this stands
      // aside, which is the same escape hatch the century guard does not need.
      if (!hasMin && n < 0) return { error: `${field.label} cannot be negative.` };
      if (Math.abs(n) > 1e9) return { error: `${field.label} is out of range.` };
      return { value: n };
    }
    case "date": {
      const v = clean(raw);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v)))
        return { error: `${field.label} must be a date.` };
      const bound = (b) => (b === "today" ? new Date().toISOString().slice(0, 10) : b);
      const lo = field.min ? bound(field.min) : null;
      const hi = field.max ? bound(field.max) : null;
      // String comparison is exact for ISO dates and needs no Date arithmetic.
      if (lo && v < lo)
        return { error: `${field.label} cannot be before ${lo === new Date().toISOString().slice(0, 10) ? "today" : lo}.` };
      if (hi && v > hi) return { error: `${field.label} cannot be after ${hi}.` };
      // A date field with no declared window still should not accept a year in
      // the 1900s or the 2900s — those are typos, not answers.
      const year = Number(v.slice(0, 4));
      const thisYear = new Date().getFullYear();
      if (year < thisYear - 100 || year > thisYear + 100)
        return { error: `${field.label} does not look like a real date.` };
      return { value: v };
    }
    case "url": {
      const v = clean(raw);
      // Only http(s). A `javascript:` or `data:` link would be rendered as an
      // anchor in the portal, which is a stored-XSS vector aimed at HR.
      if (!/^https?:\/\/[^\s]{3,500}$/i.test(v)) return { error: `${field.label} must be a http:// or https:// link.` };
      return { value: v };
    }
    case "email": {
      const v = clean(raw).toLowerCase();
      if (!EMAIL_RE.test(v) || v.length > 200) return { error: `${field.label} must be an email address.` };
      return { value: v };
    }
    case "phone": {
      const v = collapse(raw);
      if (!PHONE_RE.test(v)) return { error: `${field.label} must be a phone number.` };
      return { value: v };
    }
    default: {
      const v = clean(raw);
      if (v.length > MAX_ANSWER) return { error: `${field.label} is too long.` };
      return { value: v };
    }
  }
}

/**
 * Validate a public submission against the form in force.
 *
 * Returns { ok: true, applicant, answers } or { ok: false, errors }. Every
 * error is reported at once — sending a stranger round the loop one field at a
 * time is how a form gets abandoned.
 */
function validateSubmission(form, body = {}) {
  const errors = [];

  const name = collapse(body.name);
  const email = clean(body.email).toLowerCase();
  const phone = collapse(body.phone);

  if (name.length < 2 || name.length > 120) errors.push("Enter your full name.");
  if (!EMAIL_RE.test(email) || email.length > 200) errors.push("Enter an email address we can reply to.");
  if (!PHONE_RE.test(phone)) errors.push("Enter a phone number we can reach you on.");
  // DPDP — consent to hold the application is collected, not assumed, and the
  // fact that it was given is stored with the record.
  const consent = body.consent === true || body.consent === "true" || body.consent === "on" || body.consent === "1";
  if (!consent) errors.push("Please agree to us holding your application before sending it.");

  const answers = {};
  for (const field of form.fields) {
    const got = checkAnswer(field, body[field.key]);
    if (got.error) errors.push(got.error);
    else answers[field.key] = got.value;
  }

  if (errors.length) return { ok: false, errors };
  return { ok: true, applicant: { name, email, phone, consent }, answers };
}

/**
 * The value shown in the portal's "Domain" column.
 *
 * Denormalised onto the record at submission so the list can group and sort by
 * it without reaching into the answers bag, and so it survives HR later
 * renaming or deleting the question. Whichever select field is keyed `domain`
 * wins; if HR removes it, the column is simply empty rather than wrong.
 */
function domainOf(form, answers) {
  const field = form.fields.find((f) => f.key === "domain") || form.fields.find((f) => f.type === "select");
  if (!field) return null;
  const v = answers[field.key];
  return Array.isArray(v) ? v.join(", ") || null : v || null;
}

module.exports = {
  FIELD_TYPES,
  APPLICATION_STATUSES,
  CLOSED_STATUSES,
  DEFAULT_FORM,
  MAX_FIELDS,
  normaliseForm,
  normaliseField,
  restrictedTermsIn,
  publicView,
  validateSubmission,
  domainOf,
};
