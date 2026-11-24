# AeroTrack — Bengaluru Delivery Tracking Platform

AeroTrack is a three-role delivery tracking platform for Bengaluru with separate experiences for **Customers**, **Drivers**, and **Admins**.

## Requirements

- **Node.js 20+ LTS** (configured in `engines.node >= 20.0.0`)
- **Docker Desktop** (PostgreSQL 15 with PostGIS 3.4 + Redis 7)

## Quick Start

1. **Configure environment variables:**
   ```bash
   cp .env.example .env
   ```
   `.env` is git-ignored; never commit real secrets.

2. **Start PostgreSQL/PostGIS and Redis:**
   ```bash
   docker compose up -d postgis redis
   ```
   On a fresh Docker volume, `server/src/db/docker-init/01-init-aerotrack.sh` runs automatically via `/docker-entrypoint-initdb.d` to create the `aerotrack` database and enable `postgis` and `pgcrypto` — no manual `createdb` is needed.
   *(If upgrading from a pre-existing `postgis_data` volume, reset cleanly with `docker compose down -v && docker compose up -d postgis redis`.)*

3. **Install dependencies, run migrations, and seed Bengaluru data:**
   ```bash
   npm install
   npm run build
   npm run db:setup
   ```

4. **Start the development servers:**
   ```bash
   npm run dev
   ```
   - API + Socket.IO: `http://localhost:4000`
   - Web App (Vite): `http://localhost:5173`

5. **Run automated tests & coordinate verification:**
   ```bash
   npm test
   npm run verify:coords
   ```

## Seeded Demo Credentials (Local Development Only)

Credentials are documented here only and are never displayed in the application UI.

| Role | Name | Email | Password |
| :--- | :--- | :--- | :--- |
| **Admin** | Neha Kulkarni | `admin@aerotrack.in` | `Admin@BLR2026!` |
| **Driver** | Arjun Rao (`KA-03-MJ-4821`) | `arjun.rao@aerotrack.in` | `Driver@BLR2026!` |
| **Driver** | Karthik Gowda (`KA-01-HG-2910`) | `karthik.gowda@aerotrack.in` | `Driver@BLR2026!` |
| **Driver** | Meera Nair (`KA-05-EB-6142`) | `meera.nair@aerotrack.in` | `Driver@BLR2026!` |
| **Driver** | Kavya Hegde (`KA-04-EV-3318`) | `kavya.hegde@aerotrack.in` | `Driver@BLR2026!` |
| **Customer** | Ananya Deshmukh | `ananya@example.in` | `Customer@BLR2026!` |
| **Customer** | Vikram Menon | `vikram@example.in` | `Customer@BLR2026!` |
| **Customer** | Priya Sundaram | `priya@example.in` | `Customer@BLR2026!` |

*(All 8 Bengaluru drivers share `Driver@BLR2026!`; all 5 Bengaluru customers share `Customer@BLR2026!`. Customers can also self-register at `/signup`.)*

## Architecture Overview

- `shared/` — TypeScript domain types, strict order state machine, Bengaluru hubs/localities, pricing, and IST helpers.
- `server/` — Express + Socket.IO (`/api/v1`), cookie-based JWT + rotating refresh tokens, CSRF middleware, strict RBAC, PostGIS repositories, and migrations.
- `apps/` — React + TypeScript + Vite SPA with three role-isolated shells (`/customer`, `/driver`, `/admin`, plus hidden admin-only `/internal/health`).
