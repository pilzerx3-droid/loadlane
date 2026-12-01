// The location bridge between the Loadlane web pages and the phone (ADR 0030).
//
// Why: iOS lets a page read the location only on a secure address (https). During development the web
// app runs on plain http on the laptop, so the browser's own location call would be refused. This script
// replaces `navigator.geolocation` inside the page with one that asks the app, and the app answers with
// the phone's location (Expo Location). The page itself is unchanged: it still shows its consent screen
// first, and only after the person agreed does it call the location, which is when the phone asks for
// permission. Nothing is read in the background and nothing is sent anywhere by the app.

/** Runs inside every page of the WebView before the page's own scripts. Must end with `true`. */
export const GEO_SHIM = `
(function () {
  if (window.__loadlaneGeoInstalled) return;
  window.__loadlaneGeoInstalled = true;
  var watchers = {};
  var next = 1;
  function post(message) {
    window.ReactNativeWebView.postMessage(JSON.stringify(message));
  }
  function position(p) {
    return {
      coords: {
        latitude: p.latitude, longitude: p.longitude, accuracy: p.accuracy,
        altitude: null, altitudeAccuracy: null, heading: null, speed: null
      },
      timestamp: p.timestamp
    };
  }
  function failure(code, message) {
    return { code: code, message: message, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 };
  }
  window.__loadlaneGeoDeliver = function (payload) {
    var watcher = watchers[payload.id];
    if (!watcher) return;
    if (payload.kind === 'position') {
      watcher.success(position(payload.position));
      if (watcher.once) delete watchers[payload.id];
    } else {
      if (watcher.error) watcher.error(failure(payload.code, payload.message));
      if (watcher.once) delete watchers[payload.id];
    }
  };
  var geolocation = {
    getCurrentPosition: function (success, error, options) {
      var id = next++;
      watchers[id] = { success: success, error: error, once: true };
      post({ type: 'geo:once', id: id, high: !!(options && options.enableHighAccuracy) });
    },
    watchPosition: function (success, error, options) {
      var id = next++;
      watchers[id] = { success: success, error: error, once: false };
      post({ type: 'geo:watch', id: id, high: !!(options && options.enableHighAccuracy) });
      return id;
    },
    clearWatch: function (id) {
      if (watchers[id]) {
        delete watchers[id];
        post({ type: 'geo:clear', id: id });
      }
    }
  };
  try {
    Object.defineProperty(navigator, 'geolocation', { value: geolocation, configurable: true });
  } catch (e) {}
})();
true;
`;

export type GeoRequest =
  | { type: "geo:once"; id: number; high: boolean }
  | { type: "geo:watch"; id: number; high: boolean }
  | { type: "geo:clear"; id: number };

/** Reads a message from a page. Anything that is not one of the three known requests is ignored. */
export function parseGeoRequest(data: string): GeoRequest | null {
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const message = value as Record<string, unknown>;
  const id = message["id"];
  if (typeof id !== "number" || !Number.isInteger(id) || id < 1 || id > 1_000_000) return null;
  switch (message["type"]) {
    case "geo:clear":
      return { type: "geo:clear", id };
    case "geo:once":
    case "geo:watch":
      return { type: message["type"], id, high: message["high"] === true };
    default:
      return null;
  }
}

export interface GeoPosition {
  latitude: number;
  longitude: number;
  accuracy: number | null;
  timestamp: number;
}

export type GeoDelivery =
  | { id: number; kind: "position"; position: GeoPosition }
  | { id: number; kind: "error"; code: 1 | 2 | 3; message: string };

/** The script the app runs in the page to hand a result back. */
export function deliveryScript(delivery: GeoDelivery): string {
  return `window.__loadlaneGeoDeliver && window.__loadlaneGeoDeliver(${JSON.stringify(delivery)});true;`;
}
