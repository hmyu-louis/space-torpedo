import { Euler, Quaternion, Vector3 } from 'three';
import { traceDebris } from './debris.js';
import { smokeObscures } from './smoke.js';
import { MAX_TORPEDO_DEPLOYMENT_RANGE, SILENT_DETECTION_RANGE } from './wreck-zone.js';

const STANDARD_SENSORS = { acquire: 5000, release: 6000, projectileRange: 2200, projectileCorridor: 180 };

const THREAT_HORIZON = 2.8;
const PROW_THREAT_HORIZON = 3.35;
const THREAT_RADIUS = 142;
const MIN_CLOSING_SPEED = 28;
const EVADE_DISTANCE = 62;
const MAX_DRIFT = 160;
const RAMP_TIME = 0.52;
const DRIFT_TIME = 0.75;
const BRAKE_START = RAMP_TIME + DRIFT_TIME;
const HOLD_START = BRAKE_START + RAMP_TIME;
const COOLDOWN = 6.5;
const TURN_IN_TIME = 0.64;
const TURN_OUT_START = 1.10;
const TURN_OUT_END = 2.05;
const BOOST_START = 0.64;
const BOOST_END = 1.12;
const BOOST_ACCELERATION = 42;
const FORWARD_BRAKE_START = 1.52;
const FORWARD_BRAKE = 31;
const FORWARD = new Vector3(0, 0, -1);
const LANE_RESPONSE = .075;
const MAX_LATERAL_FRACTION = .45;
const LANE_ACCELERATION = 18;

const relativePosition = new Vector3();
const relativeVelocity = new Vector3();
const closest = new Vector3();
const sideStep = new Vector3();
const turnAngles = new Euler(0, 0, 0, 'YXZ');
const turnRotation = new Quaternion();
const inverseOrientation = new Quaternion();
const orientationDelta = new Quaternion();
const angularVelocity = new Vector3();
const mainAcceleration = new Vector3();
const bowHeading = new Vector3();
const bowTarget = new Vector3();
const bowOrientation = new Quaternion();
const laneCorrection = new Vector3();

function setEvadeOffset(scout, direction) {
  scout.evadeOffset.copy(direction).setLength(scout.agile ? 106 : EVADE_DISTANCE)
    .add(scout.evadeOrigin).sub(scout.patrolCenter).clampLength(0, scout.agile ? 255 : MAX_DRIFT)
    .add(scout.patrolCenter).sub(scout.evadeOrigin);
}

export function createScout(forwardSpeed, ship) {
  return {
    position: new Vector3(),
    previousPosition: new Vector3(),
    velocity: new Vector3(0, 0, -forwardSpeed),
    previousVelocity: new Vector3(0, 0, -forwardSpeed),
    orientation: new Quaternion(),
    previousOrientation: new Quaternion(),
    angularVelocity: new Vector3(),
    agile: Boolean(ship.agile),
    maneuverability: ship.maneuverability ?? 1,
    sensors: { ...STANDARD_SENSORS, ...ship.sensors },
    sensorsOnline: true,
    driveOnline: true,
    boosting: false,
    rcsForce: new Vector3(),
    rcsTorque: new Vector3(),
    phase: 'cruise',
    detectedPlayer: false,
    detectedIncomingFire: false,
    coveredByDebris: false,
    obscuredBySmoke: false,
    evadeOrigin: new Vector3(),
    patrolCenter: new Vector3(),
    crossingExit: new Vector3(),
    evadeOffset: new Vector3(),
    evadeEntryVelocity: new Vector3(),
    evadeAttitude: new Vector3(),
    baseOrientation: new Quaternion(),
    cruiseVelocityZ: -forwardSpeed,
    evadeTime: 0,
    recognizesGunner: false,
    dodges: 0,
  };
}

function planEvasion(scout, position, velocity, incomingRound, threatRadius, externalMotion) {
  if (incomingRound) {
    evadeFlyby(scout, incomingRound.position, incomingRound.velocity, false, scout.sensors.projectileCorridor, externalMotion);
    return;
  }
  if (!scout.detectedPlayer) return;
  relativePosition.subVectors(position, scout.position);
  if (externalMotion) relativePosition.sub(externalMotion.offset);
  const distanceSq = relativePosition.lengthSq();
  if (scout.recognizesGunner) {
    const side = scout.dodges % 2 ? -1 : 1;
    closest.set(side * 0.8, scout.dodges % 3 === 1 ? -.7 : .55, 0);
    scout.evadeOrigin.set(scout.position.x, scout.position.y, 0);
    scout.evadeOffset.copy(closest).setLength(126).add(scout.evadeOrigin)
      .sub(scout.patrolCenter).clampLength(0, 300).add(scout.patrolCenter).sub(scout.evadeOrigin);
    const direction = closest.copy(scout.evadeOffset).normalize();
    const bank = scout.agile ? 1.16 : 1;
    scout.evadeAttitude.set(direction.y * .39 * bank, -direction.x * .49 * bank, -direction.x * .83 * bank);
    startEvasion(scout);
    return;
  }
  const dogfight = scout.agile && velocity.lengthSq() > 80 ** 2 && distanceSq < 1050 ** 2;
  evadeFlyby(scout, position, velocity, dogfight, threatRadius, externalMotion);
}

function evadeFlyby(scout, position, velocity, dogfight, threatRadius, externalMotion) {
  relativePosition.subVectors(position, scout.position);
  relativeVelocity.subVectors(velocity, scout.velocity);
  if (externalMotion) {
    relativePosition.sub(externalMotion.offset);
    relativeVelocity.sub(externalMotion.drift);
  }
  const speedSquared = relativeVelocity.lengthSq();
  if (speedSquared < MIN_CLOSING_SPEED ** 2) return;

  const timeToClosest = -relativePosition.dot(relativeVelocity) / speedSquared;
  const horizon = relativePosition.z < -140 ? PROW_THREAT_HORIZON : THREAT_HORIZON;
  if (!dogfight && (timeToClosest < 0.12 || timeToClosest > horizon)) return;
  closest.copy(relativePosition).addScaledVector(relativeVelocity, dogfight ? Math.min(horizon, Math.max(.5, timeToClosest)) : timeToClosest);
  if (!dogfight && closest.lengthSq() > threatRadius ** 2) return;

  scout.evadeOrigin.set(scout.position.x, scout.position.y, 0);
  closest.setZ(0).negate();
  if (closest.lengthSq() < 16) closest.set(relativePosition.x > 0 ? -1 : 1, 0, 0);
  const transverseSpeedSquared = relativeVelocity.x ** 2 + relativeVelocity.y ** 2;
  if (transverseSpeedSquared > 0.45 * speedSquared) {
    // A side approach can pass through the middle. Step across its path along the flank.
    sideStep.set(-relativeVelocity.y, relativeVelocity.x, 0);
    if (sideStep.dot(closest) < 0) sideStep.negate();
    closest.copy(sideStep);
  }
  setEvadeOffset(scout, closest);
  if (scout.evadeOffset.lengthSq() < 26 ** 2) {
    // At the drift limit, slide along its edge to keep the next dodge effective.
    const sideways = relativeVelocity.set(scout.patrolCenter.y - scout.evadeOrigin.y, scout.evadeOrigin.x - scout.patrolCenter.x, 0);
    if (sideways.dot(closest) < 0) sideways.negate();
    setEvadeOffset(scout, sideways);
  }

  const direction = closest.copy(scout.evadeOffset).normalize();
  const bankDirection = Math.abs(direction.x) > 0.12 ? direction.x : direction.y * 0.4;
  const turn = scout.agile ? 2.1 : 1;
  scout.evadeAttitude.set(direction.y * .20 * turn, -direction.x * .24 * turn, -bankDirection * .34 * turn);
  startEvasion(scout);
}

export function scanIncomingRounds(scout, rounds, debris, smoke) {
  if (!scout.sensorsOnline) {
    scout.detectedIncomingFire = false;
    return null;
  }
  const rangeSq = scout.sensors.projectileRange ** 2;
  const corridorSq = scout.sensors.projectileCorridor ** 2;
  let incoming = null;
  let soonest = Infinity;
  for (const round of rounds) {
    if (round.owner !== 'gunner') continue;
    relativePosition.subVectors(round.position, scout.position);
    if (relativePosition.lengthSq() > rangeSq) continue;
    relativeVelocity.subVectors(round.velocity, scout.velocity);
    const closing = -relativePosition.dot(relativeVelocity);
    if (closing <= 0) continue;
    const approachTime = Math.min(round.lifetime, closing / relativeVelocity.lengthSq());
    if (approachTime >= soonest) continue;
    closest.copy(relativePosition).addScaledVector(relativeVelocity, approachTime);
    if (closest.lengthSq() > corridorSq) continue;
    if (smokeObscures(smoke, scout.position, round.position) || traceDebris(debris, scout.position, round.position)) continue;
    incoming = round;
    soonest = approachTime;
  }
  scout.detectedIncomingFire = Boolean(incoming);
  return incoming;
}

export function updateShipTracking(scout, playerPosition, debris, smoke, torpedoSignature = null) {
  const normalRange = scout.detectedPlayer || scout.detectedIncomingFire ? scout.sensors.release : scout.sensors.acquire;
  const range = torpedoSignature === 'silent' ? SILENT_DETECTION_RANGE
    : torpedoSignature === 'exposed' ? Math.max(MAX_TORPEDO_DEPLOYMENT_RANGE, normalRange) : normalRange;
  scout.coveredByDebris = Boolean(traceDebris(debris, scout.position, playerPosition));
  scout.obscuredBySmoke = smokeObscures(smoke, scout.position, playerPosition);
  scout.detectedPlayer = scout.sensorsOnline && !scout.coveredByDebris && !scout.obscuredBySmoke &&
    scout.position.distanceToSquared(playerPosition) <= range ** 2;
}

function startEvasion(scout) {
  scout.evadeOffset.multiplyScalar(scout.maneuverability);
  scout.evadeAttitude.multiplyScalar(scout.maneuverability);
  scout.dodges++;
  scout.baseOrientation.copy(scout.orientation);
  scout.evadeEntryVelocity.copy(scout.velocity).setZ(0);
  scout.cruiseVelocityZ = scout.velocity.z;
  scout.evadeTime = 0;
  scout.phase = 'evade';
}

function advanceLateralEvasion(scout, time, rate) {
  let distance = BRAKE_START;
  let speed = 0;

  // Accelerate, drift, then counter the lateral thrust. The forward speed is unchanged.
  if (time < RAMP_TIME) {
    distance = time ** 2 / (2 * RAMP_TIME);
    speed = time / RAMP_TIME;
  } else if (time < BRAKE_START) {
    distance = time - RAMP_TIME * 0.5;
    speed = 1;
  } else {
    scout.phase = 'recover';
    const remaining = Math.max(0, HOLD_START - time);
    distance -= remaining ** 2 / (2 * RAMP_TIME);
    speed = remaining / RAMP_TIME;
  }

  const settlingTime = Math.min(time, HOLD_START);
  const drift = settlingTime * (1 - .5 * settlingTime / HOLD_START) / rate;
  const carry = 1 - settlingTime / HOLD_START;
  scout.position.x = scout.evadeOrigin.x + scout.evadeOffset.x * distance / BRAKE_START + scout.evadeEntryVelocity.x * drift;
  scout.position.y = scout.evadeOrigin.y + scout.evadeOffset.y * distance / BRAKE_START + scout.evadeEntryVelocity.y * drift;
  scout.velocity.x = scout.evadeOffset.x * speed * rate / BRAKE_START + scout.evadeEntryVelocity.x * carry;
  scout.velocity.y = scout.evadeOffset.y * speed * rate / BRAKE_START + scout.evadeEntryVelocity.y * carry;
}

function smoothStep(fraction) {
  const t = Math.max(0, Math.min(1, fraction));
  return t * t * (3 - 2 * t);
}

function turnScout(scout, time, dt) {
  const amount = smoothStep(time / TURN_IN_TIME) * (1 - smoothStep((time - TURN_OUT_START) / (TURN_OUT_END - TURN_OUT_START)));
  const { x, y, z } = scout.evadeAttitude;
  turnAngles.set(x * amount, y * amount, z * amount);
  scout.orientation.copy(scout.baseOrientation).multiply(turnRotation.setFromEuler(turnAngles));
  updateAngularMotion(scout, dt);
}

function updateAngularMotion(scout, dt) {
  // Read the actual angular acceleration from consecutive poses to drive the counterjets.
  orientationDelta.copy(scout.previousOrientation).invert().multiply(scout.orientation);
  angularVelocity.set(orientationDelta.x, orientationDelta.y, orientationDelta.z);
  const halfSine = angularVelocity.length();
  if (halfSine > 1e-10) {
    angularVelocity.multiplyScalar(2 * Math.atan2(halfSine, orientationDelta.w) / (halfSine * dt));
    angularVelocity.applyQuaternion(scout.previousOrientation);
  } else {
    angularVelocity.set(0, 0, 0);
  }
  inverseOrientation.copy(scout.orientation).invert();
  scout.rcsTorque.subVectors(angularVelocity, scout.angularVelocity)
    .applyQuaternion(inverseOrientation).multiplyScalar(1 / (6 * dt)).clampScalar(-1, 1);
  scout.angularVelocity.copy(angularVelocity);
}

function advanceEvasion(scout, dt) {
  const rate = scout.agile ? 1.26 : 1;
  const previousTime = scout.evadeTime;
  const time = previousTime + dt * rate;
  scout.evadeTime = time;
  advanceLateralEvasion(scout, time, rate);
  turnScout(scout, time, dt);

  const burn = scout.driveOnline ? Math.max(0, Math.min(time, BOOST_END) - Math.max(previousTime, BOOST_START)) / rate : 0;
  scout.boosting = burn > 0;
  mainAcceleration.copy(FORWARD).applyQuaternion(scout.orientation)
    .multiplyScalar(BOOST_ACCELERATION * scout.maneuverability * rate * burn / dt);
  scout.velocity.z += mainAcceleration.z * dt;
  const brakingTime = Math.max(0, time - Math.max(previousTime, FORWARD_BRAKE_START));
  const speedExcess = scout.cruiseVelocityZ - scout.velocity.z;
  scout.velocity.z += Math.sign(speedExcess) * Math.min(Math.abs(speedExcess), FORWARD_BRAKE * brakingTime);

  // The main pulse changes forward momentum. Directional jets execute the lateral
  // maneuver and counter the gain in recovery, in the same axes the renderer uses.
  scout.rcsForce.subVectors(scout.velocity, scout.previousVelocity).divideScalar(dt).sub(mainAcceleration)
    .applyQuaternion(inverseOrientation).multiplyScalar(1 / 108).clampScalar(-1, 1);
  const cooldown = scout.recognizesGunner ? .62 : scout.agile ? 1.3 : COOLDOWN;
  if (time >= HOLD_START + cooldown) scout.phase = 'cruise';
}

function advanceCrossing(scout, playerPosition, dt, bowTurnRate, externalMotion) {
  // Keep making forward progress and use the transverse jets to return to the exit lane.
  const { crossingExit, position, velocity } = scout;
  const externalOffset = externalMotion?.offset;
  laneCorrection.set(crossingExit.x - position.x - (externalOffset?.x ?? 0),
    crossingExit.y - position.y - (externalOffset?.y ?? 0), 0)
    .multiplyScalar(LANE_RESPONSE).clampLength(0, Math.abs(scout.cruiseVelocityZ) * MAX_LATERAL_FRACTION);
  laneCorrection.x -= velocity.x;
  laneCorrection.y -= velocity.y;
  laneCorrection.clampLength(0, LANE_ACCELERATION * scout.maneuverability * dt);
  velocity.add(laneCorrection);
  position.x += (scout.previousVelocity.x + velocity.x) * dt * .5;
  position.y += (scout.previousVelocity.y + velocity.y) * dt * .5;

  const turnRate = bowTurnRate ?? .5 * scout.maneuverability;
  if (turnRate > 0) {
    if (bowTurnRate === null) bowTarget.copy(velocity).normalize();
    else {
      bowTarget.subVectors(playerPosition, position);
      if (externalOffset) bowTarget.sub(externalOffset);
      bowTarget.normalize();
    }
    bowHeading.copy(FORWARD).applyQuaternion(scout.orientation);
    bowOrientation.setFromUnitVectors(bowHeading, bowTarget).multiply(scout.orientation);
    scout.orientation.rotateTowards(bowOrientation, turnRate * dt);
  }
  updateAngularMotion(scout, dt);
  scout.rcsForce.copy(laneCorrection).applyQuaternion(inverseOrientation)
    .multiplyScalar(1 / (70 * dt)).clampScalar(-1, 1);
}

export function advanceScout(scout, playerPosition, playerVelocity, dt, incomingRound, bowTurnRate = null, threatRadius = THREAT_RADIUS,
    externalMotion) {
  if (dt <= 0) return;
  scout.previousPosition.copy(scout.position);
  scout.previousVelocity.copy(scout.velocity);
  scout.previousOrientation.copy(scout.orientation);
  scout.boosting = false;
  scout.rcsForce.set(0, 0, 0);
  scout.rcsTorque.set(0, 0, 0);
  if (bowTurnRate === null && scout.phase === 'cruise') {
    planEvasion(scout, playerPosition, playerVelocity, incomingRound, threatRadius, externalMotion);
  }
  if (scout.phase === 'cruise') advanceCrossing(scout, playerPosition, dt, bowTurnRate, externalMotion);
  else advanceEvasion(scout, dt);
  scout.position.z += (scout.previousVelocity.z + scout.velocity.z) * dt * 0.5;
}
