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
const MIN_AMBIENT_SPIN = .09;
const MAX_AMBIENT_SPIN = .32;
const MAX_IMPACT_SPIN = 2.2;
const SAFE_BUMP_SPEED = 50;
const UP = new Vector3(0, 1, 0);
// Each piece can split once. Grand Fleet contains eight ships.
export const MAX_DEBRIS = 2 * (BANDS * PIECES_PER_BAND + 8 * MAX_SHIP_PIECES);

function createPiece(position, size, orientation, variant, velocity = new Vector3(), split = true) {
  const max = size.clone().multiplyScalar(.5);
  const radius = max.length();
  return {
    position, previousPosition: position.clone(), size, velocity, variant, radius,
    orientation: orientation.clone(), previousOrientation: orientation.clone(), angularVelocity: new Vector3(),
    box: { min: max.clone().negate(), max }, inverseOrientation: orientation.clone().invert(),
    hitsLeft: 1 + Math.floor(radius / SPLIT_RADIUS), canSplit: split && radius >= SPLIT_RADIUS,
    stepDuration: 0, bounceStepDuration: 0,
  };
}

function randomMotion(velocity, min, max, random) {
  const azimuth = random() * Math.PI * 2;
  const y = random() * 2 - 1;
  const horizontal = Math.sqrt(1 - y * y);
  return velocity.set(Math.cos(azimuth) * horizontal, y, Math.sin(azimuth) * horizontal)
    .multiplyScalar(min + random() * (max - min));
}

export function randomAmbientDrift(velocity, random = Math.random) {
  return randomMotion(velocity, MIN_AMBIENT_DRIFT_SPEED, MAX_AMBIENT_DRIFT_SPEED, random);
}

export function randomAmbientTumble(angularVelocity, random = Math.random) {
  return randomMotion(angularVelocity, MIN_AMBIENT_SPIN, MAX_AMBIENT_SPIN, random);
}

export function createSchoolDebris() {
  return [
    [-250, -88, -360, 42], [365, 240, -415, 55], [-365, 130, -690, 58],
    [310, -135, -760, 68], [-490, -170, -1070, 84], [520, 150, -1180, 68],
  ].map(([x, y, z, size], index) => {
    const piece = createPiece(new Vector3(x, y, z), new Vector3(size, size * .72, size * 1.15),
      new Quaternion().setFromEuler(new Euler(.45 * index, .72 * index, -.34 * index)),
      index % 3, new Vector3(Math.sign(x) * 8, Math.sign(y) * 4, 0));
    piece.angularVelocity.set(.03 * (index + 1), Math.sign(y) * .11, Math.sign(x) * .08);
    return piece;
  });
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
  for (const { velocity, angularVelocity } of debris) {
    randomAmbientDrift(velocity, random);
    randomAmbientTumble(angularVelocity, random);
  }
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
    const piece = createPiece(position, size, tilt.premultiply(orientation), index % 3, drift);
    randomMotion(piece.angularVelocity, fast ? .85 : .48, fast ? 1.4 : .85, random);
    debris.push(piece);
  }
}

const spinAxis = new Vector3();
const spinRotation = new Quaternion();

function spinDelta(angularVelocity, dt) {
  const speed = angularVelocity.length();
  if (speed === 0 || dt === 0) return spinRotation.identity();
  return spinRotation.setFromAxisAngle(spinAxis.copy(angularVelocity).multiplyScalar(1 / speed), speed * dt);
}

export function advanceDebrisOrientation(piece, dt) {
  piece.orientation.premultiply(spinDelta(piece.angularVelocity, dt)).normalize();
  piece.inverseOrientation.copy(piece.orientation).invert();
}

export function advanceDebris(debris, dt) {
  for (const piece of debris) {
    piece.previousPosition.copy(piece.position);
    piece.position.addScaledVector(piece.velocity, dt);
    piece.previousOrientation.copy(piece.orientation);
    advanceDebrisOrientation(piece, dt);
    piece.stepDuration = dt;
    piece.bounceStepDuration = 0;
  }
}

const spinLever = new Vector3();
const spinImpulse = new Vector3();
const spinSlip = new Vector3();

function turnDebris(piece, lever, impulse, transfer) {
  spinLever.copy(lever).clampLength(0, piece.radius).cross(impulse);
  piece.angularVelocity.addScaledVector(spinLever, transfer / (piece.radius ** 2)).clampLength(0, MAX_IMPACT_SPIN);
}

function debrisSurfaceLever(piece, normal, out) {
  const { x, y, z } = piece.box.max;
  out.copy(normal).applyQuaternion(piece.inverseOrientation).multiplyScalar(-1);
  const support = Math.hypot(out.x * x, out.y * y, out.z * z);
  return out.set(out.x * x * x, out.y * y * y, out.z * z * z)
    .divideScalar(support).applyQuaternion(piece.orientation);
}

export function bounceDebris(piece, normal, surfaceVelocity, shielded, repeated = false) {
  const normalSpeed = piece.velocity.dot(normal) - surfaceVelocity.dot(normal);
  const impactSpeed = Math.max(0, -normalSpeed);
  const bounceSpeed = Math.max(MIN_SEPARATION_SPEED, impactSpeed * (shielded ? .55 : .22));
  const push = Math.max(0, bounceSpeed - normalSpeed);
  if (push > 0 && !repeated) {
    debrisSurfaceLever(piece, normal, spinLever);
    spinSlip.crossVectors(piece.angularVelocity, spinLever).add(piece.velocity).sub(surfaceVelocity);
    spinSlip.addScaledVector(normal, -spinSlip.dot(normal)).multiplyScalar(-.25).clampLength(0, push * .4);
    spinImpulse.copy(normal).multiplyScalar(push).add(spinSlip);
    turnDebris(piece, spinLever, spinImpulse, 1.2);
  }
  piece.velocity.addScaledVector(normal, push);
  return debrisImpactStrength(piece.radius, impactSpeed);
}

export function debrisImpactStrength(radius, impactSpeed) {
  return Math.min(120, 22 * (radius / 140) ** 2 * (impactSpeed / 75) ** 2);
}

const bumpPoint = new Vector3();
const bumpNormal = new Vector3();
const bumpSlip = new Vector3();
const bumpLever = new Vector3();
const bumpImpulse = new Vector3();
const bumpInverse = new Quaternion();

export function deflectGentleContact({ position, velocity, orientation, angularVelocity }, piece, padding) {
  bumpPoint.copy(position).sub(piece.position).applyQuaternion(piece.inverseOrientation);
  const { axis, side } = nearestBoxFace(bumpPoint, piece.box);
  bumpNormal.set(0, 0, 0)[axis] = side;
  bumpNormal.applyQuaternion(piece.orientation);
  const normalSpeed = velocity.dot(bumpNormal) - piece.velocity.dot(bumpNormal);
  if (normalSpeed < -SAFE_BUMP_SPEED) return false;

  const face = side < 0 ? piece.box.min[axis] : piece.box.max[axis];
  bumpPoint[axis] = face;
  bumpLever.copy(bumpPoint).clamp(piece.box.min, piece.box.max).applyQuaternion(piece.orientation);
  bumpPoint[axis] = face + side * (padding + .1);
  position.copy(bumpPoint.applyQuaternion(piece.orientation)).add(piece.position);
  const bounceSpeed = Math.max(1, -.25 * normalSpeed);
  const push = Math.max(0, bounceSpeed - normalSpeed);
  if (push > 0) {
    bumpSlip.crossVectors(piece.angularVelocity, bumpLever).negate().add(velocity).sub(piece.velocity);
    bumpSlip.addScaledVector(bumpNormal, -bumpSlip.dot(bumpNormal)).multiplyScalar(-.25).clampLength(0, push * .35);
    bumpImpulse.copy(bumpNormal).multiplyScalar(push).add(bumpSlip);
    velocity.add(bumpImpulse);
    if (angularVelocity) {
      bumpPoint.crossVectors(bumpNormal, bumpSlip).multiplyScalar(-2.5 / padding).clampLength(0, .55);
      angularVelocity.add(bumpPoint.applyQuaternion(bumpInverse.copy(orientation).invert())).clampLength(0, MAX_IMPACT_SPIN);
    }
    const transfer = Math.min(.25, 12 * (padding / piece.radius) ** 2);
    turnDebris(piece, bumpLever, bumpImpulse.negate(), transfer);
  }
  return true;
}

const relativeFrom = new Vector3();
const relativeTo = new Vector3();
const localFrom = new Vector3();
const localTo = new Vector3();
const traceDelta = new Vector3();
const traceOrientation = new Quaternion();
const bounceMotion = new Vector3();

function inverseAt(piece, offset) {
  if (offset === 0) return piece.inverseOrientation;
  if (offset < 0 && piece.stepDuration > 0 && offset >= -piece.stepDuration - 1e-8) {
    return traceOrientation.slerpQuaternions(piece.previousOrientation, piece.orientation,
      Math.max(0, 1 + offset / piece.stepDuration)).invert();
  }
  return traceOrientation.copy(piece.inverseOrientation).multiply(spinDelta(piece.angularVelocity, -offset));
}

function traceRotatingBox(piece, padding, reach, fromOffset, toOffset) {
  const duration = toOffset - fromOffset;
  const spin = Math.abs(duration) * piece.angularVelocity.length();
  if (spin <= .08) {
    localFrom.copy(relativeFrom).applyQuaternion(inverseAt(piece, fromOffset));
    localTo.copy(relativeTo).applyQuaternion(inverseAt(piece, toOffset));
    return segmentBoxFraction(localFrom, localTo, piece.box, padding);
  }

  // Sample only the part of a long prediction that can touch the wreck.
  traceDelta.subVectors(relativeTo, relativeFrom);
  const a = traceDelta.lengthSq();
  const b = relativeFrom.dot(traceDelta);
  const c = relativeFrom.lengthSq() - reach ** 2;
  const discriminant = b * b - a * c;
  if (discriminant < 0 || (a === 0 && c > 0)) return null;
  const root = Math.sqrt(discriminant);
  const enter = a === 0 ? 0 : Math.max(0, (-b - root) / a);
  const exit = a === 0 ? 1 : Math.min(1, (-b + root) / a);
  if (enter > exit) return null;
  const count = Math.min(12, Math.max(1, Math.ceil(spin * (exit - enter) / .08)));
  const interval = (exit - enter) / count;
  localFrom.copy(relativeFrom).addScaledVector(traceDelta, enter).applyQuaternion(inverseAt(piece, fromOffset + duration * enter));
  for (let index = 0; index < count; index++) {
    const end = enter + (index + 1) * interval;
    localTo.copy(relativeFrom).addScaledVector(traceDelta, end).applyQuaternion(inverseAt(piece, fromOffset + duration * end));
    const hit = segmentBoxFraction(localFrom, localTo, piece.box, padding);
    if (hit !== null) return end - (1 - hit) * interval;
    localFrom.copy(localTo);
  }
  return null;
}

// Time offsets move the collider through both its drift and tumble.
export function traceDebris(debris, from, to, padding = 0, fromOffset = 0, toOffset = fromOffset) {
  let closest = null;
  let first = Infinity;
  for (const piece of debris) {
    const bounced = piece.bounceStepDuration > 0 && (fromOffset < 0 || toOffset < 0);
    if (bounced) bounceMotion.subVectors(piece.position, piece.previousPosition).divideScalar(piece.bounceStepDuration);
    relativeFrom.copy(from).sub(piece.position).addScaledVector(bounced && fromOffset < 0 ? bounceMotion : piece.velocity, -fromOffset);
    relativeTo.copy(to).sub(piece.position).addScaledVector(bounced && toOffset < 0 ? bounceMotion : piece.velocity, -toOffset);
    const reach = piece.radius + padding * Math.sqrt(3);
    if (Math.min(relativeFrom.x, relativeTo.x) > reach || Math.max(relativeFrom.x, relativeTo.x) < -reach ||
      Math.min(relativeFrom.y, relativeTo.y) > reach || Math.max(relativeFrom.y, relativeTo.y) < -reach ||
      Math.min(relativeFrom.z, relativeTo.z) > reach || Math.max(relativeFrom.z, relativeTo.z) < -reach) continue;
    const fraction = traceRotatingBox(piece, padding, reach, fromOffset, toOffset);
    if (fraction === null || fraction >= first) continue;
    closest = piece;
    first = fraction;
  }
  return closest ? { piece: closest, fraction: first } : null;
}

export function hitDebris(debris, piece, velocity, point) {
  spinLever.subVectors(point, piece.position);
  spinImpulse.subVectors(velocity, piece.velocity);
  turnDebris(piece, spinLever, spinImpulse, .085);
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
  const fragments = [-1, 1].map((side) => {
    const fragment = createPiece(piece.position.clone().addScaledVector(split, side * offset),
      size, piece.orientation, piece.variant, piece.velocity.clone().addScaledVector(split, side * 6), false);
    fragment.angularVelocity.copy(piece.angularVelocity).addScaledVector(split, side * .48).clampLength(0, MAX_IMPACT_SPIN);
    return fragment;
  });
  debris.splice(index, 1, ...fragments);
  return 'Wreckage split';
}
