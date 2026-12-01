# Loadlane in Expo Go on an iPhone

For development and demos. Background: [ADR 0030](adr/0030-phone-app-expo-go.md).

## One-time setup

1. Install **Expo Go** from the App Store on the iPhone.
2. Put the iPhone on the same network (Wi-Fi) as this computer.
3. In the repository, once: `pnpm mobile:install`.
4. Nothing has to be changed at ZITADEL: you sign in on the computer as usual and give the phone a one-time
   code (ADR 0031).
5. If Windows asks whether Node.js may receive connections, allow it for the network the phone is on. If the
   phone cannot connect, an administrator can add rules for the web port (3000) and the Expo port printed
   by the start script.

## Every time

Run these in separate terminals (the repository root):

```powershell
pnpm infra:up
pnpm api:start
pnpm web:lan
pnpm mobile:start
```

If `pnpm` is not found in a terminal, start the last two with `node scripts/web-lan.ts` and
`node scripts/mobile-start.ts`.

Scan the QR code from `mobile:start` with the iPhone Camera and open it in Expo Go. The first time, iOS asks
whether Expo Go may find devices on the local network: allow it.

**Open Loadlane on the phone:** on the computer, sign in at `http://localhost:3000` as usual, open the page
**Phone** (`http://localhost:3000/phone`), choose who the code is for and press "Create a code". Type it into
the app ("Code" in the bar). A code works once and for two minutes.

- **Dispatcher:** the phone is signed in as you and opens the dashboard. It stays signed in until your sign-in
  runs out (a few hours); then create a new code.
- **Driver:** choose the transport. The phone opens the driver app for that transport, with no access to the
  dashboard.

## Driver app on the phone

Use a **driver code** (see above). The consent screen appears first. When the driver agrees, the phone asks
for permission to use the location while the app is open.

## If something does not work

- "Cannot reach Loadlane": the server is not running, the phone is on another network, or the firewall
  blocks port 3000.
- "Not valid or expired" after typing the code: it works once and for two minutes; create a new one.
- The app shows the sign-in page of Loadlane instead of the code box: tap "Code" in the bar and use a code.
- The address changed (the router gave the laptop a new one): restart `web:lan` and `mobile:start`.
