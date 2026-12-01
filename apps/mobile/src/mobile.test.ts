// Tests of the pure parts of the phone app. Run with: npm test (Node's own test runner).
import assert from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";
import { cleanCode, handoffRequest } from "./handoff.ts";
import { GEO_SHIM, deliveryScript, parseGeoRequest } from "./geo-bridge.ts";
import { defaultServerUrl, isSameOrigin, normalizeServerUrl } from "./server-url.ts";

test("normalizeServerUrl accepts what a person types and refuses what cannot be an address", () => {
  assert.equal(normalizeServerUrl("192.168.2.250:3000"), "http://192.168.2.250:3000");
  assert.equal(normalizeServerUrl("  http://192.168.2.250:3000/  "), "http://192.168.2.250:3000");
  assert.equal(
    normalizeServerUrl("https://app.example.com/detention?x=1"),
    "https://app.example.com",
  );
  assert.equal(normalizeServerUrl("http://user:pw@host:3000"), "http://host:3000");
  assert.equal(normalizeServerUrl(""), null);
  assert.equal(normalizeServerUrl("   "), null);
  assert.equal(normalizeServerUrl("ftp://host"), null);
  assert.equal(normalizeServerUrl("javascript:alert(1)"), null);
  assert.equal(normalizeServerUrl("http://"), null);
});

test("isSameOrigin compares scheme, host and port only", () => {
  const server = "http://192.168.2.250:3000";
  assert.equal(isSameOrigin("http://192.168.2.250:3000/detention/board", server), true);
  assert.equal(isSameOrigin("http://192.168.2.250:3001/", server), false);
  assert.equal(isSameOrigin("https://accounts.example.com/login", server), false);
  assert.equal(isSameOrigin(undefined, server), false);
  assert.equal(isSameOrigin("not a url", server), false);
});

test("defaultServerUrl reads the value the start script wrote", () => {
  assert.equal(defaultServerUrl("192.168.2.250:3000"), "http://192.168.2.250:3000");
  assert.equal(defaultServerUrl(undefined), null);
  assert.equal(defaultServerUrl(""), null);
});

test("parseGeoRequest reads only the three known requests", () => {
  assert.deepEqual(parseGeoRequest('{"type":"geo:watch","id":3,"high":true}'), {
    type: "geo:watch",
    id: 3,
    high: true,
  });
  assert.deepEqual(parseGeoRequest('{"type":"geo:once","id":1}'), {
    type: "geo:once",
    id: 1,
    high: false,
  });
  assert.deepEqual(parseGeoRequest('{"type":"geo:clear","id":2}'), { type: "geo:clear", id: 2 });
  assert.equal(parseGeoRequest('{"type":"other","id":1}'), null);
  assert.equal(parseGeoRequest('{"type":"geo:watch","id":"1"}'), null);
  assert.equal(parseGeoRequest('{"type":"geo:watch","id":0}'), null);
  assert.equal(parseGeoRequest("not json"), null);
  assert.equal(parseGeoRequest("null"), null);
});

// The shim runs in a page, so it is exercised in a small fake page: it must replace navigator.geolocation,
// post requests to the app, and call the page's callbacks with web-standard position objects.
function fakePage() {
  const posted: unknown[] = [];
  const navigator: Record<string, unknown> = {};
  const window: Record<string, unknown> = {
    ReactNativeWebView: { postMessage: (text: string) => posted.push(JSON.parse(text)) },
  };
  vm.runInNewContext(GEO_SHIM, { window, navigator });
  return { posted, navigator, window };
}

test("the shim replaces navigator.geolocation and asks the app", () => {
  const page = fakePage();
  const geo = page.navigator["geolocation"] as {
    watchPosition(s: unknown, e: unknown, o: unknown): number;
    getCurrentPosition(s: unknown, e: unknown, o: unknown): void;
    clearWatch(id: number): void;
  };
  assert.ok(geo);
  const id = geo.watchPosition(
    () => undefined,
    () => undefined,
    { enableHighAccuracy: true },
  );
  geo.getCurrentPosition(
    () => undefined,
    () => undefined,
    {},
  );
  geo.clearWatch(id);
  geo.clearWatch(id); // clearing twice sends nothing more
  assert.deepEqual(page.posted, [
    { type: "geo:watch", id: 1, high: true },
    { type: "geo:once", id: 2, high: false },
    { type: "geo:clear", id: 1 },
  ]);
});

test("the shim hands positions and errors to the page in the web-standard shape", () => {
  const page = fakePage();
  const geo = page.navigator["geolocation"] as {
    watchPosition(s: (p: unknown) => void, e: (err: unknown) => void, o: unknown): number;
    getCurrentPosition(s: (p: unknown) => void, e: (err: unknown) => void, o: unknown): void;
  };
  const seen: unknown[] = [];
  const failures: { code: number; PERMISSION_DENIED: number }[] = [];
  const watchId = geo.watchPosition(
    (p) => seen.push(p),
    (e) => failures.push(e as never),
    {},
  );
  const deliver = page.window["__loadlaneGeoDeliver"] as (payload: unknown) => void;
  deliver({
    id: watchId,
    kind: "position",
    position: { latitude: 32.78, longitude: -96.8, accuracy: 9, timestamp: 1_900_000_000_000 },
  });
  deliver({ id: watchId, kind: "error", code: 1, message: "denied" });
  assert.deepEqual(JSON.parse(JSON.stringify(seen)), [
    {
      coords: {
        latitude: 32.78,
        longitude: -96.8,
        accuracy: 9,
        altitude: null,
        altitudeAccuracy: null,
        heading: null,
        speed: null,
      },
      timestamp: 1_900_000_000_000,
    },
  ]);
  // the page compares the code with error.PERMISSION_DENIED
  assert.equal(failures[0]?.code, failures[0]?.PERMISSION_DENIED);

  // a one-shot request is forgotten after its answer
  let once = 0;
  geo.getCurrentPosition(
    () => (once += 1),
    () => undefined,
    {},
  );
  deliver({
    id: 2,
    kind: "position",
    position: { latitude: 1, longitude: 1, accuracy: null, timestamp: 1 },
  });
  deliver({
    id: 2,
    kind: "position",
    position: { latitude: 1, longitude: 1, accuracy: null, timestamp: 2 },
  });
  assert.equal(once, 1);
});

test("deliveryScript builds a call that survives odd characters", () => {
  const script = deliveryScript({ id: 4, kind: "error", code: 2, message: 'no "fix" </script>' });
  assert.ok(script.startsWith("window.__loadlaneGeoDeliver"));
  assert.ok(script.endsWith("true;"));
  const calls: unknown[] = [];
  vm.runInNewContext(script, { window: { __loadlaneGeoDeliver: (p: unknown) => calls.push(p) } });
  assert.equal(
    JSON.stringify(calls),
    JSON.stringify([{ id: 4, kind: "error", code: 2, message: 'no "fix" </script>' }]),
  );
});

test("cleanCode reads a typed code and refuses anything else", () => {
  assert.equal(cleanCode("abcde-fghjk"), "ABCDEFGHJK");
  assert.equal(cleanCode("  ABCDE FGHJK "), "ABCDEFGHJK");
  assert.equal(cleanCode("ABCDE-FGHJ0"), null); // 0 is never used
  assert.equal(cleanCode("ABCDE-FGHI1"), null);
  assert.equal(cleanCode("short"), null);
  assert.equal(cleanCode(""), null);
});

test("handoffRequest posts the code in the body, not in the address", () => {
  const request = handoffRequest("http://192.168.2.250:3000", "ABCDEFGHJK");
  assert.equal(request.uri, "http://192.168.2.250:3000/auth/handoff");
  assert.equal(request.method, "POST");
  assert.equal(request.body, "code=ABCDEFGHJK");
  assert.equal(request.headers["Content-Type"], "application/x-www-form-urlencoded");
  assert.ok(!request.uri.includes("ABCDEFGHJK"));
});
