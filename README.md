# AeroTrack — Bengaluru Logistics & Live Delivery Tracking Platform

[![AeroTrack CI](https://github.com/neha-shet/aerotrack-logistics/actions/workflows/ci.yml/badge.svg)](https://github.com/neha-shet/aerotrack-logistics/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

AeroTrack is a three-role hyperlocal delivery and live-tracking platform built for Bengaluru (`Customer`, `Driver`, and `Admin`). It pairs a React + Leaflet web application with an Express + Socket.IO + PostgreSQL/PostGIS + Redis backend, strict state-machine enforcement, and real-time driver telemetry.

- **Live demo**: coming soon *(replace this line with your deployed Render URL after Blueprint deploy)*

---

## Screenshots

| Customer Live Tracking (Desktop) | Customer Home (Mobile 390px) |
| --- | --- |
| ![Customer Live Tracking](docs/screenshots/customer-tracking.png) | ![Customer Home Mobile](docs/screenshots/customer-home-mobile.png) |

| Driver Home (Mobile 390px) | Driver Active Job (Mobile 390px) |
| --- | --- |
| ![Driver Home Mobile](docs/screenshots/driver-home-mobile.png) | ![Driver Job Mobile](docs/screenshots/driver-job-mobile.png) |

| Admin Operations Overview | Admin 7-Day Analytics | Admin Security Activity |
| --- | --- | --- |
| ![Admin Overview](docs/screenshots/admin-overview.png) | ![Admin Analytics](docs/screenshots/admin-analytics.png) | ![Admin Activity](docs/screenshots/admin-activity.png) |

---

## Key Features

### Customer App
- Book deliveries within Bengaluru with validated pickup/drop coordinates, server-computed Haversine/OSRM distance, and INR pricing.
- **"Use my current location"** on pickup with server-side rate-limiting and caching, plus clear feedback when permission is denied or coordinates fall outside Bengaluru.
- Live order tracking over Socket.IO with Leaflet map bounds fitting, OSRM route geometry (never drawing fake straight-line fallbacks; displays `"Route unavailable, retrying"` and hides ETA until OSRM responds), and 4-digit delivery OTP verification.
- Order cancellation reason visibility when cancelled before pickup or marked `FAILED` after pickup.

### Driver App
- Mobile-first interface with >=44px touch targets on online/offline availability toggles and primary workflow buttons.
- Forced temporary-password rotation on first login (`must_change_password`), locking API and Socket.IO access until updated.
- Step-by-step job progression (`ASSIGNED` -> `ACCEPTED` -> `ARRIVED_AT_PICKUP` -> `PICKED_UP` -> `IN_TRANSIT` -> `DELIVERED`) with 4-digit OTP completion and 100m PostGIS geofence notifications.
- Pre-pickup problem reporting (`"Can't pick up / report a problem"` -> `CANCELLED` with required reason) and post-pickup failure reporting (`"Can't deliver / report a problem"` -> `FAILED` with required reason), both persisted to `order_events` and `audit_logs`.

### Admin Operations Console
- Live fleet map across 8 Bengaluru hubs with color-coded status markers (`Available`, `Assigned`, `On the way`, `Offline`, `Hub`), compact legend, and accessible list-view toggle.
- Order dispatch queue with row-level `FOR UPDATE SKIP LOCKED` concurrency protection so simultaneous dispatch never double-assigns an order.
- Real-data 7-day Bengaluru delivery analytics (`/admin/analytics`) and security audit log viewer (`/admin/activity`).

---

## Architecture

```mermaid
flowchart LR
  Browser["React + Vite + Leaflet SPA\n(Customer / Driver / Admin)"]
  API["Express + Socket.IO Server\n(Helmet CSP, CORS, CSRF, RBAC)"]
  PG["PostgreSQL 15 + PostGIS 3.4\n(Orders, Users, Geofences, Audit Logs)"]
  Redis["Redis 7\n(Login Lockout, Geo Cache, Rate Limits)"]
  Ext["External Geo Services\n(OSRM Routing, Nominatim, OSM Tiles)"]

  Browser -- "HTTPS REST + Cookies" --> API
  Browser -- "WSS Socket.IO" --> API
  Browser -- "Map Tiles (img-src)" --> Ext
  API -- "SQL + ST_DWithin" --> PG
  API -- "Cache + Lockout Counters" --> Redis
  API -- "Route / Geocode Proxy" --> Ext
```

---

## Security & Hardening

- **Authentication & Sessions**: Short-lived `httpOnly`, `SameSite=Lax` JWT access & refresh cookies with refresh-token rotation and reuse family revocation.
- **CSRF & CORS**: Custom `X-Requested-With: XMLHttpRequest` header required on state-changing requests; strict `CLIENT_ORIGIN` CORS allowlist.
- **Helmet & CSP**: `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `Permissions-Policy: geolocation=(self), camera=(), microphone=()`, HSTS in production, and env-derived `connect-src` / `img-src`.
- **Login Lockout**: Temporary expiring lockout tracked in Redis per **account** (5 failed attempts -> 15 min lock) and per **IP** (20 failed attempts -> 15 min lock), returning a generic `401`/`429` response for both unknown emails and wrong passwords. Admins can unlock accounts via `POST /api/v1/admin/users/:id/unlock`.
- **Trust Proxy**: Client IP extraction respects `TRUST_PROXY` so `X-Forwarded-For` cannot be spoofed when running directly without a reverse proxy.
- **Production Seeding Guard**: In `NODE_ENV=production`, `seed.ts` refuses hardcoded demo passwords and requires `ADMIN_EMAIL` and `ADMIN_PASSWORD` from environment variables.
- **Audit Log & Retention**: Security events (`LOGIN_FAILED`, `LOGIN_LOCKED`, `ACCOUNT_UNLOCKED`, `ORDER_CANCELLED`, `ORDER_FAILED`, etc.) are indexed in `audit_logs` without secrets/tokens/OTPs and can be pruned via `npm run audit:prune`.

---

## Analytics Metric Definitions

Displayed both here and on the **Admin Analytics** page:
- **Delivered orders**: Total orders currently in `DELIVERED` status over the selected window.
- **Average delivery time**: Mean elapsed minutes from `PICKED_UP` (or `created_at` when pickup timestamp is unavailable) to `DELIVERED`.
- **On-time rate**: Percentage of `DELIVERED` orders completed within `estimated_duration_min + 10 min` buffer.
- **Last 7 days**: Daily `DELIVERED` and `FAILED` counts grouped by `Asia/Kolkata` (IST) calendar day.
- **Top drivers**: Drivers ranked by completed `DELIVERED` count and their average delivery duration.

---

## Tech Stack

- **Frontend**: React 18, TypeScript, Vite, React Router 7, TanStack Query, Leaflet, Lucide Icons
- **Backend**: Node.js 20 LTS, Express, Socket.IO, Zod, Helmet, Pino, `pg`, `ioredis`
- **Database & Cache**: PostgreSQL 15 + PostGIS 3.4, Redis 7
- **Testing & CI**: Vitest, Testing Library, GitHub Actions, Gitleaks, Docker (multi-stage `node:20-alpine`)

---

## Local Setup (< 10 Steps)

1. **Prerequisites**: Install Node.js `>= 20`, Docker (for PostgreSQL + PostGIS and Redis), and Git.
2. **Clone the repository**:
   ```bash
   git clone https://github.com/neha-shet/aerotrack-logistics.git
   cd aerotrack-logistics
   ```
3. **Start PostgreSQL (PostGIS) and Redis**:
   ```bash
   docker compose up -d postgres redis
   ```
4. **Install workspace dependencies**:
   ```bash
   npm ci
   ```
5. **Configure `.env`**: Copy `.env.example` to `.env` and fill in local secrets (`JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` >= 32 chars).
6. **Run migrations and Bengaluru seed data**:
   ```bash
   npm run db:setup
   ```
7. **Start API and Vite dev servers**:
   ```bash
   npm run dev
   ```
8. Open `http://localhost:5173` in your browser.

---

## Environment Variables

| Variable | Required | Default / Example | Purpose |
| --- | --- | --- | --- |
| `NODE_ENV` | Yes | `development` / `production` | Controls production security checks and static serving |
| `PORT` | No | `4000` (`10000` on Render) | HTTP & Socket.IO server port |
| `RUN_MIGRATIONS_ON_START` | Render | `"true"` on Render, `"false"` locally | Runs migrations, initial admin creation, and optional demo seed idempotently on server boot |
| `TRUST_PROXY` | Prod | `1` (behind Render/reverse proxy) | Express `trust proxy` hop count for real client IP |
| `CLIENT_ORIGIN` | Yes | `http://localhost:5173` | Allowed CORS + Socket.IO + CSP origin |
| `API_ORIGIN` | Prod | `https://your-service.onrender.com` | Public API origin added to CSP `connect-src` |
| `COOKIE_SECURE` | Prod | `true` in HTTPS prod | Sets `Secure` attribute on auth cookies |
| `DATABASE_URL` | Yes | `postgres://postgres:postgrespassword@localhost:5432/aerotrack` | PostgreSQL + PostGIS connection string |
| `REDIS_URL` | Yes | `redis://localhost:6379` | Redis connection string |
| `JWT_ACCESS_SECRET` | Prod | `>= 32 chars` | Signs short-lived access JWTs |
| `JWT_REFRESH_SECRET` | Prod | `>= 32 chars` | Signs rotating refresh JWTs |
| `ADMIN_EMAIL` | Prod seed | `ops@yourdomain.com` | Admin account email created by production seed |
| `ADMIN_PASSWORD` | Prod seed | Strong password | Admin password read from env (never hardcoded in prod) |
| `ALLOW_DEMO_SEED` | No | `false` | Set `"true"` only on public demo deployments |
| `DEMO_DRIVER_PASSWORD` | Demo prod | Strong password | Required when `ALLOW_DEMO_SEED=true` |
| `DEMO_CUSTOMER_PASSWORD` | Demo prod | Strong password | Required when `ALLOW_DEMO_SEED=true` |
| `VITE_MAP_TILE_URL` | No | `https://tile.openstreetmap.org/{z}/{x}/{y}.png` | Leaflet map tile URL template (also sets CSP `img-src`) |
| `VITE_MAP_ATTRIBUTION` | No | `© OpenStreetMap contributors` | Map attribution text |
| `OSRM_BASE_URL` | No | `https://router.project-osrm.org` | Server-side OSRM routing endpoint |
| `NOMINATIM_BASE_URL` | No | `https://nominatim.openstreetmap.org` | Server-side geocoding endpoint |

---

## Running Tests

Tests automatically provision and reset an isolated `aerotrack_test` database so local development data is never touched and test suites do not depend on a local `.env` file:

```bash
npm run build
npm test
```

---

## Demo Walkthrough & Safe Reset

In **local development** (`NODE_ENV=development`), `npm run db:seed` creates sample Bengaluru accounts:
- **Customer**: `ananya@example.in` (password configured in `SEED_PASSWORD_CUSTOMER` for local dev only)
- **Driver**: `arjun.rao@aerotrack.in` (password configured in `SEED_PASSWORD_DRIVER` for local dev only)
- **Admin**: Never published in documentation. In production or shared demos, configure `ADMIN_EMAIL` and `ADMIN_PASSWORD` directly in your `.env` or Render Environment dashboard and run `npm run db:seed`.

To safely reset a development or `ALLOW_DEMO_SEED=true` demo database and Redis cache:
```bash
npm run demo:reset
```
> In `NODE_ENV=production`, `demo:reset` refuses to truncate data unless `ALLOW_DEMO_SEED=true` and all required password environment variables are set.

---

## Deployment on Render

1. Connect the repository to Render using [`render.yaml`](render.yaml) (Blueprint).
2. Render provisions:
   - **Web Service** (`aerotrack-logistics`) built via `npm ci && npm run build` and started via `node server/dist/index.js` on port `10000` with health check `/api/v1/health`.
   - **Managed PostgreSQL** (`aerotrack-postgres`); migration [`001_initial_schema.sql`](server/src/db/migrations/001_initial_schema.sql) automatically runs `CREATE EXTENSION IF NOT EXISTS postgis`.
   - **Managed Key Value / Redis** (`aerotrack-redis`).
3. Set `CLIENT_ORIGIN`, `API_ORIGIN`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` in the Render dashboard (`JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` are auto-generated).
4. **Automatic Free-Tier Startup Bootstrap**: `render.yaml` sets `RUN_MIGRATIONS_ON_START=true`, so no paid Render Shell is required. On first boot the server idempotently runs migrations (`CREATE EXTENSION IF NOT EXISTS postgis`), creates the initial admin from `ADMIN_EMAIL`/`ADMIN_PASSWORD` if none exists, and seeds demo drivers/customers only when `ALLOW_DEMO_SEED=true`. Subsequent restarts skip already-applied migrations and existing accounts.
5. **HTTPS, WebSockets & Mobile GPS**: Render terminates TLS at the edge (`TRUST_PROXY=1`), enabling `wss://` Socket.IO upgrades, `Secure` HTTP-only cookies (`COOKIE_SECURE=true`), and browser Geolocation API access on mobile devices.

### Free-Tier & External Service Limits
- **Render Free Web Service (Sleep & Cold Start)**: Spins down after 15 minutes of inactivity, causing a ~30–50s cold start on the next request.
- **Render Free PostgreSQL (Expiry)**: Free-tier Postgres databases expire after 30 days unless upgraded to a paid plan.
- **Public OSRM / Photon / Nominatim / OpenStreetMap Tiles**: Public routing (`router.project-osrm.org`), geocoding (`nominatim` / Photon), and OSM tile servers enforce strict rate limits and fair-use policies (no heavy traffic or bulk scraping). For production workloads, replace `OSRM_BASE_URL`, `NOMINATIM_BASE_URL`, and `VITE_MAP_TILE_URL` with self-hosted instances or commercial providers (e.g. Mapbox, MapTiler, Stadia Maps, or a dedicated OSRM container).

---

## Known Limitations

- **Dev-only dependency advisories**: `npm audit --omit=dev` reports **0** production vulnerabilities. Running `npm audit` with devDependencies reports moderate/high advisories in `tinypool` and `esbuild` (pulled in by `vitest` / `vite` dev tooling only, not shipped in the production runtime container).
- **CSP `style-src 'unsafe-inline'`**: Helmet's Content Security Policy permits `'unsafe-inline'` for `style-src` because Leaflet applies dynamic inline positioning styles to map tiles and markers.
- **Single-city bounds**: Address validation and telemetry sanity checks are scoped to the Bengaluru metropolitan bounding box.

---

## Suggested GitHub Topics

`logistics` `delivery-tracking` `bengaluru` `postgis` `react` `typescript` `nodejs` `express` `socketio` `redis` `leaflet` `docker`

---

## License

Released under the [MIT License](LICENSE).
