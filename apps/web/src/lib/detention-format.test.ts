import { describe, expect, it } from "vitest";
import { claimWaiting, formatMinutes } from "./detention-format";

const NOW = new Date("2026-12-01T12:00:00Z");

describe("claimWaiting", () => {
  it("counts whole days since the claim was last moved for claims out with the customer", () => {
    expect(claimWaiting({ status: "sent", statusChangedAt: "2026-11-29T13:00:00Z" }, NOW)).toEqual({
      days: 1,
      followUp: false,
    });
    expect(
      claimWaiting({ status: "disputed", statusChangedAt: "2026-11-01T12:00:00Z" }, NOW),
    ).toEqual({ days: 30, followUp: true });
  });

  it("flags only from 30 days on", () => {
    expect(
      claimWaiting({ status: "approved", statusChangedAt: "2026-11-02T12:00:00Z" }, NOW)?.followUp,
    ).toBe(false);
  });

  it("says nothing for claims nobody owes anything on", () => {
    for (const status of ["draft", "paid", "written_off"]) {
      expect(claimWaiting({ status, statusChangedAt: "2026-01-01T00:00:00Z" }, NOW)).toBeNull();
    }
  });

  it("never goes negative when the clocks differ and ignores unreadable dates", () => {
    expect(
      claimWaiting({ status: "sent", statusChangedAt: "2026-12-02T00:00:00Z" }, NOW)?.days,
    ).toBe(0);
    expect(claimWaiting({ status: "sent", statusChangedAt: "nonsense" }, NOW)).toBeNull();
  });
});

describe("formatMinutes", () => {
  it("writes hours and minutes", () => {
    expect(formatMinutes(135)).toBe("2 h 15 min");
    expect(formatMinutes(45)).toBe("45 min");
    expect(formatMinutes(120)).toBe("2 h");
  });
});
