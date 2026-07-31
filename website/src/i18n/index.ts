import { en, type UIKey } from "./en";
import { hi } from "./hi";

export const LOCALES = ["en", "hi"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";

const catalogs: Record<Locale, Record<UIKey, string>> = { en, hi };

/** BCP-47 tags for <html lang>, hreflang and schema.org. */
export const HTML_LANG: Record<Locale, string> = { en: "en-IN", hi: "hi-IN" };

/**
 * Resolve the locale from a `[...locale]` rest param. English lives at the site
 * root (param undefined) and Hindi at /hi/, so an unknown value falls back to
 * English rather than 404-ing on a stray path segment.
 */
export function localeFrom(param: string | undefined): Locale {
  return LOCALES.includes(param as Locale) ? (param as Locale) : DEFAULT_LOCALE;
}

/** Translator for a locale. Missing keys are impossible — hi.ts is type-checked
 *  against en.ts — but we return the key itself rather than throwing if one slips
 *  through at runtime, so a typo degrades to visible text, not a blank page. */
export function useTranslations(locale: Locale) {
  const catalog = catalogs[locale] ?? en;
  return function t(key: UIKey): string {
    return catalog[key] ?? en[key] ?? key;
  };
}

/**
 * Build a locale-correct href. `path` is always the canonical English-rooted
 * path ("/products/phytospex"); this prefixes /hi for Hindi.
 * Every internal link goes through this so a page can never leak the visitor
 * back into the wrong language.
 */
export function localePath(locale: Locale, path = "/"): string {
  const clean = "/" + path.replace(/^\/+/, "");
  if (locale === DEFAULT_LOCALE) return clean;
  return clean === "/" ? "/hi/" : `/hi${clean}`;
}

/** The same page in the other locales — for the language switcher and hreflang. */
export function alternates(path: string): Array<{ locale: Locale; href: string; lang: string }> {
  return LOCALES.map((locale) => ({
    locale,
    href: localePath(locale, path),
    lang: HTML_LANG[locale],
  }));
}

/** getStaticPaths entries that generate every page once per locale. */
export function localePaths() {
  return [{ params: { locale: undefined } }, { params: { locale: "hi" } }];
}
