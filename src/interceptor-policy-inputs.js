import { Quaternion, Vector3 } from 'three';
import { incomingThreat } from './interceptor-evasion.js';
import { INTERCEPTOR_STATS } from './interceptor-spec.js';
import { LASER_PRE_AIM } from './laser.js';

export const POLICY_AXIS_SCALE = 127;
export const POLICY_MOVES = ['track', 'boost', 'brake', 'left', 'right', 'up', 'down', 'reverse',
  'break-left', 'break-right', 'break-up', 'break-down', 'up-left', 'up-right', 'down-left', 'down-right'];
export const POLICY_ROLL = [0, -1, 1];
export const POLICY_INTERVAL = .1;
export const BEAM_STEERING_LEAD_SECONDS = .20;

const inverse = new Quaternion();
const offset = new Vector3();
const scratch = new Vector3();
const aim = new Vector3();
const beamOffset = new Vector3();
const beamMotion = new Vector3();
const breakRight = new Vector3();
const breakUp = new Vector3();
const worldUp = new Vector3(0, 1, 0);
const worldRight = new Vector3(1, 0, 0);
const clamp = (value) => Math.max(-1, Math.min(1, value));
const axes = (vector, scale) => [clamp(vector.x / scale), clamp(vector.y / scale), clamp(vector.z / scale)];
const BEAM_AIM_ALLOWANCE = 12;

export function interceptorObservation(pilot, target, tracker, canSee, debris, boundaryRadius, pilotIntegrity) {
  inverse.copy(pilot.orientation).invert();
  const speed = axes(scratch.copy(pilot.velocity).applyQuaternion(inverse), INTERCEPTOR_STATS.maxSpeed);
  const spin = axes(pilot.angularVelocity, INTERCEPTOR_STATS.turnRate);
  const targetOffset = canSee ? axes(offset.subVectors(target.position, pilot.position).applyQuaternion(inverse), 2500) : [0, 0, 0];
  const motion = canSee ? axes(scratch.subVectors(target.velocity, pilot.velocity).applyQuaternion(inverse), 650) : [0, 0, 0];
  const facing = canSee ? target.direction.dot(scratch.subVectors(pilot.position, target.position).normalize()) : 0;
  const nav = axes(scratch.copy(pilot.position).negate().applyQuaternion(inverse), boundaryRadius);
  let closest = null;
  let gap = 900;
  for (const wreck of debris) {
    const distance = pilot.position.distanceTo(wreck.position) - wreck.radius;
    if (distance >= gap) continue;
    gap = distance;
    closest = wreck;
  }
  const wreck = closest ? axes(scratch.subVectors(closest.position, pilot.position).applyQuaternion(inverse), 900) : [0, 0, 0];
  const values = [...speed, ...spin, pilot.integrity / pilotIntegrity,
    clamp(pilot.weapon.cooldown / INTERCEPTOR_STATS.cooldown), Number(Boolean(pilot.weapon.beam)), Number(canSee),
    ...targetOffset, ...motion, clamp(facing), canSee && target.beam ? (target.beam.warning ? .5 : 1) : 0,
    clamp(1 - pilot.position.length() / boundaryRadius), ...nav, ...wreck, clamp(gap / 900)];
  if (tracker) values.push(Number(incomingThreat(pilot, target, canSee)), tracker.progress,
    Number(tracker.dodges > 0), Number(Boolean(tracker.counter)));
  return values;
}

export function appendWingmateObservation(values, pilot, mate, pilotIntegrity) {
  if (!mate || mate.integrity <= 0) {
    values.push(0, 0, 0, 0, 0, 0, 0, 0);
    return;
  }
  inverse.copy(pilot.orientation).invert();
  const position = axes(offset.subVectors(mate.position, pilot.position).applyQuaternion(inverse), 2500);
  const velocity = axes(scratch.subVectors(mate.velocity, pilot.velocity).applyQuaternion(inverse), 650);
  values.push(1, mate.integrity / pilotIntegrity, ...position, ...velocity);
}

function beamShotHasChance(targetOffset, targetMotion, aimRadius) {
  const { beamMuzzle, beamRange, pulseTime } = INTERCEPTOR_STATS;
  const depth = -targetOffset.z;
  const depthSpeed = -targetMotion.z;
  let start = LASER_PRE_AIM;
  let end = start + pulseTime;
  if (Math.abs(depthSpeed) > 1e-8) {
    const near = (beamMuzzle - depth) / depthSpeed;
    const far = (beamMuzzle + beamRange - depth) / depthSpeed;
    start = Math.max(start, Math.min(near, far));
    end = Math.min(end, Math.max(near, far));
  } else if (depth < beamMuzzle || depth > beamMuzzle + beamRange) return false;
  if (end < start) return false;

  const { x, y } = targetOffset;
  const lateralSpeedSquared = targetMotion.x ** 2 + targetMotion.y ** 2;
  const nearest = lateralSpeedSquared > 1e-8 ? -(x * targetMotion.x + y * targetMotion.y) / lateralSpeedSquared : start;
  const time = Math.min(end, Math.max(start, nearest));
  const missSquared = (x + targetMotion.x * time) ** 2 + (y + targetMotion.y * time) ** 2;
  // Take near passes while the target is approaching the beam's path.
  return missSquared <= aimRadius ** 2 || (time > start && missSquared <= (aimRadius + BEAM_AIM_ALLOWANCE) ** 2);
}

export function interceptorControlBlock(pilot, action, seesTarget, target, roll, fire, aimRadius = INTERCEPTOR_STATS.radius) {
  let pitch = 0;
  let yaw = 0;
  let takeShot = false;
  const evasiveBoost = action.startsWith('break-');
  const direction = evasiveBoost ? action.slice(6) : action;
  let side = Number(direction.includes('right')) - Number(direction.includes('left'));
  let lift = Number(direction.includes('up')) - Number(direction.includes('down'));
  if (side && lift) {
    side *= Math.SQRT1_2;
    lift *= Math.SQRT1_2;
  }
  if (seesTarget && target) {
    inverse.copy(pilot.orientation).invert();
    beamMotion.subVectors(target.velocity, pilot.velocity);
    aim.copy(beamMotion).multiplyScalar(BEAM_STEERING_LEAD_SECONDS).add(target.position).sub(pilot.position);
    if (fire) {
      beamOffset.subVectors(target.position, pilot.position).applyQuaternion(inverse);
      takeShot = beamShotHasChance(beamOffset, beamMotion.applyQuaternion(inverse), aimRadius);
    }
    if (evasiveBoost) {
      // Build cross-range motion while turning away from the aim line.
      aim.normalize();
      breakRight.crossVectors(aim, Math.abs(aim.y) > .95 ? worldRight : worldUp).normalize();
      breakUp.crossVectors(breakRight, aim).normalize();
      aim.addScaledVector(breakRight, side * 2.2).addScaledVector(breakUp, lift * 2.2);
    }
    aim.applyQuaternion(inverse);
    pitch = clamp(Math.atan2(aim.y, Math.hypot(aim.x, aim.z)) / .55);
    yaw = clamp(Math.atan2(aim.x, -aim.z) / .55);
  }
  const flags = Number(action === 'boost' || evasiveBoost) | (Number(action === 'brake') << 1) |
    (Number(takeShot) << 2) | (Number(action === 'reverse') << 3);
  const block = [1, Math.round(pitch * POLICY_AXIS_SCALE), Math.round(yaw * POLICY_AXIS_SCALE), Math.round(side * POLICY_AXIS_SCALE),
    Math.round(lift * POLICY_AXIS_SCALE), flags];
  if (roll !== undefined) block.push(roll * POLICY_AXIS_SCALE);
  return block;
}

export function decodeInterceptorControls([, pitch, yaw, strafe, lift, flags, roll = 0]) {
  return {
    pitch: pitch / POLICY_AXIS_SCALE, yaw: yaw / POLICY_AXIS_SCALE,
    strafe: strafe / POLICY_AXIS_SCALE, lift: lift / POLICY_AXIS_SCALE, roll: roll / POLICY_AXIS_SCALE,
    boost: Boolean(flags & 1), brake: Boolean(flags & 2), fire: Boolean(flags & 4), reverse: Boolean(flags & 8),
  };
}
