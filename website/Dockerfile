# Dotasara Agrotech public website — static Astro build served by nginx.
#
# Two stages: build the site with Node, then ship only the static output on
# nginx:alpine. The runtime image carries no Node, no npm and no source.
# Astro 7 requires Node >= 22.12 — do not drop this to 20.
#
# ── BUILD CONTEXT IS THE REPO ROOT, not this directory ─────────────────────
#     docker build -f website/Dockerfile -t phx-website .
#
# Same rule as the three portals, and it arrived here the same way: R01 moved
# the palette into shared/ui, and src/styles/tokens.css now does
#
#     @import "../../../shared/ui/tokens.css";
#
# which climbs out of website/. With this directory as the context that file is
# not in the image at all, and the build dies in postcss with ENOENT — which is
# exactly what it did, from R01 (2026-08-10) until this was fixed. Nothing
# caught it because the containers matrix in CI built the three portals and not
# this image; it does now.
FROM node:22-alpine AS build
WORKDIR /src/website
COPY website/package.json website/package-lock.json* ./
RUN npm ci || npm install
COPY website/ ./
# The shared palette the stylesheet climbs to. Copied to /src/shared so that
# ../../../ from /src/website/src/styles resolves to it, exactly as it does in
# the repo — the paths in the source stay true rather than being special-cased
# for the image.
COPY shared/ /src/shared/
RUN npm run build

FROM nginx:alpine
COPY website/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /src/website/dist /usr/share/nginx/html
EXPOSE 8080
