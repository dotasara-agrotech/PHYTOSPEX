/**
 * THE PRODUCT CATALOG — the site's proof of the standing design rule.
 *
 * "PHYTOSPEX is the first product, never a hard-coded one. Products, HSN codes,
 * GST rates, warranty terms, spec sheets and web pages are data. Adding ENTOVE,
 * OJAS or any future device must be a record insert, never a code change."
 *
 * Every product page on this site is generated from this array (see
 * src/pages/[...locale]/products/[slug].astro). Adding a device here adds its
 * page, its nav entry, its sitemap URL and its schema.org markup. No template
 * mentions PHYTOSPEX by name.
 *
 * ── What adding the second product actually cost ────────────────────────────
 * ENTOVE was the first record inserted after PHYTOSPEX, and the rule above held
 * only in the sense that mattered: no template learned a product NAME. But four
 * things PHYTOSPEX had been allowed to leave implicit had to become fields,
 * because with one record there is no difference between "the product" and "a
 * product" and the template could not tell which it was rendering:
 *
 *   • `category`  — the Product JSON-LD said "Agricultural soil testing
 *     instrument" in the template. On a pest trap that is not a style problem,
 *     it is false structured data served to search engines.
 *   • `figure`    — the template rendered <SpectrumFigure/>, a soil reflectance
 *     curve, on every product page. ENTOVE does not measure reflectance.
 *   • `noticeKey` — the pre-order notice named "laboratory validation", which
 *     is PHYTOSPEX's open gate (H07). ENTOVE's are WPC/ETA and BIS.
 *   • `limitKeys` — new, and the reason ENTOVE can be published at all. See
 *     below.
 *
 * The lesson is not that the rule was wrong; it is that a one-record catalogue
 * cannot demonstrate it. Adding OJAS should now genuinely be an insert.
 *
 * ── Why `limitKeys` exists ──────────────────────────────────────────────────
 * Standing principle 9 says never overstate. For PHYTOSPEX that is one
 * sentence — it infers chemistry from light — and it lives in the notice and on
 * the home page. ENTOVE needs five, and they are not caveats bolted onto a
 * claim, they ARE the claim: it monitors rather than controls, it reports a
 * relative trend rather than a density, and whole classes of pest never reach
 * it. A product whose honest description needs a list gets a list, rendered on
 * the page and on the printed sheet so the two cannot diverge.
 *
 * ── Where this data will actually live ──────────────────────────────────────
 * This file is a stand-in for `I03 Product catalog` in the sales portal. The
 * commerce fields below (hsn, gstRatePct, warrantyMonths, sku) are deliberately
 * shaped like I03's schema so the eventual swap is a change of *source*, not of
 * templates: replace `getProducts()` with a fetch of the catalog API and every
 * page keeps working. Until I03 exists, this is the single source of truth.
 */

export type ProductStatus = "available" | "in-development";

/**
 * Which diagram heads the product page.
 *
 * Both are diagrams rather than product photography for the same reason: no
 * finished unit has been photographed, and a rendered mock-up of hardware still
 * in field validation would misrepresent it. Each figure shows what the
 * instrument OUTPUTS, which is the thing being sold and the thing we can
 * honestly draw.
 */
export type ProductFigure = "spectrum" | "pressure" | "night" | "report";

/**
 * A photograph of the actual hardware, served from public/.
 *
 * Null for anything not yet photographed, which is the honest default — the two
 * figure types above exist precisely because for a long time nothing had been.
 * When a record carries one, the photo leads the product page INSTEAD of the
 * diagram (a buyer asking "what is it" is better served by the object than by a
 * chart of its output) and becomes that page's social preview.
 *
 * Kept small on purpose. The site's total payload is capped in CI at 800 kB for
 * a 3G phone, and one photograph is the largest single thing on the site.
 */
export interface ProductPhoto {
  /** Absolute path under public/. */
  src: string;
  width: number;
  height: number;
  /** i18n key. Required — the a11y gate fails a built page on an image with no alt. */
  altKey: string;
}

export interface SpecGroup {
  /** i18n key for the group heading, e.g. "spec.optics" */
  labelKey: string;
  rows: Array<{ labelKey: string; value: string }>;
}

/**
 * The sections below "what it does" that explain a product in use rather than
 * list its claims: how one cycle runs, what the buyer actually receives, which
 * targets it is being validated for, who it is for, and the questions people ask
 * about it.
 *
 * Every one is optional by being null or empty, and the template renders nothing
 * for a product that does not carry it. They arrived with ENTOVE, whose page had
 * one generated image and a list of claims; PHYTOSPEX leaves them empty for now
 * rather than gaining sections nobody asked for in the same change.
 *
 * None of them may describe internals. ENTOVE is published features-only (see
 * its record), and its mechanism is under a patent filing that India gives no
 * grace period for — so these sections show what the node DOES and what comes
 * out of it, never how it is built.
 */
export interface ProductSteps {
  titleKey: string;
  /** One paragraph beside the figure. */
  bodyKey: string;
  figure: ProductFigure;
  /**
   * Where the full steps live (the how-it-works page). They are linked, not
   * repeated: repeated, they cost 4-6 kB a locale against the site budget and
   * gave two places to keep in step.
   */
  moreHref: string;
}

export interface ProductOutput {
  titleKey: string;
  bodyKey: string;
  /** Rendered side by side, in this order. */
  figures: ProductFigure[];
}

export interface ProductTargets {
  titleKey: string;
  /** Says plainly that these are being validated, not offered. */
  noteKey: string;
  items: Array<{ nameKey: string; cropKey: string }>;
}

export interface ProductAudience {
  titleKey: string;
  itemKeys: string[];
}

export interface Product {
  slug: string;
  name: string;
  /** Short descriptor shown under the name. i18n key. */
  taglineKey: string;
  /** Long-form intro paragraphs. i18n keys. */
  bodyKeys: string[];
  status: ProductStatus;
  /** Bullet points of what it does for the buyer. i18n keys. */
  benefitKeys: string[];
  /**
   * What it does NOT do. Rendered as its own section on the page and the sheet
   * whenever it is non-empty. Empty is allowed and means the product's limits
   * are carried elsewhere (PHYTOSPEX's are in its notice, the home page and the
   * FAQ) — it does not mean the product has none.
   */
  limitKeys: string[];
  /**
   * May be empty. An empty specs array renders no specification section and no
   * spec-sheet download, which is the correct behaviour for a product we
   * describe by what it does rather than by its internals — see ENTOVE below.
   */
  specs: SpecGroup[];
  /** schema.org `category`. Must describe THIS device, not the first one. */
  category: string;
  figure: ProductFigure;
  /** Real hardware photography, or null where none exists yet. */
  photo: ProductPhoto | null;
  /** i18n key for the "before you order" body. Certification gates differ. */
  noticeKey: string;

  /* --- In-use sections (see ProductSteps). Null / empty renders nothing. --- */
  steps: ProductSteps | null;
  output: ProductOutput | null;
  targets: ProductTargets | null;
  audience: ProductAudience | null;
  /** Product-specific questions, shown on the product page under its limits. */
  faq: Array<{ qKey: string; aKey: string }>;

  /* --- Commerce (owned by I03 once the sales portal exists) --- */
  sku: string | null;
  /** HS code for GST invoicing. Null until confirmed with the CA. */
  hsn: string | null;
  gstRatePct: number | null;
  warrantyMonths: number | null;
  /**
   * Null means "price on request" and renders the quote path instead of a price.
   * Left null on purpose: pricing is not settled, and publishing a number we
   * cannot honour is worse than publishing none. Buy-now (K06) is blocked on the
   * sales portal regardless.
   */
  priceInr: number | null;

  /** Only `true` products are routed and listed. */
  published: boolean;
}

export const products: Product[] = [
  {
    slug: "phytospex",
    name: "PHYTOSPEX",
    taglineKey: "product.phytospex.tagline",
    bodyKeys: ["product.phytospex.body1", "product.phytospex.body2"],
    status: "in-development",
    benefitKeys: [
      "product.phytospex.benefit1",
      "product.phytospex.benefit2",
      "product.phytospex.benefit3",
      "product.phytospex.benefit4",
    ],
    /**
     * PHYTOSPEX's limits were carried only by its notice, the home page and the
     * FAQ — three places a buyer reading the product page may never reach. They
     * are now stated where ENTOVE's are, and on the printed sheet with them, so
     * the two products are honest in the same way rather than one of them being
     * honest somewhere else.
     */
    limitKeys: [
      "product.phytospex.limit1",
      "product.phytospex.limit2",
      "product.phytospex.limit3",
      "product.phytospex.limit4",
    ],
    /**
     * Emptied 2026-09-15, deliberately, bringing PHYTOSPEX into line with
     * ENTOVE: the site describes both products by what they do rather than by
     * their internals. What came out was the optics group (method, the eight
     * wavelengths, detector, calibration), the electronics group (ESP32-S3,
     * 3-board stack, cell, radios) and the software group.
     *
     * It had been published for a long time and is therefore indexed — expect
     * the spec table to persist in search snippets for a while, and note that
     * the printed sheet for this product is now a summary rather than a
     * specification. `git log` this file to restore the rows; the `spec.*` i18n
     * keys they used were removed from en.ts/hi.ts in the same commit and come
     * back from the same place.
     */
    specs: [],
    category: "Agricultural soil testing instrument",
    figure: "spectrum",
    photo: {
      src: "/phytospex-unit.jpg",
      width: 900,
      height: 675,
      altKey: "product.phytospex.photoAlt",
    },
    noticeKey: "product.phytospex.notice",
    steps: null,
    output: null,
    targets: null,
    audience: null,
    faq: [],
    sku: null,
    hsn: null,
    gstRatePct: null,
    warrantyMonths: null,
    priceInr: null,
    published: true,
  },

  {
    /**
     * ENTOVE — published as FEATURES ONLY, deliberately.
     *
     * Its dossier is classified "Confidential — engineering & commercial", and
     * the engineering is the part worth keeping: the compute architecture, the
     * detection model, the emitter wavelengths, the capture subsystem, the
     * indexed cost structure and the go-to-market are all omitted here, and
     * `specs: []` is what omits them. PHYTOSPEX publishes its internals because
     * that decision was taken separately and has been live for a long time;
     * this record is not a precedent for changing it, and the difference
     * between the two pages is intentional rather than an oversight.
     *
     * What survives is what a buyer needs: what it does, and where it stops.
     */
    slug: "entove",
    name: "ENTOVE",
    taglineKey: "product.entove.tagline",
    bodyKeys: ["product.entove.body1", "product.entove.body2"],
    status: "in-development",
    benefitKeys: [
      "product.entove.benefit1",
      "product.entove.benefit2",
      "product.entove.benefit3",
      "product.entove.benefit4",
      "product.entove.benefit5",
    ],
    limitKeys: [
      "product.entove.limit1",
      "product.entove.limit2",
      "product.entove.limit3",
      "product.entove.limit4",
      "product.entove.limit5",
      "product.entove.limit6",
    ],
    specs: [],
    category: "Agricultural pest monitoring instrument",
    figure: "pressure",
    /**
     * PROVENANCE, for whoever replaces this. This is a generated visualisation
     * made 2026-09-15, not a photograph: no ENTOVE node had been built and
     * mounted in a field at that point, and the roadmap's first deployments
     * come with Phase 2 validation. Published as the product image on the
     * owner's decision. Swap it for real field photography as soon as a unit is
     * on a pole — that is the version that should be here.
     */
    photo: {
      src: "/entove-unit.jpg",
      width: 900,
      height: 506,
      altKey: "product.entove.photoAlt",
    },
    noticeKey: "product.entove.notice",
    steps: {
      titleKey: "product.entove.steps.title",
      bodyKey: "how.entove.body",
      figure: "night",
      moreHref: "/how-it-works#entove",
    },
    /**
     * Illustrative, and it says so on the page: no node has been deployed, so
     * there is no real report to show. The season chart (PressureFigure) is not
     * repeated beside it: the report already carries the trend and the
     * threshold, and the chart is on the home and how-it-works pages.
     */
    output: {
      titleKey: "product.entove.output.title",
      bodyKey: "product.entove.output.body",
      figures: ["report"],
    },
    /**
     * Night-flying moths with a commercial pheromone lure in India and a
     * published ICAR / state economic threshold — the pests the existing copy
     * already promises. Fruit flies are left out on purpose: they fly by day,
     * which limit4 calls a secondary capability, and a headline list is not the
     * place to blur that.
     */
    targets: {
      titleKey: "product.entove.targets.title",
      noteKey: "product.entove.targets.note",
      items: [
        { nameKey: "product.entove.target1.name", cropKey: "product.entove.target1.crop" },
        { nameKey: "product.entove.target2.name", cropKey: "product.entove.target2.crop" },
        { nameKey: "product.entove.target3.name", cropKey: "product.entove.target3.crop" },
        { nameKey: "product.entove.target4.name", cropKey: "product.entove.target4.crop" },
      ],
    },
    audience: {
      titleKey: "product.entove.audience.title",
      itemKeys: [
        "product.entove.audience1",
        "product.entove.audience2",
        "product.entove.audience3",
        "product.entove.audience4",
      ],
    },
    faq: [1, 2, 3, 4, 5, 6, 7].map((n) => ({
      qKey: `product.entove.faq.q${n}`,
      aKey: `product.entove.faq.a${n}`,
    })),
    sku: null,
    hsn: null,
    gstRatePct: null,
    warrantyMonths: null,
    priceInr: null,
    published: true,
  },
];

/** Every product the site should render. Swap this for the I03 catalog API. */
export function getProducts(): Product[] {
  return products.filter((p) => p.published);
}

export function getProduct(slug: string): Product | undefined {
  return getProducts().find((p) => p.slug === slug);
}
