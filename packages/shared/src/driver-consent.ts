// The consent screen a driver sees before any position is shared (ADR 0015, CLAUDE.md rule 5).
// The API and the driver page both read it from here, so the text a driver agrees to is the text
// the API recorded the version of. Changing the wording means raising CONSENT_TEXT_VERSION.
//
// OPEN (legal): this wording and the retention period must be reviewed by counsel before real
// drivers use it. Until then the page labels it as a draft.

// Version 2 (ADR 0026): the text now also says that arrival and departure at a facility are recorded.
// Version 3: the text also says that the company may show the last position to its customer.
export const CONSENT_TEXT_VERSION = 3;

/**
 * A position may be shown to a customer on a tracking page only when the driver's consent was given to
 * this text version or a later one: older versions did not tell the driver that the customer can see it.
 */
export const CUSTOMER_POSITION_CONSENT_VERSION = 3;

/** Statuses a driver may report themselves, in the order of a normal trip. */
export const DRIVER_REPORTABLE_STATUSES = [
  "loading",
  "in_transit",
  "at_destination",
  "unloading",
  "delivered",
] as const;

export const DRIVER_STATUS_LABELS: Record<(typeof DRIVER_REPORTABLE_STATUSES)[number], string> = {
  loading: "Started loading",
  in_transit: "On the road",
  at_destination: "Arrived at destination",
  unloading: "Started unloading",
  delivered: "Delivered",
};

export const CONSENT_COPY = {
  title: "Share your position?",
  points: [
    "What is collected: your phone's location (latitude, longitude and accuracy) and the time.",
    "When: only while this page is open and sharing is on. It stops when you close the page or press Stop sharing.",
    "Waiting time: if your company uses detention tracking, arrival at and departure from a facility can be worked out from your position and recorded with the time, to document how long the truck waited.",
    "Who sees it: the company that booked this transport and the carrier on it. The company may also show your last position, with its time, to its customer on a tracking page while the transport is on the road.",
    "How long: kept for a limited time after the transport is finished, then deleted.",
    "Your choice: you can decline and still report status updates by hand. You can stop sharing at any time.",
  ],
  accept: "Agree and share my position",
  decline: "No thanks, report status by hand",
} as const;
