# Cleaning Plan Manager · Backend

Fastify + TypeScript on Node.js 24 LTS (22+ supported) with Zod, Supabase Auth/Postgres/Storage, and CSV/PDF proof exports. The default API port is **4100**; mobile and dashboard must use this same API origin. Use a dedicated Supabase database, set of accounts and proof bucket.

## Run

1. From this directory run `npm ci` and copy `.env.example` to `.env`.
2. Set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` for the **Cleaning Plan Manager** project. A Supabase publishable key (or legacy anon key) is enough: no service-role key is used by the server, mobile app or dashboard.
3. Apply the SQL files in [`supabase/migrations/`](supabase/migrations/) in filename order. For an existing environment, apply only migrations not already recorded; do not rerun the initial migration or seed.
4. Adjust `CORS_ORIGINS` to the dashboard origin and any Expo web QA origin. Run `npm run dev`, or `npm run build && npm start`. A successful `GET /health` response is `{"status":"ok"}`; it checks the web server, not data availability or email delivery. Responses carry `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` and HSTS headers, and every upstream Supabase request is bounded by `SUPABASE_REQUEST_TIMEOUT_MS`.
5. In Supabase Auth, enable email/password and set the minimum password length to **8**, matching the API validation. Leave recovery disabled unless the selected environment has a verified email delivery path (see below).

### Password recovery

The backend defaults to `PASSWORD_RESET_ENABLED=false`. Leave it disabled until the dedicated Supabase project has an authorized SMTP service for the intended recipients and the **Auth → Email Templates → Reset password** template contains the numeric one-time code `{{ .Token }}` instead of a confirmation link. Supabase's default mail service is limited to authorized project-team addresses and does not validate external delivery. See [Supabase email templates](https://supabase.com/docs/guides/auth/auth-email-templates) and [SMTP setup](https://supabase.com/docs/guides/auth/auth-smtp).

Example recovery template:

```html
<h2>Reset your Cleaning Plan Manager password</h2>
<p>Enter this one-time code in the app: <strong>{{ .Token }}</strong></p>
<p>If you did not request a reset, ignore this email.</p>
```

After testing the message in the target environment, set `PASSWORD_RESET_ENABLED=true`. Staff request a code, then enter it and a new password in the app. The reset endpoint does not accept an existing sign-in token. It verifies the code specifically for recovery, keeps the recovery session server-side, and requests revocation of existing sessions after the password changes. The request response is the same for eligible and unknown email addresses; that response alone is not evidence of receipt.

Set `TRUST_PROXY` only when a known reverse proxy fronts this API: a hop count (1–10) or comma-separated trusted proxy IPs/CIDRs. `true`, wildcards, hostnames and catch-all prefixes such as `0.0.0.0/0` are rejected because they would let clients spoof their rate-limit bucket. The legacy `TRUSTED_PROXY_IPS` exact-IP list is still honored when `TRUST_PROXY` is empty. The default trusts no forwarded client IP headers.

### Demo fixtures

The seed creates the demo cleaner (`cleaner@cleaning.example`) and admin (`admin@cleaning.example`), 10 rooms on two floors, daily coverage, 69 historical confirmed cleanings across seven prior Cairo business dates, and one missed cleaning for Meeting Room B yesterday on first seed. Prior scans are inserted through PostgreSQL and audited by the same trigger used for live confirmations. Today’s rooms are initially due for a new scan. For the QR flow, fetch the unique token for a due assigned room on the admin dashboard, then present its QR to the mobile scanner.

Set two distinct generated demo passwords, 16–72 UTF-8 bytes, using an approved local secret workflow:

```sh
umask 077
# Set CLEANING_DEMO_STAFF_PASSWORD and CLEANING_DEMO_ADMIN_PASSWORD privately first.
npm run --silent seed:render > /tmp/cleaning-seed-private.sql
```

Run the rendered SQL via the isolated test project’s database migration/admin interface; it contains bcrypt password hashes and must never be committed, printed, uploaded to public storage, or sent in reviewer-facing code. Delete the temporary file after applying. Existing credentials are not rotated when the fixture is reapplied. Share test credentials only with verified reviewers through a private channel.

## API

Responses are JSON unless an export endpoint is requested. Every handler validates applicable request data; error bodies are `{statusCode,error,message}`. For protected calls send `Authorization: Bearer <access_token>`. An admin requires both the immutable Supabase app-metadata role claim and a matching live profile. Registration creates staff only; the admin seed explicitly promotes the demo administrator.

| Method/path                                         | Request / response                                                                                               |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `POST /auth/register`                               | `{name,email,password}` → session or `confirmation_required` when email verification is enabled                  |
| `POST /auth/login`                                  | `{email,password}` → `{access_token,refresh_token,expires_at,user}`; expiry uses Unix seconds                     |
| `POST /auth/refresh`                                | `{refresh_token}` → rotated session or `401` when the refresh token is rejected                                  |
| `POST /auth/forgot-password`                        | `{email}` → generic response; requests the recovery code when enabled                                            |
| `POST /auth/reset-password`                         | `{email,code,password}`; code is 6–10 digits, recovery OTP only, no Bearer token, password at least 8 characters  |
| `GET /auth/me`                                      | `{id,email,name,role}`                                                                                           |
| `GET /rooms/my`                                     | staff `{items:[occurrence]}`; each room includes its clean status, not its secret QR token                       |
| `GET /rooms`                                        | admin `{items:[room]}`; each room includes its QR token and embedded schedules                                   |
| `POST /rooms`, `PATCH /rooms/:id`                   | admin room name, floor, active state, or optional `regenerate_qr` on PATCH                                       |
| `POST /rooms/:id/schedules`, `PATCH /schedules/:id` | admin schedule assignment and window; frequencies `daily`, `weekdays`, `weekly`; weekly takes ISO weekday 1–7    |
| `POST /scans/resolve`                               | staff `{qr_token,scanned_at}` → `{room_id,room_name,floor}`; validates without creating a scan                   |
| `POST /scans`                                       | staff `{scan_id,qr_token,scanned_at,checklist?}` → confirmed scan or same existing scan on owner retry           |
| `POST /scans/sync`                                  | staff `{scans:[…]}` (1–25) → `{items:[{scan_id,ok,scan?,error?}]}`; independent per-item result                  |
| `POST /scans/:id/photo`                             | staff owner; `{base64,mime_type}` JPEG/PNG/WebP up to 5 MiB decoded; staff response does not expose a signed URL |
| `GET /scans/my`                                     | staff `{items,total,page,limit}`                                                                                 |
| `GET /scans`, `GET /audit`                          | admin paginated collections; optional room, user, and date filters                                               |
| `GET /reports/overdue`                              | admin `{items,from,to}` for due windows whose end passed                                                         |
| `GET /reports/proof`                                | admin `room_id` required; `format=pdf\|csv`; response is an attachment                                           |
| `GET /audit/verify`                                 | admin `{valid,checked,first_invalid_id,head_hash?}`                                                              |
| `GET /staff`, `GET /dashboard/summary`              | dashboard assignment list and KPI counts                                                                         |

For lists use `page` (1-based), `limit` (1–100), `room_id`, `user_id` or `staff_id`, and inclusive Cairo date bounds `from` / `to` as `YYYY-MM-DD` where supported. A page beyond the last row (PostgREST `PGRST103` / `416`) returns an empty page rather than a server error. Reports default to seven dates ending today and allow no more than 32 dates per report. Proof exports include up to 500 rows, escape CSV formula-leading values, and report whether a photo is on file without embedding a reusable URL. PDF is an English report; names outside basic Latin may be lossy in the PDF font, while CSV preserves UTF-8.

### What the evidence does and doesn’t prove

- QR tokens come from cryptographic random bytes. Staff cannot read them through room assignments, Supabase RLS or the redacted history lookup. The captured Cairo time controls assignment matching. An active window takes precedence; a scan after the most recent ended same-day window is recorded as late when eligible. A completed occurrence is never reused as a second cleaning. Rotation invalidates an old token for scans not yet accepted; previously accepted client-ID retries still return the original record. QR possession alone is not physical-presence attestation.
- Offline timestamps are recorded separately from the server’s `synced_at` and accepted up to seven days in the past, with two minutes of future clock tolerance. The same UUID is idempotent per owner; a different UUID cannot add a second scan for the same schedule occurrence. Offline work for an assignment edited/deactivated before upload may need admin review; schedule definitions are not historical snapshots.
- The scan insert and initial audit event share one PostgreSQL transaction. Audit hashes contain the prior hash, immutable event facts and a canonical representation of the timestamp. An advisory lock serializes appends. RLS and grants disallow authenticated writers to the audit table, and a trigger rejects normal UPDATE, DELETE and TRUNCATE. This is tamper evidence, not protection against a database superuser rewriting the entire chain; anchor a head hash externally for higher assurance.
- Images are stored under a per-user/per-scan path in a private bucket, with file size and MIME restrictions. Only the admin scan list generates signed proof URLs, expiring after five minutes. The `supabase_realtime` publication covers `public.scans`, `public.rooms` and `public.cleaning_schedules`; the dashboard treats every event as an invalidation signal and refetches through the authorized API. Use HTTPS, configure `TRUST_PROXY` and shared rate limiting, and define retention for physical proof before a production launch.

## Verification

```sh
npm run format:check
npm run lint
npm run typecheck
npm run build
npm test
```

Tests exercise schema and SQL behavior in embedded PostgreSQL with Auth and Storage stubs and real pgcrypto, as well as Fastify validation/auth gates, proxy trust, secret-key rejection, security headers, upstream timeouts, `PGRST103` handling, session refresh, password rules, Cairo timezone calculations, CSV formula escaping and PDF output. Hosted email delivery and physical-camera behavior require distinct runtime checks.
