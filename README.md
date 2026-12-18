# Cleaning Plan Manager

A QR-based cleaning workflow with an Expo staff app, a Fastify API, and a React admin dashboard. Staff scan assigned rooms, keep pending cleanings when connectivity drops, and sync automatically when it returns. Managers assign schedules, review missed cleanings and proof photos, and export room-level evidence.

## Demo recordings

1. [English connected walkthrough (4:30)](https://drive.google.com/file/d/1ObxoruxTsa4X7GVPC3W4acN9HjJDB7OB/view?usp=drivesdk)
2. [English Backend Strength Showcase (2:30)](https://drive.google.com/file/d/1eDoMs74QKFxPFgm9YlGPSu7hg-Ya9BKF/view?usp=drivesdk)

The walkthrough follows a single cleaning from the door QR to the admin proof trail and a CSV/PDF export. The Backend Strength Showcase replays the same client UUID to show idempotent acceptance, audit verification and one canonical proof record.

## Architecture

```mermaid
flowchart LR
  Staff["Expo staff app (iOS, Android, web)"] -->|"queued scans, refresh token"| API["Fastify + TypeScript API"]
  Admin["React admin dashboard"] -->|"REST, live invalidations"| API
  API --> Auth["Supabase Auth"]
  API --> DB["Postgres with RLS"]
  DB --> Audit["Hash-chained audit trigger"]
  API --> Storage["Private proof storage (signed URLs)"]
  DB --> Realtime["Supabase Realtime"]
  Realtime -.->|"scans, rooms, cleaning_schedules"| Admin
```

The API holds the Supabase publishable key server-side, and no service-role key ships anywhere. The mobile app holds no Supabase key at all and keeps only its API access and refresh tokens. The admin dashboard optionally uses the Supabase publishable key to subscribe to Realtime. Every scan is written through one transactional RPC that also appends the audit event.

## Project layout

| Component | Role | Setup |
| --- | --- | --- |
| `mobile/` | Assigned rooms, QR capture, offline queue, scan history | [Mobile guide](mobile/README.md) |
| `backend/` | Authentication, scan validation, Supabase schema and seed, reports | [API and database guide](backend/README.md) |
| `dashboard/` | Rooms, printable QR codes, schedules, proof trail | [Dashboard guide](dashboard/README.md) |
| `tests/` | Connected browser verification and proof-export checks | [Test guide](tests/README.md) |

## Demo accounts

| Role | Email | Password |
| --- | --- | --- |
| Cleaning staff (mobile app) | `cleaner@cleaning.example` | Seeded demo password, shared privately |
| Administrator (dashboard) | `admin@cleaning.example` | Seeded demo password, shared privately |

The seed renders both accounts with distinct 16–72 byte passwords you choose locally (`npm run seed:render` in `backend/`); no password is committed to this repository. Existing credentials are never rotated when the seed is reapplied.

## Run locally

Prerequisites: Node.js 24 LTS and a dedicated Supabase project for this app.

```sh
# 1. Tooling at the repository root (Biome formatter and linter)
npm ci

# 2. Application dependencies
(cd backend && npm ci)
(cd dashboard && npm ci)
(cd mobile && npm ci)

# 3. Environment files
cp backend/.env.example backend/.env
cp dashboard/.env.example dashboard/.env.local
cp mobile/.env.example mobile/.env.local
```

Fill in the values from your Supabase project:

- `backend/.env`: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` (publishable or legacy anon key only).
- `dashboard/.env.local`: `VITE_API_URL=http://localhost:4100`, plus `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` to receive live updates.
- `mobile/.env.local`: `EXPO_PUBLIC_API_URL=http://localhost:4100/` for the iOS Simulator; use your Mac's LAN address for a physical phone and `http://10.0.2.2:4100/` for the Android emulator.

Apply the SQL files in `backend/supabase/migrations/` in filename order, then render and run the seed as described in the [backend guide](backend/README.md#demo-fixtures). Start each app in its own terminal:

```sh
(cd backend && npm run dev)                 # API on http://localhost:4100
(cd dashboard && npm run dev -- --port 5174) # Admin dashboard on http://localhost:5174
(cd mobile && npm start)                     # Expo staff app (press i for the iOS Simulator)
```

## Verification

Run every gate locally; CI runs the same commands on each push and pull request.

```sh
# Repository root: formatting and lint (Biome)
npm run format:check
npm run lint

# Backend: types, production build, API + embedded Postgres tests
(cd backend && npm run typecheck && npm run build && npm test)

# Dashboard: types, production build, unit tests, Playwright end-to-end tests
(cd dashboard && npm run typecheck && npm run build && npm run test:unit)
(cd dashboard && npx playwright install chromium && npm test)

# Mobile: types, Expo web export, queue and session unit tests
(cd mobile && npm run typecheck && npm run export:web && npm test)

# Per-application formatting and lint
(cd backend && npm run format:check && npm run lint)
(cd dashboard && npm run format:check && npm run lint)
(cd mobile && npm run format:check && npm run lint)
```

Observed results and the checklist for manual, hosted and device checks are in [verification results](docs/VERIFICATION.md) and the [acceptance checklist](docs/ACCEPTANCE.md). The [connected browser test](tests/README.md) runs the API, dashboard and an Expo web export together; the [API smoke test](scripts/smoke.mjs) is read-only unless you opt into mutations with demo credentials. To assemble a source-only ZIP, run `bash scripts/package-source.sh`.

## How a scan becomes proof

1. An admin assigns a room schedule and generates its printable QR.
2. Staff read the QR, optionally complete a checklist or attach a photo, and save. A scan saved offline has a persistent client UUID and appears as pending until the server acknowledges it.
3. On reconnect, the app retries the same UUID with the original capture time. The API checks the assignment and captured time, records eligible late cleanings as late, and prevents a duplicate for that schedule occurrence. Capture and sync times are stored separately.
4. An admin filters the proof trail and exports CSV or PDF. Photos live in a private bucket and are served through five-minute signed URLs. The append-only audit hash chain detects inconsistencies in recorded event history.

The walkthrough and backend guide describe the security boundaries in more depth; the root README stays focused on verified capabilities.
