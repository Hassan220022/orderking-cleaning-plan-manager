# Record the two English MP4s

Use a live, seeded build in the dedicated Cleaning Plan Manager environment. Rehearse under the seeded staff account and the seeded admin account. Save credentials outside videos and source. A physical device camera and real network transition are preferred; browser image decoding and browser-offline mode are useful previews but do not satisfy a claim of physical iOS or airplane-mode proof.

## Walkthrough — 4:35 target

| Time | On screen | Spoken point |
|---|---|---|
| 0:00–0:25 | Staff opens today's rooms; admin QR is available for one assigned room | “This is OrderKing's Cleaning Plan Manager. A cleaning starts from that room's QR, not a manual check-off.” |
| 0:25–0:50 | Open native Scan tab and show the real network transition into airplane mode; ensure Wi-Fi is also off | “I'm going offline before scanning. This login and room assignment were loaded beforehand.” |
| 0:50–1:30 | Scan the real QR and use optional checklist; confirm locally | “The app records a UUID and the original scan time. Pending sync means the server hasn't confirmed it yet.” |
| 1:30–2:05 | Re-enable connectivity and wait for automatic sync; show history/confirmed status | “When connectivity returns, the same scan is retried, rather than creating a new ID.” |
| 2:05–3:00 | Admin opens Proof Trail and filters to show that room and scan | “Here is that same scan. The recorded and synced times distinguish when the QR was scanned from when it reached the backend.” |
| 3:00–3:45 | Export proof for that room and period and open it | “The proof export is filtered to the room and date range shown here.” |
| 3:45–4:35 | Show top-level folders, queue module, and backend scan acceptance or uniqueness check | “The mobile app, API and dashboard are separate. The design choice is one persistent client UUID with server-enforced idempotency, because a request can succeed even when the response is lost.” |

## Backend Strength Showcase — 2:30 target

| Time | On screen | Spoken point |
|---|---|---|
| 0:00–0:12 | Live apps or API terminal without secrets | “My strongest area is Backend. I'll show how it accepts a queued scan once and produces proof for review.” |
| 0:12–0:57 | Demonstrate a real scan, queued payload replay, one canonical ID, no duplicate proofs | “The scan keeps its UUID after reconnect. Replaying it returns the existing result.” |
| 0:57–1:44 | Filter the proof trail to that room; show signed photo if available, verify audit chain and export a narrow PDF or CSV | “The proof is tied to the scanned room and period. The audit verifier checks integrity rather than trusting an exported row.” |
| 1:44–2:24 | Show transaction, role check and unique key or the related checks in code | “Client-only duplication protection isn't enough. The backend must make the idempotency decision in the same authoritative write path.” |
| 2:24–2:30 | Show confirmed scan and export summary | “One scan, one proof record.” |

Before sharing either recording, verify duration, playback, display legibility, and the absence of sensitive values. The two English MP4s require separate links and reviewer access. The browser preview remains supplemental until a native camera and airplane-mode run is captured.
