// J17 — HR letter and certificate templates.
//
// Every document an employee ever asks HR for, rendered from the employee
// master plus whatever that particular letter needs on the day.
//
// ── THE ONE DESIGN DECISION THAT MATTERS HERE ──────────────────────────────
// An offer letter states a salary. lib/pii.js REFUSES to store salary, because
// field-level encryption (J08) and managed keys (B10) do not exist yet, and a
// CTC sitting in a plaintext JSON file is a DPDP problem waiting to happen.
//
// Those two facts are not in conflict, because rendering is not storing.
// Compensation arrives in the request body, is laid onto the page, and is gone
// when the response ends. It is never written to the store, never put in the
// audit `detail`, and never kept in the issuance register — the register keeps
// the SHA-256 of the issued bytes instead, so "is this the letter we sent?" is
// still answerable years later without the figure ever touching disk.
//
// If you are tempted to persist a draft so a letter can be regenerated: don't.
// That is J08's job, and it is blocked for a reason.
//
// ── WHAT IS DELIBERATELY ABSENT ────────────────────────────────────────────
// Payslips, salary certificates and Form 16. All three are computed FROM
// payroll, and payroll (J05) is blocked on PF/ESI/PT registration (A10). A
// document that states net pay when nothing has ever run a payroll would be a
// fabrication on company letterhead. routes/letters.js refuses them by name.

const layout = require("../../shared/pdf/layout");

// Letters are read, not scanned: a size up from the invoice defaults, and
// particulars set as "Label: value" lines rather than a form grid. Wrapped here
// so every template below picks it up without eleven call sites changing, and
// so the sales documents sharing layout.js are untouched.
const L = {
  ...layout,
  para: (doc, text, o = {}) => layout.para(doc, text, { size: 10, leading: 14.5, gap: 10, ...o }),
  list: (doc, items, o = {}) => layout.list(doc, items, { size: 10, leading: 14, ...o }),
  heading: (doc, text, o = {}) => layout.heading(doc, text, { size: 11, gap: 10, ...o }),
  fields: (doc, pairs) => layout.particulars(doc, pairs),
};
const letterCopy = require("./letterCopy");

const { longDate, inr } = L;

/** The Indian financial year a date falls in: 1 Apr – 31 Mar. */
function financialYear(date = new Date()) {
  const d = new Date(date);
  const y = d.getFullYear();
  const start = d.getMonth() >= 3 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

const EMPLOYMENT_LABEL = {
  full_time: "full-time", part_time: "part-time", contract: "contract", intern: "intern",
};

/**
 * Every template declares itself here, so the UI, the RBAC layer and the
 * capability report all read from one list rather than three copies.
 *
 *  series   — the reference-number series, e.g. DA/OFR/2026-27/0001
 *  needs    — request fields the template cannot sensibly default
 *  optional — fields it will use if given
 *  money    — true if the document may carry compensation. Those fields are
 *             transient; see the header. Used to decide what the register
 *             redacts and what the audit entry may say.
 *  requires — employee state the document only makes sense for
 */
const KINDS = {
  offer_letter: {
    series: "OFR", title: "Offer of Employment", label: "Offer letter",
    needs: ["designation", "joiningDate"],
    optional: ["ctcAnnualInr", "location", "reportingTo", "offerValidTill", "probationMonths", "noticeDays", "workingHours"],
    money: true,
    summary: "Pre-joining offer stating role, start date, place of work and compensation.",
  },
  appointment_letter: {
    series: "APT", title: "Letter of Appointment", label: "Appointment letter",
    needs: ["designation", "joiningDate"],
    optional: ["ctcAnnualInr", "location", "reportingTo", "probationMonths", "noticeDays", "workingHours"],
    money: true,
    summary: "Post-acceptance contract of employment with the full standing terms.",
  },
  internship_offer: {
    series: "INT", title: "Internship Offer", label: "Internship offer",
    needs: ["designation", "joiningDate", "endDate"],
    optional: ["stipendMonthlyInr", "location", "reportingTo", "mode"],
    money: true,
    summary: "Fixed-term internship offer with dates and stipend.",
  },
  internship_completion: {
    series: "ICC", title: "Internship Completion Certificate", label: "Internship completion certificate",
    needs: ["startDate", "endDate"],
    optional: ["designation", "projectTitle", "performance", "mentorName"],
    summary: "Certifies an internship was completed, over what dates and on what work.",
  },
  ppo: {
    series: "PPO", title: "Pre-Placement Offer", label: "Pre-placement offer (PPO)",
    needs: ["designation", "joiningDate"],
    optional: ["ctcAnnualInr", "location", "internshipFrom", "internshipTo", "offerValidTill"],
    money: true,
    summary: "Full-time offer extended to an intern on the strength of the internship.",
  },
  confirmation_letter: {
    series: "CNF", title: "Confirmation of Employment", label: "Probation confirmation",
    needs: ["confirmationDate"],
    optional: ["designation", "probationMonths", "noticeDays"],
    summary: "Confirms an employee in post at the end of probation.",
  },
  experience_letter: {
    series: "EXP", title: "Service & Experience Certificate", label: "Experience certificate",
    needs: [],
    optional: ["conductRemark", "lastDesignation"],
    requires: { status: "exited", why: "An experience certificate states a period that has ended. Offboard the employee first, or issue an employment verification letter instead." },
    summary: "States the period served and the position held, for a former employee.",
  },
  relieving_letter: {
    series: "REL", title: "Relieving Letter", label: "Relieving letter",
    needs: [],
    optional: ["resignationDate", "noticeWaived", "clearanceNote"],
    requires: { status: "exited", why: "Nobody can be relieved before they have left. Complete the offboarding workflow first." },
    summary: "Releases a former employee from their obligations as of the last working day.",
  },
  employment_verification: {
    series: "EVL", title: "Employment Verification Letter", label: "Employment verification",
    needs: [],
    optional: ["addressedTo", "purpose", "includeCompensation", "ctcAnnualInr"],
    money: true,
    summary: "Confirms current employment to a bank, landlord or consulate.",
  },
  noc: {
    series: "NOC", title: "No Objection Certificate", label: "No objection certificate",
    needs: ["purpose"],
    optional: ["addressedTo", "validTill", "travelFrom", "travelTo"],
    summary: "States the company has no objection to a stated activity — travel, a visa, further study.",
  },
  warning_letter: {
    series: "WRN", title: "Letter of Warning", label: "Warning letter",
    needs: ["subject", "incidentDate", "details"],
    optional: ["expectedCorrection", "responseDueDate", "priorWarnings"],
    summary: "Records a formal warning, what prompted it and what must change.",
  },

  // J22 — the two documents that are issued to a ROOM rather than a person.
  // `batch: true` says the parameters are the same for everybody in the run,
  // which is what makes them safe to issue to a list: an offer letter is not
  // batchable at any price, because its terms are individual.
  policy_acknowledgement: {
    series: "PAK", title: "Policy Acknowledgement", label: "Policy acknowledgement",
    needs: ["policyName", "effectiveDate"],
    optional: ["policyVersion", "acknowledgeBy", "policyLocation"],
    batch: true,
    summary: "Sends a named policy to an employee and records that it was issued to them.",
  },
  induction: {
    series: "IND", title: "Induction", label: "Induction letter",
    needs: ["inductionDate"],
    optional: ["inductionTime", "venue", "hostName", "hostContact", "bringItems"],
    batch: true,
    summary: "Calls a group to an induction session, with the where and when.",
  },

  /**
   * The catch-all, and the only template whose words HR writes on the day.
   *
   * The seventeen kinds above each state a specific thing, and between them
   * they do not cover "put this on letterhead" — a transfer, a shift change, a
   * show-cause, a reminder, a thank-you. That gap was being filled by somebody
   * typing into a word processor, which produces a document with no reference
   * number, no register entry and no way to answer "did we issue this?".
   *
   * `subject` and `body` are FREE TEXT and are never stored. See
   * FREE_TEXT_FIELDS in routes/letters.js: the register keeps the reference,
   * the hash of the issued bytes, who issued it and when — the same bargain the
   * offer letter strikes with salary. The reason is the same too. Nothing
   * validates what HR types, so a notice body could contain an Aadhaar number,
   * a bank account or a CTC, and lib/pii.js cannot see it: pii.js guards field
   * DEFINITIONS and employee records, not the words inside a letter. Not
   * storing it is what keeps that from becoming a plaintext leak in the store.
   *
   * The consequence is deliberate and worth knowing: a notice cannot be
   * reproduced from the register. Reissue it by supplying the text again, and
   * verify the copy you already have by its hash.
   */
  notice: {
    series: "NTC", title: "Notice", label: "Notice",
    needs: ["subject", "body"],
    optional: ["effectiveDate", "responseBy", "acknowledge"],
    summary: "A notice on company letterhead, with the subject and body written by HR. "
      + "For anything the specific templates do not cover. The text is printed and never stored.",
  },
};

/** Documents this portal refuses by name, and the phase that blocks each. */
const BLOCKED_KINDS = {
  payslip: { needs: ["J05", "A10"], name: "Payslip" },
  salary_slip: { needs: ["J05", "A10"], name: "Payslip" },
  salary_certificate: { needs: ["J05", "A10"], name: "Salary certificate" },
  form16: { needs: ["J05", "J12"], name: "Form 16" },
  full_and_final: { needs: ["J05"], name: "Full & final settlement statement" },
};

// ---------------------------------------------------------------------------
// Shared furniture
// ---------------------------------------------------------------------------

const orgName = (org) => org.legalName || "the Company";

/**
 * J23 — the placeholders every editable slot may use, whatever the letter.
 * Composed once per render rather than per paragraph so a template cannot
 * accidentally hand one slot a different {{orgName}} from the next.
 */
const baseVars = (ctx) => ({
  firstName: String(ctx.emp.name || "").split(/\s+/)[0],
  fullName: ctx.emp.name,
  empCode: ctx.emp.empCode || "",
  orgName: orgName(ctx.org),
});

/** Formal letterhead, "Ref / Date" line and the document title. */
function open(doc, org, kind, ctx) {
  L.formalLetterhead(doc, org, { ref: ctx.docNo, date: longDate(ctx.issuedOn) });
  doc.textCentre(kind.title.toUpperCase(), (doc.left + doc.right) / 2, doc.y, { size: 12.5, font: "F2" });
  doc.y -= 30;
  return doc;
}

/** "To," recipient block: name, then their address if the record holds one. */
function addressee(doc, emp, { showCode = true } = {}) {
  doc.text("To,", doc.left, doc.y, { size: 10 });
  doc.y -= 14;
  doc.text(emp.name, doc.left, doc.y, { size: 10.5, font: "F2" });
  doc.y -= 14;
  if (emp.address) doc.y = doc.wrap(String(emp.address).replace(/\s*\n\s*/g, ", "), doc.left, doc.y, 280, { size: 10, leading: 13.5 });
  const bits = [];
  if (showCode && emp.empCode) bits.push(`Employee code: ${emp.empCode}`);
  if (emp.workEmail) bits.push(emp.workEmail);
  if (bits.length) { doc.text(bits.join("   |   "), doc.left, doc.y, { size: 8.5, color: L.MUTED }); doc.y -= 13; }
  doc.y -= 10;
  return doc;
}

function subject(doc, text) {
  doc.ensure(34);
  doc.text("Subject:", doc.left, doc.y, { size: 10.5, font: "F2" });
  doc.y = doc.wrap(text, doc.left + 50, doc.y, doc.contentWidth - 50, { size: 10.5, leading: 14, font: "F2" });
  doc.y -= 12;
  return doc;
}

/**
 * Sign-off, the company's signature, and — for anything that is accepted
 * rather than merely issued — an acceptance section of its own underneath,
 * the way a candidate expects to countersign an offer.
 */
function close(doc, org, ctx, { accepted = false, acceptLabel = "Accepted and agreed" } = {}) {
  // Sign-off and signature stay on one page: "Yours sincerely," alone at the
  // foot of a page with the name overleaf reads as a printing fault.
  doc.ensure(125);
  L.para(doc, ctx.copy("shared", "signOff", baseVars(ctx)), { gap: 2 });
  doc.y -= 40; // room for a wet signature and seal
  const name = ctx.signatoryName || org.signatoryName || "";
  if (name) { doc.text(name, doc.left, doc.y, { size: 10.5, font: "F2" }); doc.y -= 14; }
  doc.text(ctx.signatoryRole || org.signatoryRole || "Authorised Signatory", doc.left, doc.y, { size: 10 });
  doc.y -= 14;
  doc.text(orgName(org), doc.left, doc.y, { size: 10 });
  doc.y -= 14;

  if (accepted) {
    doc.ensure(130);
    doc.y -= 26;
    doc.line(doc.left, doc.y + 12, doc.right, doc.y + 12, { gray: 0.85 });
    doc.y -= 6;
    L.heading(doc, acceptLabel);
    L.para(doc, `I, ${ctx.employeeName}, have read and understood the terms set out in this ${ctx.kindTitle.toLowerCase()} `
      + `(Ref: ${ctx.docNo}) and ${/acknowledg|receipt/i.test(acceptLabel) ? "acknowledge its receipt" : "accept them"}.`);
    doc.y -= 18;
    doc.text("Signature: ______________________________", doc.left, doc.y, { size: 10 });
    doc.text("Date: ____________________", doc.left + doc.contentWidth * 0.6, doc.y, { size: 10 });
    doc.y -= 16;
  }
  return doc;
}

/** Compensation block. Only ever called with a figure from the live request. */
function compensation(doc, { annualInr = null, monthlyInr = null, label = "Annual cost to company" }) {
  if (annualInr == null && monthlyInr == null) return doc;
  const rows = [];
  if (annualInr != null) rows.push([label, `Rs. ${inr(annualInr)} per annum`]);
  if (monthlyInr != null) rows.push(["Stipend", `Rs. ${inr(monthlyInr)} per month`]);
  L.fields(doc, rows, { columns: rows.length > 1 ? 2 : 1 });
  L.para(doc,
    "A detailed break-up of this amount into its component heads, and all statutory deductions, will be "
    + "set out separately once payroll is operational. This letter states the gross figure only.",
    { size: 8, leading: 11, font: "F3", color: L.MUTED });
  return doc;
}

const STANDARD_TERMS = ({ probationMonths, noticeDays, workingHours }) => [
  `Your appointment is subject to a probationary period of ${probationMonths} months from the date of joining. `
  + "The Company may extend this period, and will confirm you in writing at its end.",
  `Either party may terminate this employment by giving ${noticeDays} days' written notice, or salary in lieu of `
  + "notice for the unexpired period. The Company may terminate without notice for misconduct.",
  `Normal working hours are ${workingHours}, with such flexibility as the role requires. `
  + "Field and installation work may require travel and work outside these hours.",
  "You will not, during or after your employment, disclose any confidential information of the Company, its "
  + "customers or its growers, including designs, firmware, calibration data, pricing and customer records.",
  "All intellectual property you create in the course of your employment — including hardware designs, firmware, "
  + "software, datasets and documentation — vests in the Company.",
  "You will comply with the Company's policies on information security, data protection, prevention of sexual "
  + "harassment (POSH) and anti-bribery, as amended from time to time.",
  "This offer is subject to verification of the documents and credentials you have provided. Any material "
  + "misstatement entitles the Company to withdraw it, or to terminate the employment if you have joined.",
];

// ---------------------------------------------------------------------------
// Templates. Each takes (doc, ctx) and draws the body.
// ctx = { emp, org, docNo, issuedOn, employeeName, params, signatoryName, ... }
// ---------------------------------------------------------------------------

const TEMPLATES = {
  offer_letter(doc, ctx) {
    const { emp, org, params: p } = ctx;
    addressee(doc, emp);
    subject(doc, `Offer of employment — ${p.designation}`);

    L.para(doc, ctx.copy("shared", "salutation", baseVars(ctx)));
    L.para(doc, ctx.copy("offer_letter", "intro", {
      ...baseVars(ctx),
      designation: p.designation,
      atLocation: p.location ? `, based at ${p.location}` : "",
      reportingToPhrase: p.reportingTo ? `, reporting to ${p.reportingTo}` : "",
      joiningDate: longDate(p.joiningDate),
    }));

    L.heading(doc, "Position");
    L.fields(doc, [
      ["Designation", p.designation],
      ["Date of joining", longDate(p.joiningDate)],
      ["Place of work", p.location || emp.location || "As assigned"],
      ["Employment type", EMPLOYMENT_LABEL[emp.employmentType] || "full-time"],
    ]);

    if (p.ctcAnnualInr != null) {
      L.heading(doc, "Compensation");
      compensation(doc, { annualInr: p.ctcAnnualInr });
    }

    L.heading(doc, "Terms of the offer");
    L.list(doc, STANDARD_TERMS({
      probationMonths: p.probationMonths || 6,
      noticeDays: p.noticeDays || 30,
      workingHours: p.workingHours || "9:30 am to 6:30 pm, Monday to Friday",
    }), { numbered: true });

    L.para(doc, ctx.copy("offer_letter", "acceptance", {
      ...baseVars(ctx),
      validTillPhrase: p.offerValidTill ? ` on or before ${longDate(p.offerValidTill)}` : "",
    }));

    L.para(doc, ctx.copy("offer_letter", "outro", baseVars(ctx)));
    close(doc, org, ctx, { accepted: true });
  },

  appointment_letter(doc, ctx) {
    const { emp, org, params: p } = ctx;
    addressee(doc, emp);
    subject(doc, `Appointment as ${p.designation}`);

    L.para(doc, ctx.copy("shared", "salutation", baseVars(ctx)));
    L.para(doc, ctx.copy("appointment_letter", "intro", {
      ...baseVars(ctx),
      designation: p.designation,
      joiningDate: longDate(p.joiningDate),
    }));

    L.heading(doc, "Particulars of appointment");
    L.fields(doc, [
      ["Employee code", emp.empCode],
      ["Designation", p.designation],
      ["Department", emp.department || "—"],
      ["Date of joining", longDate(p.joiningDate)],
      ["Place of work", p.location || emp.location || "As assigned"],
      ["Reporting to", p.reportingTo || "As assigned"],
    ]);

    if (p.ctcAnnualInr != null) {
      L.heading(doc, "Remuneration");
      compensation(doc, { annualInr: p.ctcAnnualInr });
    }

    L.heading(doc, "Standing terms");
    L.list(doc, STANDARD_TERMS({
      probationMonths: p.probationMonths || 6,
      noticeDays: p.noticeDays || 30,
      workingHours: p.workingHours || "9:30 am to 6:30 pm, Monday to Friday",
    }), { numbered: true });
    L.list(doc, [
      "You will be governed by the Company's leave policy as published on the HR portal. Leave is a request, "
      + "not an entitlement to absence, and requires approval before it is taken.",
      "Company assets issued to you — laptop, phone, instruments and demonstration devices — remain the "
      + "property of the Company and must be returned on separation.",
      "This letter supersedes all prior discussions, correspondence and representations, whether oral or written.",
    ], { numbered: true, startAt: 8 });

    L.para(doc, ctx.copy("appointment_letter", "acceptance", baseVars(ctx)));
    close(doc, org, ctx, { accepted: true });
  },

  internship_offer(doc, ctx) {
    const { emp, org, params: p } = ctx;
    addressee(doc, emp);
    subject(doc, `Internship — ${p.designation}`);

    L.para(doc, ctx.copy("shared", "salutation", baseVars(ctx)));
    L.para(doc, ctx.copy("internship_offer", "intro", {
      ...baseVars(ctx),
      designation: p.designation,
      startDate: longDate(p.joiningDate),
      endDate: longDate(p.endDate),
      modePhrase: p.mode ? `, ${p.mode}` : "",
      atLocationPhrase: p.location ? `, at ${p.location}` : "",
    }));

    L.heading(doc, "Particulars of the internship");
    // A stipend has no break-up to promise, so it sits with the other
    // particulars rather than under compensation()'s CTC caveat.
    L.fields(doc, [
      ["Position", p.designation],
      ["Start date", longDate(p.joiningDate)],
      ["End date", longDate(p.endDate)],
      ["Place of work", p.location],
      ["Mentor", p.reportingTo || "To be assigned"],
      ["Mode", p.mode || "On-site"],
      ["Stipend", p.stipendMonthlyInr != null ? `Rs. ${inr(p.stipendMonthlyInr)} per month` : null],
    ]);

    L.heading(doc, "Terms");
    L.list(doc, [
      "This is a fixed-term internship. It is not employment, it carries no expectation of employment, and it "
      + "ends on the date stated above unless extended in writing.",
      "You will not disclose any confidential information of the Company, its customers or its growers, during "
      + "the internship or afterwards.",
      "All work you produce during the internship — including designs, firmware, software, data and "
      + "documentation — vests in the Company.",
      "Either party may end the internship with seven days' written notice.",
      "A certificate of completion will be issued at the end of the term, subject to satisfactory attendance "
      + "and conduct.",
    ], { numbered: true });

    L.para(doc, ctx.copy("internship_offer", "acceptance", baseVars(ctx)));
    close(doc, org, ctx, { accepted: true });
  },

  internship_completion(doc, ctx) {
    const { emp, org, params: p } = ctx;
    L.para(doc, ctx.copy("shared", "whomsoever", baseVars(ctx)), { size: 10, font: "F2", gap: 14 });

    L.para(doc, ctx.copy("internship_completion", "certify", {
      ...baseVars(ctx),
      codePhrase: emp.empCode ? ` (employee code ${emp.empCode})` : "",
      designation: p.designation || emp.designation || "Intern",
      startDate: longDate(p.startDate),
      endDate: longDate(p.endDate),
    }));

    if (p.projectTitle)
      L.para(doc, `During this period ${emp.name.split(/\s+/)[0]} worked on ${p.projectTitle}`
        + `${p.mentorName ? `, under the guidance of ${p.mentorName}` : ""}.`);

    L.heading(doc, "Details");
    L.fields(doc, [
      ["Name", emp.name],
      ["Role", p.designation || emp.designation || "Intern"],
      ["From", longDate(p.startDate)],
      ["To", longDate(p.endDate)],
      ...(p.mentorName ? [["Mentor", p.mentorName]] : []),
      ...(p.projectTitle ? [["Project", p.projectTitle]] : []),
    ]);

    L.para(doc,
      p.performance
        ? `Conduct and performance during the internship were ${p.performance}.`
        : "Conduct and performance during the internship were satisfactory.");
    L.para(doc, ctx.copy("internship_completion", "wish", baseVars(ctx)));
    close(doc, org, ctx);
  },

  ppo(doc, ctx) {
    const { emp, org, params: p } = ctx;
    addressee(doc, emp);
    subject(doc, `Pre-placement offer — ${p.designation}`);

    L.para(doc, ctx.copy("shared", "salutation", baseVars(ctx)));
    L.para(doc, ctx.copy("ppo", "intro", {
      ...baseVars(ctx),
      internshipPhrase: p.internshipFrom ? ` (${longDate(p.internshipFrom)} to ${longDate(p.internshipTo)})` : "",
      designation: p.designation,
      joiningDate: longDate(p.joiningDate),
    }));

    L.heading(doc, "The offer");
    L.fields(doc, [
      ["Designation", p.designation],
      ["Date of joining", longDate(p.joiningDate)],
      ["Place of work", p.location || emp.location || "As assigned"],
      ["Offer valid till", p.offerValidTill ? longDate(p.offerValidTill) : "—"],
    ]);

    if (p.ctcAnnualInr != null) {
      L.heading(doc, "Compensation");
      compensation(doc, { annualInr: p.ctcAnnualInr });
    }

    L.heading(doc, "Conditions");
    L.list(doc, [
      "This offer is conditional on your completing your current programme of study and producing evidence of "
      + "the qualification you have declared.",
      "It is further subject to verification of your credentials and to your joining on the date stated above, "
      + "or on such later date as the Company agrees in writing.",
      "A formal letter of appointment with the full terms of employment will be issued on joining.",
    ], { numbered: true });

    L.para(doc, ctx.copy("ppo", "acceptance", {
      ...baseVars(ctx),
      validTillPhrase: p.offerValidTill ? ` on or before ${longDate(p.offerValidTill)}` : "",
    }));
    close(doc, org, ctx, { accepted: true });
  },

  confirmation_letter(doc, ctx) {
    const { emp, org, params: p } = ctx;
    addressee(doc, emp);
    subject(doc, "Confirmation of employment on completion of probation");

    L.para(doc, ctx.copy("shared", "salutation", baseVars(ctx)));
    L.para(doc, ctx.copy("confirmation_letter", "intro", {
      ...baseVars(ctx),
      probationMonths: p.probationMonths || 6,
      confirmationDate: longDate(p.confirmationDate),
      designation: p.designation || emp.designation || "your current role",
    }));

    L.heading(doc, "What changes");
    L.list(doc, [
      `Your notice period is now ${p.noticeDays || 30} days, in place of the shorter period that applied during probation.`,
      "You become eligible for the full leave entitlement set out in the Company's leave policy.",
      "All other terms of your appointment remain unchanged and continue to apply.",
    ], { numbered: true });

    L.para(doc, ctx.copy("confirmation_letter", "outro", baseVars(ctx)));
    close(doc, org, ctx);
  },

  experience_letter(doc, ctx) {
    const { emp, org, params: p } = ctx;
    L.para(doc, ctx.copy("shared", "whomsoever", baseVars(ctx)), { size: 10, font: "F2", gap: 14 });

    L.para(doc, ctx.copy("experience_letter", "certify", {
      ...baseVars(ctx),
      codePhrase: emp.empCode ? ` (employee code ${emp.empCode})` : "",
      fromDate: longDate(emp.joinedOn),
      toDate: longDate(emp.exitedOn),
    }));
    L.para(doc, ctx.copy("experience_letter", "position", {
      ...baseVars(ctx),
      designation: p.lastDesignation || emp.designation || "\u2014",
      departmentPhrase: emp.department ? ` in the ${emp.department} department` : "",
    }));

    L.heading(doc, "Particulars of service");
    L.fields(doc, [
      ["Name", emp.name],
      ["Employee code", emp.empCode || "—"],
      ["Position held", p.lastDesignation || emp.designation || "—"],
      ["Department", emp.department || "—"],
      ["From", longDate(emp.joinedOn)],
      ["To", longDate(emp.exitedOn)],
    ]);

    L.para(doc,
      `${p.conductRemark || "Conduct and performance during this period were found to be satisfactory."} `
      + ctx.copy("experience_letter", "wish", baseVars(ctx)));

    L.callout(doc,
      "This certificate states the period of service and the position held. It is issued at the request of the "
      + "named person and does not constitute a reference.", { size: 7.5 });
    close(doc, org, ctx);
  },

  relieving_letter(doc, ctx) {
    const { emp, org, params: p } = ctx;
    addressee(doc, emp);
    subject(doc, "Relieving from the services of the Company");

    L.para(doc, ctx.copy("shared", "salutation", baseVars(ctx)));
    L.para(doc, ctx.copy("relieving_letter", "intro", {
      ...baseVars(ctx),
      resignationPhrase: p.resignationDate ? `With reference to your resignation dated ${longDate(p.resignationDate)}, this ` : "This ",
      lastDay: longDate(emp.exitedOn),
    }));

    L.heading(doc, "Record of service");
    L.fields(doc, [
      ["Employee code", emp.empCode || "—"],
      ["Position held", emp.designation || "—"],
      ["Date of joining", longDate(emp.joinedOn)],
      ["Last working day", longDate(emp.exitedOn)],
    ]);

    L.para(doc,
      p.noticeWaived
        ? "The notice period applicable to you has been waived by the Company."
        : "You have served the notice period applicable to you.");
    L.para(doc,
      p.clearanceNote
        || "All Company assets issued to you have been returned and your access to Company systems has been "
        + "withdrawn. Your obligations of confidentiality and in respect of intellectual property survive the "
        + "end of your employment.");

    L.callout(doc,
      "Full and final settlement is handled separately and is not covered by this letter. The payroll engine "
      + "(J05) is not yet operational, so settlement is processed outside this system.", { size: 7.5, tone: "warn" });

    L.para(doc, ctx.copy("relieving_letter", "thanks", baseVars(ctx)));
    close(doc, org, ctx);
  },

  employment_verification(doc, ctx) {
    const { emp, org, params: p } = ctx;
    if (p.addressedTo) {
      doc.text("To", doc.left, doc.y, { size: 7.5, color: L.MUTED });
      doc.y -= 12;
      doc.y = doc.wrap(p.addressedTo, doc.left, doc.y, doc.contentWidth * 0.55, { size: 9.5, font: "F2", leading: 12 });
      doc.y -= 10;
    } else {
      L.para(doc, ctx.copy("shared", "whomsoever", baseVars(ctx)), { size: 10, font: "F2", gap: 14 });
    }
    subject(doc, `Verification of employment — ${emp.name}`);

    L.para(doc, ctx.copy("employment_verification", "certify", {
      ...baseVars(ctx),
      codePhrase: emp.empCode ? ` (employee code ${emp.empCode})` : "",
      designation: emp.designation || "an employee",
      departmentPhrase: emp.department ? ` in the ${emp.department} department` : "",
      joinedOn: longDate(emp.joinedOn),
    }));

    L.heading(doc, "Details");
    L.fields(doc, [
      ["Name", emp.name],
      ["Employee code", emp.empCode || "—"],
      ["Designation", emp.designation || "—"],
      ["Employment type", EMPLOYMENT_LABEL[emp.employmentType] || "full-time"],
      ["Date of joining", longDate(emp.joinedOn)],
      ["Place of work", emp.location || "—"],
    ]);

    // Compensation appears ONLY when the requester explicitly asks for it —
    // a landlord needs the fact of employment, a bank needs the figure, and
    // the difference should be a decision rather than a default.
    if (p.includeCompensation && p.ctcAnnualInr != null) {
      L.heading(doc, "Compensation");
      compensation(doc, { annualInr: p.ctcAnnualInr });
    }

    if (p.purpose)
      L.para(doc, ctx.copy("employment_verification", "purpose", { ...baseVars(ctx), purpose: p.purpose }));

    L.callout(doc,
      "Issued for verification purposes only. It is not a guarantee of continued employment and creates no "
      + "obligation on the Company towards any third party.", { size: 7.5 });
    close(doc, org, ctx);
  },

  noc(doc, ctx) {
    const { emp, org, params: p } = ctx;
    if (p.addressedTo) {
      doc.text("To", doc.left, doc.y, { size: 7.5, color: L.MUTED });
      doc.y -= 12;
      doc.y = doc.wrap(p.addressedTo, doc.left, doc.y, doc.contentWidth * 0.55, { size: 9.5, font: "F2", leading: 12 });
      doc.y -= 10;
    } else {
      L.para(doc, ctx.copy("shared", "whomsoever", baseVars(ctx)), { size: 10, font: "F2", gap: 14 });
    }
    subject(doc, `No objection certificate — ${emp.name}`);

    L.para(doc, ctx.copy("noc", "certify", {
      ...baseVars(ctx),
      codePhrase: emp.empCode ? ` (employee code ${emp.empCode})` : "",
      designation: emp.designation || "an employee",
      joinedOn: longDate(emp.joinedOn),
    }));

    L.para(doc, ctx.copy("noc", "noObjection", {
      ...baseVars(ctx),
      purpose: p.purpose,
      travelPhrase: p.travelFrom ? ` from ${longDate(p.travelFrom)}${p.travelTo ? ` to ${longDate(p.travelTo)}` : ""}` : "",
    }));

    L.para(doc, ctx.copy("noc", "unaffected", baseVars(ctx)));

    if (p.validTill)
      L.para(doc, `This certificate is valid until ${longDate(p.validTill)}.`);

    close(doc, org, ctx);
  },

  warning_letter(doc, ctx) {
    const { emp, org, params: p } = ctx;
    addressee(doc, emp);
    subject(doc, p.subject);

    L.para(doc, ctx.copy("shared", "salutation", baseVars(ctx)));
    L.para(doc, ctx.copy("warning_letter", "intro", { ...baseVars(ctx), incidentDate: longDate(p.incidentDate) }));

    L.heading(doc, "What occurred");
    L.para(doc, p.details);

    L.heading(doc, "What is expected");
    L.para(doc,
      p.expectedCorrection
      || "You are required to ensure that this is not repeated. Any recurrence will be treated as a serious "
      + "matter and may lead to further disciplinary action, up to and including termination of employment.");

    if (p.priorWarnings)
      L.para(doc, `The Company's records show ${p.priorWarnings} prior warning(s) on file.`);

    L.para(doc,
      p.responseDueDate
        ? `If you wish to respond to this letter, please do so in writing by ${longDate(p.responseDueDate)}. `
          + "Your response will be placed on record alongside this letter."
        : "If you wish to respond to this letter, please do so in writing. Your response will be placed on "
          + "record alongside this letter.");

    L.callout(doc,
      "A copy of this letter has been placed on your personnel file. Acknowledging receipt is not an admission "
      + "of the matters stated in it.", { size: 7.5, tone: "warn" });

    close(doc, org, ctx, { accepted: true, acceptLabel: "Receipt acknowledged" });
  },

  // J22 ---------------------------------------------------------------------

  policy_acknowledgement(doc, ctx) {
    const { emp, org, params: p } = ctx;
    addressee(doc, emp);
    subject(doc, `${p.policyName}${p.policyVersion ? ` (version ${p.policyVersion})` : ""}`);

    L.para(doc, ctx.copy("shared", "salutation", baseVars(ctx)));
    L.para(doc, ctx.copy("policy_acknowledgement", "intro", {
      ...baseVars(ctx),
      policyName: p.policyName,
      versionPhrase: p.policyVersion ? `, version ${p.policyVersion},` : "",
      effectiveDate: longDate(p.effectiveDate),
    }));

    L.heading(doc, "The policy");
    L.fields(doc, [
      ["Policy", p.policyName],
      ["Version", p.policyVersion || "—"],
      ["Effective from", longDate(p.effectiveDate)],
      ["Where to read it", p.policyLocation || "The HR portal"],
    ]);

    // LOCKED. This is the sentence the document exists to create, and the one
    // that decides what happens when somebody does not sign it. It is not copy.
    L.list(doc, [
      "You are required to read this policy and to comply with it from the effective date stated above.",
      "The policy applies to you from that date whether or not this acknowledgement is returned. Signing "
      + "records that you received it; it is not what makes it binding.",
      "If anything in the policy is unclear, ask HR before the date by which acknowledgement is due.",
    ], { numbered: true });

    if (p.acknowledgeBy)
      L.para(doc, ctx.copy("policy_acknowledgement", "dueBy", {
        ...baseVars(ctx), dueDate: longDate(p.acknowledgeBy),
      }));

    close(doc, org, ctx, { accepted: true, acceptLabel: "Acknowledged" });
  },

  induction(doc, ctx) {
    const { emp, org, params: p } = ctx;
    addressee(doc, emp);
    subject(doc, "Induction");

    L.para(doc, ctx.copy("shared", "salutation", baseVars(ctx)));
    L.para(doc, ctx.copy("induction", "intro", {
      ...baseVars(ctx),
      inductionDate: longDate(p.inductionDate),
      timePhrase: p.inductionTime ? ` at ${p.inductionTime}` : "",
      venuePhrase: p.venue ? `, at ${p.venue}` : "",
    }));

    L.heading(doc, "Where and when");
    L.fields(doc, [
      ["Date", longDate(p.inductionDate)],
      ["Time", p.inductionTime || "To be confirmed"],
      ["Venue", p.venue || "To be confirmed"],
      ...(p.hostName ? [["Host", p.hostName]] : []),
      ...(p.hostContact ? [["Contact", p.hostContact]] : []),
    ]);

    if (p.bringItems) {
      L.heading(doc, "Please bring");
      L.list(doc, String(p.bringItems).split(/\s*[;\n]\s*/).filter(Boolean));
    }

    L.para(doc, ctx.copy("induction", "outro", baseVars(ctx)));
    close(doc, org, ctx);
  },

  notice(doc, ctx) {
    const { emp, org, params: p } = ctx;
    addressee(doc, emp);
    subject(doc, p.subject);

    L.para(doc, ctx.copy("shared", "salutation", baseVars(ctx)));

    // Blank lines separate paragraphs. Anything else — a single newline inside
    // a paragraph — is left to the layout to wrap, because a notice typed in a
    // textarea is full of incidental line breaks that are not paragraph breaks.
    for (const para of String(p.body).split(/\n\s*\n/)) {
      const t = para.replace(/\s*\n\s*/g, " ").trim();
      if (t) L.para(doc, t);
    }

    const dates = [
      ...(p.effectiveDate ? [["Effective from", longDate(p.effectiveDate)]] : []),
      ...(p.responseBy ? [["Response required by", longDate(p.responseBy)]] : []),
    ];
    if (dates.length) L.fields(doc, dates);

    // A signature panel for the recipient only when HR asked for one. A notice
    // that needs acknowledging and a notice that is simply being given are
    // different documents, and the difference is whether there is a line to
    // sign.
    close(doc, org, ctx, { accepted: p.acknowledge === true, acceptLabel: "Acknowledged" });
  },
};

/**
 * Render a document. Returns a Buffer.
 *
 * `ctx.params` may carry compensation. It is used here and discarded by the
 * caller; nothing in this function writes anything anywhere.
 */
function render(kindKey, ctx) {
  const kind = KINDS[kindKey];
  if (!kind) throw Object.assign(new Error(`Unknown document kind: ${kindKey}`), { status: 400 });

  // J23 — the editable copy for this render. `ctx.copyOverrides` is one
  // version's worth of text; anything it does not carry falls back to the
  // default in lib/letterCopy.js, so an unconfigured deployment and a
  // half-configured one both produce a complete letter. Attached to ctx rather
  // than closed over, because every template already receives ctx and adding a
  // second argument to eleven of them buys nothing.
  const rendered = { ...ctx, kindTitle: kind.title, copy: letterCopy.resolver(ctx.copyOverrides || {}) };

  // Taller foot than the invoice default: the registered office and CIN live
  // there on a letter, not in the header.
  const doc = L.newDocument({ margin: 56, bottomMargin: 92 });
  open(doc, rendered.org, kind, rendered);
  TEMPLATES[kindKey](doc, rendered);

  if (ctx.draft) doc.stamp("SPECIMEN");

  L.formalFooter(doc, ctx.org, {
    docLine: `${kind.title} · ${ctx.docNo}` + (ctx.draft ? " · SPECIMEN, NOT FOR ISSUE" : ""),
  });
  return doc.build();
}

module.exports = { KINDS, BLOCKED_KINDS, TEMPLATES, render, financialYear, EMPLOYMENT_LABEL };
