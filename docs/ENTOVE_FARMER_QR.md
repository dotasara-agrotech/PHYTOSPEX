# ENTOVE farmer QR: `dotasaraagrotech.in/t/ENT-NNNNNN`

Every ENTOVE trap carries two QR codes (see `docs/ENTOVE_TECHNICIAN_PORTAL.md`). This is the
**farmer QR**, on the pole: `https://dotasaraagrotech.in/t/ENT-NNNNNN`, where the serial is `ENT-`
and six digits. It never carries the install code.

The same URL does two jobs:

* **App not installed, or too old:** the website shows a page that says what the trap is, how to
  follow it and who to contact.
* **App installed, with the intent filter below:** Android opens the app straight on that trap, as
  a verified App Link. The page is never shown.

## The website page

Source: `website/src/components/TrapLanding.astro`, `website/src/data/trap.ts`,
`website/src/pages/[...locale]/t/`, and two `location` blocks in `website/nginx.conf`.

| URL | Served |
|---|---|
| `/t/ENT-000123`, `/hi/t/ENT-000123` (trailing `/` allowed) | the serial template, with the serial filled in by nginx |
| anything else under `/t/` or `/hi/t/` (`/t/`, `/t/ENT-12`, `/t/ent-000123`, …) | the plain page, which names no serial; status 200 |

The site is static and runs no script, so it builds one template per locale (`t/serial/index.html`)
with `__ENTOVE_SERIAL__` where the serial goes. nginx matches `ENT-[0-9]{6}` and fills the
serial in with `sub_filter`. **Nothing is looked up.** A serial that was never issued gets the same
page as a real one, and the page shows no counts and no trap data.

**What the page shows:** what the trap is, in plain words. A Google Play button. An "Open this trap
in the app" button, for Android Chrome. Two limits ("a monitor, not a pest control" and the
published trend-not-count limit). "Please leave the trap alone". The pilot contact
(support@dotasaraagrotech.in, with the serial in the mail subject).

**What it never shows:** counts or trap data. It describes the trap only in terms already live on
the ENTOVE product page and adds no detail about how the trap works. The page copy is the `trap.*`
keys in `website/src/i18n/{en,hi}.ts` plus one published limit (`product.entove.limit2`).

**Languages:** English and Hindi. Punjabi is planned for this page. But `hi.ts` is typed against
every key in `en.ts`, so a `pa` locale means translating the whole site (about 480 keys), plus
routing changes in `i18n/index.ts` and `astro.config.mjs`. That is its own piece of work (`K03`).

**Search:** the pages are `noindex` and left out of the sitemap.

**CI:** the website job's image step checks that each serial URL comes back filled in with no token
left over, and that each malformed URL returns the plain page, naming no serial.

### The two links on the page

* **Google Play:**
  `https://play.google.com/store/apps/details?id=com.dotasara.phytospex&referrer=utm_source%3Dentove_qr%26utm_medium%3Dpole%26utm_content%3DENT-000123`.
  Play passes `referrer` to the app on first launch through the
  [Install Referrer API](https://developer.android.com/google/play/installreferrer). So a farmer who
  installs from this page can land on the trap without scanning again (a deferred deep link).
* **Open in the app** (shown only with a serial):
  `intent://dotasaraagrotech.in/t/ENT-000123#Intent;scheme=https;package=com.dotasara.phytospex;S.browser_fallback_url=<the Play URL above>;end`.
  Chrome on Android opens the app on the App Link. It falls back to Play when the app is missing or
  doesn't handle the link yet, which is the case today. Other browsers ignore `intent:` links, so
  Play is the main button.

## What the app needs (not built yet)

This is for the ENTOVE screens planned for early 2027 behind a flag
(`research/ENTOVE_android_app_plan.md`, `entove_join`). This change touches nothing in
`android-app/`.

### 1. Intent filter

Add it to the activity that handles navigation (today `MainActivity` in
`android-app/app/src/main/AndroidManifest.xml`):

```xml
<intent-filter android:autoVerify="true">
    <action android:name="android.intent.action.VIEW" />
    <category android:name="android.intent.category.DEFAULT" />
    <category android:name="android.intent.category.BROWSABLE" />
    <data android:scheme="https" />
    <data android:host="dotasaraagrotech.in" />
    <data android:pathPrefix="/t/ENT-" />
</intent-filter>
```

* **Host:** the apex, because that is what the QR carries. Add a second `<data android:host="www.dotasaraagrotech.in" />`
  only if the app should also handle links that people copy from the site (the site's canonical URLs
  use `www`).
* **Path:** `pathPrefix` because the manifest has no regex. The app must still check the whole
  path against `^/t/ENT-[0-9]{6}/?$` and treat anything else as "no serial". `/hi/t/…` links stay
  in the browser, which is fine: they only come from the site's language switcher.
* **Handling:** read `intent.data` in `onCreate` and `onNewIntent` and route to `entove_join` with
  the serial. Then go through the normal join (confirm the village, coarse-location check, FPO
  approval beyond 5 km).
* **Feature flag off:** if ENTOVE is off for this build or user, open the app home. Don't bounce
  the link back to the browser, because Android would just send it to the app again.

### 2. Digital Asset Links: already live

`https://dotasaraagrotech.in/.well-known/assetlinks.json` already returns 200 with
`delegate_permission/common.handle_all_urls` for `com.dotasara.phytospex` and two SHA-256
fingerprints (checked 2026-12-11). So `autoVerify` should pass on the apex as soon as the filter
ships.

That file is **not served by the website image**, and nothing in this repo produces it. Something
in front of the site answers `/.well-known/` (its headers differ from nginx's). Before release:

* check that one of the two fingerprints is the Play App Signing key (Play Console → App integrity),
  not only the upload key;
* write down where the file is served from, so a load-balancer change cannot drop it.

### 3. Deferred link from install

On first launch, read the Install Referrer. If `utm_source=entove_qr` and `utm_content` matches
the serial pattern, open `entove_join` for that serial once.

### Testing

```bash
adb shell pm get-app-links com.dotasara.phytospex     # dotasaraagrotech.in: verified
adb shell am start -a android.intent.action.VIEW -d "https://dotasaraagrotech.in/t/ENT-000123"
adb shell pm verify-app-links --re-verify com.dotasara.phytospex
```
