// Distances on the earth's surface, for geofences (ADR 0026). No dependencies, no side effects.

const EARTH_RADIUS_M = 6_371_008.8;

export interface LatLng {
  latitude: number;
  longitude: number;
}

const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;

/** Great-circle distance in meters (haversine). Accurate to well under a meter at facility scale. */
export function distanceMeters(a: LatLng, b: LatLng): number {
  const dLat = toRadians(b.latitude - a.latitude);
  const dLng = toRadians(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(a.latitude)) * Math.cos(toRadians(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface Geofence extends LatLng {
  radiusM: number;
}

/**
 * Whether a reported position is inside a geofence. The GPS accuracy is the radius of the circle the
 * device itself says it could be in: "inside" needs the whole circle of doubt inside the fence, and
 * "outside" needs the whole circle outside it. Anything in between is "unclear".
 */
export function geofenceState(
  fence: Geofence,
  position: LatLng,
  accuracyM: number | null | undefined,
): "inside" | "outside" | "unclear" {
  const distance = distanceMeters(fence, position);
  const doubt = Math.max(0, accuracyM ?? 0);
  if (distance + doubt <= fence.radiusM) return "inside";
  if (distance - doubt > fence.radiusM) return "outside";
  return "unclear";
}
