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
FROM node:22-alpine

ENV NODE_ENV=production
WORKDIR /app

COPY . .

# --- C05 container hardening ---
# Unprivileged `node` user (uid 1000), shipped by the official image. A
# compromised process then cannot rewrite the application code it is running.
RUN mkdir -p /app/data && chown -R node:node /app
USER node

ENV DATA_DIR=/app/data
EXPOSE 8080

CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
