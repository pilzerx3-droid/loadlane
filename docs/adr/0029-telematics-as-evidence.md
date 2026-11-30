# ADR 0029: Telematics as the strong evidence source

Status: Accepted. Stage 1 (provider-neutral intake) and stage 2 for Samsara (Loadlane pulls the data itself)
are built. Stage 2 was written from the provider's published documentation and tested only against a local
stub, because no test account was available: it has NOT been run against a real Samsara account. Follows
ADR 0028 (evidence grades).

## Question

Can real telematics data make Detention times reliable, and do we need our own hardware?

## Decisions (the product owner delegated them)

1. **No own hardware.** A device sold as an ELD has to meet federal registration and technical rules and
   would need production, shipping, installation and support; it would compete with providers our customers
   already pay. Revisit only if customers without any telematics become a large part of the market.
2. **Read data from the unit the carrier already has**, with the carrier's permission. The carriers make the
   claims against shippers and brokers, so the carrier's telematics is the source that matters first.
3. **Order of providers.** Market data (see sources) puts Geotab first in North America by subscribers,
   Samsara second and Motive in the next tier. For Loadlane the integration style matters more than the share:
   - **Samsara first.** Its documented vehicle-locations feed is cursor-based polling (about every 5 seconds
     while moving, about hourly when off). Loadlane can pull it itself, so the carrier is not in the data
     path and cannot edit it. Each carrier connects with its own token.
   - **Motive second.** It pushes locations by webhook straight from the provider (`vehicle_location_received`
     and `vehicle_location_updated`), which also keeps the carrier out of the path if the signature is verified.
   - **Geotab third.** Largest installed base, heavier integration.
     Exact endpoints, limits, plans and signing details must be read from each provider's current documentation
     and tested against a real test account before anything is claimed to work.
4. **Two stages**, because the second needs access we do not have yet:
   - **Stage 1 (built).** A provider-neutral intake. The carrier's own system (or a small relay) sends
     positions with an API key that has the scope `telemetry:write`. Trucks are registered first
     (`/v1/detention/vehicles`), then named per transport. This is testable now and works with any source.
   - **Stage 2 (built for Samsara, untested live).** Loadlane pulls from the provider with a token the
     carrier hands over. Same tables, but the data never passes through the carrier's hands.

## What stage 1 does

- `telematics_vehicle` (a truck as another system names it), `transport_vehicle` (which truck carries a
  transport) and `telematics_position` (append only; forced RLS; two-organization tests).
- `POST /v1/integration/telemetry/positions` (scope `telemetry:write`): up to 500 positions per call. Unknown
  vehicles are rejected, never created; a repeat is a duplicate; times more than 5 minutes ahead or more than
  7 days old are rejected. Nothing is smoothed or filled in. Each position records the key that delivered it.
- Positions follow the same retention as driver positions (`position_retention_days`, from receipt).
- **Evidence.** Readings from the named truck join the trail used by the evidence grade, marked as coming
  from the truck's own unit "supplied by the carrier's system". A unit that agrees supports the event; a unit
  that disagrees makes it weak and says so. Because stage 1 data passes through the carrier, it never lifts
  an event above what the phone and the unit show together: `strong` still needs the phone's own position and
  prompt report to agree as well. Stage 2 data may later be graded higher, because the carrier cannot alter it.
- Not built: events created from the truck's trail (no driver tap needed). That is the largest saving of
  manual work and comes with stage 2.

## What stage 2 does (Samsara)

- `telematics_connection`: one per organization and provider, with region (us, eu, ca) and the token stored
  encrypted with `WEBHOOK_ENCRYPTION_KEY` (the same key as webhook secrets; without it saving answers 503
  `encryption_not_configured`). The token is never returned and never appears in the audit log. A new token or
  region starts the feed again; the cursor of the feed is kept between reads.
- `SamsaraFeed` (`apps/api/src/platform/telematics.ts`) follows the documented vehicle locations feed:
  `GET /fleet/vehicles/locations/feed`, bearer token, `after` and `endCursor`, fields `time`, `latitude`,
  `longitude`. It needs the token permission "Read Vehicle Statistics". The feed has no accuracy field, so
  these readings carry none. Samsara marks this feed as the older one and points to its vehicle stats feed:
  if the live test shows a problem, the change stays inside that class.
- A run every 15 seconds in the API (`DetentionTelematicsService.runOnce`) and "Check now" in the settings.
  Only trucks registered in Loadlane are stored; positions of other vehicles in the account are dropped on
  arrival, never stored. A truck is stored at most once a minute. At most 10 pages per run.
- Evidence: positions collected this way are marked `provider_telematics`. Their own timestamp counts even
  if they reached us late (a position from the future does not). A prompt tap can reach `strong` with such
  readings alone, without the phone's own position, because the carrier is not in the data path. A late
  report, a unit that disagrees or no named truck keep the grade down.
- Not built: events created from the truck's trail without a driver tap; Motive and Geotab; a webhook
  receiver.

## Limits to state honestly

- Data quality differs by provider and by how a position is recorded (an ELD log records location at required
  moments with limited precision; a telematics feed is usually finer). Confirm per provider.
- A unit can be unplugged or a vehicle swapped; the trail then shows a gap, and we say so.
- Telematics shows where the truck was, not why it waited.
- Telematics tracks a vehicle and so indirectly a driver. Same care as the Driver Link: the carrier informs
  its drivers, we read only trucks named for a transport and only around the stop, and retention applies.
  Legal texts and retention are the product owner's decisions.

## Open

- A first run against a real Samsara account, by a customer or a trial, to confirm the shape, the token
  permission, rate behavior and what the cursor does after a long pause. Until then the feature is labeled
  as untested live in the UI.
- The legal review above.

## Sources

- Samsara vehicle locations: https://developers.samsara.com/docs/vehicle-locations-1
- Motive webhooks: https://developer.gomotive.com/reference/webhooks-v2
- Market position: https://www.computerweekly.com/news/366634340/North-American-fleet-management-systems-to-show-double-digit-growth-to-2029
