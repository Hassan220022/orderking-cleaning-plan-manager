# Cleaning Plan Manager

A QR-based cleaning workflow with an Expo staff app, a Fastify API, and a React admin dashboard. Staff scan assigned rooms, keep pending cleanings when connectivity drops, and sync automatically when it returns. Managers assign schedules, review missed cleanings and proof photos, and export room-level evidence.

## Project layout

| Component | Role | Setup |
| --- | --- | --- |
| `mobile/` | Assigned rooms, QR capture, offline queue, scan history | [Mobile guide](mobile/README.md) |
| `backend/` | Authentication, scan validation, Supabase schema and seed, reports | [API and database guide](backend/README.md) |
| `dashboard/` | Rooms, printable QR codes, schedules, proof trail | [Dashboard guide](dashboard/README.md) |
| `tests/` | Connected browser verification and proof-export checks | [Test guide](tests/README.md) |

## Run locally

1. Use Node.js 24 LTS. Run `npm ci` in each application and copy its `.env.example` as described in the setup guide.
2. Create a dedicated Supabase environment for the application. Apply the [migrations](backend/supabase/migrations/), then [load the synthetic fixtures](backend/README.md#demo-fixtures). They include 10 rooms across two floors, schedules, seven days of scan history, and a missed cleaning.
3. Start the API on port **4100**, then the dashboard and Expo app. Use your computer's LAN address on a physical phone, `localhost` on an iOS Simulator, or `10.0.2.2` on a standard Android emulator.
4. Use the seeded staff and admin accounts. Existing demo credentials are provided privately to the intended reviewer; fresh installations generate their own distinct demo passwords. Never commit active environment files, passwords, or exported proof data.

## How a scan becomes proof

1. An admin assigns a room schedule and generates its printable QR.
2. Staff read the QR, optionally complete a checklist or attach a photo, and save. A scan saved offline has a persistent client UUID and appears as pending until the server acknowledges it.
3. On reconnect, the app retries the same UUID. The API checks the assignment and captured time, records eligible late cleanings as late, and prevents a duplicate for that schedule occurrence. Capture and sync times are stored separately.
4. An admin filters the proof trail and exports CSV or PDF. Photos are in a private bucket and are accessed through expiring signed URLs. The append-only audit hash chain detects inconsistencies in recorded event history.

A QR identifies a room but cannot prove physical presence or that cleaning took place. An audit chain makes tampering evident under normal database permissions; it does not protect against unrestricted database administrators rewriting the entire chain.

## Verification

See [verification results](docs/VERIFICATION.md), the [acceptance checklist](docs/ACCEPTANCE.md), and the [connected browser test](tests/README.md). The [API smoke test](scripts/smoke.mjs) is read-only unless explicitly opted into mutations with synthetic credentials. To assemble a source-only ZIP, run `bash scripts/package-source.sh`.

## Demo recordings

1. [English connected walkthrough (4:30)](https://drive.google.com/file/d/1ObxoruxTsa4X7GVPC3W4acN9HjJDB7OB/view?usp=drivesdk)
2. [English Backend Strength Showcase (2:30)](https://drive.google.com/file/d/1eDoMs74QKFxPFgm9YlGPSu7hg-Ya9BKF/view?usp=drivesdk)

The English walkthrough (4–5 minutes) and separate Backend Strength Showcase (2–3 minutes) are intended to demonstrate the workflow and its design choices. The connected browser run decoded a real QR image, queued a scan while Chromium was offline, and verified the same record after automatic sync. It did not test a physical phone's camera or airplane mode. See the [recording guide](docs/RECORDING.md) for the native walkthrough procedure.
