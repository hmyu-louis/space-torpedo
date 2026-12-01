import { Matrix4, Quaternion, Vector3 } from 'three';
import { interceptTime } from './guidance.js';

const unarmed = { cannons: [], pointDefense: [], targets: [], schoolTarget: true };

export const TRAINING_HULK = {
  ...unarmed, id: 'training-hulk', name: 'Training hulk', damageScale: 1,
  hull: [
    { id: 'spine', center: [0, 0, 0], size: [126, 92, 100] },
    { id: 'keel', center: [0, -30, 8], size: [148, 26, 84] },
  ],
};

export const PRACTICE_DRONE_HITS = 2;
export const TRAINING_DRONE = {
  ...unarmed, id: 'training-drone', name: 'Practice drone', damageScale: 1,
  hull: [
    { id: 'spine', center: [0, 0, 0], size: [48, 54, 62] },
    { id: 'prow', center: [0, 15, -35], size: [33, 20, 23] },
  ],
};

export const FLIGHT_SCHOOL = {
  id: 'flight-school', title: 'Flight School', tag: 'Training range', ship: TRAINING_HULK,
  briefing: 'Practice six-axis flight and Cannon fire on an unarmed range, then take on the Scout in Listening Post.',
  boundaryRadius: 1900,
};

const origin = new Vector3();
const up = new Vector3(0, 1, 0);
const nose = new Vector3(0, 0, -1);
const beacon = new Vector3(80, 54, -215);
const courseOrientation = new Quaternion().setFromRotationMatrix(new Matrix4().lookAt(origin, beacon, up));
const courseForward = nose.clone().applyQuaternion(courseOrientation);
const courseRight = new Vector3(1, 0, 0).applyQuaternion(courseOrientation);
const gateBank = 42 * Math.PI / 180;
const bank = new Quaternion().setFromAxisAngle(nose, gateBank);
const gateOrientation = courseOrientation.clone().multiply(bank);
const gateUp = up.clone().applyQuaternion(gateOrientation);
const gateRight = new Vector3(1, 0, 0).applyQuaternion(gateOrientation);
const rangePoint = (x, y, distance) => new Vector3(x, y, -distance).applyQuaternion(courseOrientation);
const gateCheckpoint = rangePoint(0, 0, 106);
const gateOffset = gateRight.clone().multiplyScalar(55).addScaledVector(courseForward, 14);
const gate = gateCheckpoint.clone().add(gateOffset);
const droneCenter = rangePoint(20, 165, 980);
const droneSweep = 170;

export const SCHOOL_TARGETS = [
  { ship: TRAINING_HULK, offset: rangePoint(145, -32, 680).toArray(), speed: 0 },
  { ship: TRAINING_DRONE, offset: droneCenter.clone().addScaledVector(courseRight, -115).toArray(), speed: 0 },
];
export const PRACTICE_DRONE_VELOCITY = courseRight.clone().multiplyScalar(44);

const DRILLS = [
  { title: 'Find the beacon', guide: beacon, guideOrientation: courseOrientation, radius: 15, label: 'Navigation beacon',
    checkpoint: origin, checkpointOrientation: new Quaternion() },
  { title: 'Boost, coast, brake', guide: rangePoint(0, 0, 240), guideOrientation: courseOrientation, radius: 24, label: 'Boost lane',
    checkpoint: origin, checkpointOrientation: courseOrientation, arrival: 'Beacon acquired.' },
  { title: 'Roll and slide through the gate', guide: gate, guideOrientation: gateOrientation, radius: 24, label: 'Banked RCS gate',
    headingGuide: gateCheckpoint.clone().addScaledVector(courseForward, 240), checkpoint: gateCheckpoint, checkpointOrientation: courseOrientation,
    arrival: 'Braking complete.' },
  { title: 'Fire on a wreck', target: TRAINING_HULK, checkpoint: gate, checkpointOrientation: gateOrientation,
    arrival: 'Gate cleared.' },
  { title: 'Lead a moving target', target: TRAINING_DRONE, checkpoint: gate, checkpointOrientation: gateOrientation,
    arrival: 'Wreck hit confirmed.' },
];

export const SCHOOL_DRILL_COUNT = DRILLS.length;
const AIM_TOLERANCE = Math.cos(8 * Math.PI / 180);
const GATE_HEADING_TOLERANCE = Math.cos(28 * Math.PI / 180);
const BANK_TOLERANCE = 15 * Math.PI / 180;
const AIM_HOLD = .3;
const BOOST_SPEED = 80;
const COAST_TIME = .5;
const BRAKE_SPEED = 12;
const direction = new Vector3();
const forward = new Vector3();
const projectedUp = new Vector3();
const headingCorrection = new Quaternion();
const leadOffset = new Vector3();
const leadVelocity = new Vector3();

export function createSchoolDrill(index, startedAt = null, entryPosition = null) {
  const drill = DRILLS[index];
  const state = { ...drill, index, startedAt, maneuver: index === 2 ? 'bank' : 'boost',
    heldFor: 0, headingAligned: true, bankAligned: false, bankError: -gateBank, slideHint: '' };
  if (index === 2 && entryPosition) {
    // Set the gate once at the braking point so a longer boost keeps the course ahead.
    state.guide = entryPosition.clone().add(gateOffset).clampLength(0, FLIGHT_SCHOOL.boundaryRadius - drill.radius);
    state.headingGuide = entryPosition.clone().addScaledVector(courseForward, 240);
  }
  return state;
}

export function advancePracticeTarget(scout, dt) {
  scout.previousPosition.copy(scout.position);
  scout.previousOrientation.copy(scout.orientation);
  scout.previousVelocity.copy(scout.velocity);
  scout.position.addScaledVector(scout.velocity, dt);
  const lateral = direction.subVectors(scout.position, droneCenter).dot(courseRight);
  if (Math.abs(lateral) > droneSweep) {
    scout.position.addScaledVector(courseRight, 2 * (Math.sign(lateral) * droneSweep - lateral));
    scout.velocity.negate();
  }
}

export function practiceDroneLead(out, targetPosition, targetVelocity, playerPosition, playerVelocity, weapon) {
  leadOffset.subVectors(targetPosition, playerPosition);
  leadVelocity.subVectors(targetVelocity, playerVelocity);
  const lateral = direction.subVectors(targetPosition, droneCenter).dot(courseRight);
  const speed = targetVelocity.dot(courseRight);
  const turnTime = speed ? Math.max(0, (Math.sign(speed) * droneSweep - lateral) / speed) : Infinity;
  const lifetime = weapon.range / weapon.speed;
  let time = interceptTime(leadOffset, leadVelocity, weapon.speed);
  if (time === null || time > turnTime) {
    if (!Number.isFinite(turnTime)) return false;
    // After the turn the drone flies back along the same line at the opposite velocity.
    leadOffset.addScaledVector(targetVelocity, 2 * turnTime);
    leadVelocity.copy(targetVelocity).negate().sub(playerVelocity);
    time = interceptTime(leadOffset, leadVelocity, weapon.speed);
    if (time === null || time < turnTime || time > turnTime + 2 * droneSweep / Math.abs(speed)) return false;
  }
  if (time > lifetime) return false;
  out.copy(playerPosition).add(leadOffset).addScaledVector(leadVelocity, time);
  return true;
}

function advanceGate(flight, drill, dt) {
  forward.copy(nose).applyQuaternion(flight.orientation);
  drill.headingAligned = forward.dot(courseForward) >= GATE_HEADING_TOLERANCE;
  headingCorrection.setFromUnitVectors(forward, courseForward);
  projectedUp.copy(up).applyQuaternion(flight.orientation).applyQuaternion(headingCorrection);
  drill.bankError = Math.atan2(projectedUp.dot(gateRight), projectedUp.dot(gateUp));
  drill.bankAligned = drill.headingAligned && Math.abs(drill.bankError) <= BANK_TOLERANCE;
  direction.subVectors(drill.guide, flight.position);
  const aligned = drill.bankAligned && Math.abs(flight.angularVelocity.z) < .38;
  drill.heldFor = aligned ? drill.heldFor + dt : 0;
  if (drill.heldFor >= .2) drill.maneuver = 'slide';
  if (drill.maneuver !== 'slide' || !drill.bankAligned) return false;

  direction.applyQuaternion(headingCorrection.copy(flight.orientation).invert());
  const longitudinal = -direction.z;
  const lateral = direction.x;
  const vertical = direction.y;
  if (Math.abs(longitudinal) > 26) {
    drill.slideHint = longitudinal > 0 ? 'Tap Shift to move forward toward the ring.' : 'Tap R to back toward the ring.';
  } else if (Math.abs(vertical) > 18 && Math.abs(vertical) > Math.abs(lateral) * .55) {
    drill.slideHint = vertical > 0 ? 'Tap ↑ to lift toward the ring.' : 'Tap ↓ to lower toward the ring.';
  } else {
    drill.slideHint = lateral >= 0 ? 'Hold → briefly to slide through the ring.' : 'Tap ← to slide back toward the ring.';
  }
  return direction.lengthSq() <= drill.radius ** 2;
}

export function advanceSchoolDrill(flight, input, dt) {
  const drill = flight.school;
  if (drill.index === 0) {
    forward.copy(nose).applyQuaternion(flight.orientation);
    direction.subVectors(drill.guide, flight.position).normalize();
    drill.heldFor = forward.dot(direction) >= AIM_TOLERANCE ? drill.heldFor + dt : 0;
    return drill.heldFor >= AIM_HOLD;
  }
  if (drill.index === 1) {
    if (drill.maneuver === 'boost' && flight.boosting && flight.speed >= BOOST_SPEED) drill.maneuver = 'coast';
    if (drill.maneuver === 'coast') {
      const coasting = !flight.boosting && !input.brake && !input.reverse && !input.strafe && !input.lift;
      drill.heldFor = coasting && flight.speed >= 40 ? drill.heldFor + dt : 0;
      if (flight.speed < 40) drill.maneuver = 'boost';
      if (drill.heldFor >= COAST_TIME) drill.maneuver = 'brake';
    }
    return drill.maneuver === 'brake' && input.brake && flight.speed < BRAKE_SPEED;
  }
  if (drill.index === 2) return advanceGate(flight, drill, dt);
  return drill.index === 3 && flight.warships.find(({ ship }) => ship === TRAINING_HULK).scoutDamage > 0;
}

export function schoolAdvice(drill, mouseSteering) {
  switch (drill.index) {
    case 0:
      if (drill.heldFor > 0) return 'Beacon lined up. Hold your aim.';
      return mouseSteering ? 'Use the mouse to point at the beacon and hold your aim.'
        : 'Point at the beacon and hold your aim. S pitches up, W pitches down, and A/D yaw.';
    case 1:
      if (drill.maneuver === 'coast') return 'Release Shift and coast for half a second. Watch your speed hold.';
      if (drill.maneuver === 'brake') return `Hold B to slow below ${BRAKE_SPEED} u/s. Braking uses fuel.`;
      return `Hold Shift until you reach ${BOOST_SPEED} u/s.`;
    case 2:
      if (!drill.headingAligned) return 'Point the nose toward the guide ring downrange before rolling.';
      if (!drill.bankAligned) return `Q/E roll. Tap ${drill.bankError < 0 ? 'E' : 'Q'} to align the blue tick with the bright tab.`;
      if (drill.maneuver !== 'slide') return 'Bank aligned. Hold this angle.';
      return drill.slideHint;
    case 3: return 'Brake with B if you’re still drifting. Aim at the training hulk and fire with Space.';
    default: return 'The amber marker leads the drone. Aim there and fire with Space.';
  }
}

export function schoolProgress({ school, speed }) {
  if (school.index === 0) return school.heldFor > 0 ? 'Aim steady' : '';
  if (school.index === 1) {
    if (school.maneuver === 'coast') return `Coast ${Math.min(COAST_TIME, school.heldFor).toFixed(1)} / ${COAST_TIME} s`;
    if (school.maneuver === 'brake') return `${Math.floor(speed)} u/s · Brake below ${BRAKE_SPEED}`;
    return `${Math.floor(speed)} / ${BOOST_SPEED} u/s`;
  }
  if (school.index === 2 && school.headingAligned) {
    return school.bankAligned ? 'Bank aligned' : `Bank ${Math.round(Math.abs(school.bankError) * 180 / Math.PI)}° off`;
  }
  return '';
}
