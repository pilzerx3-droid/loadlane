import { describe, expect, it } from "vitest";
import { readOrderByRules, type KnownRecords } from "./intake-rules.ts";

const TODAY = new Date("2026-11-20T12:00:00Z");
const known: KnownRecords = {
  customers: ["Acme Foods", "Acme"],
  locations: [
    { name: "Houston Plant", city: "Houston", state: "TX" },
    { name: "Dallas Cross Dock", city: "Dallas", state: "TX" },
    { name: "Dallas", city: "Dallas", state: "TX" },
  ],
};

describe("readOrderByRules", () => {
  it("reads customer, places, windows, reference, weight and pieces from an order mail", () => {
    const answer = readOrderByRules(
      "Hi, this is Maria from Acme Foods. Please pick up 20 pallets (18,400 lb) at Houston Plant on 12/03/2026 between 8 and 10 am and deliver to Dallas Cross Dock on 12/04/2026 by 2 pm. PO 4711. Thanks",
      known,
      TODAY,
    );
    expect(answer.customerName).toBe("Acme Foods");
    expect(answer.purchaseOrder).toBe("4711");
    expect(answer.weightLb).toBe(18_400);
    expect(answer.pieces).toBe(20);
    expect(answer.stops).toMatchObject([
      {
        type: "pickup",
        placeName: "Houston Plant",
        windowStartLocal: "2026-12-03T08:00",
        windowEndLocal: "2026-12-03T10:00",
      },
      {
        type: "delivery",
        placeName: "Dallas Cross Dock",
        windowStartLocal: "2026-12-04T14:00",
        windowEndLocal: "2026-12-04T14:00",
      },
    ]);
    expect(answer.assumptions).toEqual([]);
  });

  it("assumes a year only when none is written, says so, and rolls long-past dates to next year", () => {
    const answer = readOrderByRules(
      "Pickup at Houston Plant on 12/03 from 8:00 to 10:00, deliver to Dallas Cross Dock Jan 5 at 3 pm",
      known,
      TODAY,
    );
    expect(answer.stops[0]?.windowStartLocal).toBe("2026-12-03T08:00");
    expect(answer.stops[1]?.windowStartLocal).toBe("2027-01-05T15:00");
    expect(answer.assumptions).toHaveLength(2);
  });

  it("converts kilograms and keeps unknown things empty instead of guessing", () => {
    const answer = readOrderByRules(
      "Please move 1,000 kg from Nowhere Depot to Somewhere Else next week.",
      known,
      TODAY,
    );
    expect(answer.weightLb).toBe(2205);
    expect(answer.customerName).toBeNull();
    expect(answer.purchaseOrder).toBeNull();
    expect(answer.stops).toEqual([]);
  });

  it("counts a place name inside a longer matched name once and never invents a window", () => {
    const answer = readOrderByRules(
      "Pick up at Houston Plant, deliver to Dallas Cross Dock please.",
      known,
      TODAY,
    );
    expect(answer.stops.map((stop) => stop.placeName)).toEqual([
      "Houston Plant",
      "Dallas Cross Dock",
    ]);
    expect(answer.stops.every((stop) => stop.windowStartLocal === null)).toBe(true);
  });

  it("is pure: the same text gives the same answer", () => {
    const text =
      "Acme Foods: pick up Houston Plant 12/03/2026 9 am, deliver Dallas Cross Dock 12/04/2026 noon";
    expect(readOrderByRules(text, known, TODAY)).toEqual(readOrderByRules(text, known, TODAY));
  });
});
