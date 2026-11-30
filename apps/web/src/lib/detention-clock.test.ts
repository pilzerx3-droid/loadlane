import { describe, expect, it } from "vitest";
import { clockView, formatDuration } from "./detention-clock";

const at = (time: string) => `2030-06-10T${time}:00.000Z`;
const base = {
  arrivedAt: at("08:00"),
  departedAt: null,
  clockStartAt: at("08:00"),
  freeTimeEndsAt: at("10:00"),
};

describe("formatDuration", () => {
  it("shows hours, minutes and seconds", () => {
    expect(formatDuration(3_725_000)).toBe("1:02:05");
    expect(formatDuration(0)).toBe("0:00:00");
    expect(formatDuration(-5000)).toBe("0:00:00");
    expect(formatDuration(36_000_000 + 59_000)).toBe("10:00:59");
  });
});

describe("clockView", () => {
  it("asks for the Arrived tap before arrival", () => {
    expect(
      clockView({ ...base, arrivedAt: null, clockStartAt: null }, new Date(at("07:00"))).phase,
    ).toBe("before_arrival");
  });

  it("counts down the free time, then counts up the detention", () => {
    const free = clockView(base, new Date(at("09:00")));
    expect(free).toMatchObject({ phase: "free_time", displayMs: 3_600_000 });
    const over = clockView(base, new Date(at("10:30")));
    expect(over).toMatchObject({ phase: "detention", displayMs: 1_800_000 });
    // exactly at the end of the free time detention has not started to cost yet
    expect(clockView(base, new Date(at("10:00"))).phase).toBe("detention");
  });

  it("tells an early driver the clock waits for the appointment", () => {
    const early = clockView(
      { ...base, arrivedAt: at("06:00"), clockStartAt: at("08:00"), freeTimeEndsAt: at("10:00") },
      new Date(at("07:15")),
    );
    expect(early).toMatchObject({ phase: "early", displayMs: 2_700_000 });
  });

  it("shows the time spent after departure", () => {
    const left = clockView({ ...base, departedAt: at("11:30") }, new Date(at("23:00")));
    expect(left).toMatchObject({ phase: "left", displayMs: 12_600_000 });
  });
});
