# ADR 0029: Telematics as the strong evidence source

Status: Proposed. Nothing in this ADR is built. It needs product decisions and a test account (see
"Needs from the product owner"). Follows ADR 0028 (evidence grades) and ADR 0026 open items.

## Question

Can real telematics data make Detention times reliable, and do we need our own hardware?

## Short answer

No own hardware. Data from a unit that sits in the truck and is not controlled by the driver's phone is
the strongest evidence a software product can get, and the carriers that bring the trucks already have
such units. Loadlane should read that data from the provider the carrier already uses, with the
carrier's permission, and treat it as the top evidence level. Even then it is evidence, not a guarantee:
we state what the data shows and how it reached us, and we never promise it cannot be wrong.

## Options

1. **Read data from the carrier's existing telematics / ELD provider (recommended).** Software to
   software, per carrier, authorized by the carrier (typically OAuth or an API token the carrier creates).
   No hardware logistics, no certification. Cost: one integration per provider, and each provider's API
   terms, limits and data fields must be checked against their real documentation before building.
2. **Our own device (OBD or ELD dongle).** Not recommended. A device that is sold as an ELD has to meet
   federal registration and technical rules, needs production, shipping, installation, support and
   firmware updates, and competes with providers our customers already pay. It would also make Loadlane
   a hardware company. Only reconsider if customers without any telematics are a large part of the market.
3. **Facility-side records** (gate, yard management or appointment system timestamps). Very convincing to
   the shipper who is billed, because they come from the customer's side. One integration per facility
   system; good as a second source later.
4. **A hardened phone app** (native app with checks for mock locations and device integrity). Raises the
   bar over a web page but does not remove the problem. The product spec starts with a web app; keep this
   as a later option.

## Design if we build option 1

- **Connection.** A `telematics_connection` per organization (or carrier) with encrypted credentials
  (same key handling as webhooks), the provider name and a state. Vehicles map to provider vehicle ids.
  Connections sit behind the existing `TelematicsProvider` interface in `apps/api/src/platform`; with no
  provider configured every call answers 503 and nothing is simulated.
- **Ingest, not trust.** Positions from a provider are stored next to driver-phone positions with
  `source = telematics`, the provider's own timestamp and our receive time. The raw reading is kept; we
  do not smooth or fill gaps.
- **Events from the truck.** Arrival and departure are detected on the server from the truck's trail and
  the facility's geofence (the same geofence math). No driver tap is needed, which is also the biggest
  reduction of manual work. These events carry `source = telematics`.
- **Evidence grade.** A telematics event or a telematics trail that agrees with the event raises the grade
  to `strong` even when the driver's phone said nothing. Disagreement between telematics and the phone is
  shown as a conflict, and the claim says which source it relies on.
- **Chain and claim.** Telematics events go through `appendStopEvent` like all others. The claim snapshot
  names the source, the provider and the timestamps.
- **Privacy.** Telematics tracks a vehicle and so indirectly a driver. It needs the same care as the
  Driver Link: the carrier tells its drivers, we read only vehicles linked to a Loadlane transport and only
  for the time of the stop, and we keep trail data no longer than the existing retention period. Legal
  texts and retention are the product owner's decisions.

## Limits to state honestly

- Data quality differs by provider and by how a position is recorded (an ELD log records location at
  required moments with limited precision; a telematics feed is usually finer). Which feed we may use, and
  at what resolution, has to be confirmed per provider.
- A truck unit can be unplugged or a vehicle can be swapped; the trail then shows a gap, and we say so.
- Telematics proves where the truck was, not that the driver was waiting for the customer's dock. The
  reason for the wait stays a human statement.

## Needs from the product owner

1. Which telematics providers do your first customers' carriers use? (Decides which integration first.)
2. Who pays Loadlane: carriers (their own telematics) or shippers and brokers (who receive claims)?
3. Can we get a test account and the API documentation of one provider? We build and test against it
   before claiming that it works.
4. Legal review of driver and vehicle tracking by telematics.
