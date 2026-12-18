# Verification notes

## Hosted environment

The dedicated OrderKing **Cleaning Plan Manager** project was empty before migration. The Cleaning Plan Manager migration was applied there through Supabase MCP; Time Tracker was not reused. Verified row-level security on all five application tables, a private proof bucket, and publication of scan inserts to Realtime.

The synthetic fixtures initially contained ten rooms across two floors, ten schedules, seven days of data, 69 scans, two test users, and a deliberately missed visit. Testing adds new synthetic proof records rather than changing historical fixture results.

## Results

The backend typecheck, production build, and five automated tests passed.

- **Live API:** Both synthetic accounts authenticated. Staff were denied admin routes, and room assignments did not reveal QR tokens. Concurrent retries with one client UUID produced one database record. Attaching a sample image added one proof event, returned a signed URL, and preserved audit continuity. Room-scoped CSV and PDF exports passed signature and content checks.
- **Mobile:** TypeScript and nine offline/domain tests passed. Expo web, iOS, and Android bundles exported successfully. No physical iPhone/Android execution, native camera, or real airplane-mode test is claimed on the basis of bundles.
- **Admin dashboard:** TypeScript and Vite production build passed. Three Chromium fixture tests cover access denial, scheduling, QR output, proof filters, exports, audit display, and responsive bounds. Realtime is optional; the publication is configured, but receipt over a production WebSocket is not claimed unless independently verified.
- **Auth email:** The reset flow with a custom scheme is implemented. Receipt of an external recovery email and a native app deep-link launch remain unverified.
- **Overdue reminders:** Optional on-device reminder scheduling is implemented; it is not a remote push service and physical notification delivery has not been verified.

## Connected browser run

The final Chromium run used a real synthetic room QR image and browser network isolation. It displayed **one pending scan** while offline. Restoring connectivity caused automatic sync without another user action. The server returned the same client UUID and original capture timestamp. Replaying the queued payload did not duplicate the record. Staff History and the admin Proof Trail both showed the same cleaning. The downloaded CSV and the extracted PDF text each contained that scan UUID exactly once, and the audit chain verified.

The recording uses this actual browser run. It is not a physical iPhone, device camera, or airplane-mode recording. The connected run is reproducible through [the QA harness](../tests/README.md).
