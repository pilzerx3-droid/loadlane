# ADR 0017: Customer tracking link

Status: Accepted (Phase 4).

## Decisions

1. **Capability link, not an account.** Staff create a link per transport; the URL carries a random 256-bit token, only its SHA-256 hash is stored (`tracking_link`). Links expire (default 30 days after creation, at most 90) and can be revoked. A presented token makes exactly its own row visible through `app.tracking_token_hash`, like the Driver Link (ADR 0015).
2. **Released fields only.** The public view returns the Loadlane reference, the customer's own reference, the status, the stops (place name, city, state, planned window in the stop's time zone) and the status history (status and time). It never returns prices, carrier, driver, notes, actors, documents or ids of other records.
3. **No driver position on this page.** The driver's consent names the booking company and the carrier as recipients (`CONSENT_COPY`). Showing a position to the shipper's customer would exceed that consent. Adding it needs new consent wording (raise `CONSENT_TEXT_VERSION`) and a legal review: an open product-owner question.
4. **Same answers as the Driver Link:** 404 for an unknown token, 410 for revoked or expired. Header `X-Tracking-Token`; the token never appears in a URL we call, a log or an audit entry.

## Consequences

- Customers get a useful status page without a position, which Loadlane would otherwise have to guess.
- Map and live position for customers are blocked on consent wording, not on engineering.

## Addendum (2026-12-05): the last position on the customer page, by the sender's choice

The product owner asked for it, so decision 3 changes under these rules:

- **Opt-in per link.** `tracking_link.show_position` (default false). Staff tick "Show the last reported position" when they create the link; the box is ticked by default in the form, the API default is off.
- **Only with a covering consent.** The consent text is version 3 and says that the company may show the driver's last position, with its time, to its customer while the transport is on the road (`CONSENT_COPY`, `CUSTOMER_POSITION_CONSENT_VERSION`). A position is returned only when an active consent of version 3 or later exists for a Driver Link of that transport. Consents given to version 1 or 2 do not count; those drivers see the new text the next time they open their link and agree again.
- **Only while it is relevant.** Statuses loading, in transit, at destination and unloading. Before pickup and after delivery the page shows no position.
- **Always with its time.** The page shows when the phone took the position and how old it is, marks an old one as outdated and says that it is the last position reported, not a live view (CLAUDE.md rule 5). Nothing is estimated and no route is drawn.
- **No identity.** No driver name, carrier or customer data leaves the API with it. The tracking page may contact the map tile server (CSP for `/t/`).
- **Still open (product owner, legal):** the wording of consent version 3 and the retention period are not reviewed by counsel; until then the page is for demos and tests with test data.
