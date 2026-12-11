// @ts-check
import { defineConfig } from "astro/config";
import sitemap from "@astrojs/sitemap";

/**
 * Dotasara Agrotech — public website (Track K).
 *
 * Static output on purpose: every page is HTML on disk, served from a CDN, with
 * no client JS unless a component explicitly asks for it. That is what makes
 * K09 ("discoverable and usable on a 3G phone") achievable rather than aspirational.
 *
 * i18n: English at `/`, Hindi at `/hi/`. Pages use a `[...locale]` rest param so
 * one template serves both locales — see src/pages/[...locale]/index.astro.
 */
export default defineConfig({
  site: "https://www.dotasaraagrotech.in",
  output: "static",
  i18n: {
    defaultLocale: "en",
    locales: ["en", "hi"],
    routing: { prefixDefaultLocale: false },
  },
  integrations: [
    sitemap({
      i18n: { defaultLocale: "en", locales: { en: "en-IN", hi: "hi-IN" } },
      // The ENTOVE farmer QR pages (/t/, and the /t/serial template nginx
      // fills in) are noindex: they exist for somebody standing at a trap.
      filter: (page) => !/^\/(hi\/)?t\//.test(new URL(page).pathname),
    }),
  ],
  build: { inlineStylesheets: "auto" },
  compressHTML: true,
});
