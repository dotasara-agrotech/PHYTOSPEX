# Dotasara Agrotech HR portal — container image for Google Cloud Run.
#
# Cloud Run injects $PORT and terminates TLS at its edge, so the app runs plain
# HTTP on $PORT; server.js reads process.env.PORT and honours X-Forwarded-*
# (trust proxy).
#
# ── Secrets this service NEEDS at runtime (set them, do not bake them in) ──
#   IDENTITY_MFA_KEY  AES key for TOTP secrets at rest (shared across portals since
#                     B04 — one authenticator entry per person). Without it, second-factor
#                     secrets are stored UNENCRYPTED — the service warns on boot.
#   HR_ADMIN_EMAIL    First-run admin. Optional.
#   HR_ADMIN_PASSWORD First-run password. If unset, one is generated and printed
#                     to the logs exactly once.
# Mount both from Secret Manager (B10), never as plain --set-env-vars.
#
# ── J09 careers intake — optional, and the service boots without any of it ──
#   CAREERS_ORIGINS   Browser origins allowed to POST an application. Defaults to
#                     the real website plus localhost. The careers page is on a
#                     DIFFERENT origin by design, so this is what lets it through.
#   TURNSTILE_SECRET  B15. Set it and every submission is verified, failing closed.
#   TURNSTILE_SITE_KEY B15. Set it and the careers page renders the widget.
#   HR_RESUME_DIR     Where résumés are written. Defaults to $HR_DATA_DIR/resumes,
#                     so the storage caveat below applies to them as well — and
#                     harder, because a lost JSON row is a row and a lost résumé
#                     is somebody's CV. Point this at a mounted volume before
#                     real hiring, not just before real employees.
#   HR_BRAND_DIR      Where the letterhead mark is written. Defaults to
#                     $HR_DATA_DIR/brand. The bytes live beside the store rather
#                     than inside it (lib/brandMark.js), so this needs the same
#                     mount — a logo on an ephemeral disk vanishes on redeploy
#                     and every letter quietly loses its letterhead.
#   HR_NOTICE_DIR     Where signed notices (J25) are written. Defaults to
#                     $HR_DATA_DIR/notices. Unlike a letter, the register keeps
#                     the signed PDF itself as the company copy of record, so
#                     this needs the same mount before a notice is recorded.
#
# ── Storage caveat ──
# The JSON store lives on the container filesystem, which on Cloud Run is
# EPHEMERAL: every new revision or scale-to-zero loses it. This image is fine for
# a gated pilot, but HR data must move to Cloud SQL (D01) — or at minimum a
# mounted GCS/Filestore volume — before a single real employee record is entered.
# ── Browser assets, minified ──────────────────────────────────────────────
# Everything under public/ and shared/ui is sent to every visitor, before
# sign-in, so it carried the developer comments with it: task codes, design
# notes, how the store is laid out. None of that is a secret (the server
# enforces every rule), but none of it belongs on a public page either. This
# stage strips comments and whitespace from the copies that ship. The repo
# keeps the readable originals, so the tests and the budgets still measure
# the source.
#
# No --bundle and no --format: each file stays a classic script, and esbuild
# then leaves top-level names alone, because app.js and the lazily loaded
# screens share globals ($, el, TOKEN, api, UI, ...) across files.
FROM node:20-alpine AS assets
RUN npm install -g esbuild@0.24.2
WORKDIR /build
COPY hr-portal/public/ ./public/
COPY shared/ui/ ./shared-ui/
RUN find public shared-ui -type f \( -name '*.js' -o -name '*.css' \) | while read -r f; do \
      esbuild "$f" --minify --legal-comments=none --log-level=warning --outfile="$f" --allow-overwrite || exit 1; \
    done

FROM node:20-alpine

ENV NODE_ENV=production
WORKDIR /app

# ── BUILD CONTEXT IS THE REPO ROOT, not this directory ─────────────────────
#     docker build -f hr-portal/Dockerfile -t phx-hr-portal .
# See sales-portal/Dockerfile for why: shared/identity (B02/B04) lives outside
# this directory and Docker cannot COPY from outside its context.
COPY hr-portal/package.json hr-portal/package-lock.json* ./
RUN npm ci --omit=dev || npm install --omit=dev

# App source (node_modules + data/ excluded via the ROOT .dockerignore — the
# per-service one no longer applies once the context moved).
COPY hr-portal/ ./
# Shared identity spine. Left root-owned deliberately: the runtime user must not
# be able to rewrite the code that verifies its own second factor.
COPY shared/ /shared/
# Swap in the minified browser files from the assets stage. Same paths, so
# server.js serves them unchanged.
COPY --from=assets /build/public/ ./public/
COPY --from=assets /build/shared-ui/ /shared/ui/

# Persisted store lives here; override with HR_DATA_DIR to point at a mount.
ENV HR_DATA_DIR=/app/data

# --- C05 container hardening ---------------------------------------------
# Run as the unprivileged `node` user (uid 1000) that the official image ships.
# A container escape then starts without root, and a compromised process cannot
# rewrite its own application code. The data directory is chowned because the
# app must still be able to write its store.
RUN mkdir -p /app/data && chown -R node:node /app
USER node

EXPOSE 8080

CMD ["node", "server.js"]
