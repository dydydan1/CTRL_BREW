const EARTH_RADIUS_METERS = 6_371_000;
const rad = (degrees) => (degrees * Math.PI) / 180;

// Straight-line distance over the ground (haversine). Plenty accurate at a 200 m radius.
export function distanceMeters(a, b) {
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(h));
}

// True when the point is inside the shop's geofence. False if the shop location is not set yet.
export function isInsideGeofence(shopLocation, point) {
  return Boolean(shopLocation && point) && distanceMeters(shopLocation, point) <= shopLocation.radiusMeters;
}
