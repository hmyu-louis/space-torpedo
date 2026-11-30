import { Euler, Quaternion, Vector3 } from 'three';
import { nearestBoxFace, segmentBoxFraction } from './collision.js';
import { WRECK_ZONE_RADIUS } from './wreck-zone.js';

const BANDS = 7;
const PIECES_PER_BAND = 32;
const SECTOR_ANGLE = Math.PI * 2 / PIECES_PER_BAND;
const BAND_SPACING = 1750;
const BAND_DEPTH = 1900;
const INNER_FIELD_RADIUS = 600;
const OUTER_FIELD_RADIUS = 5250;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const FIELD_SIZES = [80, 136, 214, 300];
const SPLIT_RADIUS = 135;
const MAX_SHIP_PIECES = 12;
const MIN_SEPARATION_SPEED = 6;
const MIN_AMBIENT_DRIFT_SPEED = 8;
export const MAX_AMBIENT_DRIFT_SPEED = 22;
const SAFE_BUMP_SPEED = 50;
const UP = new Vector3(0, 1, 0);
// Each piece can split once. Grand Fleet contains eight ships.
export const MAX_DEBRIS = 2 * (BANDS * PIECES_PER_BAND + 8 * MAX_SHIP_PIECES);

function createPiece(position, size, orientation, variant, velocity = new Vector3(), split = true) {
  const max = size.clone().multiplyScalar(.5);
  const radius = max.length();
  return {
    position, previousPosition: position.clone(), size, velocity, orientation, variant, radius,
    box: { min: max.clone().negate(), max }, inverseOrientation: orientation.clone().invert(),
    hitsLeft: 1 + Math.floor(radius / SPLIT_RADIUS), canSplit: split && radius >= SPLIT_RADIUS,
    bounceStepDuration: 0,
  };
}

export function randomAmbientDrift(velocity, random = Math.random) {
  const azimuth = random() * Math.PI * 2;
  const y = random() * 2 - 1;
  const horizontal = Math.sqrt(1 - y * y);
  return velocity.set(Math.cos(azimuth) * horizontal, y, Math.sin(azimuth) * horizontal)
    .multiplyScalar(MIN_AMBIENT_DRIFT_SPEED + random() * (MAX_AMBIENT_DRIFT_SPEED - MIN_AMBIENT_DRIFT_SPEED));
}

export function createDebrisField(launchOffset, random = Math.random, launchClearance = 420) {
  const debris = [];
  const rotation = random() * Math.PI * 2;
  for (let band = 0; band < BANDS; band++) {
    for (let sector = 0; sector < PIECES_PER_BAND; sector++) {
      const angle = rotation + (sector + band * .37 + (random() - .5) * .5) * SECTOR_ANGLE;
      const radialFraction = random();
      const extent = FIELD_SIZES[(band * 3 + sector) % FIELD_SIZES.length] * (.85 + random() * .27);
      const z = (band - (BANDS - 1) * .5) * BAND_SPACING + (random() - .5) * BAND_DEPTH;
      const variant = (band + sector) % 3;
      const size = new Vector3(1.23, .78 + .18 * variant, 1.58).multiplyScalar(extent);
      const radius = size.length() * .5;
      const radialLimit = Math.min(OUTER_FIELD_RADIUS, Math.sqrt(Math.max(0, (WRECK_ZONE_RADIUS - radius) ** 2 - z * z)));
      const radial = INNER_FIELD_RADIUS + (radialLimit - INNER_FIELD_RADIUS) * radialFraction;
      const position = new Vector3(Math.cos(angle) * radial, Math.sin(angle) * radial, z);
      if (position.distanceToSquared(launchOffset) < (radius + launchClearance) ** 2) continue;
      if (debris.some((piece) => piece.position.distanceToSquared(position) < (piece.radius + radius + 50) ** 2)) continue;
      const orientation = new Quaternion().setFromEuler(new Euler(angle * .38, z * .0024, angle * .91));
      debris.push(createPiece(position, size, orientation, variant));
    }
  }
  for (const { velocity } of debris) randomAmbientDrift(velocity, random);
  return debris;
}

export function addShipDebris(debris, center, hullSize, orientation, velocity, random = Math.random) {
  const count = Math.min(MAX_SHIP_PIECES, Math.round(3 + hullSize.length() / 170));
  for (let index = 0; index < count; index++) {
    const angle = index * GOLDEN_ANGLE;
    const along = (index + .5) / count - .5;
    const offset = new Vector3(Math.cos(angle), Math.sin(angle), along * 1.2)
      .multiply(hullSize).multiplyScalar(.62).applyQuaternion(orientation);
    const position = center.clone().add(offset);
    const fast = index % 3 === 0;
    const size = new Vector3(.30 + .08 * (index % 3), .38 + .09 * (index % 2), .12 + .038 * (index % 4)).multiply(hullSize);
    if (fast) size.multiplyScalar(.6);
    const tilt = new Quaternion().setFromEuler(new Euler(Math.sin(angle) * .55, Math.cos(angle) * .62, angle * .5));
    const ejectionSpeed = fast ? 220 + random() * 160 : 50 + random() * 70;
    const drift = offset.setLength(ejectionSpeed).add(velocity);
    debris.push(createPiece(position, size, tilt.premultiply(orientation), index % 3, drift));
  }
}

export function advanceDebris(debris, dt) {
  for (const piece of debris) {
    piece.previousPosition.copy(piece.position);
    piece.position.addScaledVector(piece.velocity, dt);
    piece.bounceStepDuration = 0;
  }
}

export function bounceDebris(piece, normal, surfaceVelocity, shielded) {
  const normalSpeed = piece.velocity.dot(normal) - surfaceVelocity.dot(normal);
  const impactSpeed = Math.max(0, -normalSpeed);
  const bounceSpeed = Math.max(MIN_SEPARATION_SPEED, impactSpeed * (shielded ? .55 : .22));
  piece.velocity.addScaledVector(normal, Math.max(0, bounceSpeed - normalSpeed));
  return debrisImpactStrength(piece.radius, impactSpeed);
}

export function debrisImpactStrength(radius, impactSpeed) {
  return Math.min(120, 22 * (radius / 140) ** 2 * (impactSpeed / 75) ** 2);
}

const bumpPoint = new Vector3();
const bumpNormal = new Vector3();

export function deflectGentleContact(position, velocity, piece, padding) {
  bumpPoint.copy(position).sub(piece.position).applyQuaternion(piece.inverseOrientation);
  const { axis, side } = nearestBoxFace(bumpPoint, piece.box);
  bumpNormal.set(0, 0, 0)[axis] = side;
  bumpNormal.applyQuaternion(piece.orientation);
  const normalSpeed = velocity.dot(bumpNormal) - piece.velocity.dot(bumpNormal);
  if (normalSpeed < -SAFE_BUMP_SPEED) return false;

  const face = side < 0 ? piece.box.min[axis] : piece.box.max[axis];
  bumpPoint[axis] = face + side * (padding + .1);
  position.copy(bumpPoint.applyQuaternion(piece.orientation)).add(piece.position);
  const bounceSpeed = Math.max(1, -.25 * normalSpeed);
  velocity.addScaledVector(bumpNormal, Math.max(0, bounceSpeed - normalSpeed));
  return true;
}

const localFrom = new Vector3();
const localTo = new Vector3();
const bounceMotion = new Vector3();

// The offsets let a segment follow a drifting piece during a physics step.
export function traceDebris(debris, from, to, padding = 0, fromOffset = 0, toOffset = fromOffset) {
  let closest = null;
  let first = Infinity;
  for (const piece of debris) {
    const bounced = piece.bounceStepDuration > 0 && (fromOffset < 0 || toOffset < 0);
    if (bounced) bounceMotion.subVectors(piece.position, piece.previousPosition).divideScalar(piece.bounceStepDuration);
    localFrom.copy(from).sub(piece.position).addScaledVector(bounced && fromOffset < 0 ? bounceMotion : piece.velocity, -fromOffset);
    localTo.copy(to).sub(piece.position).addScaledVector(bounced && toOffset < 0 ? bounceMotion : piece.velocity, -toOffset);
    const reach = piece.radius + padding * Math.sqrt(3);
    if (Math.min(localFrom.x, localTo.x) > reach || Math.max(localFrom.x, localTo.x) < -reach ||
      Math.min(localFrom.y, localTo.y) > reach || Math.max(localFrom.y, localTo.y) < -reach ||
      Math.min(localFrom.z, localTo.z) > reach || Math.max(localFrom.z, localTo.z) < -reach) continue;
    localFrom.applyQuaternion(piece.inverseOrientation);
    localTo.applyQuaternion(piece.inverseOrientation);
    const fraction = segmentBoxFraction(localFrom, localTo, piece.box, padding);
    if (fraction === null || fraction >= first) continue;
    closest = piece;
    first = fraction;
  }
  return closest ? { piece: closest, fraction: first } : null;
}

export function hitDebris(debris, piece, velocity) {
  if (--piece.hitsLeft > 0) return 'Wreckage damaged';
  const index = debris.indexOf(piece);
  if (!piece.canSplit) {
    debris.splice(index, 1);
    return 'Wreckage destroyed';
  }
  const split = new Vector3().crossVectors(velocity, UP);
  if (split.lengthSq() < 1e-8) split.set(1, 0, 0);
  else split.normalize();
  const size = piece.size.clone().multiplyScalar(.43);
  const offset = piece.radius * .54;
  const fragments = [-1, 1].map((side) => createPiece(
    piece.position.clone().addScaledVector(split, side * offset), size, piece.orientation, piece.variant,
    piece.velocity.clone().addScaledVector(split, side * 6), false));
  debris.splice(index, 1, ...fragments);
  return 'Wreckage split';
}
