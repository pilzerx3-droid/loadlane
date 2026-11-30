import { describe, expect, it } from "vitest";
import { SAMPLE_BOARD } from "./detention-sample";

describe("the sample board of the landing page", () => {
  it("shows every phase, computed by the real engine", () => {
    const phases = SAMPLE_BOARD.map((item) => item.phase);
    expect(phases).toContain("waiting");
    expect(phases).toContain("expected");
    expect(phases).toContain("departed");
    const inDetention = SAMPLE_BOARD.find((item) => (item.freeTimeRemainingMinutes ?? 1) < 0);
    expect(inDetention?.result.amountCents).toBeGreaterThan(0);
    const early = SAMPLE_BOARD.find((item) => item.reference === "LL-000412");
    expect(early?.result.lateArrival).toBe(true);
  });

  it("uses only invented names and no coordinates", () => {
    for (const item of SAMPLE_BOARD) {
      expect(item.facility.latitude).toBeNull();
      expect(item.reference).toMatch(/^LL-000\d{3}$/);
    }
  });
});
