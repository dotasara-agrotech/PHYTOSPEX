/**
 * Company constants — one place to change, so no address or email is hard-coded
 * into a template or a policy page.
 *
 * ⚠ PLACEHOLDERS. Several fields below are not yet real and are marked null on
 * purpose rather than invented: the entity is not incorporated (phase A01), so
 * there is no CIN, GSTIN or registered address to publish, and publishing a
 * fabricated one on a privacy policy would be worse than publishing none. The
 * templates omit any field that is null. Fill these in as A01/A02 complete.
 */
export const company = {
  legalName: "Dotasara Agrotech",
  shortName: "Dotasara",
  domain: "dotasaraagrotech.in",
  siteUrl: "https://www.dotasaraagrotech.in",

  /** ⚠ Confirm these mailboxes exist and are monitored before launch (phase B14 —
   *  SPF/DKIM/DMARC — should land at the same time). */
  email: "support@dotasaraagrotech.in",
  privacyEmail: "support@dotasaraagrotech.in",

  /** Not yet incorporated — see A01. Rendered only when non-null. */
  cin: null as string | null,
  gstin: null as string | null,
  registeredAddress: null as string | null,
  phone: null as string | null,

  foundedYear: 2026,
  country: "India",

  /** Draft-status legal pages carry a dated notice. Bump when reissued. */
  policyLastUpdated: "2026-07-31",
} as const;

/**
 * K05 — where a website enquiry becomes a tracked lead.
 *
 * Null until the sales portal exposes a lead endpoint (I22) AND the mandatory
 * anti-abuse stack is in place: Turnstile (B15), phone-OTP verification, rate
 * limits and a honeypot field — see PLATFORM_ROADMAP §3. Until then the contact
 * page offers direct email, which actually reaches a human, instead of a form
 * that silently discards what a farmer typed.
 *
 * To turn the form on: set `endpoint`, add the Turnstile site key, and render
 * the form fields — their labels are already translated under `contact.form.*`.
 */
export const leadCapture = {
  endpoint: null as string | null,
  turnstileSiteKey: null as string | null,
} as const;
