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
 * ── Where this data will actually live ──────────────────────────────────────
 * This file is a stand-in for `I03 Product catalog` in the sales portal. The
 * commerce fields below (hsn, gstRatePct, warrantyMonths, sku) are deliberately
 * shaped like I03's schema so the eventual swap is a change of *source*, not of
 * templates: replace `getProducts()` with a fetch of the catalog API and every
 * page keeps working. Until I03 exists, this is the single source of truth.
 */

export type ProductStatus = "available" | "in-development";

export interface SpecGroup {
  /** i18n key for the group heading, e.g. "spec.optics" */
  labelKey: string;
  rows: Array<{ labelKey: string; value: string }>;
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
  specs: SpecGroup[];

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
    specs: [
      {
        labelKey: "spec.group.optics",
        rows: [
          { labelKey: "spec.method", value: "Vis–NIR diffuse reflectance" },
          { labelKey: "spec.wavelengths", value: "405 · 470 · 530 · 590 · 660 · 740 · 850 · 940 nm" },
          { labelKey: "spec.detector", value: "Photodiode + 24-bit ADC" },
          { labelKey: "spec.reference", value: "White / dark reference calibration" },
        ],
      },
      {
        labelKey: "spec.group.electronics",
        rows: [
          { labelKey: "spec.mcu", value: "ESP32-S3" },
          { labelKey: "spec.construction", value: "3-board stack" },
          { labelKey: "spec.power", value: "18650 Li-ion, USB-C charging" },
          { labelKey: "spec.connectivity", value: "Wi-Fi (SoftAP) + Bluetooth LE" },
        ],
      },
      {
        labelKey: "spec.group.software",
        rows: [
          { labelKey: "spec.app", value: "Android (English / हिन्दी)" },
          { labelKey: "spec.offline", value: "Full offline operation" },
          { labelKey: "spec.updates", value: "Signed over-the-air firmware updates" },
          { labelKey: "spec.export", value: "PDF / CSV / Soil Health Card export" },
        ],
      },
    ],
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
