# Cleaning Plan Manager · staff mobile app

Expo SDK 58 and React Native. The staff app connects to a dedicated Cleaning Plan Manager API.

## Run

1. Start the Fastify backend on port 4100 using the dedicated Cleaning Plan project and the seeded cleaning-staff account (`cleaner@cleaning.example`, password shared privately).
2. Use Node.js 24 LTS. In this directory run `npm ci` and copy `.env.example` to `.env.local`.
3. Set `EXPO_PUBLIC_API_URL` to the backend address. Use `http://localhost:4100` from an iOS Simulator or browser, `http://10.0.2.2:4100` from an Android emulator, or your Mac/PC’s reachable private LAN address for a physical phone. Use a trusted HTTPS URL for traffic outside a private development network. Expo public variables are not secrets.
4. Run `npm start` and open the matching Expo client. For native testing, prefer a development build with camera and notification plugins configured. For web QA use `npm run export:web` and serve `dist` from port 5175; make sure the API allows that exact web origin.
5. Sign in as the assigned cleaning staff account supplied separately. New registrations get staff permissions only and need an admin to assign rooms.

## Native iOS navigation

The staff workspace on iPhone and iPad uses the [native SwiftUI TabView](https://docs.expo.dev/versions/v58.0.0/sdk/ui/swift-ui/tabview/#bottom-tab-bar), including standard system icons and appearance. On iOS 26 it uses Apple's own Liquid Glass; earlier supported iOS versions and accessibility settings use their system appearance. Android and web use a plain opaque tab bar. The theme background fills the tab scene, including behind the floating tab bar, and every tab stays mounted so scroll position, filters and unsaved scan forms survive tab switches. Rebuild existing custom iOS development clients to include `@expo/ui`; a JavaScript update alone cannot add the native dependency.

## Offline QR workflow

- The native `expo-camera` scanner reads a printed room QR. If the app is online, it can look up the room name before confirming; an offline preview does not guess the room. The web QA screen explicitly decodes pixels from a supplied QR image with jsQR; it is not native camera footage. Neither accepts manual check-off.
- Each scan gets a client UUID and timestamp when read. On confirmation it is stored in AsyncStorage before any network request. The queue is isolated per account and survives a restart; the native JWT is stored separately in Expo SecureStore. A restart in the browser requires signing in again to access the retained queue.
- Network restoration, app activation and a bounded polling fallback drive batch synchronization. The same scan ID is reused on every attempt. Permanent rejection remains visible in History and is not silently treated as done. Only the API determines room assignment and valid schedule windows.
- The proof photo is resized, encoded as JPEG, and retained with the pending record until it uploads. Scan sync and photo status are tracked separately so a failed photo upload does not create a second scan. Local device storage can still be cleared or lost, and users should avoid sensitive content in proof photos.
- The on-device optional overdue reminder is based on today's loaded schedule, not remote push. It requires native permissions and refreshes when the assigned room list is refreshed. It is not a server notification or substitute for the dashboard's overdue report.

## Sign-in and reset

Password recovery is disabled by default. Follow the [backend recovery setup](../backend/README.md#password-recovery) to configure the dedicated Supabase recovery email template and approved SMTP before enabling it. Staff request a code and enter the emailed digits and a new password in the app; the flow does not require a custom link or an existing access token.

The app stores the refresh token next to the session in Expo SecureStore and renews the access token silently before expiry, comparing expiry against the server-adjusted clock rather than the raw device clock. If renewal is rejected the app signs out with a clear message. Signing out asks for confirmation and never removes unsynced records; only the same account can resume sending them.

## Verification commands

```sh
npm run format:check
npm run lint
npm run typecheck
npm test
npm run export:web
npx expo export --platform ios
npx expo export --platform android
```

The tests exercise tab selection, QR validation, per-account queue persistence, network retry, photo retry without replaying the cleaning, rejection handling, Cairo dates, refresh-token sign-in, server-adjusted expiry, stored-session parsing and reminder planning. A bundle export is not evidence of physical-camera or iPhone runtime verification.
