import { Quaternion, Vector3 } from 'three';

const SHIP_RESPONSE = {
  scout: [9, .55],
  frigate: [6.8, .43],
  carrier: [4.8, .34],
  cruiser: [3.8, .27],
  battleship: [2.8, .22],
};

const FORWARD = new Vector3(0, 0, -1);
const turnAxis = new Vector3();
const turn = new Quaternion();
const shipAttitude = new Quaternion();
const thrust = new Vector3();

function makeMotion() {
  return { offset: new Vector3(), drift: new Vector3(), tilt: new Vector3(), rate: new Vector3() };
}

function tiltRotation(tilt) {
  const angle = tilt.length();
  return angle > 0 ? turn.setFromAxisAngle(turnAxis.copy(tilt).multiplyScalar(1 / angle), angle) : turn.identity();
}

export function attachLatch(warship, anchor, orientation, burn, hullRadius) {
  const latch = warship.latch ??= { motion: makeMotion(), predicted: makeMotion() };
  const direction = FORWARD.clone().applyQuaternion(orientation);
  latch.anchor = anchor;
  latch.orientation = orientation;
  latch.direction = direction;
  latch.lever = anchor.clone().cross(direction).divideScalar(hullRadius);
  latch.remaining = burn;
}

export function removeLatchMotion(scout, { motion }) {
  // The ship's steering and evasion update before the Latch's own motion is applied.
  scout.position.sub(motion.offset);
  scout.velocity.sub(motion.drift);
  scout.orientation.multiply(tiltRotation(motion.tilt).invert()).normalize();
}

export function projectLatchMotion(warship, dt) {
  const { scout, latch, ship } = warship;
  const { motion, predicted } = latch;
  scout.previousPosition.add(motion.offset);
  scout.previousVelocity.add(motion.drift);
  scout.previousOrientation.multiply(tiltRotation(motion.tilt)).normalize();

  const [acceleration, torque] = SHIP_RESPONSE[ship.id];
  const burn = Math.min(dt, latch.remaining);
  const correction = scout.driveOnline ? 1 : .25;
  const linearDamping = Math.exp(-.22 * correction * dt);
  const angularDamping = Math.exp(-1.05 * correction * dt);
  shipAttitude.copy(scout.orientation).multiply(tiltRotation(motion.tilt));
  thrust.copy(latch.direction).applyQuaternion(shipAttitude);
  predicted.drift.copy(motion.drift).multiplyScalar(linearDamping)
    .addScaledVector(thrust, acceleration * burn).clampLength(0, 105);
  predicted.offset.copy(motion.offset).addScaledVector(motion.drift, dt * .5).addScaledVector(predicted.drift, dt * .5);
  predicted.rate.copy(motion.rate).multiplyScalar(angularDamping)
    .addScaledVector(motion.tilt, -.55 * correction * dt).addScaledVector(latch.lever, torque * burn);
  predicted.tilt.copy(motion.tilt).addScaledVector(predicted.rate, dt).clampLength(0, .58);

  scout.position.add(predicted.offset);
  scout.velocity.add(predicted.drift);
  scout.orientation.multiply(tiltRotation(predicted.tilt)).normalize();
}

export function commitLatchMotion({ latch }, elapsed, fraction) {
  // Collision sweeps can cut a step short. Commit only the part that actually ran.
  const { motion, predicted } = latch;
  motion.offset.lerp(predicted.offset, fraction);
  motion.drift.lerp(predicted.drift, fraction);
  motion.tilt.lerp(predicted.tilt, fraction);
  motion.rate.lerp(predicted.rate, fraction);
  latch.remaining = Math.max(0, latch.remaining - elapsed);
  if (latch.remaining < 1e-8) latch.remaining = 0;
}
