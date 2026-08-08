#!/usr/bin/env node
// B16 — secret scanning.
//
// Written rather than pulled in because it has to be RUNNABLE, not just
// configured: CI cannot be exercised until the branch is pushed, and a gate
// nobody has watched fail is decoration. This one was validated against a real
// leak in this repository — a live Gemini API key baked into a committed
// `BuildConfig.java` — before that leak was cleaned up.
//
//   node scripts/ops/check-secrets.js            # tracked files in the worktree
//   node scripts/ops/check-secrets.js --staged   # only what is about to be committed
//   node scripts/ops/check-secrets.js --history  # every blob in every commit (slow)
//   node scripts/ops/check-secrets.js --ci       # terse output, non-zero on any finding
//
// Exit 0 clean · 1 findings · 2 could not run.
//
// It is deliberately high-precision rather than exhaustive: a scanner that
// cries wolf gets switched off, and a switched-off scanner is worse than none
// because it is still on the checklist. Anything matched here should be a real
// credential nearly every time.

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const args = process.argv.slice(2);
const CI = args.includes("--ci");
const STAGED = args.includes("--staged");
const HISTORY = args.includes("--history");

const repoRoot = (() => {
  try { return execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim(); }
  catch { console.error("Not a git repository."); process.exit(2); }
})();

// ── rules ────────────────────────────────────────────────────────────────────
// `name` is what gets printed, so it must say what to DO about it.
const RULES = [
  {
    // Exactly 39 characters: "AIza" + 35. The trailing lookahead is used
    // instead of \b because the character class contains "-", and \b after a
    // hyphen does not mean what you want it to.
    name: "Google API key (AIza…)",
    re: /\bAIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/g,
  },
  {
    // The format Google issues for Gemini API keys today. The older AIza rule
    // does NOT match it — a first pass over this repo with only the AIza
    // pattern reported "clean" while a live key sat in a committed file.
    name: "Google/Gemini API key (AQ.…)",
    re: /\bAQ\.[A-Za-z0-9_-]{30,}\b/g,
  },
  { name: "AWS access key id", re: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: "GitHub token", re: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/g },
  { name: "Slack token", re: /\bxox[baprs]-[0-9A-Za-z-]{10,}/g },
  { name: "Stripe live key", re: /\bsk_live_[0-9a-zA-Z]{16,}\b/g },
  { name: "Private key block", re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/g },
  { name: "JSON Web Token", re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
  {
    name: "Google service-account JSON",
    re: /"type"\s*:\s*"service_account"/g,
  },
  {
    // Generic, and the one that would produce noise if left unqualified, so the
    // value must look like a real secret: 12+ chars, not an obvious placeholder,
    // and not an env-var reference like process.env.FOO or ${FOO}.
    //
    // `lowConfidence` keeps it out of test files and docs. A test suite is MADE
    // of fake credentials — "staff-password-1234" is the point of it — and on
    // first run this rule produced 18 such hits against 1 real key. That ratio
    // is how a scanner gets switched off, and a switched-off scanner is worse
    // than none because it stays on the checklist. The high-confidence rules
    // above still apply everywhere, so a genuine AWS key committed inside a
    // test is still caught.
    name: "Hard-coded credential assignment",
    re: /\b(?:password|passwd|secret|api[_-]?key|apikey|auth[_-]?token|access[_-]?token|private[_-]?key)\s*[:=]\s*["'`]([^"'`\n]{12,})["'`]/gi,
    valueGroup: 1,
    lowConfidence: true,
  },
];

/** Files whose whole purpose involves fake credentials. */
const FIXTURE = /(?:^|\/)(?:tests?|__tests__|spec|mock|mocks|fixtures?|seed(?:\.js)?|examples?)(?:\/|\.|$)|\.(?:test|spec)\.[jt]s$|(?:^|\/)docs\/|\.md$/i;

// Values that are obviously not live credentials. Kept narrow and explicit —
// each entry is a claim that this string can never be a real secret.
const PLACEHOLDER = /^(?:change[-_]?me|replace[-_]?me|your[-_]|example|placeholder|dummy|sample|test|fake|redacted|xxx+|\.{3}|\$\{|process\.env\.|<[^>]+>|\*+$)/i;
const PLACEHOLDER_CONTAINS = /(?:replace[-_]?me|change[-_]?me|placeholder|ci-placeholder|example\.com|your-[a-z]|xxxxx|openssl rand|\$\(|\$\{|process\.env\.)/i;

// Documented, deliberate exceptions. Each MUST carry a reason — an allowlist
// without justification is just a way to make a scanner agree with you.
const ALLOW = [
  {
    match: /DEVICE_AP_PASSPHRASE|ap_?passphrase|"phytospex"/i,
    why: "The device hotspot passphrase is a documented default ('phytospex'), not a leaked secret. Tracked as an open question in docs/MEMORY.md — randomising it per device is a firmware change, not a scanning problem.",
  },
  {
    match: /FACTORY_SALT-REPLACE-ME|PHYTOSPEX-FACTORY-SALT/i,
    why: "Explicit placeholder for the factory provisioning salt; the real value is supplied by CI secrets.",
  },
];

// A line carrying this marker is not scanned. It exists for exactly one case:
// the self-test fixtures below, which are credential-SHAPED by construction —
// being the right shape is what makes them a test. Without the marker this
// scanner reports its own fixtures, twelve times, and the first CI run is red
// for something that is not a leak. Use it nowhere else: a marker sitting on a
// real key is a lie you have committed to the repository.
const IGNORE_LINE = /secret-scan:\s*ignore/;

// Paths never worth scanning. node_modules is excluded because a dependency's
// own test fixtures are not this repository's secrets.
const SKIP_DIR = /(?:^|\/)(?:node_modules|\.git|dist|build\/intermediates|\.pio|\.gradle)(?:\/|$)/;
const SKIP_EXT = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".svg", ".pdf",
  ".zip", ".gz", ".tar", ".jar", ".apk", ".dex", ".class", ".so", ".bin",
  ".woff", ".woff2", ".ttf", ".otf", ".mp4", ".wav",
]);

const MAX_BYTES = 2 * 1024 * 1024;

function gitFiles() {
  const cmd = STAGED
    ? ["diff", "--cached", "--name-only", "--diff-filter=ACM"]
    : ["ls-files"];
  return execFileSync("git", cmd, { cwd: repoRoot, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .split("\n").filter(Boolean);
}

const isAllowed = (line) => ALLOW.find((a) => a.match.test(line));

function scanText(text, origin, findings) {
  const lines = text.split("\n");
  const isFixture = FIXTURE.test(origin);
  for (const rule of RULES) {
    if (rule.lowConfidence && isFixture) continue;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.length > 4000) continue;              // minified bundle: not worth it
      if (IGNORE_LINE.test(line)) continue;
      rule.re.lastIndex = 0;
      let m;
      while ((m = rule.re.exec(line)) !== null) {
        const value = rule.valueGroup ? m[rule.valueGroup] : m[0];
        if (rule.valueGroup && (PLACEHOLDER.test(value) || PLACEHOLDER_CONTAINS.test(value))) continue;
        const allow = isAllowed(line);
        if (allow) continue;
        findings.push({
          origin, line: i + 1, rule: rule.name,
          // Never print the whole thing: this output lands in CI logs, which is
          // one of the places a secret should not be republished.
          preview: `${value.slice(0, 6)}…${value.slice(-3)} (${value.length} chars)`,
        });
      }
    }
  }
}

function scanWorktree() {
  const findings = [];
  let scanned = 0;
  for (const rel of gitFiles()) {
    if (SKIP_DIR.test(rel) || SKIP_EXT.has(path.extname(rel).toLowerCase())) continue;
    const abs = path.join(repoRoot, rel);
    let st;
    try { st = fs.statSync(abs); } catch { continue; }   // staged deletion
    if (!st.isFile() || st.size > MAX_BYTES) continue;
    const buf = fs.readFileSync(abs);
    if (buf.includes(0)) continue;                        // binary
    scanned++;
    scanText(buf.toString("utf8"), rel, findings);
  }
  return { findings, scanned };
}

function scanHistory() {
  const findings = [];
  const seen = new Set();
  const out = execFileSync(
    "git", ["rev-list", "--objects", "--all"],
    { cwd: repoRoot, encoding: "utf8", maxBuffer: 512 * 1024 * 1024 },
  ).split("\n");
  let scanned = 0;
  for (const row of out) {
    const sp = row.indexOf(" ");
    if (sp === -1) continue;
    const sha = row.slice(0, sp);
    const rel = row.slice(sp + 1);
    if (!rel || seen.has(sha)) continue;
    seen.add(sha);
    if (SKIP_DIR.test(rel) || SKIP_EXT.has(path.extname(rel).toLowerCase())) continue;
    let buf;
    try { buf = execFileSync("git", ["cat-file", "-p", sha], { cwd: repoRoot, maxBuffer: MAX_BYTES }); }
    catch { continue; }
    if (buf.length > MAX_BYTES || buf.includes(0)) continue;
    scanned++;
    scanText(buf.toString("utf8"), `${rel} @ ${sha.slice(0, 8)}`, findings);
  }
  return { findings, scanned };
}

// ── build artefacts must never be tracked ────────────────────────────────────
// This is the ROOT CAUSE of the leak this scanner was built to catch: a
// generated BuildConfig.java carries whatever was in local.properties at build
// time, so committing build output commits the keys with it. Checking for the
// artefacts is more reliable than hoping to pattern-match every key format.
const ARTEFACT = [
  { re: /(?:^|\/)app\/build\//, what: "Android build output" },
  { re: /(?:^|\/)build\/(?:generated|intermediates|outputs|tmp)\//, what: "build output" },
  { re: /(?:^|\/)node_modules\//, what: "node_modules" },
  { re: /(?:^|\/)\.pio\//, what: "PlatformIO build output" },
  { re: /(?:^|\/)dist\//, what: "bundler output" },
];

function checkArtefacts() {
  const bad = [];
  for (const rel of gitFiles()) {
    const hit = ARTEFACT.find((a) => a.re.test(rel));
    if (hit) bad.push({ rel, what: hit.what });
  }
  return bad;
}

// ── self-test ────────────────────────────────────────────────────────────────
// A scanner is only worth its exit code if you have watched it fail. These are
// synthetic credentials in the shape of the real ones; the negative cases are
// the strings this repository legitimately contains and must not flag.
function selfTest() {
  // Every line here is deliberately credential-shaped, so every line is marked
  // — see IGNORE_LINE. The marker is stripped by nothing: it is a comment on
  // the SOURCE line, while the sample handed to scanText() below is the string
  // literal alone, which still has to trip the rule for the test to pass.
  const MUST_CATCH = [
    ["Google AIza key", 'const k = "AIzaSyD-0123456789abcdefghijklmnopqrstu";'],         // secret-scan: ignore
    ["Gemini AQ. key", 'GEMINI_API_KEY = "AQ.Ab8RN6XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX";'], // secret-scan: ignore
    ["AWS access key", 'aws_key = AKIAIOSFODNN7EXAMPLE'],                                // secret-scan: ignore
    ["GitHub token", 'token: ghp_A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'],                 // secret-scan: ignore
    ["Slack token", 'xoxb-123456789012-abcdefghijkl'],                                   // secret-scan: ignore
    ["Stripe live key", 'sk_live_A1b2C3d4E5f6G7h8I9j0K1l2'],                             // secret-scan: ignore
    ["private key block", '-----BEGIN RSA PRIVATE KEY-----'],                            // secret-scan: ignore
    ["JWT", 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N'],  // secret-scan: ignore
    ["service account", '"type": "service_account"'],                                    // secret-scan: ignore
    ["hard-coded password", 'const password = "Tr0ub4dor&3xKcd";'],                      // secret-scan: ignore
  ];
  const MUST_IGNORE = [
    ["env reference", 'const password = process.env.STAFF_PASSWORD;'],
    ["shell substitution", 'MFA_KEY=$(openssl rand -hex 32) npm start'],
    ["documented placeholder", 'GEMINI_API_KEY=ci-placeholder'],
    ["change-me", 'STAFF_PASSWORD=change-me npm start'],
    ["template var", 'api_key: "${GEMINI_API_KEY}"'],
    ["device default", 'DEVICE_AP_PASSPHRASE = "phytospex";'],
    ["factory placeholder", 'FACTORY_SALT: PHYTOSPEX-FACTORY-SALT-REPLACE-ME'],
    ["short value", 'password = "abc"'],
  ];

  let failed = 0;
  console.log("\nSelf-test — rules must fire on real shapes and stay quiet otherwise\n");

  for (const [label, sample] of MUST_CATCH) {
    const f = [];
    scanText(sample, "selftest.js", f);
    const ok = f.length > 0;
    if (!ok) failed++;
    console.log(`  ${ok ? "✓" : "✗"} catches ${label}`);
  }
  for (const [label, sample] of MUST_IGNORE) {
    const f = [];
    scanText(sample, "selftest.js", f);
    const ok = f.length === 0;
    if (!ok) failed++;
    console.log(`  ${ok ? "✓" : "✗"} ignores ${label}${ok ? "" : ` → ${f[0].rule}`}`);
  }

  // The low-confidence rule must be suppressed in fixtures but not in source.
  const inTest = [];
  scanText('const password = "Tr0ub4dor&3xKcd";', "sales-portal/test/run.js", inTest); // secret-scan: ignore
  const suppressed = inTest.length === 0;
  if (!suppressed) failed++;
  console.log(`  ${suppressed ? "✓" : "✗"} suppresses fixture passwords in test files`);

  // ...but a REAL key inside a test file is still caught.
  const realInTest = [];
  scanText('const k = "AIzaSyD-0123456789abcdefghijklmnopqrstu";', "sales-portal/test/run.js", realInTest); // secret-scan: ignore
  const caught = realInTest.length > 0;
  if (!caught) failed++;
  console.log(`  ${caught ? "✓" : "✗"} still catches a real key inside a test file`);

  // The ignore marker is a bypass, so it gets tested like one: it must silence
  // the line it sits on and NOTHING else. A marker that leaked to the rest of
  // the file would let one annotated fixture hide a real key three lines down.
  const marker = [];
  const KEY = 'const k = "AIzaSy' + 'D-0123456789abcdefghijklmnopqrstu";';
  scanText(`${KEY} // secret-scan: ignore\n${KEY}`, "selftest.js", marker);
  const scoped = marker.length === 1 && marker[0].line === 2;
  if (!scoped) failed++;
  console.log(`  ${scoped ? "✓" : "✗"} the ignore marker silences its own line only`);

  console.log(failed ? `\n${failed} self-test(s) FAILED\n` : "\nAll self-tests passed.\n");
  process.exit(failed ? 1 : 0);
}

if (args.includes("--selftest")) selfTest();

// ── run ──────────────────────────────────────────────────────────────────────
const mode = HISTORY ? "history" : STAGED ? "staged" : "worktree";
const { findings, scanned } = HISTORY ? scanHistory() : scanWorktree();
const artefacts = HISTORY ? [] : checkArtefacts();

if (!CI) console.log(`\nSecret scan (${mode}) — ${scanned} text file(s)\n`);

if (findings.length) {
  console.log(`FAIL  ${findings.length} potential secret(s):\n`);
  for (const f of findings)
    console.log(`  ${f.origin}:${f.line}\n      ${f.rule} — ${f.preview}`);
  console.log(`
A committed credential must be treated as COMPROMISED even after it is removed:
it is in the history, in every clone, and in any fork or backup. Rotate it at
the provider first; cleaning the repository second.
`);
}

if (artefacts.length) {
  const byKind = artefacts.reduce((a, x) => ((a[x.what] = (a[x.what] || 0) + 1), a), {});
  console.log(`FAIL  build output is tracked by git:\n`);
  for (const [what, n] of Object.entries(byKind)) console.log(`  ${n} file(s) — ${what}`);
  console.log(`  e.g. ${artefacts[0].rel}`);
  console.log(`
Generated files carry whatever was in the environment at build time — an
Android BuildConfig.java embeds every value from local.properties, API keys
included. Untrack them (git rm -r --cached <dir>) and add them to .gitignore.
`);
}

if (!findings.length && !artefacts.length) {
  console.log(CI ? "Secret scan clean." : "  ok — no secrets, no tracked build output.\n");
  process.exit(0);
}
process.exit(1);
