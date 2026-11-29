# ADR 0023: Alert e-mail

Status: Accepted

## Context

Alerts (late pickup or delivery, outdated or missing position, late estimated arrival) only help when someone looks at the alerts page. Operations staff asked to be told. The mail provider and the alert rules live in the API, not in the worker, and people are identified by their sign-in, not by an e-mail address.

## Decision

- **One address per organization.** `alert_mail_setting` holds a single recipient (for example a dispatch inbox) and a switch. No per-person subscriptions yet: we do not store e-mail addresses of staff for this, and a shared inbox covers the first customers.
- **Digest, not a stream.** The API checks every `ALERT_MAIL_INTERVAL_MS` (default 5 minutes, 0 turns it off; it only runs when a mail server is configured). Per organization it sends one mail with all alerts that were not mailed before.
- **Once per condition and transport.** `alert_mail_sent` is append only with a unique (transport, condition). A condition that clears and returns is not mailed again. A failed send marks nothing, so the next run tries again.
- **Same rules as the page.** The digest is built from `TransportService.alerts`, the list shown on the alerts page, so mail and page never disagree.
- **Content.** Transport reference, customer name and the alert wording. No prices, no tokens, no link that opens a transport without signing in; one link to the alerts page.
- **Logging.** Each mail is a `mail_log` row of kind `alert`, recorded on behalf of the person who last changed the setting (the log requires a person). The audit entry of a change records only the on/off state, not the address.
- **Permission.** Reading and changing the setting needs `integration:manage`, the same as webhooks and API keys.

## Consequences

- The first run after switching it on mails every current alert once. That is intended.
- Alerts that exist while the mail server is down are mailed after it is back.
- Per-person addresses, quiet hours and escalation are later work and need a decision on storing staff addresses.
- Verified with the in-memory mail provider and a local Mailpit only; no real mail server has delivered an alert mail yet.
