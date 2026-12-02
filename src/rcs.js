import { Vector3 } from 'three';

const SIDE_COMPONENT = 0.36;
const AXIAL_COMPONENT = Math.sqrt(1 - 2 * SIDE_COMPONENT ** 2);
const LEVER = 0.38;
const SIDE_PLACEMENT = 0.95;
const REFERENCE_MASS = 84;
const JET_ACCELERATION = 32;
const INERTIA_PER_MASS = 4;
const SIDE_ACCELERATION = 38;
const AXIAL_ACCELERATION = 80;
const PITCH_YAW_RATE = 95 * Math.PI / 180;
const ROLL_RATE = 120 * Math.PI / 180;
const RATE_RESPONSE_TIME = 0.065;

const jetWrenches = [];
for (const x of [-1, 1]) {
  for (const y of [-1, 1]) {
    for (const hand of [-1, 1]) {
      const z = x * y;
      const force = new Vector3(x * SIDE_COMPONENT, y * SIDE_COMPONENT, z * AXIAL_COMPONENT);
      const position = new Vector3(
        x * (-SIDE_PLACEMENT - LEVER * hand),
        y * (-SIDE_PLACEMENT + LEVER * hand),
        -z * SIDE_PLACEMENT * AXIAL_COMPONENT / SIDE_COMPONENT,
      );
      const torque = position.clone().cross(force);
      jetWrenches.push({ position, force, torque });
    }
  }
}

export const RCS_JETS = jetWrenches.map(({ position, force }) => ({
  position: position.toArray(),
  direction: force.toArray(),
}));

// Symmetric jet positions make the six wrench axes orthogonal across the eight controls.
// Sum the squared components to find the authority of each axis in the mixer.
const forceAuthority = new Vector3();
const torqueAuthority = new Vector3();
for (const { force, torque } of jetWrenches) {
  forceAuthority.add(new Vector3(force.x ** 2, force.y ** 2, force.z ** 2));
  torqueAuthority.add(new Vector3(torque.x ** 2, torque.y ** 2, torque.z ** 2));
}
forceAuthority.multiplyScalar(JET_ACCELERATION);
torqueAuthority.multiplyScalar(JET_ACCELERATION / INERTIA_PER_MASS);

const forceDemand = new Vector3();
const rateDemand = new Vector3();
const weights = new Float64Array(RCS_JETS.length);

function axis(value) {
  return Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0;
}

export function rcsFuelRate(levels) {
  // Each level is the fraction of one jet's full output this step.
  let rate = 0;
  for (const level of levels) rate += level;
  return rate;
}

function rateCorrection(error, dt, limit, massResponse, response) {
  if (Math.abs(error) < 1e-10) return 0;
  const responseTime = Math.abs(error) < 0.012 ? dt : Math.max(dt, response / massResponse);
  const accelerationLimit = limit * massResponse;
  return Math.max(-accelerationLimit, Math.min(accelerationLimit, error / responseTime));
}

export function resolveRcs(levels, angularVelocity, input, dt, linearAcceleration, angularAcceleration,
    mass = REFERENCE_MASS, handling, accelerationOverride) {
  // A jet's force and lever arm stay fixed as fuel mass and inertia decrease.
  const massResponse = REFERENCE_MASS * (handling?.rcsThrustScale ?? 1) / mass;
  if (accelerationOverride) {
    forceDemand.copy(accelerationOverride).divideScalar(massResponse);
    // Scale the whole command to preserve its direction when an axis saturates.
    forceDemand.divideScalar(Math.max(1, Math.abs(forceDemand.x) / SIDE_ACCELERATION,
      Math.abs(forceDemand.y) / SIDE_ACCELERATION, Math.abs(forceDemand.z) / AXIAL_ACCELERATION));
  } else {
    forceDemand.set(
      SIDE_ACCELERATION * axis(input.strafe),
      SIDE_ACCELERATION * axis(input.lift),
      input.reverse ? AXIAL_ACCELERATION : 0,
    );
  }
  forceDemand.divide(forceAuthority);
  const pitchYawRate = handling?.pitchYawRate ?? PITCH_YAW_RATE;
  const rollRate = handling?.rollRate ?? ROLL_RATE;
  const response = handling?.rateResponseTime ?? RATE_RESPONSE_TIME;
  rateDemand.set(
    rateCorrection(pitchYawRate * axis(input.pitch) - angularVelocity.x, dt, 9, massResponse, response),
    rateCorrection(-pitchYawRate * axis(input.yaw) - angularVelocity.y, dt, 9, massResponse, response),
    rateCorrection(-rollRate * axis(input.roll) - angularVelocity.z, dt, 8, massResponse, response),
  ).divide(torqueAuthority).divideScalar(massResponse);

  let minimum = 0;
  let maximum = 0;
  for (let index = 0; index < jetWrenches.length; index++) {
    const { force, torque } = jetWrenches[index];
    const weight = forceDemand.dot(force) + rateDemand.dot(torque);
    weights[index] = weight;
    minimum = Math.min(minimum, weight);
    maximum = Math.max(maximum, weight);
  }

  // A uniform offset produces zero wrench. It makes the levels nonnegative; if their
  // range is too wide, scale every jet equally to preserve the requested wrench direction.
  const scale = 1 / Math.max(1, maximum - minimum);
  linearAcceleration.set(0, 0, 0);
  angularAcceleration.set(0, 0, 0);
  for (let index = 0; index < jetWrenches.length; index++) {
    const { force, torque } = jetWrenches[index];
    levels[index] = (weights[index] - minimum) * scale;
    linearAcceleration.addScaledVector(force, levels[index]);
    angularAcceleration.addScaledVector(torque, levels[index]);
  }
  linearAcceleration.multiplyScalar(JET_ACCELERATION * massResponse);
  angularAcceleration.multiplyScalar(JET_ACCELERATION * massResponse / INERTIA_PER_MASS);
}
