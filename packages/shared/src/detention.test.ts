import { describe, expect, it } from "vitest";
import {
  calculateDetention,
  calculateLoadDetention,
  DEFAULT_DETENTION_RULES,
  DetentionRuleError,
  type DetentionEvent,
  type DetentionRules,
} from "./detention.ts";
import { localTimeToIso } from "./time.ts";

const rules: DetentionRules = DEFAULT_DETENTION_RULES;
const at = (text: string) => `2030-06-10T${text}:00.000Z`;
const stop = { appointmentStart: at("08:00"), appointmentEnd: at("08:00") };
const arrive = (time: string): DetentionEvent => ({ type: "arrived", occurredAt: at(time) });
const depart = (time: string): DetentionEvent => ({ type: "departed", occurredAt: at(time) });

describe("the clock starts at the later of appointment and arrival", () => {
  it("waits for the appointment when the truck is early", () => {
    const result = calculateDetention(stop, [arrive("06:00"), depart("12:00")], rules);
    expect(result.earlyArrival).toBe(true);
    expect(result.clockStartAt).toBe(at("08:00"));
    // 08:00 to 12:00 is 4 h; 2 h are free
    expect(result.waitedMinutes).toBe(240);
    expect(result.detentionMinutes).toBe(120);
    expect(result.billableMinutes).toBe(120);
    expect(result.amountCents).toBe(15000);
  });

  it("starts at arrival when on time or late with the default rule", () => {
    const late = calculateDetention(stop, [arrive("09:00"), depart("12:30")], rules);
    expect(late.lateArrival).toBe(true);
    expect(late.clockStartAt).toBe(at("09:00"));
    expect(late.detentionMinutes).toBe(90);
    expect(late.amountCents).toBe(11250);
  });

  it("forfeits the claim for a late arrival when the customer rule says so", () => {
    const result = calculateDetention(stop, [arrive("09:00"), depart("20:00")], {
      ...rules,
      lateArrivalRule: "forfeit",
    });
    expect(result.status).toBe("forfeited");
    expect(result.amountCents).toBe(0);
    expect(result.clockStartAt).toBeNull();
  });

  it("treats arrival inside the appointment window as on time and counts from arrival", () => {
    const window = { appointmentStart: at("08:00"), appointmentEnd: at("10:00") };
    const inside = calculateDetention(window, [arrive("09:00"), depart("13:00")], {
      ...rules,
      lateArrivalRule: "forfeit",
    });
    expect(inside.lateArrival).toBe(false);
    expect(inside.clockStartAt).toBe(at("09:00"));
    expect(inside.detentionMinutes).toBe(120);
    // after the end of the window it is late
    const after = calculateDetention(window, [arrive("10:01"), depart("14:00")], {
      ...rules,
      lateArrivalRule: "forfeit",
    });
    expect(after.status).toBe("forfeited");
  });

  it("can wait for the end of the window when the customer prefers it", () => {
    const window = { appointmentStart: at("08:00"), appointmentEnd: at("10:00") };
    const result = calculateDetention(window, [arrive("08:30"), depart("13:00")], {
      ...rules,
      appointmentAnchor: "window_end",
    });
    expect(result.earlyArrival).toBe(true);
    expect(result.clockStartAt).toBe(at("10:00"));
    expect(result.detentionMinutes).toBe(60);
  });

  it("starts exactly at the appointment for an arrival at that minute", () => {
    const result = calculateDetention(stop, [arrive("08:00"), depart("10:15")], rules);
    expect(result.earlyArrival).toBe(false);
    expect(result.lateArrival).toBe(false);
    expect(result.detentionMinutes).toBe(15);
  });
});

describe("free time and rounding", () => {
  it("charges nothing when the free time is reached exactly", () => {
    const result = calculateDetention(stop, [arrive("08:00"), depart("10:00")], rules);
    expect(result.waitedMinutes).toBe(120);
    expect(result.detentionMinutes).toBe(0);
    expect(result.amountCents).toBe(0);
    expect(result.freeTimeEndsAt).toBe(at("10:00"));
  });

  it("rounds a single minute over up to a whole increment", () => {
    const result = calculateDetention(stop, [arrive("08:00"), depart("10:01")], rules);
    expect(result.billableMinutes).toBe(15);
    expect(result.amountCents).toBe(1875);
  });

  it("rounds down or to the nearest increment when configured", () => {
    const events = [arrive("08:00"), depart("10:22")];
    expect(calculateDetention(stop, events, { ...rules, rounding: "down" }).billableMinutes).toBe(
      15,
    );
    expect(
      calculateDetention(stop, events, { ...rules, rounding: "nearest" }).billableMinutes,
    ).toBe(15);
    expect(
      calculateDetention(stop, [arrive("08:00"), depart("10:23")], {
        ...rules,
        rounding: "nearest",
      }).billableMinutes,
    ).toBe(30);
  });

  it("does not add an increment for a few milliseconds of noise", () => {
    const result = calculateDetention(
      stop,
      [arrive("08:00"), { type: "departed", occurredAt: "2030-06-10T10:15:00.000Z" }],
      rules,
    );
    expect(result.billableMinutes).toBe(15);
  });

  it("works with other free times, increments and rates, in whole cents", () => {
    const custom: DetentionRules = {
      ...rules,
      freeTimeMinutes: 60,
      billingIncrementMinutes: 5,
      hourlyRateCents: 8333,
    };
    const result = calculateDetention(stop, [arrive("08:00"), depart("09:20")], custom);
    expect(result.billableMinutes).toBe(20);
    // 20 minutes of 83.33 per hour = 27.776 -> 27.78
    expect(result.amountCents).toBe(2778);
  });

  it("charges from the first minute with no free time", () => {
    const result = calculateDetention(stop, [arrive("08:00"), depart("08:30")], {
      ...rules,
      freeTimeMinutes: 0,
    });
    expect(result.billableMinutes).toBe(30);
    expect(result.amountCents).toBe(3750);
  });
});

describe("incomplete and odd recordings", () => {
  it("has nothing to calculate without an arrival", () => {
    const result = calculateDetention(stop, [depart("12:00")], rules);
    expect(result.status).toBe("no_arrival");
    expect(result.amountCents).toBe(0);
  });

  it("stays open without a departure and gives no amount", () => {
    const result = calculateDetention(stop, [arrive("08:00")], rules);
    expect(result.status).toBe("open");
    expect(result.amountCents).toBe(0);
    expect(result.freeTimeEndsAt).toBe(at("10:00"));
  });

  it("gives the amount so far when asked with a current time, and marks it in progress", () => {
    const result = calculateDetention(stop, [arrive("08:00")], rules, at("11:10"));
    expect(result.status).toBe("in_progress");
    expect(result.detentionMinutes).toBe(70);
    expect(result.billableMinutes).toBe(75);
    expect(result.measuredUntil).toBe(at("11:10"));
  });

  it("ignores `now` once the truck has departed", () => {
    const result = calculateDetention(stop, [arrive("08:00"), depart("11:00")], rules, at("23:00"));
    expect(result.status).toBe("completed");
    expect(result.detentionMinutes).toBe(60);
  });

  it("uses the first arrival and the first departure when events repeat", () => {
    const result = calculateDetention(
      stop,
      [arrive("08:30"), arrive("08:00"), depart("11:00"), depart("12:00")],
      rules,
    );
    expect(result.arrivedAt).toBe(at("08:00"));
    expect(result.departedAt).toBe(at("11:00"));
  });

  it("reports a departure before the arrival and never charges negative time", () => {
    const result = calculateDetention(stop, [arrive("09:00"), depart("08:30")], rules);
    expect(result.issues).toContain("departure_before_arrival");
    expect(result.amountCents).toBe(0);
    const early = calculateDetention(stop, [arrive("06:00"), depart("07:00")], rules);
    expect(early.issues).toContain("departure_before_clock_start");
    expect(early.waitedMinutes).toBe(0);
  });

  it("ignores events of other types", () => {
    const result = calculateDetention(
      stop,
      [arrive("08:00"), { type: "docked", occurredAt: at("09:00") }, depart("11:00")],
      rules,
    );
    expect(result.detentionMinutes).toBe(60);
  });

  it("rejects rules and times that make no sense", () => {
    expect(() => calculateDetention(stop, [], { ...rules, freeTimeMinutes: -1 })).toThrow(
      DetentionRuleError,
    );
    expect(() => calculateDetention(stop, [], { ...rules, billingIncrementMinutes: 7 })).toThrow(
      DetentionRuleError,
    );
    expect(() => calculateDetention(stop, [], { ...rules, hourlyRateCents: 7.5 })).toThrow(
      DetentionRuleError,
    );
    expect(() =>
      calculateDetention({ appointmentStart: at("09:00"), appointmentEnd: at("08:00") }, [], rules),
    ).toThrow(DetentionRuleError);
    expect(() =>
      calculateDetention(stop, [{ type: "arrived", occurredAt: "not a time" }], rules),
    ).toThrow(DetentionRuleError);
  });
});

describe("time zones and daylight saving", () => {
  // The engine counts real elapsed time. A wall clock that jumps does not add or remove time.
  it("counts two real hours across the spring-forward gap in Chicago", () => {
    // 2030-03-10: clocks go from 02:00 to 03:00 in America/Chicago.
    const zone = "America/Chicago";
    const arrival = localTimeToIso("2030-03-10T01:00", zone);
    const departure = localTimeToIso("2030-03-10T04:00", zone);
    const appointment = localTimeToIso("2030-03-10T01:00", zone);
    expect(arrival && departure && appointment).toBeTruthy();
    const result = calculateDetention(
      { appointmentStart: appointment!, appointmentEnd: appointment! },
      [
        { type: "arrived", occurredAt: arrival! },
        { type: "departed", occurredAt: departure! },
      ],
      { ...rules, freeTimeMinutes: 60 },
    );
    // the wall clock says 3 hours, real time is 2 hours
    expect(result.waitedMinutes).toBe(120);
    expect(result.detentionMinutes).toBe(60);
  });

  it("counts four real hours across the fall-back hour in Chicago", () => {
    // 2030-11-03: clocks go from 02:00 back to 01:00.
    const zone = "America/Chicago";
    const appointment = localTimeToIso("2030-11-03T00:30", zone)!;
    const departure = localTimeToIso("2030-11-03T03:30", zone)!;
    const result = calculateDetention(
      { appointmentStart: appointment, appointmentEnd: appointment },
      [
        { type: "arrived", occurredAt: appointment },
        { type: "departed", occurredAt: departure },
      ],
      rules,
    );
    // wall clock 3 hours, real time 4 hours
    expect(result.waitedMinutes).toBe(240);
    expect(result.detentionMinutes).toBe(120);
  });

  it("gives the same result for the same instants in any facility zone", () => {
    const eastAppointment = localTimeToIso("2030-06-10T09:00", "America/New_York")!;
    const westAppointment = localTimeToIso("2030-06-10T06:00", "America/Los_Angeles")!;
    expect(eastAppointment).toBe(westAppointment);
  });
});

describe("several stops in one load", () => {
  it("calculates every stop on its own and adds the amounts", () => {
    const load = calculateLoadDetention([
      {
        stop,
        events: [arrive("08:00"), depart("11:00")],
        rules,
      },
      {
        stop: { appointmentStart: at("14:00"), appointmentEnd: at("14:00") },
        events: [{ type: "arrived", occurredAt: at("13:00") }, depart("18:00")],
        rules: { ...rules, hourlyRateCents: 10000 },
      },
    ]);
    expect(load.stops.map((item) => item.amountCents)).toEqual([7500, 20000]);
    expect(load.amountCents).toBe(27500);
    expect(load.billableMinutes).toBe(60 + 120);
    expect(load.final).toBe(true);
  });

  it("is not final while a stop is open or has not been reached", () => {
    const load = calculateLoadDetention([
      { stop, events: [arrive("08:00"), depart("11:00")], rules },
      { stop, events: [], rules },
    ]);
    expect(load.final).toBe(false);
  });
});
