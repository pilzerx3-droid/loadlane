# ADR 0031: Signing in on the phone with a one-time code (development only)

Status: Accepted for development. Never enabled in production.

## Problem

The identity provider (ZITADEL, ADR 0003) only accepts redirect addresses that are registered. In
development the laptop is reached from the phone by a network address (for example
`http://192.168.2.250:3000`), which is not registered, and it changes with the network. Registering every
address is a manual step at the provider (ADR 0030 listed it).

## Decision

The person signs in on the computer, at the registered address (`http://localhost:3000`), as always. On the
page `/phone` they create a **one-time code** and choose who it is for; typing it into the phone app opens the
right thing. Nothing changes at the identity provider.

- **Dispatcher code:** the phone gets its own session with the same access and opens the dashboard.
- **Driver code:** the person chooses one transport. Loadlane creates a Driver Link for it through the API, as
  the signed-in person (so the same permission, `transport:manage`, applies), and the phone opens the driver
  app (`/d/<token>`). The phone gets **no session** and no access to the dashboard: a driver needs only the
  link. The driver still sees the consent screen before any position is shared. The link address is kept in
  Valkey for the two minutes the code lives, and only an address of the form `/d/<token>` is accepted when the
  code is redeemed.

- **Off by default.** It works only when `PHONE_HANDOFF=1` is set (`scripts/web-lan.ts` does it) and
  `NODE_ENV` is not `production`. Otherwise the page says it is off and `POST /auth/handoff` answers 404.
- **The code.** Ten characters from 32 (50 bits, no I, O, 0, 1), shown as `ABCDE-FGHJK`. It is valid for 120
  seconds and works once (`GETDEL`). Only the SHA-256 of the code is stored in Valkey, next to a copy of the
  session data.
- **What the phone gets.** The access token, its expiry, the subject and the active organization. **No
  refresh token** (ZITADEL rotates them, so two sessions would invalidate each other) and no ID token. The
  phone is signed in until the access token expires, then it asks for a new code. The access is exactly that
  of the person who created the code; permissions are still decided by the API on every request.
- **Redeeming.** The app posts the code in the request body to `POST /auth/handoff`, never in an address. The
  server answers with a session cookie (HttpOnly, SameSite=Lax) and a redirect to `/`.
- **Guessing is stopped.** Every try is counted; more than 10 per minute (all callers together) is refused
  with 429, even for a valid code. With 50 bits and two minutes that leaves no practical way to guess.
- **No new trust in the phone.** The code is created only by a signed-in person and handed over by that
  person, like reading a code from one screen to another.

## Limits

- Someone who sees the code in its two minutes can use it once. It is for a development computer on your own
  network.
- Without a refresh token the phone session ends with the access token. A longer phone session needs the
  address registered at the identity provider instead.
- The phone session is independent: signing out on the computer does not sign out the phone.
- The pages the server redirects to by absolute address (for example when signed out) use `APP_URL`
  (`localhost`), which the phone cannot reach. A signed-out phone shows the code box instead.

## Not verified

Unit tests cover the codes, the single use, the limit, the dropped tokens and the Valkey storage. The whole
path from the iPhone (the WebView posting the code and keeping the cookie) has not been run on a phone.
