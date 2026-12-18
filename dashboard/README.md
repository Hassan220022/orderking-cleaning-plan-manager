# Cleaning Plan Manager · Admin dashboard

Responsive React + Vite + TypeScript dashboard using Tailwind and the Cleaning Plan Fastify REST API.

## Run locally

Use Node 22 LTS or later.

```bash
npm ci
cp .env.example .env.local
npm run dev -- --host 127.0.0.1 --port 5174 --strictPort
```

Open http://127.0.0.1:5174. Run the Cleaning Plan Manager API on port 4100 first, or set `VITE_API_URL` to its deployment. The API must permit your dashboard origin in its CORS configuration. Sign in with the separate Cleaning Plan admin demo account provided privately.

- **Overview:** today's site counts, recent confirmed scans, and overdue cleaning windows. Dates are displayed in Cairo time.
- **Rooms & schedules:** create/edit rooms and assign cleaning windows. Print a room label or download a QR PNG. The label encodes the existing server-issued token, not a website address. Regenerating a QR invalidates its previous token for new scans; replace old printed copies.
- **Proof trail:** filter scans and audit events by room, staff, and inclusive date range. Review missed windows, inspect recorded checklist/photo (when available), verify the server's audit hash chain, and download per-room PDF/CSV reports. The selected room, staff filter, and inclusive Cairo dates also apply to exports.
- **Access:** Supabase-backed Fastify login, followed by a server-verified admin profile. Access tokens are kept in memory and tab-scoped session storage. Same-tab reload rechecks admin access through the API; expiry or revoked access clears the session. No Supabase service key, passwords, or room secrets are committed. The dashboard can be deployed as a static build.
- **Freshness:** manual refresh always works. To enable Realtime, set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` to the same dedicated Cleaning Plan Supabase project used by Fastify. The signed-in admin needs RLS access to the already-published `public.scans` table. A scan INSERT refreshes the authorized REST views and briefly shows “New cleaning scan received.” A scan UPDATE refreshes the views, including attached proof and audit evidence, without a new-scan notice. The dashboard never renders or persists change payloads. If the connection fails, use the existing Refresh button; a successful reconnect refreshes the current view. With no Realtime configuration the dashboard remains manual-only.

## Validate

```bash
npm run build
npx playwright install chromium
npm test
```

If Chromium is already installed, use `PLAYWRIGHT_CHROMIUM_PATH=/usr/bin/chromium npm test`. The dashboard suite supplies deterministic HTTP fixtures and verifies admin-only access, room and weekly schedule creation, QR download/replacement, audit and overdue views, proof filters, both downloads and tablet bounds. It also exercises INSERT/UPDATE invalidation, a proof photo arriving in an already-open detail, and reconnect/manual fallback using a simulated WebSocket. A separate connected smoke test is required to validate live Fastify/Supabase integration.
