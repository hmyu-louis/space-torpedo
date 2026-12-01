import { Vector3 } from 'three';
import { shieldDistance, shieldReach } from './shield-shape.js';

export const SMOKE_RADIUS = 900;
export const SMOKE_DURATION = 30;
const FADE_TIME = 5;
const MAX_SHIELD_DRAIN = 5;
const sight = new Vector3();
const offset = new Vector3();

export function createSmokeCloud(position, velocity, scale) {
  return { position: position.clone(), previousPosition: position.clone(),
    velocity: velocity.clone().multiplyScalar(.15).clampLength(0, 55),
    radius: SMOKE_RADIUS * scale, remaining: SMOKE_DURATION };
}

export function smokeFade(cloud) {
  return Math.min(1, cloud.remaining / FADE_TIME);
}

export function advanceSmoke(clouds, dt) {
  for (let index = clouds.length - 1; index >= 0; index--) {
    const cloud = clouds[index];
    cloud.remaining -= dt;
    if (cloud.remaining <= 1e-8) {
      clouds.splice(index, 1);
      continue;
    }
    cloud.previousPosition.copy(cloud.position);
    cloud.position.addScaledVector(cloud.velocity, dt);
  }
}

export function smokeObscures(clouds, from, to) {
  if (!clouds?.length) return false;
  sight.subVectors(to, from);
  const length = sight.length();
  if (length <= 1e-8) return false;
  sight.divideScalar(length);
  for (const cloud of clouds) {
    const radius = cloud.radius * .9;
    offset.subVectors(cloud.position, from);
    const along = offset.dot(sight);
    if (along < -radius || along > length + radius) continue;
    const chordSquared = radius * radius - offset.lengthSq() + along * along;
    if (chordSquared <= 0) continue;
    const halfChord = Math.sqrt(chordSquared);
    const depth = Math.min(length, along + halfChord) - Math.max(0, along - halfChord);
    if (depth * smokeFade(cloud) >= cloud.radius * .28) return true;
  }
  return false;
}

export function smokeDensityAt(clouds, position) {
  let density = 0;
  for (const cloud of clouds) {
    const gap = position.distanceTo(cloud.position) / cloud.radius;
    density = Math.max(density, Math.min(1, 1.6 * (1 - gap)) * smokeFade(cloud));
  }
  return density;
}

export function smokeShieldDrain(clouds, position, orientation, shield) {
  let drain = 0;
  for (const cloud of clouds) {
    if (position.distanceToSquared(cloud.position) > (shieldReach(shield) + cloud.radius) ** 2) continue;
    const gap = Math.abs(shieldDistance(cloud.position, shield, position, orientation));
    const density = Math.max(0, 1 - gap / cloud.radius);
    drain = Math.max(drain, MAX_SHIELD_DRAIN * density * smokeFade(cloud));
  }
  return drain;
}
