export interface TourStep {
  title: string;
  /** One or two short sentences. */
  text: string;
  /** Where the step sends the person; a step without a link is only a message. */
  href?: string;
  action?: string;
  /** The permission needed to use the step's page. Without one, everyone gets it. */
  requires?: string;
  /** CSS selector of the field(s) to highlight on the step's page. */
  target?: string;
  /** What to do there, shown once the person is on the page. */
  where?: string;
  /** A regular expression (as text, so it can be passed to the client) for the page path that shows the step is done (the saved record's page); the tour moves on by itself. */
  doneAt?: string;
}

/** The guided tour: the first steps that run every part of Loadlane once, in the order a shipment goes through it. */
export const TOUR_STEPS: readonly TourStep[] = [
  {
    title: "Welcome to Loadlane",
    text: "Eight short steps take you through everything once: partners, a transport, tracking, a price and a spot offer. The tour stays with you while you click around. Skip it any time.",
  },
  {
    title: "Add a customer",
    text: "Who do you ship for? Create one customer. A name is enough.",
    href: "/customers/new",
    doneAt: "^/customers/[0-9a-f-]{36}$",
    target: "#name",
    where: "Type the company name in the highlighted field, then press Add customer.",
    action: "Add a customer",
    requires: "customer:manage",
  },
  {
    title: "Add a carrier",
    text: "Who hauls the freight? Create one carrier. A name is enough.",
    href: "/carriers/new",
    doneAt: "^/carriers/[0-9a-f-]{36}$",
    target: "#name",
    where: "Type the company name in the highlighted field, then press Add carrier.",
    action: "Add a carrier",
    requires: "carrier:manage",
  },
  {
    title: "Add two locations",
    text: "Create a pickup place and a delivery place with their addresses.",
    href: "/locations/new",
    doneAt: "^/locations/[0-9a-f-]{36}$",
    target: "#name, #addressLine1, #city, #state, #postalCode",
    where:
      "Fill in the highlighted fields, then press Add location. Do this twice: a pickup place and a delivery place.",
    action: "Add a location",
    requires: "location:manage",
  },
  {
    title: "Create a transport",
    text: "Three short steps: the order, the stops, the cargo. A bar shows what is still missing.",
    href: "/transports/new",
    doneAt: "^/transports/[0-9a-f-]{36}$",
    target: "#customerId",
    where: "Start by choosing the customer in the highlighted field, then press Next in the form.",
    action: "New transport",
    requires: "transport:manage",
  },
  {
    title: "Follow it on the map",
    text: "Open the transport and send the driver a link. The driver agrees to share their position first. You see the last position with its time.",
    href: "/map",
    action: "Open the map",
    requires: "transport:read",
  },
  {
    title: "Calculate a price",
    text: "Enter the costs, choose margin or markup, and Loadlane freezes the price. Then turn it into a quote.",
    href: "/calculations/new",
    doneAt: "^/calculations/[0-9a-f-]{36}$",
    target: "#calc-name",
    where: "Type a name in the highlighted field, then press Next in the form.",
    action: "New calculation",
    requires: "calculation:manage",
  },
  {
    title: "Offer it to carriers",
    text: "Invite carriers to bid on a transport. You compare the bids and decide. Nothing is awarded automatically.",
    href: "/spot",
    action: "Open spot freight",
    requires: "spot:read",
  },
];
/** The steps a person can use, based on their permissions. Message-only steps are always kept. */
export function stepsFor(permissions: readonly string[]): TourStep[] {
  const granted = new Set(permissions);
  return TOUR_STEPS.filter((step) => step.requires === undefined || granted.has(step.requires));
}
