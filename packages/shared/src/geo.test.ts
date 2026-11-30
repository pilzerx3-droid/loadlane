import { describe, expect, it } from "vitest";
import { distanceMeters, geofenceState } from "./geo.ts";

const dock = { latitude: 32.7767, longitude: -96.797, radiusM: 200 };

describe("distanceMeters", () => {
  it("is zero for the same point and symmetric", () => {
    const a = { latitude: 32.78, longitude: -96.8 };
    const b = { latitude: 32.79, longitude: -96.81 };
    expect(distanceMeters(a, a)).toBe(0);
    expect(distanceMeters(a, b)).toBeCloseTo(distanceMeters(b, a), 6);
  });

  it("measures about 111 km per degree of latitude", () => {
    const meters = distanceMeters(
      { latitude: 32, longitude: -96 },
      { latitude: 33, longitude: -96 },
    );
    expect(meters).toBeGreaterThan(110_500);
    expect(meters).toBeLessThan(111_700);
  });

  it("measures Dallas to Houston at roughly 360 km", () => {
    const km =
      distanceMeters(
        { latitude: 32.7767, longitude: -96.797 },
        { latitude: 29.7604, longitude: -95.3698 },
      ) / 1000;
    expect(km).toBeGreaterThan(340);
    expect(km).toBeLessThan(380);
  });
});

describe("geofenceState", () => {
  it("is inside only when the whole circle of doubt is inside", () => {
    expect(geofenceState(dock, { latitude: 32.7767, longitude: -96.797 }, 10)).toBe("inside");
    // about 150 m away with 20 m accuracy: still inside
    expect(geofenceState(dock, { latitude: 32.77805, longitude: -96.797 }, 20)).toBe("inside");
  });

  it("is outside only when the whole circle of doubt is outside", () => {
    expect(geofenceState(dock, { latitude: 32.7867, longitude: -96.797 }, 10)).toBe("outside");
  });

  it("is unclear at the edge or with poor accuracy", () => {
    // about 200 m away: on the fence
    expect(geofenceState(dock, { latitude: 32.77851, longitude: -96.797 }, 30)).toBe("unclear");
    // close to the dock but the device could be 500 m off
    expect(geofenceState(dock, { latitude: 32.7767, longitude: -96.797 }, 500)).toBe("unclear");
  });
});
