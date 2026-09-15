/**
 * Company constants — one place to change, so no address or email is hard-coded
 * into a template or a policy page.
 *
 * REGISTRATION DETAILS ARE REAL NOW, taken from the certificate of
 * incorporation (CRC, Manesar, 5 August 2026). The CIN and the registered
 * office are public record on mca.gov.in, which is why they belong here and
 * are safe to publish — a company trading as "Private Limited" is expected to
 * show both, and the DPDP notice names a data fiduciary a person is entitled
 * to be able to write to.
 *
 * ⚠ GSTIN IS STILL NULL because GST registration is a separate filing and has
 * not happened. It stays null rather than invented; templates omit any null
 * field, so it renders as nothing instead of a blank "GSTIN:" label.
 *
 * ⚠ PAN AND TAN ARE DELIBERATELY ABSENT FROM THIS FILE. The certificate
 * carries both. They belong on tax documents — an invoice, a TDS certificate —
 * issued by the sales portal, not on a marketing site or a privacy notice, and
 * a regulated identifier committed to a public repo for no reason is a
 * liability rather than a convenience. Put them in the sales portal's own
 * config when I03 needs them.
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

  /** Corporate Identity Number, from the certificate of incorporation. */
  cin: "U01619RJ2026PTC116805" as string | null,
  /** Separate filing, not yet done — see the header. */
  gstin: null as string | null,
  /** The registered office as recorded by the Registrar of Companies. */
  registeredAddress: "Dotasara, Laxmangarh, Patoda (Sikar), Sikar, Rajasthan 332312, India" as string | null,
  /** No published number yet; templates omit it. */
  phone: null as string | null,

  /** Incorporated 5 August 2026 under the Companies Act, 2013. */
  incorporatedOn: "2026-08-05",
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
