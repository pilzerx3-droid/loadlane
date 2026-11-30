// The Samsara feed client against a local stub that answers in the shape of the provider's published
// documentation (GET /fleet/vehicles/locations/feed). This is NOT a test against a real Samsara account.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SamsaraFeed, TelematicsError } from "./telematics.ts";

let server: Server;
let baseUrl = "";
let mode: "ok" | "unauthorized" | "error" | "wrong_shape" = "ok";
let seen: { url: string; authorization: string | undefined } | undefined;

beforeAll(async () => {
  server = createServer((request, response) => {
    seen = { url: request.url ?? "", authorization: request.headers.authorization };
    response.setHeader("content-type", "application/json");
    if (mode === "unauthorized") {
      response.statusCode = 401;
      response.end(JSON.stringify({ message: "Unauthorized", requestId: "r" }));
    } else if (mode === "error") {
      response.statusCode = 500;
      response.end("{}");
    } else if (mode === "wrong_shape") {
      response.end(JSON.stringify({ vehicles: [] }));
    } else {
      response.end(
        JSON.stringify({
          data: [
            {
              id: "281474976710655",
              name: "Truck 1",
              locations: [
                {
                  time: "2030-01-01T12:00:00Z",
                  latitude: 32.78,
                  longitude: -96.8,
                  speed: 12,
                  heading: 90,
                },
                { time: "not a time", latitude: 1, longitude: 1 },
              ],
            },
          ],
          pagination: { endCursor: "cursor-2", hasNextPage: true },
        }),
      );
    }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.close();
});

describe("SamsaraFeed", () => {
  it("asks the documented path with a bearer token and the cursor, and reads time, latitude, longitude", async () => {
    mode = "ok";
    const feed = new SamsaraFeed(baseUrl);
    const first = await feed.read({ token: "tok-123456", region: "us", cursor: null });
    expect(seen?.url).toBe("/fleet/vehicles/locations/feed");
    expect(seen?.authorization).toBe("Bearer tok-123456");
    expect(first).toMatchObject({ endCursor: "cursor-2", hasNextPage: true });
    // the unreadable time is dropped, not guessed
    expect(first.positions).toEqual([
      {
        vehicleId: "281474976710655",
        latitude: 32.78,
        longitude: -96.8,
        recordedAt: new Date("2030-01-01T12:00:00Z"),
      },
    ]);
    await feed.read({ token: "tok-123456", region: "us", cursor: "cursor-2" });
    expect(seen?.url).toBe("/fleet/vehicles/locations/feed?after=cursor-2");
  });

  it("tells a refused token, an unreachable provider and a wrong answer apart", async () => {
    const feed = new SamsaraFeed(baseUrl, 1000);
    mode = "unauthorized";
    await expect(feed.read({ token: "t", region: "eu", cursor: null })).rejects.toMatchObject({
      code: "unauthorized",
    });
    mode = "error";
    await expect(feed.read({ token: "t", region: "eu", cursor: null })).rejects.toMatchObject({
      code: "unavailable",
    });
    mode = "wrong_shape";
    await expect(feed.read({ token: "t", region: "eu", cursor: null })).rejects.toMatchObject({
      code: "bad_answer",
    });
    const down = new SamsaraFeed("http://127.0.0.1:1", 500);
    await expect(down.read({ token: "t", region: "us", cursor: null })).rejects.toBeInstanceOf(
      TelematicsError,
    );
  });

  it("uses the regional address of the account when no override is given", async () => {
    const calls: string[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = ((input: URL | string) => {
      calls.push(String(input));
      return Promise.resolve(new Response("{}", { status: 500 }));
    }) as typeof fetch;
    try {
      const feed = new SamsaraFeed();
      for (const region of ["us", "eu", "ca"] as const) {
        await feed.read({ token: "t", region, cursor: null }).catch(() => undefined);
      }
    } finally {
      globalThis.fetch = original;
    }
    expect(calls).toEqual([
      "https://api.samsara.com/fleet/vehicles/locations/feed",
      "https://api.eu.samsara.com/fleet/vehicles/locations/feed",
      "https://api.ca.samsara.com/fleet/vehicles/locations/feed",
    ]);
  });
});
