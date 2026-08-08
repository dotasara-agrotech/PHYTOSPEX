// B02 — the enrolment payload every staff portal hands to its sign-in screen.
//
// All three portals were building this object themselves, and they had already
// drifted: two returned the raw otpauth URI as visible text, one did not, and
// each wrote its own instruction sentence. None of them returned a QR code, so
// "Scan this in your authenticator app" was advice the response made impossible
// to follow — there was nothing to scan, only 32 base32 characters to retype.
//
// Building it once here means enrolment looks the same in the grower, HR and
// sales portals, and a phrasing or format fix lands in all three.
//
// What the client gets, and why each part is there:
//   qrSvg   — the thing people actually use; rendered locally, never by a
//             third-party QR service, because the URI contains a working
//             second factor and would otherwise sit in someone else's logs.
//   secret  — the manual fallback, grouped in fours. Some devices cannot scan.
//   otpauth — the raw URI, for a password manager that accepts one directly.
//   issuer  — what the account will be called in the app, so the screen can say
//             so before the person commits to it.

const totp = require("./totp");
const qr = require("./qr");

/** Default label; each portal passes its own so one person can hold three. */
const DEFAULT_ISSUER = "Dotasara Agrotech";

function enrolmentPayload(secret, { account, issuer = DEFAULT_ISSUER } = {}) {
  const otpauth = totp.otpauthUri(secret, { account, issuer });
  return {
    qrSvg: qr.svg(otpauth, {
      size: 220,
      label: `QR code to add ${account} to your authenticator app`,
    }),
    secret: totp.formatSecret(secret),
    otpauth,
    issuer,
    account,
    message: "Scan the QR code with your authenticator app, then enter the 6-digit code it shows.",
  };
}

module.exports = { enrolmentPayload, DEFAULT_ISSUER };
