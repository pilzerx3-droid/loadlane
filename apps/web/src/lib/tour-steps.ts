export interface TourStep {
  title: string;
  /** One or two short sentences. */
  text: string;
  /** Where the step sends the person; a step without a link is only a message. */
  href?: string;
  action?: string;
  /** The permission needed to use the step's page. Without one, everyone gets it. */
  requires?: string;
}

/** The guided tour: what Loadlane does, in the order a first shipment goes through it. */
export const TOUR_STEPS: readonly TourStep[] = [
  {
    title: "Welcome to Loadlane",
    text: "Loadlane has three parts: see your transports, calculate prices, and offer freight to carriers. This tour takes about two minutes.",
  },
  {
    title: "1. Your partners and places",
    text: "Add the customers you ship for, the carriers who haul, and the locations you load at.",
    href: "/customers",
    action: "Open customers",
    requires: "customer:read",
  },
  {
    title: "2. Create a transport",
    text: "Pick customer, carrier and two locations. The times are suggested for you. Change what is wrong and save.",
    href: "/transports/new",
    action: "New transport",
    requires: "transport:manage",
  },
  {
    title: "3. Follow it",
    text: "Send the driver a link. They agree to share their position first. You see the last position with its time on the map.",
    href: "/map",
    action: "Open the map",
    requires: "transport:read",
  },
  {
    title: "4. Calculate and quote",
    text: "Enter the costs, choose a margin or markup, and Loadlane freezes the price. Turn it into a quote for your customer.",
    href: "/calculations/new",
    action: "New calculation",
    requires: "calculation:manage",
  },
  {
    title: "5. Offer freight to carriers",
    text: "Invite carriers to bid on a transport. You compare the bids and decide. Nothing is awarded automatically.",
    href: "/spot",
    action: "Open spot freight",
    requires: "spot:read",
  },
  {
    title: "6. Connect your systems",
    text: "ERP, TMS or middleware can create transports through the API and get status updates by webhook.",
    href: "/integrations",
    action: "Open integrations",
    requires: "integration:manage",
  },
];

/** The steps a person can use, based on their permissions. Message-only steps are always kept. */
export function stepsFor(permissions: readonly string[]): TourStep[] {
  const granted = new Set(permissions);
  return TOUR_STEPS.filter((step) => step.requires === undefined || granted.has(step.requires));
}
