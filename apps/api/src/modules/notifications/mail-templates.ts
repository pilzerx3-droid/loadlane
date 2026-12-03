// Plain-text e-mails. Pure functions: easy to test and nothing here talks to a server.
// Rules: say who sends it, what the link does and how long it works; never include costs or margins.

/** MM/DD/YYYY in UTC, the US default format. Mail has no viewer time zone, so the date is stated in UTC terms. */
export function usDate(iso: string): string {
  const date = new Date(iso);
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${month}/${day}/${date.getUTCFullYear()}`;
}

export interface MailContent {
  subject: string;
  text: string;
}

/** The customer tracking link of one transport (ADR 0017). It never shows a driver position. */
export function trackingLinkMail(input: {
  senderName: string;
  reference: string;
  link: string;
  expiresOn: string;
}): MailContent {
  return {
    subject: `Track shipment ${input.reference}`,
    text: [
      `${input.senderName} shared a tracking page for shipment ${input.reference} with you.`,
      "",
      "You can see its status and the planned pickup and delivery windows here:",
      input.link,
      "",
      `The link works until ${input.expiresOn}. Anyone who has the link can open the page, so please do not forward it.`,
    ].join("\n"),
  };
}

/** The invitation of a carrier to bid on a spot freight offer (ADR 0019). */
export function spotInvitationMail(input: {
  senderName: string;
  carrierName: string;
  reference: string;
  origin: string;
  destination: string;
  deadline: string;
  link: string;
}): MailContent {
  return {
    subject: `Freight offer ${input.reference}: ${input.origin} to ${input.destination}`,
    text: [
      `Hello ${input.carrierName},`,
      "",
      `${input.senderName} invites you to bid on a shipment from ${input.origin} to ${input.destination}.`,
      `Bids are accepted until ${input.deadline}.`,
      "",
      "Open the offer, check the details and place your bid here:",
      input.link,
      "",
      "This link is personal to your company. Please do not forward it.",
    ].join("\n"),
  };
}

/** How many transports one alert mail lists before it says "and N more". */
export const ALERT_MAIL_MAX_ITEMS = 40;

/**
 * A digest of new transport alerts for the people who run operations. Never includes prices,
 * margins or links that open a transport without signing in.
 */
export function alertDigestMail(input: {
  senderName: string;
  alertsUrl: string;
  items: { reference: string; customerName: string; conditions: string[] }[];
}): MailContent {
  const shown = input.items.slice(0, ALERT_MAIL_MAX_ITEMS);
  const hidden = input.items.length - shown.length;
  const count = input.items.length;
  return {
    subject: `${input.senderName}: ${count} new transport alert${count === 1 ? "" : "s"}`,
    text: [
      `Loadlane found ${count} new alert${count === 1 ? "" : "s"} for ${input.senderName}:`,
      "",
      ...shown.map(
        (item) => `${item.reference} (${item.customerName})\n  - ${item.conditions.join("\n  - ")}`,
      ),
      ...(hidden > 0 ? ["", `...and ${hidden} more.`] : []),
      "",
      `Open the alerts page after signing in: ${input.alertsUrl}`,
      "",
      "Each condition is mailed once per transport. You can change or switch off this mail under Integrations.",
    ].join("\n"),
  };
}

/** A quote sent to a customer, with the PDF attached. */
export function quoteMail(input: {
  senderName: string;
  customerName: string;
  reference: string;
  validUntil: string;
}): MailContent {
  return {
    subject: `Quote ${input.reference} from ${input.senderName}`,
    text: [
      `Hello ${input.customerName},`,
      "",
      `Please find our quote ${input.reference} attached. It is valid until ${input.validUntil}.`,
      "",
      "Kind regards",
      input.senderName,
    ].join("\n"),
  };
}

/**
 * Tells the dispatcher that a carrier sent a price. The price is shown to the people who run the
 * offer, never to other carriers. The link opens the offer after signing in.
 */
export function spotBidReceivedMail(input: {
  reference: string;
  origin: string;
  destination: string;
  carrierName: string;
  price: string;
  link: string;
}): MailContent {
  return {
    subject: `New bid on ${input.reference}: ${input.price} from ${input.carrierName}`,
    text: [
      `${input.carrierName} sent a bid for ${input.reference} (${input.origin} to ${input.destination}): ${input.price}.`,
      "",
      "Compare all bids and decide here (sign-in required):",
      input.link,
    ].join("\n"),
  };
}

/** Tells an invited carrier how the decision went. Never mentions a price or another carrier. */
export function spotAwardMail(input: {
  senderName: string;
  carrierName: string;
  reference: string;
  origin: string;
  destination: string;
  selected: boolean;
}): MailContent {
  return {
    subject: input.selected
      ? `Your bid was selected: ${input.reference}`
      : `Decision on freight offer ${input.reference}`,
    text: input.selected
      ? [
          `Hello ${input.carrierName},`,
          "",
          `${input.senderName} selected your bid for the shipment from ${input.origin} to ${input.destination} (${input.reference}).`,
          "You will receive the next steps from them directly.",
        ].join("\n")
      : [
          `Hello ${input.carrierName},`,
          "",
          `Thank you for your bid on ${input.reference} (${input.origin} to ${input.destination}).`,
          `${input.senderName} decided on another option this time.`,
        ].join("\n"),
  };
}
