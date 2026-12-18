# Verification results

## Environment and fixtures

Verification ran against a dedicated Supabase environment seeded with two demo accounts, 10 rooms across two floors, 10 schedules, a week of historical data, and a deliberately missed cleaning. The database configuration was checked for row-level security, private proof-photo storage, and the `supabase_realtime` publication covering `public.scans`, `public.rooms` and `public.cleaning_schedules`.

## Checks run

| Area | Observed result |
| --- | --- |
| Tooling | Biome format and lint checks pass across `backend/`, `dashboard/`, `mobile/`, `tests/` and `scripts/` with a 100-column line width. The root `.editorconfig` fixes two-space indentation. |
| Backend | TypeScript, production build, and automated API, schema and report checks pass, covering hardening rules too: proxy trust, secret-key rejection, security headers, upstream timeouts, `PGRST103` empty pages, refresh tokens, password length and the realtime publication migration. A live run authenticated both roles, blocked staff access to admin routes, and returned staff assignments without room QR tokens. Repeated concurrent requests for one client UUID produced a single record. A demo photo upload created one audit event and preserved the chain; an authorized reviewer retrieved the private evidence through a signed URL. The admin scan list issues those URLs, not the staff upload response. |
| Mobile | TypeScript, the Expo web export, and unit tests pass for tab selection, QR validation, per-account queue persistence, network and photo retry, rejection handling, Cairo dates, silent session refresh, stored-session parsing and reminder planning. The app also ran in Expo Go on an iPhone 17 Pro simulator against the hosted API: sign-in, room list, due/done counters and the Scan tab rendered with the native iOS tab bar. Bundle output alone is not device-execution evidence. |
| Dashboard | TypeScript, Vite build, unit tests for Cairo time formatting, and 16 Chromium Playwright tests pass. They cover admin-only access, room and weekly schedule creation, QR download/replacement, audit and overdue views, proof filters, PDF/CSV downloads, responsive layout, silent token refresh and rejected refresh, 401 on mutations and exports, error and empty states, pagination edge cases, INSERT/UPDATE invalidation and reconnect fallback using a simulated Realtime WebSocket. |
| Connected browser | Actual QR-image decoding while Chromium was offline added one pending scan. On reconnect, the app automatically synced it with the original UUID and capture timestamp. The same scan appeared once in staff History, the admin Proof Trail, the scoped CSV and the PDF. The server's audit verification reported an intact chain. |

## Not verified here

- Physical-device installation and camera capture on a real phone, a device restart while offline, and native airplane-mode networking. The simulator run exercised the UI and API, not a physical camera.
- Receipt of an external password-recovery email and completion on a physical device.
- Remote push or physical-device notification delivery; on-device reminders are a separate capability.
- Delivery of a committed hosted INSERT or UPDATE to the dashboard over a live production WebSocket. The hosted handshake verified both bindings; the dashboard event behavior was tested with a fixture, not a hosted database write.

To reproduce the full browser workflow, see [the connected test](../tests/README.md). Use the [acceptance checklist](ACCEPTANCE.md) for remaining physical-device checks.
