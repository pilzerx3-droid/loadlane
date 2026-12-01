# Loadlane in Expo Go on an iPhone

For development and demos. Background: [ADR 0030](adr/0030-phone-app-expo-go.md).

## One-time setup

1. Install **Expo Go** from the App Store on the iPhone.
2. Put the iPhone on the same network (Wi-Fi) as this computer.
3. In the repository, once: `pnpm mobile:install`.
4. At ZITADEL, on the application, add the network address of this computer (the start script prints it):
   - Redirect URI: `http://<address>:3000/auth/callback`
   - Post-logout redirect URI: `http://<address>:3000/`
     Without this, signing in from the phone (and from the laptop at that address) fails.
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
whether Expo Go may find devices on the local network: allow it. Open the web app on the laptop at the
printed network address too (not `localhost`), so the sign-in matches.

## Driver page on the phone

Open a driver link in the app (for example from the transport page). The consent screen appears first.
When the driver agrees, the phone asks for permission to use the location while the app is open.

## If something does not work

- "Cannot reach Loadlane": the server is not running, the phone is on another network, or the firewall
  blocks port 3000.
- Sign-in fails after the login page: the redirect URI at ZITADEL does not match the printed address.
- The address changed (the router gave the laptop a new one): restart `web:lan` and `mobile:start`, and add
  the new redirect URI.
