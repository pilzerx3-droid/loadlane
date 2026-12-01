# ADR 0030: Loadlane on the phone with Expo Go

Status: Accepted (first step). Tested only as far as stated under "Not verified".

## Question

The product owner wants everything Loadlane can do to open in Expo Go on an iPhone.

## Decision

`apps/mobile` is an Expo app (SDK 58) that shows the existing Loadlane web app in a WebView. It holds no data
and no business logic. Reasons:

- Everything the project does is already a web page (overview, transports, Detention, claims, spot freight,
  driver page, settings), and the web pages are responsive. A native rewrite of all of it would take far
  longer and would have to be kept in step with the web app.
- Expo Go includes `react-native-webview` and `expo-location`, so no native build is needed.
- One code base means the permission checks, tenant isolation and sign-in stay exactly where they are: the
  API and the web server. The phone app cannot weaken them.

## What the app does

- Opens the server address (saved on the phone; the start script writes the laptop's network address into
  `apps/mobile/.env`, and the address can be changed in the app).
- Shows the web app with a small bar (Back, Home, Reload, Server), pull-to-refresh, swipe-back, shared
  cookies so the sign-in lasts, and an error screen with a clear message when the server cannot be reached.
- **Location bridge.** iOS lets a page read the location only on a secure address (https). In development
  the web app runs on plain http on the laptop, so the driver page's own location call would be refused. The
  app injects a replacement for `navigator.geolocation` into the pages, which asks the app, and the app
  answers with the phone's location (Expo Location, foreground only). The driver page is unchanged: it still
  shows its consent screen first and calls the location only after the driver agreed, which is when the
  phone asks for permission (privacy rule: consent before tracking, nothing in the background). Only pages
  of the Loadlane server are answered, never a sign-in page or any other site. Updates stop when the app goes
  to the background, as the page already tells the driver.

## Where it lives and how it runs

- `apps/mobile` is outside the pnpm workspace (it has its own npm install and lock file), so it does not
  affect `pnpm install`, lint, typecheck or the tests of the rest. Root scripts: `pnpm mobile:install`,
  `pnpm mobile:start`, `pnpm mobile:test`, and `pnpm web:lan`.
- A phone cannot open `localhost`. `pnpm web:lan` (or `node scripts/web-lan.ts`) starts the web app on all
  addresses with `APP_URL` set to the laptop's network address; `scripts/lan.ts` skips virtual adapters.
  Next.js needs the host in `allowedDevOrigins` (set from `APP_URL` in `next.config.ts`).
- Sign-in: the OIDC redirect address is the web app's own address, so the network address must be added at
  ZITADEL as redirect and post-logout redirect URI (`http://<laptop address>:3000/auth/callback` and
  `http://<laptop address>:3000/`). This is the identity provider's setting and cannot be done from the repo.
- The phone and the laptop must be on the same network, and the laptop's firewall must allow the ports.

## Limits

- It is the web app, so the screens are the web screens. A native design is a later decision.
- Plain http on a local network is for development only. A real rollout needs the hosted https environment
  (ADR 0018), and then the location bridge is no longer needed for the driver page, though it does no harm.
- Downloads that need the web session (the claims CSV export) do not work inside the WebView; use the laptop.
  PDFs open inline.
- Expo Go is a development tool. A store app (EAS build) is a separate step and needs an Apple developer
  account.
- Background location (a driver with the phone locked) is not possible in Expo Go and not covered here.

## Not verified

Written from the Expo documentation and checked as far as a computer without an iPhone allows: the app
typechecks, the pure parts (address handling, the location bridge in a simulated page) pass their tests, and
Metro bundles the iOS app. It has **not** been run on an iPhone: the sign-in round trip with ZITADEL inside
the WebView, the location bridge on a real phone, local network access by Expo Go, file upload from the
driver page and the map in the WebView are untested.
