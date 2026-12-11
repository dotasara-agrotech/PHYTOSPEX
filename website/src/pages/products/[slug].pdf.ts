/**
 * K17 — the printable spec sheet, generated from the catalogue record.
 *
 * WHY IT IS BUILT HERE AND NOT WRITTEN BY HAND
 * A spec sheet kept as a separate PDF drifts from the website the first time a
 * wavelength changes and only one of the two is updated. A dealer then quotes
 * from a sheet the site contradicts. This endpoint renders from `getProducts()`
 * — the same array `[...locale]/products/[slug].astro` renders — so the sheet
 * and the page cannot disagree: they are the same data, generated in the same
 * build, and a change to one is a change to both.
 *
 * WHY IT IS A BUILD ARTEFACT
 * The site is `output: "static"` and ships zero JavaScript (K09, enforced in
 * CI). There is no server to generate a PDF on request, so Astro prerenders
 * this endpoint to a real file in `dist/` that the CDN serves like any other
 * asset. The payload budget is unaffected: a sheet is a few kB and the budget
 * counts JS files and total site size, both of which this leaves comfortable.
 *
 * WHY ENGLISH ONLY
 * shared/pdf uses the base-14 PDF fonts, which every reader has without
 * embedding anything — and which are WinAnsi, so they cannot represent
 * Devanagari. `win()` strips it: "तरंगदैर्ध्य" becomes an empty string. A Hindi
 * sheet would therefore be a document of blank labels, which is worse than an
 * English one a Hindi reader can still hand to a supplier. The Hindi page links
 * to this same file and says it is in English.
 *
 * A real Hindi sheet needs an embedded Unicode font and a CID map — see the
 * header of shared/pdf/doc.js. That is a font-shipping decision, not a
 * templating one, and it is not made here.
 */
import type { APIRoute } from "astro";
import { getProducts } from "../../data/products";
import { useTranslations, DEFAULT_LOCALE } from "../../i18n";
import { company } from "../../data/company";

// shared/pdf is CommonJS and lives outside the Astro root.
//
// A plain `import` of it builds fine — Rollup handles the CJS interop — but
// throws "require is not defined" under `astro dev`, where Vite serves the file
// as ESM without transforming it. The result was a site whose spec-sheet link
// 500s for anyone working on it locally while passing every build.
//
// Node's own loader has no such problem, and this module only ever runs in
// Node: at build time to prerender the file, and in dev to serve it. The path
// is resolved from the package directory rather than `import.meta.url`, because
// Vite rewrites that to the bundled chunk's location during a build.
import { createRequire } from "node:module";
import path from "node:path";

const nodeRequire = createRequire(import.meta.url);
const layout = nodeRequire(path.resolve(process.cwd(), "../shared/pdf/layout.js"));

/**
 * Text on its way into the PDF must survive WinAnsi, and must do so VISIBLY.
 *
 * The first build of this sheet rendered "Works entirely offline; English and
 * throughout" — a broken sentence, because the ENGLISH copy contains "हिन्दी"
 * and `win()` deletes what it cannot encode. Silent deletion is the worst
 * possible behaviour here: the sheet still looks finished, and the missing word
 * is only obvious to someone who knows what it should have said.
 *
 * So: substitute the tokens we know about, then FAIL THE BUILD if anything
 * un-encodable is left. A future string with an unmapped script stops the build
 * and a human decides what the printed sheet should say, rather than a dealer
 * receiving a sentence with a hole in it.
 */
const PRINT_SUBSTITUTIONS: Array<[RegExp, string]> = [
  [/हिन्दी/g, "Hindi"],
];

/** What win() converts rather than drops — see shared/pdf/doc.js. */
const CONVERTED = /[₹–—''""]/g;
/** What WinAnsi can represent at all. */
const UNENCODABLE = /[^\n\x20-\x7E\xA0-\xFF]/;

function printable(input: string): string {
  let out = input;
  for (const [pattern, replacement] of PRINT_SUBSTITUTIONS) out = out.replace(pattern, replacement);
  const leftover = out.replace(CONVERTED, "");
  if (UNENCODABLE.test(leftover)) {
    const bad = [...leftover].filter((ch) => UNENCODABLE.test(ch)).join("");
    throw new Error(
      `K17 spec sheet: "${input}" contains characters the base-14 PDF fonts cannot encode (${bad}). `
      + "They would be silently deleted, leaving a sentence with a hole in it. Add a mapping to "
      + "PRINT_SUBSTITUTIONS in this file, or embed a Unicode font (see shared/pdf/doc.js).",
    );
  }
  return out;
}

export function getStaticPaths() {
  return getProducts().map((product) => ({
    params: { slug: product.slug },
    props: { product },
  }));
}

export const GET: APIRoute = ({ props }) => {
  const { product } = props as { product: ReturnType<typeof getProducts>[number] };
  // The spec sheet is English (see the header), so it uses the English catalog
  // regardless of which page linked to it.
  const t = useTranslations(DEFAULT_LOCALE);

  const doc = layout.newDocument();

  layout.letterhead(
    doc,
    {
      legalName: company.legalName,
      // Nulls are passed through deliberately: company.ts keeps CIN, GSTIN and
      // the registered address null until incorporation (A01), and letterhead()
      // omits any line it is not given. A spec sheet carrying an invented
      // registered address would be worse than one carrying none.
      address: company.registeredAddress,
      cin: company.cin,
      gstin: company.gstin,
      email: company.email,
      phone: company.phone,
      website: company.domain,
    },
    {
      title: printable(product.name).toUpperCase(),
      subtitle: product.specs.length > 0 ? "Product specification" : "Product summary",
      meta: [
        ["Status", product.status === "available" ? "Available" : "In development"],
        ["Issued", layout.longDate(layout.today())],
        ...(product.sku ? [["SKU", product.sku] as [string, string]] : []),
      ],
    },
  );

  layout.para(doc, printable(t(product.taglineKey as never)), { size: 10.5, font: "F2" });
  for (const key of product.bodyKeys) layout.para(doc, printable(t(key as never)));

  // --- what it does -------------------------------------------------------
  if (product.benefitKeys.length) {
    layout.heading(doc, "What it does", { rule: true });
    layout.list(doc, product.benefitKeys.map((k) => printable(t(k as never))));
  }

  // --- what it does not do ------------------------------------------------
  if (product.limitKeys.length) {
    layout.heading(doc, "What it does not do", { rule: true });
    layout.list(doc, product.limitKeys.map((k) => printable(t(k as never))));
  }

  // --- what it is aimed at, and for whom ----------------------------------
  // The page's in-use sections that a dealer would quote from. The figures and
  // the questions stay on the web: the sheet specifies, the page explains.
  if (product.targets) {
    layout.heading(doc, printable(t(product.targets.titleKey as never)), { rule: true });
    layout.list(
      doc,
      product.targets.items.map((i) => printable(`${t(i.nameKey as never)} (${t(i.cropKey as never)})`)),
    );
    layout.para(doc, printable(t(product.targets.noteKey as never)));
  }
  if (product.audience) {
    layout.heading(doc, printable(t(product.audience.titleKey as never)), { rule: true });
    layout.list(doc, product.audience.itemKeys.map((k) => printable(t(k as never))));
  }

  // --- specifications -----------------------------------------------------
  // One table per group, exactly the grouping the page renders as cards.
  for (const group of product.specs) {
    layout.heading(doc, printable(t(group.labelKey as never)), { rule: true });
    layout.table(
      doc,
      [
        { label: "Parameter", width: 2, sortable: false },
        { label: "Specification", width: 3, sortable: false },
      ],
      group.rows.map((row) => [printable(t(row.labelKey as never)), printable(row.value)]),
      { size: 8.5 },
    );
  }

  // --- commerce facts, only the ones that exist ---------------------------
  // Same rule the page follows: null means "not settled", and inventing a
  // number on a document a dealer may quote from is worse than omitting it.
  const commerce: Array<[string, string]> = [];
  if (product.hsn) commerce.push(["HSN code", product.hsn]);
  if (product.gstRatePct != null) commerce.push(["GST rate", `${product.gstRatePct}%`]);
  if (product.warrantyMonths) commerce.push(["Warranty", `${product.warrantyMonths} months`]);
  commerce.push(["Price", product.priceInr != null ? `Rs. ${layout.inr(product.priceInr)}` : "On request"]);

  layout.heading(doc, "Commercial", { rule: true });
  layout.fields(doc, commerce);

  layout.callout(
    doc,
    product.status === "available"
      ? "Specifications are subject to change as the product is improved. Confirm the current revision when ordering."
      : "This product is in development. The specification above describes the design as it stands and will change "
        + "before release — it is not a commitment to deliver these figures.",
    { tone: product.status === "available" ? "neutral" : "warn" },
  );

  layout.footer(doc, `${company.legalName} · ${product.name} specification · ${layout.longDate(layout.today())}`);

  const pdf = doc.build();
  return new Response(pdf, {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `inline; filename="${product.slug}-specification.pdf"`,
    },
  });
};
