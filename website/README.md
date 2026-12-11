# Dotasara Agrotech — public website

Track K of the master program. Static marketing site: **Astro 7, English +
हिन्दी**, and **zero client JavaScript on every page but one**.

That one is `/careers` (K11). Its questions are held by HR in the portal and
edited there, so a static build cannot bake them in without going stale the
first time somebody adds a hiring domain — the page fetches them instead. It is
4.7 kB gzipped, deferred, same-origin, and the page states its content and an
email route before the script runs. CI enforces the split: 31 of 33 built pages
must execute nothing at all, and a second bundle fails the build.

```bash
npm install
npm run dev      # http://localhost:4321
npm run build    # → dist/ (33 pages)
npm run preview  # serve the built output
```

## Why static, and why it matters

`K09` commits to a site that is "discoverable and usable on a 3G phone". That is
a measurable claim, so the build is held to it:

| | measured | CI gate |
|---|---|---|
| JS shipped to the browser | **1 file** (`careers.js`, `/careers` only) | 8 kB gzipped |
| Home page | 7.3 kB gzipped (+ 2 photos, see below) | 12 kB |
| Hindi home page | 8.2 kB gzipped | — |
| Whole site (33 pages, both locales) | **756 kB** | 800 kB |

Re-measure after anything that adds a page or an asset — these were written at
19 pages and 284 kB and were two products and two photographs out of date before
anybody looked. **44 kB of headroom** (2026-12-11). The four farmer-QR pages
(below) cost 55 kB, and were paid for by re-saving the three PNG marks as
palette PNGs: they hold 64 colours each, so the pixels are identical and the
files are 50 kB smaller. `logo-full.png` is in every page's footer, so that also
took 26 kB off every first load.

The home page now carries those photographs too — one eager in the hero, one
lazy in the instruments row — so its *document* is 7.3 kB but its full first
load is closer to 115 kB. That is a deliberate trade, not an oversight: a
hardware company whose home page shows no hardware was the thing being fixed.
Both pages reference the **same two files** the product pages do, so the site
total does not move and a visitor arriving via a product page has them cached.
The gzipped-document budget above is what CI enforces; it does not see images,
so watch this paragraph rather than the gate if the page starts feeling heavy. The next one needs a tool that can write WebP: this environment has
only `sips`, which reads WebP but cannot write it, and no `cwebp`, ImageMagick
or `sharp`.

### Do not measure this with `du`

The total is **real bytes**, summed by Node. It was `du -sk dist` until
2026-09-15, when that failed a PR at 836 kB which measured 728 kB on the
author's laptop — while the site itself was 651 kB. `du` reports disk
*allocation*: on the runner's ext4 every file rounds up to a 4 kB block (+77 kB
over 42 files) and every directory costs a 4 kB inode (+108 kB over 27). Astro
emits one directory per page, so the old gate charged 4 kB for a page existing
before weighing any of its content, drifted with page count rather than payload,
and could not be reproduced locally because APFS allocates differently.

`K09` promises a site "discoverable and usable on a 3G phone" — a claim about
what a phone downloads. Block padding and inodes are not downloaded. The 800 kB
threshold is unchanged; it now measures the thing it was always meant to.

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
and schema.org block is generated from it — no template names PHYTOSPEX.

ENTOVE was the first record inserted after PHYTOSPEX, and the rule half held: no
template had learned a product *name*, but four things the single record had been
allowed to leave implicit were hard-coded in the template and had to become
fields — `category` (the Product JSON-LD said "soil testing instrument" for
everything), `figure` (every product rendered the soil reflectance curve),
`noticeKey` (the pre-order notice named PHYTOSPEX's lab-validation gate; ENTOVE's
are WPC/ETA and BIS) and `photo`. A fifth, `limitKeys`, is new — see *Honesty
constraints* below. The file's header records this. Adding OJAS should now
genuinely be an insert.

That file is a stand-in for `I03` (product catalog) in the sales portal, and its
commerce fields (`sku`, `hsn`, `gstRatePct`, `warrantyMonths`) are shaped like
I03's schema so the eventual swap changes the *source*, not the templates:
replace `getProducts()` with a catalog API call.

## i18n

English at `/`, Hindi at `/hi/`. One template serves both via a `[...locale]`
rest param. `src/i18n/hi.ts` is typed against `en.ts`, so **a missing translation
is a build error**, not a silently English page. Adding Marathi/Punjabi/Telugu
(`K03`) is a new catalog file plus a `LOCALES` entry — and, because of that
typing, a translation of every key, plus the `/hi`-specific routing in
`i18n/index.ts` and `astro.config.mjs`. That is why the farmer-QR page, which
wants Punjabi, ships in English and Hindi for now.

## SEO & structured data (K09)

Every page carries a canonical URL, a full `hreflang` set (both locales plus
`x-default`), Open Graph tags and an `Organization` JSON-LD block. Product pages
add `Product` + `BreadcrumbList`; *How it works* adds one locale-aware `HowTo`
per instrument — two of them, rather than one spanning both, because nobody
calibrates a spectrometer and then mounts a pest trap as a single procedure.
`sitemap-index.xml` and `robots.txt` are generated at build.

All 41 JSON-LD blocks across the 27 pages are validated as parseable with a
`@context` — worth re-running after touching `Base.astro`:

```bash
node -e 'const fs=require("fs"),p=require("path"),f=[];(function w(d){for(const e of fs.readdirSync(d,{withFileTypes:true})){const q=p.join(d,e.name);e.isDirectory()?w(q):e.name.endsWith(".html")&&f.push(q)}})("dist");let n=0,bad=0;for(const x of f)for(const m of fs.readFileSync(x,"utf8").matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)){n++;try{JSON.parse(m[1])}catch(e){bad++;console.log("INVALID",x)}}console.log(n+" blocks, "+bad+" invalid")'
```

## Legal pages (K14)

`/legal` indexes the two policies that exist: a DPDP privacy notice and website
terms of use. Both carry a visible **draft** notice — statutory registrations
are still in progress and neither policy has been through legal review
(`P05`/`P13`).
They describe what we actually do today, which is the honest thing to publish
while the statutory work completes, and must be reissued before orders.

The terms are scoped to the *website*, not a sale — there is no storefront and no
entity to contract as. Section 2 (agricultural information is not professional
advice) is the one that matters most; `A13`'s legal opinion should firm it up.

## The ENTOVE farmer QR (`/t/ENT-NNNNNN`)

The sticker on every trap's pole points at `dotasaraagrotech.in/t/<serial>`. One
template per locale is built with a token where the serial goes, and nginx fills
it in for a well-formed serial; anything else under `/t/` gets a plain page that
names no serial. No lookup, no counts, no trap data, no script, `noindex`. How it
works, what it may and may not say, and the intent filter the app will need:
`docs/ENTOVE_FARMER_QR.md`.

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
- **A site-wide `og:image`.** Partly closed. The PHYTOSPEX product page now
  previews as a large card carrying its own photograph — the *same* 900×675 file
  the page renders, rather than a second 1200×630 crop charged to the payload
  budget. Every other page still previews as the square mark on a `summary`
  card, which is deliberate: a shared preview image would put one product's
  photograph on the careers page and on the other product's page. What is still
  missing is a neutral company-level 1200×630 raster, and this environment still
  has no SVG→PNG converter and no `sharp`.

## Honesty constraints in the copy

Four things govern the wording. The first two should be revisited when the
underlying phases close; the last two are standing:

1. **Standing principle 9** — never overstate measurement confidence. `H07` (lab
   calibration) is open, so nothing claims laboratory accuracy and the limitation
   is stated on the home and product pages.
2. **`P01`/`P02`** — WPC/ETA and BIS certification are open, so neither device
   can be sold at scale. The site offers pilots, not orders, and publishes no
   price. ENTOVE carries a cellular radio, so its notice names WPC/ETA and BIS
   specifically; PHYTOSPEX's also names lab validation (`H07`).

3. **ENTOVE is published as features only, and its limits are the product.** Its
   dossier is classified *Confidential — engineering & commercial*: the compute
   architecture, the detection model, the emitter wavelengths, the capture
   subsystem, the indexed cost structure and the go-to-market are all omitted,
   and `specs: []` on its catalogue record is what omits them. The difference
   between its page and PHYTOSPEX's — which does publish its internals, a
   decision taken separately and long live — is intentional, not an oversight.

   Its six `limitKeys` are not caveats appended to a claim, they *are* the
   claim, and they are load-bearing: it monitors and does not control; it
   reports a relative pressure trend and never a per-plant or per-acre density;
   whole classes of pest (sucking, sub-canopy, soil, larval) never reach it;
   weakly phototactic day-fliers are variant-dependent and secondary; bycatch
   including beneficials is counted and reported rather than dropped; and the
   advice is CIB&RC-label-aligned decision support routed through SAU/KVK/NPSS,
   never an independent prescription. They render on the page *and* on the
   printed sheet, so a dealer cannot quote the optimistic half.

4. **Imagery must be of real hardware.** `src/components/SpectrumFigure.astro`
   and `PressureFigure.astro` are diagrams rather than product shots because for
   a long time no finished unit had been photographed, and a rendered mock-up of
   hardware still in field validation would misrepresent it. That rule did not
   lapse when real photography arrived: `phytospex-unit.jpg` is a photograph of
   a built unit, and anything that is a render or a generated image must be
   labelled as one on the page or must not be published.

`src/data/company.ts` holds CIN, GSTIN, registered address and phone as `null`
because they have not been supplied here yet. Templates omit null fields rather
than rendering a placeholder — a fabricated registration number on a privacy
policy is worse than an absent one.

**This is now an open item rather than a deferred one.** The entity is
incorporated and the registered name carries *Private Limited*; a company
trading under that name is expected to show its CIN and registered office, and
the DPDP notice names a data fiduciary a person is entitled to be able to write
to. Fill the three fields in and every page and PDF picks them up.

`legalName` and `displayName` are separate for a reason: the first is the
registered entity and belongs in the copyright line, the printed sheet's issuing
block and schema.org `legalName`; the second is the brand and belongs in page
titles, `og:site_name` and the logo's alt text. `PHYTOSPEX · Dotasara Agrotech
Private Limited` is a worse browser tab and a worse search result, and a
`<title>` is not a legal statement.
