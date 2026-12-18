# Cleaning Plan Manager

Cleaning Plan Manager connects an Expo app for cleaning staff to a Fastify API and a Vite admin dashboard. Staff capture room QR codes, retain pending scans when the device loses connectivity, and sync when it reconnects. Administrators manage rooms and schedules and review the resulting proof trail. The design treats a pending local scan and an accepted server record as different states.

| Component | Set up and run |
| --- | --- |
| Expo React Native mobile app | [mobile/README.md](mobile/README.md) |
| Fastify API, database migrations and seed | [backend/README.md](backend/README.md) |
| Vite manager dashboard | [dashboard/README.md](dashboard/README.md) |

## Run the three apps

1. Use Node.js 24 LTS. Run `npm ci` in each application and follow its setup guide to create a local environment file from the example. Do not commit the actual environment files or test passwords.
2. Configure the API for the **Cleaning Plan Manager** Supabase project. Do not reuse the Time Tracker project, its keys, or its seed data. When setting up a fresh project, apply the Cleaning Plan Manager migrations and then load the synthetic demo fixtures.
3. Start the API, then the dashboard and Expo app. The API listens on port **4100** by default. Use the host machine's LAN address on a phone, `localhost` for a local iOS Simulator, or `10.0.2.2` for a standard Android emulator.
4. Sign in to the staff and admin interfaces with the separately provided synthetic demo credentials. For device testing, use a QR generated from the admin app and turn off the network **after** loading the staff account and assigned rooms. Restore the network to observe sync. Do not equate a browser preview or successful bundle with a native camera test.

## Main workflow

Create a room, assign a schedule, and print the room QR in the admin dashboard. With the corresponding staff account, capture the code in the mobile app, optionally complete the checklist and attach a proof photo, then confirm. On an offline device the app queues the scan using a client-generated identifier and timestamp; the backend validates and deduplicates uploads. Use the proof trail to find the accepted scan, inspect overdue schedules, export the room's evidence, and verify the audit chain.

A QR identifies a room; it is not a guarantee that someone was physically present or that a cleaning was performed. The recorded scan and optional evidence support review. Proof photos are private and credentials are distributed outside the repository.

## Verification

See [the verification notes](docs/VERIFICATION.md), [acceptance checklist](docs/ACCEPTANCE.md), and [connected test instructions](tests/README.md). The [API smoke test](scripts/smoke.mjs) is read-only by default; enable mutations only with synthetic test credentials, an unused assigned room, and the dedicated Cleaning Plan environment. Run `bash scripts/package-source.sh` to build a source-only ZIP without credentials or test artifacts.

## Submission checklist

- Provide the GitHub source link or a source ZIP.
- Add a reviewer-accessible link for the **English walkthrough (4–5 minutes)**: offline QR capture, automatic sync, the same entry in the dashboard, evidence export and one design decision.
- Add a separate reviewer-accessible link for the **English Strength Showcase (2–3 minutes)**. Pick one area and show the running product.
- Share synthetic staff and admin credentials privately. Do not include the challenge PDF in the repository or expose live access tokens in recordings.
