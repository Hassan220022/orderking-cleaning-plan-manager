# Cleaning Plan Manager · staff mobile app

Expo SDK 58 and React Native. This app talks to the Cleaning Plan Manager Fastify API and must not point at the Time Tracker API or Supabase project.

## Run

1. Start the Fastify backend on port 4100 using the dedicated Cleaning Plan project and the synthetic cleaning-staff account.
2. Use Node.js 24 LTS. In this directory run `npm ci` and copy `.env.example` to `.env.local`.
3. Set `EXPO_PUBLIC_API_URL` to the backend address. Use `http://localhost:4100` from an iOS Simulator or browser, `http://10.0.2.2:4100` from an Android emulator, or your Mac/PC’s reachable private LAN address for a physical phone. Use a trusted HTTPS URL for traffic outside a private development network. Expo public variables are not secrets.
4. Run `npm start` and open the matching Expo client. For native testing, prefer a development build with camera and notification plugins configured. The physical iPhone / iOS simulator needs Expo-compatible tooling outside this Linux workspace. For web QA use `npm run export:web` and serve `dist` from port 5175; make sure the API allows that exact web origin.
5. Sign in as the assigned cleaning staff account supplied separately. New registrations get staff permissions only and need an admin to assign rooms.

## Offline QR workflow

- The native `expo-camera` scanner reads a printed room QR. The web QA screen explicitly decodes pixels from a supplied QR image with jsQR; it is not native camera footage. Neither accepts manual check-off.
- Each scan gets a client UUID and timestamp when read. On confirmation it is stored in AsyncStorage before any network request. The queue is isolated per account and survives a restart; the native JWT is stored separately in Expo SecureStore. A restart in the browser requires signing in again to access the retained queue.
- Network restoration, app activation and a bounded polling fallback drive batch synchronization. The same scan ID is reused on every attempt. Permanent rejection remains visible in History and is not silently treated as done. Only the API determines room assignment and valid schedule windows.
- The proof photo is resized, encoded as JPEG, and retained with the pending record until it uploads. Scan sync and photo status are tracked separately so a failed photo upload does not create a second scan. Local device storage can still be cleared or lost, and users should avoid sensitive content in proof photos.
- The on-device optional overdue reminder is based on today's loaded schedule, not remote push. It requires native permissions and refreshes when the assigned room list is refreshed. It is not a server notification or substitute for the dashboard's overdue report.

## Sign-in and reset

Configure `PASSWORD_RESET_REDIRECT=cleaningplan://reset-password` in the backend and add that exact URL in the Cleaning Plan project's Supabase Auth redirect allowlist. A development or standalone build must own the URL scheme. Use the project's allowed recovery-email delivery path (or approved SMTP), then open a valid recovery email on the test device. No Supabase service-role key belongs on a phone. Mobile logout at token expiry does not remove unsynced records; only the same account can resume sending them.

## Verification commands

```sh
npm run typecheck
npm test
npm run export:web
npx expo export --platform ios
npx expo export --platform android
```

The tests exercise QR validation, per-account queue persistence, network retry, photo retry without replaying the cleaning, rejection handling, Cairo dates, and recovery-link parsing. A bundle export is not evidence of physical-camera or iPhone runtime verification.
