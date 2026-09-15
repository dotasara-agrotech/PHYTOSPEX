/**
 * Company constants — one place to change, so no address or email is hard-coded
 * into a template or a policy page.
 *
 * ⚠ STILL MISSING, AND STILL NULL ON PURPOSE. The entity is incorporated and
 * the registered name carries "Private Limited" — but its CIN, GSTIN and
 * registered address have not been supplied here yet, so they stay null rather
 * than being invented. The templates omit any field that is null, which is why
 * a missing CIN renders as nothing instead of a placeholder.
 *
 * This now matters more than it did. A company that trades as "Private Limited"
 * is expected to show its CIN and registered office, and the DPDP notice names
 * a data fiduciary that a person is entitled to be able to write to. Supply
 * `cin`, `gstin` and `registeredAddress` and every page and PDF picks them up
 * with no template change.
 *
 * ── legalName vs displayName ────────────────────────────────────────────────
 * They are different jobs and were one field until the name grew.
 *
 *   legalName    the registered entity. Copyright line, the issuing entity on a
 *                printed sheet, schema.org `legalName`. Anywhere the answer to
 *                "who is this, legally" has to be exact.
 *   displayName  the brand, for chrome. Page <title>, og:site_name, the logo's
 *                alt text. "PHYTOSPEX · Dotasara Agrotech Private Limited" is a
 *                worse browser tab and a worse search result than the short
 *                form, and neither is a legal statement.
 */
export const company = {
  legalName: "Dotasara Agrotech Private Limited",
  displayName: "Dotasara Agrotech",
  shortName: "Dotasara",
  domain: "dotasaraagrotech.in",
  siteUrl: "https://www.dotasaraagrotech.in",

  /** ⚠ Confirm these mailboxes exist and are monitored before launch (phase B14 —
   *  SPF/DKIM/DMARC — should land at the same time). */
  email: "support@dotasaraagrotech.in",
  privacyEmail: "support@dotasaraagrotech.in",

  /** Not supplied here yet — see the header note. Rendered only when non-null. */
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
