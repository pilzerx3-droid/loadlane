# ADR 0028: Evidence grades and tamper evidence for stop events

Status: Accepted (first step). Builds on ADR 0015 (Driver Link) and ADR 0026 (Detention).

## The problem

A Detention claim rests on two facts: where the truck was and when. Both come from a phone the driver
holds (or from a dispatcher). A browser cannot prove that a position is real: a phone can be made to
report a false position, a false clock, or a button can be pressed late with an earlier time. Nothing we
can build on a web page makes that impossible. Claiming otherwise would be dishonest and would not stand
up when a customer disputes a claim.

What we can do is (1) rely on what the SERVER saw rather than on what the device says, (2) say plainly how
well each time is backed up, (3) make later changes to stored data detectable, and (4) never present a
weak or manual time as strong.

## Decisions

1. **Server clock.** Every driver and geofence event stores two times: `occurred_at` (what the device
   states) and `recorded_at` (when the server stored it, set by the server). The gap is the report delay.
2. **Evidence grade** (`packages/shared/src/evidence.ts`, pure and tested), per event:
   - `strong`: reported at once, the reported position fits the facility's circle, and separate position
     reports the server received around that time agree.
   - `supported`: reported within 10 minutes and either the position or the trail agrees, nothing contradicts.
   - `weak`: no position, a late report (the time rests on the device clock), a position that contradicts
     the event, a coarse accuracy, no circle, or contradicting trail points.
   - `manual`: entered by a dispatcher; no device confirmed it.
     Trail points count only when the device clock and the server's receive time agree within 2 minutes, so a
     backdated trail does not help. A jump no truck can drive (over about 150 mph) is flagged. Every grade
     comes with plain sentences saying why.
3. **Seal chain.** Each new `stop_event` stores `event_hash` = SHA-256 over its content and the previous
   event's hash of the same stop (`previous_hash`). The application role cannot change or delete events
   and a database trigger blocks it for everyone; if someone with full rights switches that off and edits
   or removes an event, `verifyChain` finds it. The stop page shows the result, and a claim freezes the
   chain status, its head hash and the grade of every event into its snapshot. The PDF prints them.
   Events from before the chain stay unsealed and are reported as such.
4. **Honest wording** in the PDF and the UI: grades say how well the server could back a time up; the seal
   says stored data was not changed afterwards; neither proves a phone's position.

## What this does not do

- It does not detect a spoofed position that is consistent over time. Real proof needs a source the driver
  cannot touch: ELD or telematics data from the truck, or a customer-side gate record (not built).
- A driver can still tap a button with a time up to 12 hours ago (existing rule). Such an event is graded
  `weak` and the claim says so. Whether to shorten that limit (for example to 30 minutes, with older times
  entered by a dispatcher and shown as manual) is a product decision, not yet taken.
- The seal protects stored data, not the first report.

## Open

- Decide the maximum backdating for driver taps.
- Decide whether claims below a minimum grade need a dispatcher's confirmation before sending.
- Telematics/ELD connection as the strong evidence source (ADR 0026 open item).
