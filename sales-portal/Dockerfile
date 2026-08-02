# Dotasara Agrotech sales & commerce portal — container image for Cloud Run.
#
# NODE 22 IS REQUIRED, not a preference: this service uses `node:sqlite`, which
# landed in 22.5. On Node 20 it fails at require time.
#
# There is no `npm ci` step because the portal has zero dependencies by design
# (node:http + node:sqlite). If a dependency ever appears, CI fails the build —
# see the zero-dependency gate in .github/workflows/ci.yml.
#
# ── STORAGE ─────────────────────────────────────────────────────────────────
# The SQLite file lives on the container filesystem, which on Cloud Run is
# EPHEMERAL — a new revision or a scale-to-zero loses it. That is unacceptable
# for books of account. Before this handles a real invoice it needs either a
# mounted volume or, properly, Cloud SQL (phase D01/C06). Run with
# `--max-instances=1` regardless: SQLite is a single writer.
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
