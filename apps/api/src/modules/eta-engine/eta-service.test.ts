import { describe, expect, it } from "vitest";
import { MAX_ROUTE_POINTS, thinRoute } from "./eta-service.ts";

describe("thinRoute", () => {
  it("keeps a short route as it is", () => {
    const route = [
      [-96.8, 32.78],
      [-95.37, 29.76],
    ];
    expect(thinRoute(route)).toEqual(route);
  });

  it("limits a long route and keeps its first and last point", () => {
    const route = Array.from({ length: 5000 }, (_, i) => [-100 + i / 100, 30 + i / 1000]);
    const thinned = thinRoute(route);
    expect(thinned).toHaveLength(MAX_ROUTE_POINTS);
    expect(thinned[0]).toEqual(route[0]);
    expect(thinned[thinned.length - 1]).toEqual(route[route.length - 1]);
  });

  it("keeps the order of the points", () => {
    const route = Array.from({ length: 1000 }, (_, i) => [i, 0]);
    const longitudes = thinRoute(route, 50).map((point) => point[0]);
    expect(longitudes).toEqual([...longitudes].sort((a, b) => a - b));
  });

  it("drops points that are not a pair of finite numbers", () => {
    expect(thinRoute([[1, 2], [Number.NaN, 3], [4], [5, 6]])).toEqual([
      [1, 2],
      [5, 6],
    ]);
  });

  it("returns an empty route for no points", () => {
    expect(thinRoute([])).toEqual([]);
  });
});
