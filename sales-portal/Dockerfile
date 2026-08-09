# Dotasara Agrotech sales & commerce portal — container image for Cloud Run.
#
# `pg` is the ONE dependency (D01). The portal was deliberately built with
# nothing from npm so there was no supply chain in its auth or invoicing path;
# reaching Postgres needs a driver, and that exception is enforced narrowly —
# CI fails on any dependency other than pg. See .github/workflows/ci.yml.
#
# ── STORAGE ─────────────────────────────────────────────────────────────────
# The ledger is Cloud SQL Postgres, reached over DB_URL. It used to be a SQLite
# file on the container filesystem, which on Cloud Run is EPHEMERAL — a new
# revision lost the books. The obvious fix, a GCS volume, is worse than it
# looks: gcsfuse provides neither POSIX locking nor partial-page writes, so
# SQLite there does not fail, it corrupts.
#
# /app/data survives for the shared identity JSON store only. Still run with
# `--max-instances=1`: gapless invoice numbering wants one writer.
#
# ── BUILD CONTEXT IS THE REPO ROOT, not this directory ─────────────────────
#     docker build -f sales-portal/Dockerfile -t phx-sales-portal .
#
# This service shares `shared/identity` (B02/B04) with the HR portal, and Docker
# cannot COPY from outside its context. The image mirrors the repo layout —
# /app is this service, /shared is the repo's shared/ — so `../../shared/...`
# resolves to the same place in development and in the container. Built from
# this directory instead, the image would silently omit shared/ and the service
# would crash at require time with every test still passing.
FROM node:22-alpine

ENV NODE_ENV=production
WORKDIR /app

# Dependencies before source, so a code change does not invalidate the install
# layer. `npm ci`, not `install`: a lockfile that has drifted from package.json
# should fail the build rather than resolve to whatever the registry serves now.
COPY sales-portal/package.json sales-portal/package-lock.json ./
RUN npm ci --omit=dev

COPY sales-portal/ ./
# Left root-owned deliberately: the runtime user must not be able to rewrite
# the code that verifies its own second factor.
COPY shared/ /shared/

# --- C05 container hardening ---
# Unprivileged `node` user (uid 1000), shipped by the official image. A
# compromised process then cannot rewrite the application code it is running.
RUN mkdir -p /app/data && chown -R node:node /app
USER node

ENV DATA_DIR=/app/data
EXPOSE 8080

CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
