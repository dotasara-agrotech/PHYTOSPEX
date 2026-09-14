# Dotasara Agrotech — public website

Track K of the master program. Static marketing site: **Astro 7, English +
हिन्दी**, and **zero client JavaScript on every page but one**.

That one is `/careers` (K11). Its questions are held by HR in the portal and
edited there, so a static build cannot bake them in without going stale the
first time somebody adds a hiring domain — the page fetches them instead. It is
4.7 kB gzipped, deferred, same-origin, and the page states its content and an
email route before the script runs. CI enforces the split: 23 of 25 built pages
must execute nothing at all, and a second bundle fails the build.

```bash
npm install
npm run dev      # http://localhost:4321
npm run build    # → dist/ (25 pages)
npm run preview  # serve the built output
```

## Why static, and why it matters

`K09` commits to a site that is "discoverable and usable on a 3G phone". That is
a measurable claim, so the build is held to it:

| | measured |
|---|---|
| JS shipped to the browser | **0 files** |
| Home page | 4.2 kB gzipped |
| Hindi home page | 4.8 kB gzipped |
| Whole site (19 pages, both locales) | 284 kB |

No webfont is loaded — the type stack is the platform sans, the same reasoning
the Android app uses for shipping no font files. Anything that would add a
network request to a farmer's page load needs a better argument than "it looks
nicer".

## Design language (K01)

`src/styles/tokens.css` is the "Soil & Sage" palette **copied from the app**
(`android-app/.../ui/theme/Color.kt`, itself sourced from `docs/ARCHITECTURE.md`
§3). Hex values are copied rather than re-picked so the web and the app read as
one company. Typography follows the app's rule: hierarchy comes from light
weights, whitespace and letter-spacing — never bold.

**Two tokens deliberately differ from the app**, because the app's values fail
WCAG AA as web text and `P15` commits to WCAG alignment:

- `--ink-muted` `#8a8172` → `#6a6358` (was 2.9–3.3:1 on our beiges; now 4.5–5.0:1)
- the primary button uses `--sage-dark`, not `--sage` (cream on `--sage` is 3.42:1)

`--link` / `--link-hover` are new, darkened from sage/clay for the same reason.
`--sage` itself is unchanged and still used for graphics, borders and the chart.

Every page in both locales was audited: **all text passes AA, no tap target is
under 24 px, no page scrolls horizontally at 375 px.**

## Product pages are data, not code

`src/data/products.ts` is the catalog. Every product page, nav entry, sitemap URL
and schema.org block is generated from it — no template names PHYTOSPEX. Adding
ENTOVE or OJAS is a record insert.

That file is a stand-in for `I03` (product catalog) in the sales portal, and its
commerce fields (`sku`, `hsn`, `gstRatePct`, `warrantyMonths`) are shaped like
I03's schema so the eventual swap changes the *source*, not the templates:
replace `getProducts()` with a catalog API call.

## i18n

English at `/`, Hindi at `/hi/`. One template serves both via a `[...locale]`
rest param. `src/i18n/hi.ts` is typed against `en.ts`, so **a missing translation
is a build error**, not a silently English page. Adding Marathi/Punjabi/Telugu
(`K03`) is a new catalog file plus a `LOCALES` entry.

## SEO & structured data (K09)

Every page carries a canonical URL, a full `hreflang` set (both locales plus
`x-default`), Open Graph tags and an `Organization` JSON-LD block. Product pages
add `Product` + `BreadcrumbList`; *How it works* adds a locale-aware `HowTo`.
`sitemap-index.xml` and `robots.txt` are generated at build.

All 25 JSON-LD blocks across the 19 pages are validated as parseable with a
`@context` — worth re-running after touching `Base.astro`:

```bash
node -e 'const fs=require("fs"),p=require("path"),f=[];(function w(d){for(const e of fs.readdirSync(d,{withFileTypes:true})){const q=p.join(d,e.name);e.isDirectory()?w(q):e.name.endsWith(".html")&&f.push(q)}})("dist");let n=0,bad=0;for(const x of f)for(const m of fs.readFileSync(x,"utf8").matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)){n++;try{JSON.parse(m[1])}catch(e){bad++;console.log("INVALID",x)}}console.log(n+" blocks, "+bad+" invalid")'
```

## Legal pages (K14)

`/legal` indexes the two policies that exist: a DPDP privacy notice and website
terms of use. Both carry a visible **draft** notice — the entity is not yet
incorporated (`A01`) and neither has been through legal review (`P05`/`P13`).
They describe what we actually do today, which is the honest thing to publish
while the statutory work completes, and must be reissued before orders.

The terms are scoped to the *website*, not a sale — there is no storefront and no
entity to contract as. Section 2 (agricultural information is not professional
advice) is the one that matters most; `A13`'s legal opinion should firm it up.

## What is deliberately not built

- **`K05` enquiry form.** There is nowhere for a lead to land (`I22`/`I04` do not
  exist), and `PLATFORM_ROADMAP` §3 makes Turnstile + phone-OTP + rate limits
  mandatory before a lead is accepted. A form without those either drops what a
  farmer typed or hands us a spam table. The contact page offers direct email,
  which actually reaches a human. Field labels are already written and translated
  under `contact.form.*`; set `leadCapture.endpoint` in `src/data/company.ts` to
  switch it on.
- **`K06`/`K07` checkout and payments.** Blocked on the sales portal (Phase 1) —
  and on certification, below.
- **Commerce legal pages** (refund, shipping, warranty). Nothing to govern until
  there is a checkout; `/legal` says so rather than shipping empty policies.
- **`og:image`.** No social preview image yet — needs a 1200×630 raster, and this
  environment has no SVG→PNG converter and no `sharp`. The only open `K09` item.

## Honesty constraints in the copy

Two things govern the wording and should be revisited when the underlying phases
close:

1. **Standing principle 9** — never overstate measurement confidence. `H07` (lab
   calibration) is open, so nothing claims laboratory accuracy and the limitation
   is stated on the home and product pages.
2. **`P01`/`P02`** — WPC/ETA and BIS certification are open, so the device cannot
   be sold at scale. The site offers pilots, not orders, and publishes no price.

`src/data/company.ts` holds CIN, GSTIN, registered address and phone as `null`
because the entity is not yet incorporated (`A01`). Templates omit null fields
rather than rendering a placeholder — a fabricated registration number on a
privacy policy is worse than an absent one.
