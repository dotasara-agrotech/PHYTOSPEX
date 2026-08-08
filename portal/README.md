# PHYTOSPEX — Grower Portal + Admin panel

The company backend + web admin panel for Dotasara Agrotech. It:
- **Authenticates growers** (register / login, scrypt-hashed passwords, bearer
  tokens) — the app's real login/create-account calls this.
- **Ingests soil scans** synced from the app (matching
  [`../docs/API_CONTRACT.md`](../docs/API_CONTRACT.md) Part E), tied to the grower
  and their organization.
- **Learns regional soil baselines** from the whole fleet (`fleet.js`) and serves
  them back to the app as a "typical soil near you" reference.
- Serves a **staff-protected, multi-tenant admin panel** (Overview, Scans,
  Growers, Fleet, Analytics, Fleet-learning, Team).

Node + Express, a file-backed JSON store, **no native deps**. Swap the store for
Postgres/SQLite when the fleet grows.

## Run

```bash
cd portal
npm install
IDENTITY_MFA_KEY=$(openssl rand -hex 32) STAFF_PASSWORD=change-me npm start   # http://localhost:4000
```

**Staff sign-in requires a second factor (`B02`).** A password alone returns a
token that can do nothing but enrol or verify TOTP; every other route refuses it
with `mfa_required`. First sign-in is forced through enrolment and issues ten
single-use recovery codes. Enrolment shows a **QR code** to scan with Google
Authenticator (or any authenticator app), with the manual key behind a fallback.
`IDENTITY_MFA_KEY` encrypts the TOTP secrets at rest — without
it the portal still runs but stores them in **plain text** and warns on boot.
It is now SHARED with the HR and sales portals (B04): one account, one
authenticator entry across all three. See SECURITY_ARCHITECTURE §3.5-3.6 for what
that traded away.

**The seeded password is not permanent (`B01`).** It reaches nothing until the
holder replaces it — same for any account an admin creates, because whoever
chose the password knows it. For deployment, supply a hash instead of a
plaintext password (a plaintext `STAFF_PASSWORD` is **refused** when
`NODE_ENV=production`):

```bash
node scripts/ops/hash-password.js     # -> STAFF_PASSWORD_HASH
```

Growers are deliberately *not* covered: they are customers, often on a shared or
feature phone, and an authenticator requirement would lock them out of their own
soil data.

On first boot it seeds a **superadmin** (email `STAFF_EMAIL`, default
`admin@dotasara.local`; password from `STAFF_PASSWORD`, or a random one printed
once) and the HQ + default orgs. Point the app at it via
`android-app/local.properties`:
```properties
PORTAL_BASE_URL=http://10.0.2.2:4000   # 10.0.2.2 = host from the Android emulator
```
(LAN IP for a physical phone. Empty ⇒ the app uses local-only accounts, no sync.)

### Run over HTTPS
```bash
# local self-signed cert
openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -days 365 -subj "/CN=localhost"
TLS_KEY=key.pem TLS_CERT=cert.pem STAFF_PASSWORD=change-me npm start   # https://localhost:4000
```
Behind a TLS-terminating proxy instead, set `TRUST_PROXY=true` so HSTS + secure
detection work. `HTTP_REDIRECT_PORT=8080` adds a plain-HTTP→HTTPS redirector.
Security headers (nosniff, DENY frames, no-referrer, HSTS-on-TLS) are always on.

## Roles & multi-tenancy

Every grower, scan and staff member belongs to an **organization** (tenant —
e.g. an FPO or co-op). Staff roles:
- **superadmin** (Dotasara HQ) — sees/manages *all* orgs; creates orgs + staff
  anywhere; can scope any view to one org via the top-bar org filter (`?org=`).
- **admin** — manages their own org's staff + data only.
- **staff** — read-only, own org only.

Admin data views are org-scoped server-side; cross-org records return `404`.
**Fleet learning stays global by design** (aggregate + k-anonymized — the data
moat + a cross-fleet benchmark), independent of tenant isolation.

## API

Grower auth (app-facing)
- `POST /api/v1/auth/register` `{name,email,password,orgCode?}` → `{token,user}` (201)
- `POST /api/v1/auth/login` `{email,password}` → `{token,user}` / 401
- `GET  /api/v1/auth/me` (Bearer)

Scans
- `POST /api/v1/scans` (grower Bearer optional) — sync payload; stamps grower + org.
- `GET /api/v1/scans` · `GET /api/v1/scans/:id` — staff, org-scoped.

Staff auth
- `POST /api/v1/staff/login` · `POST /api/v1/staff/logout` · `GET /api/v1/staff/me`
- `POST /api/v1/staff/password` `{current,next}`

Admin / analytics (staff Bearer; org-scoped, `?org=<slug>` for superadmin)
- `GET /api/v1/stats` · `/growers` · `/devices` · `/analytics` · `/export/scans.csv`

Team & orgs
- `GET /api/v1/staff` · `POST /api/v1/staff` `{name,email,password,role,orgId?}` ·
  `DELETE /api/v1/staff/:id` (admin+; superadmin can target any org)
- `GET /api/v1/orgs` (staff; own org, or all for superadmin) ·
  `POST /api/v1/orgs` `{name}` (superadmin)

Fleet learning
- `GET /api/v1/fleet/baseline?lat&lon&crop` (grower **or** staff) — regional
  reference; falls back region+crop→region→crop→global at a k-anon floor.
- `GET /api/v1/fleet/model` (staff) · `POST /api/v1/fleet/retrain` (staff)

Health: `GET /healthz` (unauthenticated).

## Admin panel (web UI at `/`)
Staff sign-in gate → **Overview · Scans · Growers · Fleet · Analytics ·
Fleet-learning · Team** (Team is admin+; superadmin also gets Organizations +
create-org + a top-bar org filter).

## Config (env)
`PORT` · `STAFF_EMAIL` / `STAFF_PASSWORD` / `STAFF_NAME` (seed) · `ORG_HQ_NAME` ·
`IDENTITY_MFA_KEY` / `IDENTITY_MFA_KEY_FILE` (encrypts staff TOTP secrets — set it) ·
`IDENTITY_STORE_FILE` (shared staff identity; defaults beside the store) ·
`STAFF_PASSWORD_HASH` / `STAFF_PASSWORD_FILE` (bootstrap credential; plaintext
`STAFF_PASSWORD` is refused in production) ·
`PORTAL_SESSION_IDLE_MINUTES` / `PORTAL_SESSION_MAX_HOURS` (default 30 min / 12 h) ·
`TLS_KEY` / `TLS_CERT` / `TRUST_PROXY` / `HTTP_REDIRECT_PORT` · `STORE_FILE` /
`DATA_DIR` (store location) · `FLEET_GRID_DEG` / `FLEET_MIN_SAMPLES` /
`FLEET_TRAIN_INTERVAL_MS`.

> The `data/` store and `node_modules/` are gitignored. For production, move the
> store to Postgres/SQLite and keep `STAFF_PASSWORD` + TLS out of the repo.
