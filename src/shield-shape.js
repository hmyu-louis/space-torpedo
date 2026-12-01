import { Quaternion, Vector3 } from 'three';

const inverse = new Quaternion();
const localPoint = new Vector3();
const localSurface = new Vector3();
const start = new Vector3();
const end = new Vector3();
const sweep = new Vector3();

export function shieldReach({ axes, offsetZ }) {
  return Math.max(...axes) + Math.abs(offsetZ);
}

function toLocal(out, point, shield, position, orientation) {
  out.subVectors(point, position).applyQuaternion(inverse.copy(orientation).invert());
  out.z -= shield.offsetZ;
  return out;
}

function normalize(out, shield, padding) {
  const [x, y, z] = shield.axes;
  return out.set(out.x / (x + padding), out.y / (y + padding), out.z / (z + padding));
}

export function shieldContains(point, shield, position, orientation, padding = 0) {
  return normalize(toLocal(localPoint, point, shield, position, orientation), shield, padding).lengthSq() < 1;
}

export function traceMovingShield(from, to, shield, previousPosition, position, previousOrientation, orientation, padding = 0, volume = false) {
  normalize(toLocal(start, from, shield, previousPosition, previousOrientation), shield, padding);
  normalize(toLocal(end, to, shield, position, orientation), shield, padding);
  const c = start.lengthSq() - 1;
  if (c < 0 && !volume && end.lengthSq() <= 1) return null;
  if ((volume && c <= 0) || c === 0) return 0;
  sweep.subVectors(end, start);
  const a = sweep.lengthSq();
  if (a === 0) return null;
  const b = start.dot(sweep);
  const discriminant = b * b - a * c;
  if (discriminant < 0) return null;
  // A craft inside a restored shield can still hit its hull. Only the exit crosses the shell.
  const fraction = (-b + (c < 0 ? 1 : -1) * Math.sqrt(discriminant)) / a;
  return fraction >= 0 && fraction <= 1 ? fraction : null;
}

export function traceShield(from, to, shield, position, orientation, padding = 0, volume = false) {
  return traceMovingShield(from, to, shield, position, position, orientation, orientation, padding, volume);
}

export function shieldDistance(point, shield, position, orientation, surface, normal) {
  toLocal(localPoint, point, shield, position, orientation);
  const [rx, ry, rz] = shield.axes;
  const ax = rx * rx;
  const ay = ry * ry;
  const az = rz * rz;
  const { x, y, z } = localPoint;
  const inside = x * x / ax + y * y / ay + z * z / az < 1;

  // Height is the shortest axis on each shield. Interior points on its midplane
  // can be nearer to a point above or below them than to the rim in that plane.
  const minX = ax * x / (ax - ay);
  const minZ = az * z / (az - ay);
  const rim = minX * minX / ax + minZ * minZ / az;
  if (inside && y === 0 && rim <= 1) {
    localSurface.set(minX, ry * Math.sqrt(1 - rim), minZ);
  } else {
    // Solve for the closest point rather than projecting along a line from the center.
    let low = inside ? -ay : 0;
    let high = inside ? 0 : Math.max(rx, ry, rz) * localPoint.length();
    for (let iteration = 0; iteration < 24; iteration++) {
      const t = (low + high) * .5;
      const sum = (rx * x / (ax + t)) ** 2 + (ry * y / (ay + t)) ** 2 + (rz * z / (az + t)) ** 2;
      if (sum > 1) low = t;
      else high = t;
    }
    localSurface.set(ax * x / (ax + high), ay * y / (ay + high), az * z / (az + high));
  }

  const distance = localPoint.distanceTo(localSurface);
  if (normal) normal.set(localSurface.x / ax, localSurface.y / ay, localSurface.z / az).normalize().applyQuaternion(orientation);
  if (surface) {
    surface.copy(localSurface);
    surface.z += shield.offsetZ;
    surface.applyQuaternion(orientation).add(position);
  }
  return inside ? -distance : distance;
}
