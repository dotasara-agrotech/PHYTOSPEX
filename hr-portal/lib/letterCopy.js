// J23 — the letter copy HR may edit, and the copy it may not.
//
// Templates were code. Changing "We are pleased to offer you employment with"
// needed a developer, a commit and a deploy, which is absurd for a sentence —
// and it meant the wording drifted from what HR actually wanted to say because
// nobody was going to raise a PR over a comma.
//
// ── WHAT IS EDITABLE, AND THE RULE THAT DECIDES ────────────────────────────
// A slot in this file is editable. A string literal in lib/letters.js is not.
// That is the whole boundary, and it is visible in a diff: if a sentence moved
// into SLOTS it can be changed from the portal, and if it stayed in the
// template it cannot.
//
// What stayed behind is everything that creates or disclaims an OBLIGATION:
// STANDARD_TERMS (probation, notice, confidentiality, IP, POSH, verification),
// the internship and PPO conditions, the "what changes on confirmation" list,
// the default expected-correction in a warning letter, and every callout —
// "does not constitute a reference", "not a guarantee of continued employment",
// "acknowledging receipt is not an admission". Those are the sentences a
// company gets held to. They are not copy, and an HR portal is not the place
// to reword them between deploys.
//
// What moved here is covering prose: greetings, the sentence that says what
// the letter is, the closing courtesy. Tone, not obligation.
//
// ── PLACEHOLDERS ───────────────────────────────────────────────────────────
// {{name}} only, resolved from a map the call site builds. No expressions, no
// logic, no property paths — a template language in a legal document is a way
// to get an exception thrown while rendering somebody's relieving letter.
// Every slot declares the placeholders it may use, and a save that references
// anything else is refused with the list of what is available.
//
// ── WHY THE DEFAULTS ARE HERE AND NOT IN THE TEMPLATE ──────────────────────
// One source. If the default lived beside the call as a fallback argument,
// there would be two strings to keep in step and one of them would rot.

const { win } = require("../../shared/pdf/layout");

/** Placeholders every slot may use, whatever the kind. */
const COMMON_VARS = ["firstName", "fullName", "empCode", "orgName"];

/**
 * The editable slots.
 *
 * `vars` lists the placeholders ON TOP of COMMON_VARS. Several are
 * pre-composed fragments rather than bare values — `atLocation` is
 * ", based at Hamirpur" or "" — because the alternative is conditionals in a
 * template language, and see above.
 */
const SLOTS = {
  shared: {
    salutation: {
      label: "Greeting",
      help: "Opens every letter addressed to a person.",
      vars: [],
      default: "Dear {{firstName}},",
    },
    signOff: {
      label: "Sign-off",
      help: "Sits above the signature panel.",
      vars: [],
      default: "Yours sincerely,",
    },
    whomsoever: {
      label: "Open-addressed heading",
      help: "Used by certificates that are not addressed to a named recipient.",
      vars: [],
      default: "TO WHOMSOEVER IT MAY CONCERN",
    },
  },

  offer_letter: {
    intro: {
      label: "Opening paragraph",
      vars: ["designation", "atLocation", "reportingToPhrase", "joiningDate"],
      default: "We are pleased to offer you employment with {{orgName}} as {{designation}}{{atLocation}}{{reportingToPhrase}}. "
        + "Your employment will commence on {{joiningDate}}.",
    },
    acceptance: {
      label: "Acceptance instruction",
      vars: ["validTillPhrase"],
      default: "Please confirm your acceptance by signing and returning a copy of this letter{{validTillPhrase}}. "
        + "A formal letter of appointment setting out the complete terms will be issued to you on joining.",
    },
    outro: { label: "Closing line", vars: [], default: "We look forward to working with you." },
  },

  appointment_letter: {
    intro: {
      label: "Opening paragraph",
      vars: ["designation", "joiningDate"],
      default: "Further to your acceptance of our offer, we confirm your appointment with {{orgName}} as "
        + "{{designation}} with effect from {{joiningDate}}. This letter, together with the Company's policies "
        + "in force from time to time, records the terms of your employment.",
    },
    acceptance: {
      label: "Acceptance instruction",
      vars: [],
      default: "Please sign the duplicate copy of this letter in token of your acceptance.",
    },
  },

  internship_offer: {
    intro: {
      label: "Opening paragraph",
      vars: ["designation", "startDate", "endDate", "modePhrase", "atLocationPhrase"],
      default: "We are pleased to offer you an internship with {{orgName}} as {{designation}}. "
        + "The internship runs from {{startDate}} to {{endDate}}{{modePhrase}}{{atLocationPhrase}}.",
    },
    acceptance: {
      label: "Acceptance instruction",
      vars: [],
      default: "Please sign and return a copy of this letter to confirm your acceptance.",
    },
  },

  internship_completion: {
    certify: {
      label: "Certifying paragraph",
      vars: ["codePhrase", "designation", "startDate", "endDate"],
      default: "This is to certify that {{fullName}}{{codePhrase}} has successfully completed an internship with "
        + "{{orgName}} as {{designation}} from {{startDate}} to {{endDate}}.",
    },
    wish: { label: "Closing good wishes", vars: [], default: "We wish {{firstName}} every success." },
  },

  ppo: {
    intro: {
      label: "Opening paragraph",
      vars: ["internshipPhrase", "designation", "joiningDate"],
      default: "On the strength of your performance during your internship with {{orgName}}{{internshipPhrase}}, "
        + "we are pleased to extend you a pre-placement offer for the position of {{designation}}, "
        + "to commence on {{joiningDate}}.",
    },
    acceptance: {
      label: "Acceptance instruction",
      vars: ["validTillPhrase"],
      default: "Please confirm your acceptance by signing and returning a copy of this letter{{validTillPhrase}}.",
    },
  },

  confirmation_letter: {
    intro: {
      label: "Opening paragraph",
      vars: ["probationMonths", "confirmationDate", "designation"],
      default: "We are pleased to inform you that, having completed your probationary period of "
        + "{{probationMonths}} months to our satisfaction, your services with {{orgName}} are hereby confirmed "
        + "with effect from {{confirmationDate}} in the position of {{designation}}.",
    },
    outro: {
      label: "Closing paragraph",
      vars: [],
      default: "We record our appreciation of your contribution so far and look forward to your continued "
        + "association with the Company.",
    },
  },

  experience_letter: {
    certify: {
      label: "Certifying paragraph",
      vars: ["codePhrase", "fromDate", "toDate"],
      default: "This is to certify that {{fullName}}{{codePhrase}} was employed with {{orgName}} from "
        + "{{fromDate}} to {{toDate}}.",
    },
    position: {
      label: "Position paragraph",
      vars: ["designation", "departmentPhrase"],
      default: "At the time of leaving {{firstName}} held the position of {{designation}}{{departmentPhrase}}.",
    },
    wish: {
      label: "Closing good wishes",
      help: "Follows the conduct remark, which comes from the issue form.",
      vars: [],
      default: "We wish {{firstName}} every success in future endeavours.",
    },
  },

  relieving_letter: {
    intro: {
      label: "Opening paragraph",
      vars: ["resignationPhrase", "lastDay"],
      default: "{{resignationPhrase}}is to confirm that you have been relieved from the services of {{orgName}} "
        + "at the close of business on {{lastDay}}.",
    },
    thanks: { label: "Closing line", vars: [], default: "We thank you for your service and wish you well." },
  },

  employment_verification: {
    certify: {
      label: "Certifying paragraph",
      vars: ["codePhrase", "designation", "departmentPhrase", "joinedOn"],
      default: "This is to confirm that {{fullName}}{{codePhrase}} is presently employed with {{orgName}} as "
        + "{{designation}}{{departmentPhrase}}, and has been in continuous service since {{joinedOn}}.",
    },
    purpose: {
      label: "Purpose paragraph",
      help: "Printed only when a purpose is given on the issue form.",
      vars: ["purpose"],
      default: "This letter is issued at the request of the named employee for the purpose of {{purpose}}.",
    },
  },

  noc: {
    certify: {
      label: "Certifying paragraph",
      vars: ["codePhrase", "designation", "joinedOn"],
      default: "This is to certify that {{fullName}}{{codePhrase}} is employed with {{orgName}} as "
        + "{{designation}} since {{joinedOn}}.",
    },
    noObjection: {
      label: "No-objection paragraph",
      vars: ["purpose", "travelPhrase"],
      default: "{{orgName}} has no objection to {{fullName}} {{purpose}}{{travelPhrase}}.",
    },
    unaffected: {
      label: "Position-unaffected paragraph",
      vars: [],
      default: "{{firstName}}'s position with the Company remains unaffected, and we confirm that the employee "
        + "is expected to resume normal duties thereafter.",
    },
  },

  // J22 — the two batch documents. What each letter REQUIRES of the reader is
  // locked in the template; how it is introduced is copy.
  policy_acknowledgement: {
    intro: {
      label: "Opening paragraph",
      vars: ["policyName", "versionPhrase", "effectiveDate"],
      default: "{{orgName}} has issued {{policyName}}{{versionPhrase}} which takes effect on "
        + "{{effectiveDate}}. A copy is enclosed with this letter.",
    },
    dueBy: {
      label: "Acknowledgement due paragraph",
      help: "Printed only when a date is given on the issue form.",
      vars: ["dueDate"],
      default: "Please return a signed copy of this acknowledgement by {{dueDate}}.",
    },
  },
  induction: {
    intro: {
      label: "Opening paragraph",
      vars: ["inductionDate", "timePhrase", "venuePhrase"],
      default: "You are invited to an induction session on {{inductionDate}}{{timePhrase}}{{venuePhrase}}. "
        + "It covers how {{orgName}} works, who does what, and the policies that apply to your role.",
    },
    outro: {
      label: "Closing line",
      vars: [],
      default: "If you cannot attend, tell HR as soon as possible so a place can be held on the next session.",
    },
  },

  warning_letter: {
    intro: {
      label: "Opening paragraph",
      help: "The framing sentence only. What is expected of the employee, and the note that acknowledging "
        + "receipt is not an admission, are fixed.",
      vars: ["incidentDate"],
      default: "This letter is a formal warning in respect of the matter set out below, which occurred on "
        + "{{incidentDate}}.",
    },
  },
};

/** Clauses shown in the editor as read-only, so the lock is visible not implied. */
const LOCKED_NOTE = "Fixed in code: it states or disclaims an obligation. Changing it needs a developer, a "
  + "review and a deploy — deliberately.";

const MAX_LEN = 1200;
const PLACEHOLDER = /\{\{\s*([a-zA-Z][a-zA-Z0-9]*)\s*\}\}/g;

class CopyError extends Error {}

/** The definition of one slot, or null. "shared" is a kind like any other. */
const slotDef = (kind, slot) => (SLOTS[kind] && SLOTS[kind][slot]) || null;

/** Every placeholder a slot is allowed to use. */
function allowedVars(kind, slot) {
  const def = slotDef(kind, slot);
  return def ? [...COMMON_VARS, ...(def.vars || [])] : null;
}

/**
 * Check one slot's text. Returns an error message, or null.
 *
 * The base-14 check is the one that would otherwise bite silently: the PDF
 * writer's win() strips anything outside WinAnsi, so a paragraph typed in
 * Devanagari renders as nothing at all and the letter goes out with a hole in
 * it. Refusing at SAVE time is the only point where somebody can still fix it.
 */
function validateSlot(kind, slot, text) {
  const def = slotDef(kind, slot);
  if (!def) return `There is no "${slot}" to edit on ${kind}.`;
  const s = String(text ?? "");
  if (!s.trim()) return "This cannot be left empty. Clear it to fall back to the standard wording instead.";
  if (s.length > MAX_LEN) return `That is ${s.length} characters; the limit is ${MAX_LEN}.`;

  const allowed = allowedVars(kind, slot);
  const used = [...s.matchAll(PLACEHOLDER)].map((m) => m[1]);
  const unknown = [...new Set(used.filter((v) => !allowed.includes(v)))];
  if (unknown.length)
    return `Unknown placeholder${unknown.length > 1 ? "s" : ""} ${unknown.map((u) => `{{${u}}}`).join(", ")}. `
      + `Available here: ${allowed.map((a) => `{{${a}}}`).join(", ")}.`;

  // A lone brace is almost always a typo for a placeholder, and would print
  // literally on a legal document.
  const stray = s.replace(PLACEHOLDER, "").match(/\{\{|\}\}/);
  if (stray) return "There is an unmatched {{ or }} in this text.";

  if (win(s) !== s.replace(/₹/g, "Rs.").replace(/[–—]/g, "-").replace(/[‘’]/g, "'").replace(/[“”]/g, '"'))
    return "This contains characters the letter fonts cannot print — they would silently vanish from the PDF. "
      + "The document set uses the base-14 fonts, so Devanagari and other non-Latin scripts cannot be used.";
  return null;
}

/** Validate a whole {kind: {slot: text}} map. Returns [{kind, slot, message}]. */
function validateAll(slots) {
  const problems = [];
  for (const [kind, bySlot] of Object.entries(slots || {})) {
    if (kind !== "shared" && !SLOTS[kind]) { problems.push({ kind, slot: null, message: `Unknown letter kind "${kind}".` }); continue; }
    for (const [slot, text] of Object.entries(bySlot || {})) {
      const message = validateSlot(kind, slot, text);
      if (message) problems.push({ kind, slot, message });
    }
  }
  return problems;
}

/** Substitute {{name}} from `vars`. An undeclared name renders as empty. */
function fill(text, vars) {
  return String(text).replace(PLACEHOLDER, (_, name) => {
    const v = vars[name];
    return v == null ? "" : String(v);
  });
}

/**
 * Build the resolver a render pass uses.
 * `overrides` is the active version's {kind: {slot: text}}; anything missing
 * falls back to the default in SLOTS, so a partial customisation is fine and a
 * cleared field returns to the standard wording.
 */
function resolver(overrides = {}) {
  return function copy(kind, slot, vars = {}) {
    const def = slotDef(kind, slot);
    // A typo'd slot name must not render as an empty paragraph in somebody's
    // relieving letter. It is a programming error and it throws.
    if (!def) throw new CopyError(`No such copy slot: ${kind}.${slot}`);
    const custom = overrides[kind] && overrides[kind][slot];
    return fill(custom || def.default, vars);
  };
}

/** The editor's view: every slot, its default, and whether it is overridden. */
function describe(overrides = {}) {
  const out = {};
  for (const [kind, bySlot] of Object.entries(SLOTS)) {
    out[kind] = Object.entries(bySlot).map(([slot, def]) => ({
      slot,
      label: def.label,
      help: def.help || null,
      vars: [...COMMON_VARS, ...(def.vars || [])],
      default: def.default,
      current: (overrides[kind] && overrides[kind][slot]) || null,
    }));
  }
  return out;
}

// Security phase 4 (#24): these tables are indexed by values that arrive in a
// request. With Object.prototype behind them, "constructor", "toString" and
// "__proto__" would all look like valid keys. No prototype, no inherited keys.
Object.setPrototypeOf(SLOTS, null);
for (const bySlot of Object.values(SLOTS)) Object.setPrototypeOf(bySlot, null);

module.exports = {
  SLOTS, COMMON_VARS, MAX_LEN, LOCKED_NOTE,
  validateSlot, validateAll, resolver, describe, fill, slotDef, allowedVars, CopyError,
};
