import { describe, expect, it } from "vitest";
import { calculateRoi } from "./detention-roi";

describe("calculateRoi", () => {
  it("multiplies trucks, hours, rate and 52 weeks", () => {
    // 10 trucks x 3 h x 75 USD x 52 weeks = 117,000 USD
    const result = calculateRoi({
      trucks: 10,
      detentionHoursPerWeek: 3,
      hourlyRateCents: 7500,
      collectedPercent: 0,
    });
    expect(result.yearlyDetentionCents).toBe(11_700_000);
    expect(result.leftOnTableCents).toBe(11_700_000);
    expect(result.yearlyPriceCents).toBe(10 * 3900 * 12);
  });

  it("leaves out what is already collected", () => {
    const result = calculateRoi({
      trucks: 10,
      detentionHoursPerWeek: 3,
      hourlyRateCents: 7500,
      collectedPercent: 40,
    });
    expect(result.leftOnTableCents).toBe(7_020_000);
  });

  it("stays sane with empty, negative or silly input", () => {
    expect(
      calculateRoi({
        trucks: 0,
        detentionHoursPerWeek: 5,
        hourlyRateCents: 7500,
        collectedPercent: 0,
      }).yearlyDetentionCents,
    ).toBe(0);
    expect(
      calculateRoi({
        trucks: -4,
        detentionHoursPerWeek: Number.NaN,
        hourlyRateCents: 7500,
        collectedPercent: 150,
      }),
    ).toEqual({
      yearlyDetentionCents: 0,
      leftOnTableCents: 0,
      yearlyPriceCents: 0,
    });
  });
});
