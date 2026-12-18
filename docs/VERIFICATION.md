# Verification results

## Environment and fixtures

Verification ran against a dedicated Supabase environment seeded with two synthetic accounts, 10 rooms across two floors, 10 schedules, a week of historical data, and a deliberately missed cleaning. The database configuration was checked for row-level security, private proof-photo storage, and publication of scan inserts to Realtime.

## Checks run

| Area | Observed result |
| --- | --- |
| Backend | TypeScript, production build, and automated API, schema and report checks passed. A live run authenticated both roles, blocked staff access to admin routes, and returned staff assignments without room QR tokens. Repeated concurrent requests for one client UUID produced a single record. A synthetic photo upload created one audit event and preserved the chain; an authorized reviewer retrieved the private evidence through a signed URL. In the current API, the admin scan list issues these URLs, not the staff upload response. |
| Mobile | TypeScript and offline queue/domain tests passed. Expo bundles were exported for web, iOS, and Android. Bundle output is not device-execution evidence. |
| Dashboard | TypeScript and Vite build passed. Chromium fixture tests exercised role enforcement, room and schedule actions, QR output, filters, proof exports, audit display, and responsive layout. |
| Connected browser | Actual QR-image decoding while Chromium was offline added one pending scan. On reconnect, the app automatically synced it with the original UUID and capture timestamp. The same scan appeared once in staff History, the admin Proof Trail, the scoped CSV and the PDF. The server's audit verification reported an intact chain. |

## Not verified

- Physical-device installation and camera capture, a device restart while offline, and native airplane-mode networking.
- Receipt of an external password-recovery email and completion on a physical device.
- Remote push or physical-device notification delivery; on-device reminders are a separate capability.
- End-to-end delivery of a Realtime event to the production dashboard over a live WebSocket. A configured database publication alone does not demonstrate receipt.

To reproduce the full browser workflow, see [the connected test](../tests/README.md). Use [the acceptance checklist](ACCEPTANCE.md) for remaining physical-device checks.
