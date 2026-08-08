# PHYTOSPEX grower portal — container image for Google Cloud Run.
# Cloud Run injects $PORT (default 8080) and terminates TLS at its edge, so the
# app runs plain HTTP on $PORT — server.js already reads process.env.PORT and
# honours X-Forwarded-* (trust proxy). Do NOT set TLS_KEY/TLS_CERT on Cloud Run.
FROM node:20-alpine

ENV NODE_ENV=production
WORKDIR /app

# ── BUILD CONTEXT IS THE REPO ROOT, not this directory ─────────────────────
#     docker build -f portal/Dockerfile -t phx-portal .
# All three staff portals share shared/identity (B02/B04), which sits outside
# any single service directory, and Docker cannot COPY from outside its context.

# Install production deps first for better layer caching.
COPY portal/package.json portal/package-lock.json* ./
RUN npm ci --omit=dev || npm install --omit=dev

# App source (node_modules + data/ are excluded via the ROOT .dockerignore).
COPY portal/ ./
# Shared identity spine. Left root-owned deliberately: the runtime user must not
# be able to rewrite the code that verifies its own second factor.
COPY shared/ /shared/

# Cloud Run listens on $PORT (8080 by default); documented for local `docker run`.
# --- C05 container hardening ---------------------------------------------
# Run as the unprivileged `node` user (uid 1000) that the official image ships.
# A container escape then starts without root, and a compromised process cannot
# rewrite its own application code. The data directory is chowned because the
# app must still be able to write its store.
RUN mkdir -p /app/data && chown -R node:node /app
USER node

EXPOSE 8080

CMD ["node", "server.js"]
