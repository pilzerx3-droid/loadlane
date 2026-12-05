# Access from outside, for a demo (free)

For a pitch or a short test with people outside the network. It is a temporary tunnel to this computer, in line with ADR 0018 (no hosting yet). Test data only: the driver consent wording and the retention periods are not reviewed yet.

## What you need

- Tailscale (free personal plan) on this computer, signed in once. Funnel is switched on for the tailnet in the Tailscale admin console (Access controls: the `funnel` node attribute; the console explains it).
- A stable public address: `https://<computer>.<tailnet>.ts.net`. It stays the same, which matters because the sign-in is bound to it.
- The computer is on and awake while people use it. Docker, the API and the infrastructure run as usual.

## One-time setup in the Tailscale admin console (account owner)

1. DNS page: switch on **HTTPS Certificates** (needed for a `https://` address; `tailscale status --json` shows `CertDomains` empty until then).
2. Funnel: allow it for your devices (Access controls, the `funnel` node attribute; the first `tailscale funnel` run prints a link that does this).

This computer's public address in this setup: `https://gamingpc.tail7335db.ts.net`.

## Steps

1. Start the stack: `pnpm infra:up`, then `pnpm api:start`.
2. Find the public address: `tailscale funnel status` after step 4, or the machine name in the Tailscale console.
3. Register it at ZITADEL (the identity provider, a setting only you can change): add `<address>/auth/callback` as a redirect address and `<address>/` as a post-logout address on the web application of the project.
   3b. Start the API with the same public address as `APP_URL` (so the links inside e-mails point there and not to localhost), for example in PowerShell: `$env:APP_URL = "https://<computer>.<tailnet>.ts.net"; pnpm api:start`. Without it, e-mailed links would say `localhost`.
4. Start the production build of the web app with that address: `pnpm web:public https://<computer>.<tailnet>.ts.net`. (It replaces `web:dev` and `web:lan`: stop those first, they use the same port.)
5. Open the tunnel: `tailscale funnel --bg 3000`.
6. Open the address in a private browser window and sign in once yourself before the demo.

After the demo: `tailscale funnel reset`, then stop the web app.

## What is exposed, and what is not

- Only the web app (port 3000) is reachable. The API (4000), the database, storage and Mailpit stay on this computer.
- Sign-in is required for everything except the public pages: the Detention landing page, and the capability links (driver, customer tracking, carrier), which carry their own secret token.
- The phone one-time-code sign-in (`PHONE_HANDOFF`) is development only and is off in this mode.
- Anyone who has the address can see the sign-in page. Share it only with the people who should try it.

## Limits

- A person who signs in for the first time creates their own organization. Demo data is in the organization `loadlane`; to let someone see it, invite them to that organization (page Team).
- Speed depends on this computer's connection.
- Not tested against a second person yet: do a dry run with a phone on mobile data before the pitch.
