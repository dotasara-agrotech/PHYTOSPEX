# Dotasara Agrotech public website — static Astro build served by nginx.
#
# Two stages: build the site with Node, then ship only the static output on
# nginx:alpine. The runtime image carries no Node, no npm and no source.
# Astro 7 requires Node >= 22.12 — do not drop this to 20.
FROM node:22-alpine AS build
WORKDIR /src
COPY package.json package-lock.json* ./
RUN npm ci || npm install
COPY . .
RUN npm run build

FROM nginx:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /src/dist /usr/share/nginx/html
EXPOSE 8080
