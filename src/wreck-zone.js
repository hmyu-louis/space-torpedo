export const WRECK_ZONE_RADIUS = 7000;
export const SILENT_DETECTION_RANGE = 3000;
export const MAX_TORPEDO_DEPLOYMENT_RANGE = 7000;
const CROSSING_EXIT_Z = -WRECK_ZONE_RADIUS * Math.cos(35 * Math.PI / 180);

export function isCrossingExit(position) {
  return position.z <= CROSSING_EXIT_Z;
}

export function crossingExitZ(x, y) {
  return -Math.sqrt(Math.max(0, WRECK_ZONE_RADIUS ** 2 - x * x - y * y));
}
