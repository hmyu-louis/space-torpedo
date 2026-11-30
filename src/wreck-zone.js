export const WRECK_ZONE_RADIUS = 7000;

// Warships cruise toward negative Z and dodge around their assigned lane.
export function distanceToEscape({ x, y, z }) {
  const exitZ = Math.sqrt(Math.max(0, WRECK_ZONE_RADIUS ** 2 - x * x - y * y));
  return Math.max(0, z + exitZ);
}
