/**
 * ENTOVE farmer QR — the sticker on a trap's pole.
 *
 * The QR carries `https://dotasaraagrotech.in/t/ENT-NNNNNN` (docs/API_CONTRACT.md
 * Part G). This site is static and ships zero JavaScript, so it cannot build a
 * page per serial and will not read the serial in the browser. Instead the
 * build emits ONE template per locale with SERIAL_TOKEN where the serial goes,
 * and nginx serves that template for any well-formed serial with the token
 * replaced (`sub_filter`, see nginx.conf). A malformed or missing serial gets
 * the plain `/t/` page, which never mentions one. Nothing is looked up: the
 * page is the same for a trap that exists and one that does not.
 *
 * KEEP SERIAL_PATTERN, THE NGINX LOCATIONS AND docs/ENTOVE_FARMER_QR.md IN STEP.
 */

/** Replaced by nginx with the serial from the URL. Letters, digits and
 *  underscores only, so it survives attribute and URL encoding unchanged. */
export const SERIAL_TOKEN = "__ENTOVE_SERIAL__";

/** `ENT-` and six digits — the same rule nginx matches. Documentation only:
 *  the browser never runs it. */
export const SERIAL_PATTERN = /^ENT-[0-9]{6}$/;

/** The Play listing of the existing farmer app (renamed Dotasara Agrotech). */
export const APP_PACKAGE = "com.dotasara.phytospex";

/** The App Link host. The apex, not www: it is what the QR carries and what
 *  the app's intent filter must name. */
export const APP_LINK_HOST = "dotasaraagrotech.in";

/**
 * Google Play, with an install referrer. Play hands `referrer` to the app
 * through the Install Referrer API on first launch, so a farmer who installs
 * from this page can land on the right trap without scanning again (the app
 * side is documented in docs/ENTOVE_FARMER_QR.md, not built yet).
 */
export function playUrl(serial: string | null): string {
  const referrer = ["utm_source=entove_qr", "utm_medium=pole", ...(serial ? [`utm_content=${serial}`] : [])].join("&");
  return `https://play.google.com/store/apps/details?id=${APP_PACKAGE}&referrer=${encodeURIComponent(referrer)}`;
}

/**
 * Chrome on Android: open the App Link inside the app, and fall back to Play
 * when the app is missing or does not handle the link yet (today's app does
 * not). Other browsers ignore `intent:` links, which is why Play is the
 * primary button and this one is secondary.
 */
export function openInAppUrl(serial: string): string {
  return (
    `intent://${APP_LINK_HOST}/t/${serial}#Intent;scheme=https;package=${APP_PACKAGE};` +
    `S.browser_fallback_url=${encodeURIComponent(playUrl(serial))};end`
  );
}
