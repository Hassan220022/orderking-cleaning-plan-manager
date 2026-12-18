# Cleaning Plan Manager acceptance gates

Source: OrderKing Cleaning Plan Manager challenge. No check is marked as passed here until evidence is captured. Use only the new Cleaning Plan Manager project and synthetic fixtures. Never connect these tests to the Time Tracker project.

## Evidence ladder

1. **Static**: builds, migrations and configuration exist. This is not execution evidence.
2. **Local**: API / UI behavior runs against fixture backend or real database; note which.
3. **Integrated**: isolated hosted project, actual auth, app queue, API, database, proof export and review connected.
4. **Native**: record device platform/model/OS, browser versus installed build, actual camera use, actual offline transition and fresh-app queue recovery. Browser or injected network failure can verify behavior but cannot establish physical iOS or airplane mode.

| Gate | What to exercise | Pass evidence |
|---|---|---|
| Auth | Register a staff user, log in, view profile, sign out; expire the session; request password reset | Employee-only default role, secured native session, expiry returns to login; actual mailbox delivery and native deep link verified separately from endpoint response |
| Staff rooms | Load today's assignments, search by name, filter floor and status, pull to refresh | Name/floor/window shown; due/done/overdue respond correctly, and unassigned rooms stay hidden |
| QR required | Display an admin-generated QR; scan with mobile camera; reject invalid/retired QR; never use a manual completion shortcut | Valid QR resolves its assigned room; checklist/photo are optional; successful submission has a server-confirmed scan ID |
| Offline | Load app while signed in and online; actually disable network; scan assigned-room QR; close and reopen app while still offline | Same client UUID and capture timestamp survive app restart; pending badge persists; no confirmed status yet |
| Replay | Re-enable network; wait for automatic sync; retry identical client ID using the same user | Exactly one canonical scan, with original capture time and distinct sync time; original queue item cleared only after acknowledgement |
| Mixed batch | Sync a valid item and rejected item in one request | Valid item acknowledged; rejected item has a clear retained failure state; a lost response can be retried safely |
| Proof photo | Add a synthetic JPEG, confirm upload before/after reconnect, open as permitted reviewer | Private object storage; signed URL only, opens for reviewer before expiry; HTTP response and proof trail refer to the same scan |
| Admin access | Employee attempts to open admin screen and use admin list/report routes; admin logs in via the dashboard | Employee action is denied, administrative UI remains inaccessible, admin sees authorized state |
| Rooms and schedules | Create/update room, print QR, manage schedule and assignment, rotate QR, deactivate schedule | QR renders as printable image; rotation invalidates previous code; assignment status updates without affecting unrelated rooms |
| Proof trail | Filter by room/staff/period; find the queued scan by ID; inspect audit chain; export PDF and CSV | Same ID is visible once; downloads are nonempty, valid PDF/CSV, scoped to the chosen room/period; audit verification reports intact |
| Missed cleaning | Locate a seeded past due occurrence with no qualifying scan | Counts and overdue details agree for the same occurrence and business date |
| Data and UI | Check 10 rooms across 2 floors, one week of scan history plus a missed cleaning; exercise loading/error/empty states; desktop/tablet view and mobile tabs | Screenshots and counts; no secrets or real employee data; meaningful states on each screen |
| Delivery | Three packages, package setup READMEs, environment examples, safe test-account handoff, two separate English MP4 links | Working source + reviewer-accessible links, not placeholder or owner-only links; review before submission |

## Recording evidence log

Record run time, project target, synthetic seed revision, build or commit hash, device/runtime, status, and link for each check. Mask bearer tokens, account passwords, room QR tokens outside the synthetic scene, and transient signed photo URLs. Keep voiceovers truthful to the demonstrated runtime.
