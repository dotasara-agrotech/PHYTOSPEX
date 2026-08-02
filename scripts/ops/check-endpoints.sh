#!/usr/bin/env bash
# C17 — certificate expiry + endpoint health, checked from OUTSIDE.
#
# Deliberately network-only: no gcloud, no service account, no secrets. It sees
# exactly what a visitor's browser sees, which is the thing that actually
# matters and the thing a console-side check can miss (a cert can be ACTIVE in
# GCP while the load balancer serves the wrong one).
#
# The master program notes cert expiry "has bitten us once". Google-managed
# certificates auto-renew, but two failure modes survive that:
#   • a certificate stuck in PROVISIONING because DNS moved, and
#   • a hostname pointed somewhere that serves a different certificate.
# Both are visible here and invisible from a renewal setting.
#
#   ./check-endpoints.sh              # human output
#   ./check-endpoints.sh --ci         # non-zero exit if anything is wrong
#
# Exit: 0 all good · 1 warning (expiring soon) · 2 critical (down/expired)
set -uo pipefail

# `timeout` is GNU coreutils and is NOT present on a stock macOS. Fall back to
# gtimeout, then to running the command bare — openssl's own -connect has a
# socket timeout, so bare is acceptable rather than hanging forever.
if command -v timeout >/dev/null 2>&1;      then TO="timeout"
elif command -v gtimeout >/dev/null 2>&1;   then TO="gtimeout"
else                                             TO=""
fi
run_to() { if [[ -n "$TO" ]]; then "$TO" "$@"; else shift; "$@"; fi; }

WARN_DAYS=${WARN_DAYS:-21}
CRIT_DAYS=${CRIT_DAYS:-7}
CI_MODE=0
[[ "${1:-}" == "--ci" ]] && CI_MODE=1

HOSTS=(
  "dotasaraagrotech.in|public website"
  "www.dotasaraagrotech.in|public website"
  "admin.dotasaraagrotech.in|grower/advisory portal"
  "hr.dotasaraagrotech.in|HR portal (tier T4)"
)
# Hostnames that are planned but may not exist yet — absence is not a failure.
OPTIONAL=("sales.dotasaraagrotech.in|sales portal" "id.dotasaraagrotech.in|identity")

worst=0
note() { printf '%s\n' "$*"; }

check_host() {
  local host="$1" label="$2" optional="${3:-0}"
  printf '  %-34s %-26s ' "$host" "$label"

  # Resolve first: a missing A record is a different problem from a dead server.
  if ! host_ip=$(dig +short "$host" A 2>/dev/null | grep -E '^[0-9]+\.' | head -1); then host_ip=""; fi
  if [[ -z "$host_ip" ]]; then
    if [[ "$optional" == "1" ]]; then note "not configured (skipped)"; return 0; fi
    note "NO DNS"; worst=2; return 2
  fi

  # Certificate: pull notAfter and the subject actually served.
  local cert
  cert=$(echo | run_to 15 openssl s_client -connect "$host:443" -servername "$host" 2>/dev/null \
         | openssl x509 -noout -subject -enddate 2>/dev/null)
  if [[ -z "$cert" ]]; then
    if [[ "$optional" == "1" ]]; then note "no TLS yet (skipped)"; return 0; fi
    note "TLS FAILED  (dns=$host_ip)"; worst=2; return 2
  fi

  local end_date days_left
  end_date=$(sed -n 's/^notAfter=//p' <<<"$cert")
  local end_epoch now_epoch
  if date -j >/dev/null 2>&1; then                       # BSD/macOS
    end_epoch=$(date -j -f "%b %e %T %Y %Z" "$end_date" +%s 2>/dev/null)
  else                                                   # GNU/Linux
    end_epoch=$(date -d "$end_date" +%s 2>/dev/null)
  fi
  now_epoch=$(date +%s)
  days_left=$(( (end_epoch - now_epoch) / 86400 ))

  # Health: any 2xx/3xx means something is serving. 401/403 is fine too — a
  # gated portal answering "no" is a working portal.
  local code
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "https://$host/" 2>/dev/null || echo 000)

  local status="ok"
  (( days_left <= WARN_DAYS )) && status="warn"
  (( days_left <= CRIT_DAYS )) && status="CRIT"
  [[ "$code" == "000" ]] && status="CRIT"

  printf 'cert %3dd  HTTP %s  ' "$days_left" "$code"
  case "$status" in
    ok)   note "ok" ;;
    warn) note "EXPIRING SOON"; (( worst < 1 )) && worst=1 ;;
    CRIT) note "CRITICAL"; worst=2 ;;
  esac
}

echo "Endpoint & certificate check — $(date -u '+%Y-%m-%d %H:%M UTC')"
echo "warn under ${WARN_DAYS} days, critical under ${CRIT_DAYS} days"
echo
for entry in "${HOSTS[@]}";    do check_host "${entry%%|*}" "${entry##*|}" 0; done
for entry in "${OPTIONAL[@]}"; do check_host "${entry%%|*}" "${entry##*|}" 1; done

echo
case $worst in
  0) echo "All endpoints healthy." ;;
  1) echo "WARNING: a certificate is approaching expiry." ;;
  2) echo "CRITICAL: an endpoint is down or a certificate has expired/failed." ;;
esac

(( CI_MODE == 1 )) && exit $worst
exit 0
