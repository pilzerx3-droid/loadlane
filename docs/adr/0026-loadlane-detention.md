# ADR 0026: Loadlane Detention

Status: Accepted. Phases 1 to 6 are built (2026-11-30).

## Context

Loadlane Detention is the first product that can be sold on its own: it records the waiting time of trucks at facilities, warns brokers in time and produces a documented claim as a PDF. It lives inside Loadlane (same sign-in, organizations and database) and is switched on per organization. Target: US owner-operators and small fleets (1 to 50 trucks).

## Decision

1. **Reuse, do not duplicate.** A load is a `transport`, a facility is a `location`, a broker or shipper is a `customer`, a driver link is the existing Driver Link (ADR 0015). New tables are only: `driver`, `detention_terms`, `stop_event`, `detention_claim`, `detention_claim_event`. `location` gets a geofence radius (circle around its coordinates, 30 to 5,000 m) and an optional facility free time; `transport` gets `driver_id`.
2. **One definition of the rules:** `packages/shared/src/detention.ts`, a pure function `calculateDetention(stop, events, rules, now?)`. No clock, database or time zone data inside it: all times are instants in UTC, so daylight saving cannot change the elapsed time. A facility's time zone matters only when a local appointment is turned into an instant (`localTimeToIso`) and when times are shown.
3. **Rules (from the product owner):**
   - The clock starts at the later of the appointment and the actual arrival.
   - Early: the clock waits for the appointment. Late means after the END of the appointment window (inside the window the truck is on time); the customer rule is then either `clock_from_arrival` (default) or `forfeit`.
   - For a window, the customer chooses which end the clock waits for (`window_start` default, `window_end`).
   - Free time (default 120 minutes) counts from the start of the clock. The clock stops at departure. Without departure there is no final amount; `now` gives the amount so far, marked `in_progress`.
   - Billing: increments of 1, 5, 10, 15, 30 or 60 minutes, rounded `up` (default), `down` or `nearest`. The rate is whole cents per hour (default 7,500); the amount is rounded to a whole cent.
   - Per stop; a load adds up its stops.
4. **Events are facts and append only.** `stop_event` has no UPDATE or DELETE privilege and a trigger that refuses both. It keeps the time the event is about (`occurred_at`, the device clock for driver and geofence events) and the server time (`recorded_at`), the source (`geofence`, `driver`, `dispatcher`), position and GPS accuracy. The first arrival and the first departure count. Corrections by a dispatcher are new events; how a correction replaces a wrong first event is decided in phase 3.
5. **Claims are snapshots.** `detention_claim` stores the engine version, minutes, rate, amount and a JSON snapshot of the inputs and result. Column privileges allow changing only the status, the PDF reference and the status time; amounts and snapshot cannot change. One live claim per stop (a written-off claim does not block a new one). `detention_claim_event` records every status change, PDF and mail, append only.
6. **Terms:** `detention_terms` per customer, with optional per-facility rows that override it. Billing e-mail lives there.
7. **Module switch:** `organization.enabled_modules` (currently only `detention`). The application role cannot change it (a trigger refuses); Loadlane sets it. A trial (14 days) will need a controlled path, built with the billing flag in phase 5. Stripe is only a flag for now.
8. **Same rules as the rest:** every table has forced row-level security and a two-organization test; every endpoint needs a permission (`detention:read`, `detention:manage`, added with the endpoints in phase 3); money is cents; nothing is simulated; demo data is labeled.

## Known limits and risks

- Browsers do not report location in the background. Manual driver buttons count as much as geofence events, and every event shows its source and accuracy. A telematics (ELD) interface is only prepared.
- The driver consent text covers sharing a position for a transport. Detention derives arrival and departure from it, so phase 2 raises the consent text version. The legal wording is for the product owner to confirm.
- Editing a transport replaces its stops. A stop that has events or a claim must not be replaced (the foreign keys refuse it); phase 2 returns a clear error for it.
- The PDF map is drawn as vectors (geofence and GPS points) without a background map, because there is no tile-to-image service. This is stated on the PDF.
- Open product decisions with the defaults used until answered: late arrival (`clock_from_arrival`), window anchor (`window_start`), rounding (`up`, 15 minutes), claim wording (facts only, no legal claim).

## What phases 2 to 6 added

- **Driver side (phase 2):** `/v1/driver/detention` and `/v1/driver/detention/events` through the Driver Link (same token, expiry, revocation and rate limit as the rest). The driver sees times only, never rates. Buttons and geofence count the same. The server checks a geofence event itself: arrival needs a position inside the circle (the GPS accuracy must fit inside it), departure needs one outside. Positions are kept only while the driver agreed; the consent text is version 2 and says that arrival and departure are recorded. Repeating an event changes nothing; Departed needs Arrived.
- **Dispatcher side (phase 3):** board, key figures (detention hours, billable, billed, paid, collection rate, worst facilities, per customer), terms, facilities, drivers, corrections. A dispatcher's entry counts as a correction: for each type the newest dispatcher entry wins, otherwise the first event. Once a claim exists the events of the stop are locked. Warning mail goes to the terms' billing address (or the customer's contact address): once per stop for "approaching" (30 minutes before the free time ends), "started" and "summary" (only when there was detention).
- **Claims (phase 4):** the claim snapshot also freezes the GPS points near the facility (half an hour before arrival to half an hour after departure, at most 300) and the list of documents, so the PDF stays the same later. The PDF draws the geofence and the points as vectors without a background map and says so. JPEG and PNG photos are embedded. Sending mails the PDF and moves a draft to sent. Claim statuses are in `detention-claim.ts`.
- **Landing page and plan flag (phase 5):** `/detention` is public and shows sample data computed by the same engine; the price (39 USD per truck and month, 14-day trial) is a placeholder and nothing is charged. A trial is not self-service yet: Loadlane switches the module on.
- **Demo data and tests (phase 6):** `pnpm demo:detention`, and an end-to-end test of the path load, driver link, taps, claim and PDF.

## Still open

Telematics (ELD) connection, SMS, payment, legal texts (terms of use, privacy, claim wording), a self-service trial, a background map in the PDF, and real mail and webhook tests with outside systems. Positions that are frozen into a claim outlive the 30-day retention of driver positions: the retention period for claims is for the product owner and counsel to decide.
