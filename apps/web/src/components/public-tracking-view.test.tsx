import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PublicTracking } from "../lib/tracking-links";
import { PublicTrackingView } from "./public-tracking-view";

const tracking: PublicTracking = {
  reference: "LL-000042",
  customerReference: "PO-4711",
  status: "in_transit",
  stops: [
    {
      sequence: 1,
      type: "pickup",
      placeName: "Dock 4",
      city: "Dallas",
      state: "TX",
      windowStart: "2030-12-01T20:00:00.000Z",
      windowEnd: "2030-12-01T22:00:00.000Z",
      timezone: "America/Chicago",
    },
  ],
  history: [
    { status: "created", occurredAt: "2030-11-30T15:00:00.000Z" },
    { status: "in_transit", occurredAt: "2030-12-01T21:00:00.000Z" },
  ],
  documents: [],
  positionShared: false,
  position: null,
};

const TOKEN = "t".repeat(43);
const NOW = new Date("2030-12-01T21:30:00.000Z");

describe("the position on the customer page", () => {
  const shared: PublicTracking = {
    ...tracking,
    positionShared: true,
    position: {
      latitude: 32.7767,
      longitude: -96.797,
      recordedAt: "2030-12-01T21:28:00.000Z",
      accuracyM: 12,
    },
  };

  it("shows the last position with the time the phone took it, never as a live view", () => {
    const html = renderToStaticMarkup(
      <PublicTrackingView tracking={shared} token={TOKEN} now={NOW} />,
    );
    expect(html).toContain("Where is your shipment?");
    expect(html).toContain("Last position reported by the driver");
    expect(html).toContain("3:28 PM"); // 21:28 UTC in the stop's time zone
    expect(html).toContain("not a live view");
    expect(html).not.toContain("Live vehicle positions are not shown");
  });

  it("marks an old position as outdated and says what that means", () => {
    const old = {
      ...shared,
      position: { ...shared.position!, recordedAt: "2030-12-01T17:00:00.000Z" },
    };
    const html = renderToStaticMarkup(
      <PublicTrackingView tracking={old} token={TOKEN} now={NOW} />,
    );
    expect(html).toContain("This position is old");
    expect(html).toContain("probably not where the marker is now");
  });

  it("says that there is no position yet when the link allows it but none was shared", () => {
    const html = renderToStaticMarkup(
      <PublicTrackingView tracking={{ ...shared, position: null }} token={TOKEN} now={NOW} />,
    );
    expect(html).toContain("No position yet");
  });

  it("shows nothing about a position on a link that does not allow it", () => {
    const html = renderToStaticMarkup(
      <PublicTrackingView tracking={tracking} token={TOKEN} now={NOW} />,
    );
    expect(html).not.toContain("Where is your shipment?");
    expect(html).toContain("Live vehicle positions are not shown");
  });
});

describe("PublicTrackingView", () => {
  it("lists only the files that were released, each with its own download link", () => {
    const withFile: PublicTracking = {
      ...tracking,
      documents: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          type: "proof_of_delivery",
          filename: "signed-receipt.pdf",
          contentType: "application/pdf",
          sizeBytes: 2048,
          sharedAt: "2030-12-02T10:00:00.000Z",
        },
      ],
    };
    const html = renderToStaticMarkup(<PublicTrackingView tracking={withFile} token={TOKEN} />);
    expect(html).toContain("Documents for you");
    expect(html).toContain("signed-receipt.pdf");
    expect(html).toContain(`/t/${TOKEN}/documents/11111111-1111-4111-8111-111111111111`);
    // No released file, no section.
    expect(
      renderToStaticMarkup(<PublicTrackingView tracking={tracking} token={TOKEN} />),
    ).not.toContain("Documents for you");
  });

  it("shows reference, status, stops and history newest first", () => {
    const html = renderToStaticMarkup(<PublicTrackingView tracking={tracking} token={TOKEN} />);
    expect(html).toContain("LL-000042");
    expect(html).toContain("Your reference: PO-4711");
    expect(html).toContain("In transit");
    expect(html).toContain("Dallas, TX");
    expect(html).toContain("2:00 PM");
    expect(html.indexOf("In transit")).toBeLessThan(html.lastIndexOf("Created"));
  });

  it("states that no live position is shown", () => {
    const html = renderToStaticMarkup(<PublicTrackingView tracking={tracking} token={TOKEN} />);
    expect(html).toContain("Live vehicle positions are not shown");
  });
});
