import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { CarrierOffer, TenderDetail } from "../lib/spot";

vi.mock("../app/spot-actions", () => ({
  awardBidAction: () => undefined,
}));
vi.mock("../app/spot-carrier-actions", () => ({
  submitCarrierBidAction: () => Promise.resolve({ ok: false, reason: "unavailable" }),
  withdrawCarrierBidAction: () => Promise.resolve({ ok: false, reason: "unavailable" }),
}));

const { DashboardSpotCard } = await import("./dashboard-spot-card");
const { SpotCarrierConsole } = await import("./spot-carrier-console");

const tender: TenderDetail = {
  id: "11111111-1111-4111-8111-111111111111",
  status: "open",
  transport: {
    id: "22222222-2222-4222-8222-222222222222",
    reference: "LL-000009",
    status: "created",
  },
  origin: "Dallas, TX",
  destination: "Houston, TX",
  responseDeadline: "2030-12-01T20:00:00.000Z",
  deadlinePassed: false,
  invited: 3,
  liveBids: 3,
  lowestLiveBidCents: 87_000,
  createdAt: "2030-11-30T10:00:00.000Z",
  targetPriceCents: 90_000,
  notes: null,
  carrierNotes: null,
  awardedAt: null,
  awardedBy: null,
  stops: [],
  invitations: [],
  bids: [
    bid("b1", "Blue Line", 91_500, "submitted", { delivered: 10, withWindow: 10, onTime: 9 }),
    bid("b2", "Red Haul", 87_000, "submitted", { delivered: 3, withWindow: 3, onTime: 1 }),
    bid("b3", "Old Co", 70_000, "withdrawn"),
    bid("b4", "Green Co", 99_000, "submitted"),
  ],
};

function bid(
  id: string,
  name: string,
  priceCents: number,
  status: TenderDetail["bids"][number]["status"],
  carrierRecord = { delivered: 0, withWindow: 0, onTime: 0 },
) {
  return {
    id,
    carrier: { id: `c-${id}`, name },
    priceCents,
    note: null,
    status,
    source: "carrier_link" as const,
    createdAt: "2030-12-01T10:00:00.000Z",
    carrierRecord,
  };
}

describe("DashboardSpotCard", () => {
  it("lists every valid price cheapest first, marks the lowest and leaves out withdrawn bids", () => {
    const html = renderToStaticMarkup(
      <DashboardSpotCard tenders={[tender]} canManage timeZone="America/Chicago" />,
    );
    expect(html).toContain("Bids to decide");
    expect(html).toContain("LL-000009");
    expect(html).toContain("Dallas, TX → Houston, TX");
    const order = ["$870.00", "$915.00", "$990.00"].map((price) => html.indexOf(price));
    expect(order.every((index) => index > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).not.toContain("$700.00");
    expect(html).toContain("Lowest");
    expect(html).toContain("3 of 3 answered");
  });

  it("puts each carrier's record next to its price so the cheapest bid is not the only fact", () => {
    const html = renderToStaticMarkup(
      <DashboardSpotCard tenders={[tender]} canManage timeZone="America/Chicago" />,
    );
    expect(html).toContain("1 of 3 on time"); // Red Haul: cheapest, but late twice
    expect(html).toContain("9 of 10 on time"); // Blue Line
    expect(html).toContain("No deliveries for you yet"); // Green Co: not rated, not guessed
  });

  it("asks for a confirmation that names carrier and price, with the e-mail option on", () => {
    const html = renderToStaticMarkup(
      <DashboardSpotCard tenders={[tender]} canManage timeZone="America/Chicago" />,
    );
    expect(html).toContain("Award to Red Haul for $870.00?");
    expect(html).toContain("Confirm award");
    expect(html).toMatch(/name="notifyCarriers"[^>]*checked/);
    expect(html).toContain("No prices are mentioned");
  });

  it("shows prices but no award button to a person who may not manage offers", () => {
    const html = renderToStaticMarkup(
      <DashboardSpotCard tenders={[tender]} canManage={false} timeZone="America/Chicago" />,
    );
    expect(html).toContain("$870.00");
    expect(html).not.toContain("Confirm award");
  });

  it("explains the empty state", () => {
    const html = renderToStaticMarkup(
      <DashboardSpotCard tenders={[]} canManage timeZone="America/Chicago" />,
    );
    expect(html).toContain("No offer has a bid yet");
  });
});

describe("SpotCarrierConsole", () => {
  const offer: CarrierOffer = {
    state: "open",
    transportReference: "LL-000009",
    responseDeadline: "2030-12-01T20:00:00.000Z",
    weightLb: 12_000,
    pieces: null,
    equipment: "tank_container",
    transportMode: "road",
    freightCode: "ITTX02",
    carrierNotes: "Tarp needed.\nDock opens at 7 AM.",
    stops: [
      {
        sequence: 1,
        type: "pickup",
        city: "Dallas",
        state: "TX",
        windowStart: "2030-12-02T14:00:00.000Z",
        windowEnd: "2030-12-02T16:00:00.000Z",
        timezone: "America/Chicago",
      },
    ],
    yourBid: null,
  };

  it("tells the carrier the vehicle and the shipper's notes", () => {
    const html = renderToStaticMarkup(
      <SpotCarrierConsole token={"t".repeat(43)} initial={offer} />,
    );
    expect(html).toContain("What you need to know");
    expect(html).toContain("ISO tank container");
    expect(html).toContain("ITTX02");
    expect(html).toContain("Tarp needed.");
  });

  it("shows no details card when the shipper set nothing", () => {
    const html = renderToStaticMarkup(
      <SpotCarrierConsole
        token={"t".repeat(43)}
        initial={{
          ...offer,
          equipment: null,
          transportMode: null,
          freightCode: null,
          carrierNotes: null,
        }}
      />,
    );
    expect(html).not.toContain("What you need to know");
  });
});
