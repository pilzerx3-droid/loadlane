# Loadlane

B2B SaaS for transport management. Three pillars: SEE (transport visibility and tracking), CALCULATE (freight calculator, tariffs, quotes), EXECUTE (spot freight: offer, bid, award, track).
Chain: Calculate -> Offer -> Assign -> Track -> Deliver -> Analyze.
Target market: **United States first.** Full scope and requirements: @docs/masterprompt.md (source of truth for product scope).
Precedence: the masterprompt was written EU-first. Where it conflicts with this file or an ADR on region, units, currency, documents (no CMR), privacy law or auth provider, this file and the ADRs win.

## Language

- Talk to the user in **German**.
- Code, identifiers, comments, commits, ADRs and UI copy: **US English**.

## Non-negotiables

1. **Independent development.** Never copy, translate or imitate code, schemas, UI or structure of Fleetbase or any other platform. Do not read competitor repositories as implementation templates. Requirements come from the real logistics use cases.
2. **No fake data as real.** Never invent GPS positions, ETAs, integration results or API endpoints. Mock code is isolated behind a `mock` flag and labeled in code (`// MOCK`) and in the UI.
3. **Tenant isolation on every query.** Every business table has `organization_id` plus PostgreSQL row-level security. Every new table needs a test proving org A cannot see org B.
4. **Permissions on every endpoint and feature.**
5. **Driver privacy.** Show a consent screen before any GPS tracking. Always show the last known position with its timestamp and mark stale data. No hidden tracking.
6. **Money.** Never mix markup (on cost), margin (on price) and absolute contribution. Store them separately. Calculations are immutable snapshots including tariff versions.
7. **Never claim an integration works unless it was tested.**
8. **Ask, do not guess,** on legal, pricing and integration facts.

## Stack

Next.js, React, TypeScript (strict), Tailwind, shadcn/ui, NestJS, PostgreSQL + PostGIS, Drizzle ORM with SQL migrations, Redis + BullMQ, WebSockets, MapLibre, S3-compatible storage, Docker, OpenTelemetry.
Auth: hosted OIDC provider behind our own interface (see docs/adr/0003).
US defaults: miles, pounds, USD, time zone per location, MM/DD/YYYY. Organizations carry a `region` field from day one.

Planned layout: apps/web, apps/api, apps/worker, packages/db, packages/shared, packages/ui, infra/, docs/adr/.

## How to work

1. Plan first. For anything non-trivial write a short plan and wait for approval. Architecture changes need an ADR in `docs/adr/`.
2. Small steps. After every step run lint, typecheck and tests. Do not report done without running them.
3. Check licenses before adding a dependency. MIT, Apache-2.0 and BSD are fine. Ask before GPL, AGPL or SSPL.
4. Small commits with conventional messages. No secrets in the repo, only `.env.example`.
5. Definition of Done: frontend and backend connected, data stored correctly, permissions checked, tenant isolation tested, error cases handled, tests pass, documented, nothing simulated presented as real.

## Commands

Requires Node 26+, pnpm 12, Docker Desktop. Copy `.env.example` to `.env` first.

- `pnpm install`: install all workspace dependencies
- `pnpm lint` / `pnpm typecheck` / `pnpm format:check` / `pnpm test`: run after every step
- `pnpm format`: apply Prettier
- `pnpm infra:up` / `infra:down` / `infra:reset` (deletes volumes) / `infra:logs`: local PostGIS, Valkey, SeaweedFS
- `pnpm infra:check`: verify all three services are reachable
- `pnpm db:migrate`: apply SQL migrations from `packages/db/migrations`
- `pnpm db:generate`: generate a migration from schema changes (rename it, review the SQL)
- `pnpm db:check`: fail on schema/migration drift (needs migrations committed)
- `pnpm api:start`: build and start the API on port 4000 (needs the OIDC settings, see docs/dev-setup-zitadel.md)
- `pnpm web:dev`: start the web app on port 3000
- `pnpm demo:seed [org-slug]`: fill one local organization with labeled sample data (names start with "[Demo]", no positions or estimates, refuses to run twice or with NODE_ENV=production; uses the owner connection only to find the organization)
- `pnpm demo:detention [org-slug]`: switch Loadlane Detention on for one local organization and fill it with labeled sample data (customers, facilities with geofences, drivers, 14 loads, claims in every status; events are dispatcher entries noted "Demo data"; refuses to run twice or with NODE_ENV=production)
- `pnpm web:lan`: start the web app for a phone on the same network (listens on all addresses, `APP_URL` = this computer's network address); `pnpm mobile:install` / `pnpm mobile:start` / `pnpm mobile:test`: the Expo Go phone app in `apps/mobile` (outside the pnpm workspace, own npm install; see docs/mobile-expo-go.md)
- `pnpm worker:start`: start the background worker (daily deletion of old driver positions, needs `APP_DATABASE_URL`)

Tenant isolation (ADR 0002): application code reads and writes only through `withTenant()` from `@loadlane/db`, connected as `loadlane_app` (`APP_DATABASE_URL`). Never use the owner connection (`DATABASE_URL`) outside migrations and test setup. Every new table needs forced RLS, policies, minimal grants and a two-organization test in `packages/db/src/rls.test.ts`. After pulling P1-05, run `pnpm infra:reset` once: it recreates the local volumes so the `loadlane_app` login is created.

Sign-in (ADR 0003): ZITADEL Cloud (US) through standard OIDC only, no vendor SDK. The API verifies JWT access tokens behind `TokenVerifier`; people are identified by (issuer, subject), never linked by e-mail. The web app keeps sessions server-side in Valkey. NestJS code uses explicit `@Inject(token)` because the toolchain does not emit decorator metadata. Packages under `packages/*` must have no side effects on import (the API bundles them).

Permissions (ADR 0010): every API route declares `@Public()`, `@AuthenticatedOnly()` or `@RequirePermissions(...)`; a route without one stops the app from starting. The organization of a request comes from the `X-Organization-Id` header. Roles and the role-to-permission map live in `packages/shared/src/permissions.ts`; a new permission is added together with its endpoint and a test of the role matrix in `apps/api/src/modules/users-permissions/access.e2e.test.ts`. Read the caller's organization and roles with `requireTenant(request)`.

API structure (ADR 0011): code lives in `apps/api/src/modules/<name>/`, cross-cutting code in `apps/api/src/platform/`. A module imports another module only through its `index.ts`; the platform never imports a module (`architecture.test.ts` enforces this). Errors are RFC 9457 problem documents with a stable `code`; clients branch on `code`. Validate input with `ZodPipe(schema)` and document a route with `@ApiRoute({ summary, response, query })`, both from the same Zod schemas. Never log tokens, headers, query values or IP addresses. `pnpm install` must keep `@scarf/scarf` denied in `pnpm-workspace.yaml` (it sends install analytics).

Transports (ADR 0014): master data (customers, carriers, locations) and transports live in `apps/api/src/modules/{customers,carriers,locations,transport-orders}`. The status model is defined once in `packages/shared/src/transport-status.ts`. Times are typed and shown in the time zone of each stop's location (`packages/shared/src/time.ts`). Status changes go only through `POST /v1/transports/:id/status`, which writes the immutable event. Documents go through the API into S3-compatible storage; tests use `MemoryObjectStorage` (MOCK) and the S3 adapter is tested against the local SeaweedFS in `object-storage.e2e.test.ts` (skipped without `S3_ENDPOINT`).

Web shell (ADR 0012): navigation lists only pages that exist and filters by permission (`apps/web/src/lib/navigation.ts`); the active organization is stored in the server session; people create their own organization at `/onboarding` (limit `MAX_ORGANIZATIONS_PER_USER`). UI components live in `packages/ui` with tokens from `docs/reference/prototype`. Fonts are self-hosted; never add a Google Fonts link.

Driver Link (ADR 0015): drivers use a capability link (/d/<token> in the web app, X-Driver-Token header on /v1/driver/*); only the SHA-256 hash of the token is stored, and the API resolves it with withTenant({ driverTokenHash }). No position is accepted without recorded consent (consent_required); positions are append-only events plus last_position; age and plausibility rules live in packages/shared/src/position.ts and the consent text in driver-consent.ts (change the wording = raise CONSENT_TEXT_VERSION). Never put a driver token in a log, audit entry or URL we call.

Notes: TypeScript is pinned to 6.0.x until typescript-eslint supports 7.x. Tests in `packages/db`, `apps/api` and `apps/web` need the local stack running. Local stack uses Valkey (BSD-3) instead of Redis and SeaweedFS (Apache-2.0) instead of MinIO for license reasons.

Commercial modules (ADR 0007, 0016 to 0019): money is whole cents and rates are basis points everywhere (`packages/shared/src/money.ts`); markup, margin and contribution are separate and never converted. A calculation is a frozen snapshot (`calculation`, never updated) and records the tariff versions it used. Quotes copy the price of one calculation, follow `quote-status.ts`, expire by date (derived) and can create one transport once accepted (`quote.transport_id`). Tariffs are immutable dated versions (`tariff_version`); `applyTariff` in `packages/shared` turns a version plus quantities into cost lines and never guesses a missing quantity. Spot freight (`spot_tender`, `spot_invitation`, `spot_bid`) offers an existing transport to chosen carriers through capability links (`X-Spot-Token`, `/s/<token>`); awarding is always a human decision and moves the transport to assigned through the normal history. Customer tracking links (`X-Tracking-Token`, `/t/<token>`) never show a driver position. Reports (`/v1/reports/commercial`) are computed from stored data only. The worker (`pnpm worker:start`) deletes old driver positions. Operations, backups and the pre-launch checklist are in `docs/operations.md`.

Maps, routing and e-mail (ADR 0021): outside services sit behind interfaces in `apps/api/src/platform` (`MailProvider` with an SMTP adapter, `GeocodingProvider` and `RoutingProvider` with OpenRouteService adapters); each answers 503 with a stable code when not configured and nothing is simulated. Mail is sent from `modules/notifications` (log in `mail_log`, no bodies or tokens stored); tracking links, spot invitations and quotes take an optional recipient. Locations carry coordinates (set by lookup or by a person, cleared by a trigger when the address changes). `GET /v1/map/transports` feeds the MapLibre page `/map` (OpenFreeMap tiles; the CSP opens tile hosts for `/map` only). `modules/eta-engine` stores one estimated arrival per transport (with the thinned route geometry, drawn as a dashed line on `/map`) (driving time from the last fresh position to the final stop, refreshed at most every 10 minutes after a position arrives); `eta_late` is an alert. Outgoing webhooks (ADR 0022): a trigger on `transport_event` queues `webhook_delivery` rows (outbox), the worker (`pnpm worker:start`, needs `WEBHOOK_ENCRYPTION_KEY`) delivers signed calls with retries through `dispatchWebhooks` in `packages/db`; endpoints are managed at `/v1/webhooks` (`integration:manage`) and on the integrations page; deliveries never go to private addresses. Alert e-mail (ADR 0023): `modules/notifications/alert-mail-service.ts` mails one digest of new alerts per organization to one address (`/v1/alert-mail`, `integration:manage`), checked every `ALERT_MAIL_INTERVAL_MS` inside the API, once per transport and condition (`alert_mail_sent`). Tests use `MemoryMailProvider`, `MemoryGeocodingProvider`, `MemoryRoutingProvider` (MOCK) and a local Mailpit; the OpenRouteService adapters are tested against a local stub in the suite and were run once by hand against the live service (api.heigit.org; the old api.openrouteservice.org answers 410).

Automation and AI (ADR 0027): code does what rules can do; a language model only reads text (`AiProvider` in `apps/api/src/platform/ai.ts`, Anthropic adapter, `ANTHROPIC_API_KEY`, 503 `ai_not_configured` without it, `MemoryAiProvider` is MOCK) and a person confirms. `POST /v1/intake/transport` (web `/transports/from-text`) turns an order text into a draft transport and saves nothing; `POST /v1/spot-tenders/:id/read-reply` turns a carrier's e-mail into a bid draft (invited carriers only, clear USD total only) that a person enters. Automatic actions are drafts, off by default per organization (`automation_setting`, `GET/PUT /v1/automation`), never send anything and are marked `automatic` in history and audit; today only draft Detention claims. The Anthropic adapter is tested against a stub only, not the live service.

Evidence (ADR 0028): a phone's position and clock can never be proven, so stop events are graded (`assessEvidence` in `packages/shared/src/evidence.ts`: strong, supported, weak, manual) from what the server saw, and every new stop event is sealed in a SHA-256 chain per stop (`appendStopEvent` / `verifyChain` in `apps/api/src/modules/detention/evidence-chain.ts`). All stop events must be stored through `appendStopEvent`, never a raw INSERT. Grade and seal are frozen into claims and printed on the PDF. Drivers may date a tap at most `DRIVER_MAX_BACKDATE_MINUTES` back (default 30); older times are entered by a dispatcher (manual). Telematics (ADR 0029): stage 1 is built: trucks (`/v1/detention/vehicles`, named per transport with `PUT /v1/detention/transports/:id/vehicle`) and positions pushed by the carrier's system through `POST /v1/integration/telemetry/positions` (API key scope `telemetry:write`); they join the evidence trail but never lift a grade above strong-with-phone, because the carrier is in the data path. Stage 2 for Samsara is built (`PUT /v1/detention/telematics` with the carrier's token, encrypted with `WEBHOOK_ENCRYPTION_KEY`; `SamsaraFeed` in `apps/api/src/platform/telematics.ts`; a run every 15 s; provider-collected readings can make a prompt tap strong) but written from the documentation and tested only against a local stub, never against a real Samsara account; say so whenever it is mentioned. Motive and Geotab are not built. Never describe a time as proven; ELD/telematics is the open stronger source.

Equipment, mode and freight codes (ADR 0025): a transport has optional `equipment`, `transportMode` and `freightCode` (for example ITTX02 = ISO tank container, Texas, truck; the middle letters are a US state or DC). The only definition is `packages/shared/src/freight-code.ts`; a code fills the other two fields and must agree with them. The letters follow US trade terms (IT, TK, DV, IC, AF); the product owner's original TL is still read and rewritten to IT because TL means truckload in the US. Only 02 (road) was given; the other digits are proposed defaults to confirm.

Loadlane Detention (ADR 0026): a sellable module inside Loadlane that records waiting time at stops and builds claims. The rules are one pure function, `calculateDetention` in `packages/shared/src/detention.ts` (clock from the later of appointment and arrival, free time, late-arrival rule, billing steps, whole cents; claim statuses in `detention-claim.ts`, geofence math in `geo.ts`). API: `apps/api/src/modules/detention/` (`/v1/detention/*` for staff with `detention:read` and `detention:manage`, `/v1/driver/detention/*` through the Driver Link; warning mail every minute in `main.ts`; claim PDF with `pdf-lib`). Data: `driver`, `detention_terms`, `stop_event` (append only), `detention_claim` (amounts frozen), `detention_claim_event`, `detention_notice_sent`; `organization.enabled_modules` is set by Loadlane, never by the tenant (the dev tools `pnpm demo:detention [org-slug]` and a direct update do it). Web: `/detention` is the public landing page (sample data, ROI calculator, placeholder price), `/detention/board`, `/detention/stops/[id]`, `/detention/claims`, `/detention/settings` need the module. The driver page shows the clock and buttons; the geofence only helps while the page is open and sharing is on. Detention also shows on the transport page (`GET /v1/detention/transports/:id`, card per stop) and as a card on the overview; `GET /v1/detention/claims-export` is the accounting CSV. The driver page (`/d/<token>`) uses the dark `.driver-app` theme from `globals.css` (yellow accent, round controls); the clock starts only after the first browser render so server and browser agree. Not built: telematics (ELD) connection, SMS, payment (Stripe is only the module flag), legal texts.

Phone app (ADR 0030): `apps/mobile` is an Expo SDK 58 app that shows the web app in a WebView for Expo Go, with a bridge that answers `navigator.geolocation` from the phone (consent still happens on the driver page first; only pages of the Loadlane server are answered). It holds no data or logic. It is outside the pnpm workspace and ignored by lint. Phone access uses a one-time code created on the page `/phone` after signing in on the computer, for a dispatcher (own session, dashboard) or for a driver (a Driver Link for one transport, driver app only, no session) (ADR 0031; development only, switched on by `PHONE_HANDOFF=1` which `scripts/web-lan.ts` sets, never in production; the phone session has no refresh token). It has not been run on a real iPhone; say so when it is mentioned.

## Current phase

Phases 1 to 6 are built (see `docs/backlog-phase-*.md`), plus maps, routing and e-mail (ADR 0021). Open: SAP connector (needs a test system; ADR 0009), legal texts and retention periods (product owner), hosted environment (ADR 0018, deferred), partner API keys.
