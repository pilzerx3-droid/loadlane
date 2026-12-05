# ADR 0019: Spot freight model

Status: Accepted (Phase 6).

## Context

EXECUTE pillar: offer a load to selected carriers, compare bids, award, then track the transport. ADR 0014 made carriers plain records inside the shipper's organization; real carrier organizations and users do not exist yet. The first version is a closed, controlled process (masterprompt C2), not a marketplace.

## Decisions

1. **A tender belongs to an existing transport.** A transport without a carrier (status created or planned) already has stops, windows, weight and references. A tender (`spot_tender`) points at it; nothing is copied. Awarding sets the carrier on that same transport and moves it to `assigned` through the normal status rules, so tracking, documents and Driver Link work unchanged ("offer, award and track in one place").
2. **Carriers take part through capability links, not accounts.** Inviting a carrier creates a `spot_invitation` with a random token (hash stored, expiry, revocable), the same pattern as Driver Link and customer tracking. The carrier opens the link, sees the lane and the planned windows, and submits or withdraws a price. No carrier login is needed in this phase; carrier organizations can come later without changing the tender model.
3. **Bids can also be entered by the shipper** for offers received by phone or e-mail (`submitted_by = shipper`), clearly marked as entered by staff.
4. **A bid is append-only in meaning.** A carrier may withdraw and submit again; every submission is a new row (price in cents, free-text availability note) and the earlier one is marked `superseded`. The history stays for review. Price is the only money field; there is no markup or margin here (those stay in calculations).
5. **The award is a human decision.** Loadlane never picks the cheapest bid automatically. Awarding records who awarded, when, which bid and optionally a note, in the audit log and as the transport status event. All other open bids are marked `rejected`, the tender becomes `awarded` and bidding closes for every invitation link. The links stay readable so a carrier can see the outcome (awarded to you, or closed), never who won or at what price.
6. **What a carrier sees through the link:** lane (city and state of each stop, planned windows in local time), weight and pieces, the response deadline and the carrier's own bids. Never the customer, the shipper's target price, other carriers or their prices.
7. **No claims about a marketplace.** Publishing to an open or network-wide market is out of scope until the closed process is validated with real users.

## Addendum (2026-12-03): deciding on the overview

8. **More for the carrier to see, still no customer.** The carrier's link page also shows the vehicle type, mode and freight code of the transport and a free text the shipper writes for carriers (`spot_tender.carrier_notes`, separate from the internal notes). Exact addresses, the customer and the target price stay hidden until a person decides otherwise.
9. **Invite by e-mail address.** A carrier that is not saved yet can be invited with a name and an e-mail address. It is saved as a normal carrier (audited as `carrier.created`), needs `carrier:manage` on top of `spot:manage`, and gets the same personal link. One link per carrier stays the rule: a shared link would let carriers see each other's bids or force an identification step.
10. **The overview shows the prices.** The overview lists every open offer that has a valid bid with all valid prices, cheapest first, and an "Award" button that asks for a confirmation naming the carrier and the price. Only people with `spot:read` see the prices, only `spot:manage` can award. Nothing is awarded automatically.
11. **Notices.** When a carrier sends a bid, the person who created the offer gets an e-mail with the carrier and the price (kind `spot_bid_received`; sent only when e-mail is set up, never blocks the bid). When an offer is awarded, the dispatcher may e-mail every invited carrier the outcome (kind `spot_award`: "selected" or "not selected"); these mails name no price and no other carrier. Asking for the notices without e-mail set up answers 503 before anything is awarded.
12. **The cheapest bid is not the only fact (masterprompt C3).** Each bid carries the carrier's record with this shipper: deliveries so far, how many have a window to compare with and how many arrived no later than the end of the last delivery window (the same rule as the report). It is computed from stored transports of the same organization only (a carrier with the same name elsewhere counts for nothing). A carrier without history shows "No deliveries for you yet": it is not rated and no value is invented.
13. **Still open:** the wording a carrier agrees to before bidding and whether the target price may be shown (legal and pricing questions for the product owner; the legal texts come at launch).

## Consequences

- Spot freight reuses transport, carrier, audit and the capability-link pattern; the new tables are tender, invitation and bid.
- Open for the product owner: whether the shipper's target price ("ceiling") should be shown to invited carriers, and the legal wording carriers see before bidding (not drafted by Loadlane).
