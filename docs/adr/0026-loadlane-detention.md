# ADR 0026: Loadlane Detention

Status: Accepted for phase 1 (data model and calculation); later phases follow the plan agreed on 2026-11-30.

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
