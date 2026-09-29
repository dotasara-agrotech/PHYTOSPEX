// K13 — what the portal actually says when it sends mail, and to whom.
//
// The wording lives here rather than inline in a route for the same reason
// letter copy does (J23): somebody will want to change it without changing a
// handler, and reading it in one place is how you notice it says the wrong
// thing.
//
// TWO RULES THIS FILE FOLLOWS, and both are about what NOT to put in an email:
//
// 1. THE APPLICANT'S MESSAGE ECHOES NOTHING BACK. It confirms receipt and says
//    what happens next. It does not repeat their answers, their phone number or
//    their résumé filename, because email is the least controlled place their
//    data could end up — forwarded, synced to a phone, sitting in a mailbox
//    after they leave the address behind. They already know what they wrote.
//
// 2. THE HR MESSAGE CARRIES A POINTER, NOT A RECORD. Name and domain so it can
//    be triaged from a phone, then a link. Contact details and answers stay
//    behind the portal's masking and its audited read, which is the whole point
//    of that design — mailing the record around would quietly undo it.
const APPLY_SUBJECT = "We have your application";

/** To the applicant. Plain, short, and promises only what is true. */
function applicationReceived({ name, formTitle }) {
  const first = String(name || "").trim().split(/\s+/)[0] || "there";
  return {
    subject: APPLY_SUBJECT,
    text: [
      `Hello ${first},`,
      "",
      "Thank you for applying to Dotasara Agrotech. Your application and your résumé have arrived and are with us.",
      "",
      "We read every application ourselves, so this takes a little time. If it looks like a fit we will be in "
        + "touch — usually within two weeks. If you do not hear from us in that time, it means we have not been "
        + "able to take it forward on this occasion.",
      "",
      "You do not need to do anything else, and there is no need to send it again.",
      "",
      "If you would like your application and résumé deleted, reply to this message and ask — we will do it and "
        + "confirm.",
      "",
      "— Dotasara Agrotech",
      formTitle ? `(${formTitle})` : null,
    ].filter((l) => l !== null).join("\n"),
  };
}

/** To whoever is hiring. Enough to triage, nothing that belongs behind a login. */
function applicationForStaff({ name, domain, openingType, portalUrl, applicationId }) {
  const where = domain ? `for ${domain}` : "with no domain given";
  return {
    subject: `New application — ${name}${domain ? ` (${domain})` : ""}`,
    text: [
      `${name} has applied ${where}${openingType ? `, ${openingType.toLowerCase()}` : ""}.`,
      "",
      portalUrl
        ? `Open it in the portal: ${portalUrl.replace(/\/+$/, "")}/#/careers`
        : "Open the Recruitment tab in the HR portal to read it.",
      "",
      "Contact details, the answers and the résumé are in the record — this message deliberately does not carry "
        + "them, because opening the record is what gets audited.",
      applicationId ? `` : null,
      applicationId ? `Reference: ${applicationId}` : null,
    ].filter((l) => l !== null).join("\n"),
  };
}

/**
 * J26 — the covering email for an internship offer sent from hr@, with the
 * letter attached. It asks for the joining documents in the same message, so
 * the intern has one thing to act on. Everything optional falls back to a
 * sentence that still reads right when HR left the field blank.
 */
function internshipOffer({ name, role, startDate, endDate, place, acceptBy, reportTime, contact, docNo, orgName, replyTo }) {
  const first = String(name || "").trim().split(/\s+/)[0] || "there";
  const where = place ? `, at ${place}` : "";
  const report = [reportTime ? `at ${reportTime}` : null, contact ? `to ${contact}` : null, place ? `at ${place}` : null]
    .filter(Boolean).join(" ");
  return {
    subject: `Internship Offer – ${role} at Dotasara Agrotech | Ref ${docNo}`,
    text: [
      `Dear ${first},`,
      "",
      `Congratulations! We are pleased to offer you an internship with ${orgName} as ${role}, `
        + `from ${startDate} to ${endDate}${where}.`,
      "",
      "Your offer letter is attached. Please read it, sign it, and send us a scanned copy "
        + `${acceptBy ? `by ${acceptBy}` : "within 7 days"} to confirm your acceptance.`,
      "",
      "To complete your joining, please reply to this email with the following documents (PDF or clear photo):",
      "",
      "1. Signed offer letter",
      "2. Masked Aadhaar card (only the last 4 digits visible; you can download it from myaadhaar.uidai.gov.in)",
      "3. PAN card, if you have one",
      "4. College ID card, and a bonafide certificate or NOC from your college for the internship",
      "5. One recent passport-size photograph",
      "6. Bank details for the stipend: a cancelled cheque or the first page of your passbook, in your own name",
      "",
      "Your documents are stored securely and used only for your internship records.",
      "",
      `On your first day, ${startDate}, please report${report ? ` ${report}` : " to the HR team"}. `
        + `If you have any questions, reply to this email or write to ${replyTo}.`,
      "",
      "We look forward to working with you.",
      "",
      "Warm regards,",
      "HR Team",
      orgName,
      replyTo,
    ].join("\n"),
  };
}

module.exports = { applicationReceived, applicationForStaff, internshipOffer, APPLY_SUBJECT };
