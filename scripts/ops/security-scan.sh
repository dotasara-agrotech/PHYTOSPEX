#!/usr/bin/env bash
# B16 — the security scan, as one runnable thing.
#
#   bash scripts/ops/security-scan.sh          # everything except the history scan
#   bash scripts/ops/security-scan.sh --full   # + full git-history secret scan (slow)
#   bash scripts/ops/security-scan.sh --sbom   # + write SBOMs to build/sbom/
#
# CI calls this script rather than reimplementing the checks in YAML, so what
# runs on a laptop is what runs in the pipeline. That matters here more than
# usual: CI cannot execute until the branch is pushed, so every check below was
# validated by running it locally first.
#
# Exit 0 = all checks passed. Any failure is fatal and named.
set -uo pipefail
cd "$(dirname "$0")/../.."

FULL=0; SBOM=0
for a in "$@"; do
  case "$a" in
    --full) FULL=1 ;;
    --sbom) SBOM=1 ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    *) echo "unknown flag: $a" >&2; exit 2 ;;
  esac
done

FAILED=()
step() { printf '\n\033[1m── %s\033[0m\n' "$1"; }
ok()   { printf '   ok   %s\n' "$1"; }
note() { printf '   note %s\n' "$1"; }
bad()  { printf '   FAIL %s\n' "$1"; FAILED+=("$1"); }

# ── 1. the scanner must be able to fail ──────────────────────────────────────
# Run FIRST and treat a broken self-test as fatal: a secret scan that cannot
# detect a planted key is worse than no scan, because the green tick is taken
# as evidence.
step "Secret scanner self-test"
if node scripts/ops/check-secrets.js --selftest >/tmp/b16-selftest.log 2>&1; then
  ok "$(grep -c '✓' /tmp/b16-selftest.log) rule assertions hold"
else
  bad "the secret scanner's own self-test failed — do not trust its verdict"
  grep '✗' /tmp/b16-selftest.log || true
fi

# ── 2. secrets in the working tree ───────────────────────────────────────────
step "Secrets in tracked files"
if node scripts/ops/check-secrets.js --ci; then ok "no secrets, no tracked build output"
else bad "secret scan"; fi

# ── 3. secrets anywhere in history (opt-in: slow) ────────────────────────────
if [ "$FULL" = "1" ]; then
  step "Secrets in git history (every blob, every commit)"
  if node scripts/ops/check-secrets.js --history --ci; then ok "history clean"
  else bad "secret scan (history) — rotate at the provider, then clean the repo"; fi
fi

# ── 4. dependency audit ──────────────────────────────────────────────────────
# Only `high` and `critical` fail the build. Moderate advisories in a build-time
# dependency are not worth blocking a deploy that fixes something real; they are
# printed so they are still seen.
# Shipped and build-time dependencies are judged differently, because they fail
# differently. A vulnerable express reaches a user; a vulnerable bundler reaches
# a CI runner. Both matter and only one should stop a deploy.
#
# What forced the split: http-cache-semantics, affected range `*`, no patched
# version in existence, reachable only through Astro's build. The website ships
# as static files in nginx:alpine — no Node, no node_modules — so nothing that
# advisory describes can happen in production. It still blocked every pull
# request in this repo, including ones touching no JavaScript, and the only
# remedies npm offered were a five-major downgrade or silence.
#
# So: what ships must be clean, and what builds must be visible. Going quiet on
# build-time advisories would have traded a false blocker for a real blind spot,
# since those packages execute on a runner holding repo credentials.
step "Dependency audit (shipped deps fail, build-time deps are reported)"
for svc in portal hr-portal sales-portal website; do
  [ -f "$svc/package.json" ] || continue
  ndeps=$(node -pe "Object.keys(require('./$svc/package.json').dependencies||{}).length \
    + Object.keys(require('./$svc/package.json').devDependencies||{}).length")
  if [ "$ndeps" = "0" ]; then ok "$svc — no dependencies to audit"; continue; fi

  if (cd "$svc" && npm audit --omit=dev --audit-level=high >/tmp/b16-audit-$svc.log 2>&1); then
    ok "$svc — $(grep -oE '[0-9]+ vulnerabilities' /tmp/b16-audit-$svc.log | head -1 || echo 'nothing high/critical ships')"
  elif grep -q ENOLOCK /tmp/b16-audit-$svc.log; then
    # Distinguish "could not audit" from "audited and found something". Reporting
    # a missing lockfile as a high-severity advisory sends you looking for a CVE
    # that does not exist — the lockfile check below names the real problem.
    bad "$svc — could not audit: no lockfile (see the lockfile check)"
  else
    bad "$svc — high or critical advisory in a shipped dependency"; tail -20 /tmp/b16-audit-$svc.log
  fi

  # Reported, never fatal. Read these — "not fatal" is not "not real".
  if ! (cd "$svc" && npm audit --audit-level=high >/tmp/b16-audit-dev-$svc.log 2>&1); then
    if ! grep -q ENOLOCK /tmp/b16-audit-dev-$svc.log; then
      note "$svc — high/critical in a BUILD-TIME dependency (does not ship):"
      grep -E '^[^ ].*  *[<*]|^Severity:' /tmp/b16-audit-dev-$svc.log | head -6 | sed 's/^/          /'
    fi
  fi
done

# ── 5. the zero-dependency commitment ────────────────────────────────────────
# The sales portal handles money and was deliberately built with nothing from
# npm, so there is no supply chain in its auth or invoicing path. That is only
# true while it stays true.
# D01 — this was "must stay dependency-free". That commitment bought something
# real: no npm supply chain anywhere near the code that authenticates staff and
# issues tax invoices. Postgres cannot be reached without a driver, so the rule
# narrows to exactly one allowed package instead of being deleted — the check
# still fails on the SECOND dependency, which is the one that would arrive
# without anybody deciding anything.
step "Sales portal dependencies: pg and nothing else"
sextra=$(node -pe "Object.keys(require('./sales-portal/package.json').dependencies||{}).filter(d=>d!=='pg').join(',')")
if [ -z "$sextra" ]; then ok "pg only"; else bad "sales-portal gained non-pg dependency(ies): $sextra"; fi

# ── 6. reproducible installs ─────────────────────────────────────────────────
# Without a lockfile, `npm install` resolves to whatever the registry serves
# today. A compromised upstream release is then pulled silently, and no two
# builds are alike.
step "Lockfiles (reproducible installs)"
for svc in portal hr-portal sales-portal website; do
  [ -f "$svc/package.json" ] || continue
  # Counts BOTH kinds. A reproducible build is not only about what ships: the
  # website declares nothing but build tools, and an unpinned compiler produces
  # a different site tomorrow just as surely as an unpinned runtime dependency
  # produces a different server.
  ndeps=$(node -pe "Object.keys(require('./$svc/package.json').dependencies||{}).length \
    + Object.keys(require('./$svc/package.json').devDependencies||{}).length")
  if [ "$ndeps" = "0" ]; then ok "$svc — no dependencies, no lockfile needed"; continue; fi
  # Present on disk is NOT the question. CI builds from a checkout, so a
  # lockfile git does not know about exists here and does not exist there —
  # and this check ran stat() only, so it reported "present" while the
  # hr-portal job died on a missing cache path. Ask git, not the filesystem.
  if [ ! -f "$svc/package-lock.json" ]; then
    bad "$svc has $ndeps dependency(ies) and NO package-lock.json"
  elif ! git ls-files --error-unmatch "$svc/package-lock.json" >/dev/null 2>&1; then
    bad "$svc — package-lock.json is UNTRACKED; a fresh checkout has no lockfile and \`npm ci\` cannot run"
  else
    ok "$svc — lockfile present and tracked"
  fi
done

# ── 7. SBOM ──────────────────────────────────────────────────────────────────
if [ "$SBOM" = "1" ]; then
  step "SBOM (CycloneDX)"
  mkdir -p build/sbom
  for svc in portal hr-portal sales-portal website; do
    [ -f "$svc/package.json" ] || continue
    # An SBOM answers "what was running when the incident happened". For a
    # service that ships no npm packages at all — the website is static files in
    # nginx, its compiler is a devDependency and CI installs with --omit=dev —
    # the honest answer is "none", and npm sbom cannot enumerate a tree that was
    # deliberately not installed. Saying so beats failing the build over it.
    nprod=$(node -pe "Object.keys(require('./$svc/package.json').dependencies||{}).length")
    if [ "$nprod" = "0" ]; then ok "$svc — ships no npm packages, nothing to enumerate"; continue; fi
    if (cd "$svc" && npm sbom --sbom-format cyclonedx >"../build/sbom/$svc.cdx.json" 2>/tmp/b16-sbom-$svc.log); then
      n=$(node -pe "((require('./build/sbom/$svc.cdx.json').components)||[]).length")
      ok "$svc — $n component(s) → build/sbom/$svc.cdx.json"
    else
      bad "$svc — SBOM generation failed"; tail -5 /tmp/b16-sbom-$svc.log
    fi
  done
fi

# ── verdict ──────────────────────────────────────────────────────────────────
printf '\n────────────────────────────────────────────\n'
if [ ${#FAILED[@]} -eq 0 ]; then
  printf '\033[1mSecurity scan passed.\033[0m\n'
  exit 0
fi
printf '\033[1m%d check(s) FAILED:\033[0m\n' "${#FAILED[@]}"
for f in "${FAILED[@]}"; do printf '  · %s\n' "$f"; done
exit 1
