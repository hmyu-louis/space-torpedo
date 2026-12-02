import { Quaternion, Vector3 } from 'three';
import { kestrelInterceptorActions } from './carrier-interceptor-actor.js';
import { createEvasionTracker, incomingThreat } from './interceptor-evasion.js';
import { POLICY_INTERVAL, POLICY_MOVES, POLICY_ROLL, appendWingmateObservation, decodeInterceptorControls,
  interceptorControlBlock, interceptorObservation } from './interceptor-policy-inputs.js';
import { INTERCEPTOR_STATS } from './interceptor-spec.js';

const forward = new Vector3(0, 0, -1);
const target = { direction: new Vector3() };
const wingmate = { velocity: new Vector3() };
const guardOffset = new Vector3();
const relativeVelocity = new Vector3();

function describeTarget(flight) {
  const bow = flight.capital?.bowDefense;
  const weapon = flight.weapon;
  const beamWeapon = weapon?.profile.id === 'beam' || weapon?.profile.id === 'interceptor-beam';
  target.position = flight.position;
  target.velocity = flight.velocity;
  target.direction.copy(forward).applyQuaternion(flight.orientation);
  target.beam = bow?.beam ?? (beamWeapon ? weapon.beam : null);
  target.beamCooldown = bow ? bow.phase === 'charging' || bow.phase === 'cooldown' ? bow.timer : 0
    : beamWeapon ? weapon.cooldown : Infinity;
}

function describeWingmate(interceptor, interceptors, frameVelocity) {
  let nearest;
  let best = Infinity;
  for (const other of interceptors) {
    if (other === interceptor || other.integrity <= 0) continue;
    const sameWing = interceptor.screenShip ? other.screenShip === interceptor.screenShip && other.screenSector === interceptor.screenSector
      : other.guardShip === interceptor.guardShip;
    if (!sameWing) continue;
    const distance = interceptor.previousPosition.distanceToSquared(other.previousPosition);
    if (distance >= best) continue;
    nearest = other;
    best = distance;
  }
  if (!nearest) return null;
  wingmate.position = nearest.previousPosition;
  wingmate.integrity = nearest.integrity;
  if (nearest.combatPilot?.active) wingmate.velocity.copy(nearest.combatPilot.velocity);
  else wingmate.velocity.copy(nearest.previousDirection).multiplyScalar(nearest.driveSpeed).add(frameVelocity);
  return wingmate;
}

function brakeAtGuardEdge(pilot, guard) {
  const distance = guardOffset.subVectors(pilot.position, guard.center).length();
  if (distance < guard.radius - 350) return;
  const outward = relativeVelocity.subVectors(pilot.velocity, guard.velocity).dot(guardOffset) / distance;
  if (outward > 30 && guard.radius - distance < outward * 1.25) {
    pilot.input.boost = false;
    pilot.input.brake = true;
  }
}

export function advanceCarrierCombatPilot(interceptor, flight, frameVelocity, dt, movePilot, guard) {
  const pilot = interceptor.combatPilot ??= {
    owner: interceptor, position: new Vector3(), previousPosition: new Vector3(), velocity: new Vector3(), travel: new Vector3(),
    orientation: new Quaternion(), previousOrientation: new Quaternion(), angularVelocity: new Vector3(),
    weapon: { cooldown: 0, beam: null }, decisions: 0,
  };
  pilot.position.copy(interceptor.previousPosition);
  pilot.integrity = interceptor.integrity;
  pilot.weapon.cooldown = interceptor.beamCooldown;
  pilot.weapon.beam = interceptor.beam;
  if (!pilot.active) {
    pilot.active = true;
    pilot.velocity.copy(interceptor.direction).multiplyScalar(interceptor.driveSpeed).add(frameVelocity);
    pilot.orientation.setFromUnitVectors(forward, interceptor.direction);
    pilot.angularVelocity.set(0, 0, 0);
    pilot.tracker = createEvasionTracker();
    pilot.hitBeam = null;
    pilot.engagementTime = 0;
    pilot.decisionTime = 0;
    if (pilot.collisionAvoidance) pilot.collisionAvoidance.nextScanAt = -Infinity;
  }
  describeTarget(flight);
  if (pilot.engagementTime + 1e-8 >= pilot.decisionTime) {
    const observation = interceptorObservation(pilot, target, pilot.tracker, true, flight.debris,
      flight.mission.boundaryRadius, INTERCEPTOR_STATS.integrity);
    observation.push(Math.max(0, 1 - pilot.engagementTime / 90));
    appendWingmateObservation(observation, pilot, describeWingmate(interceptor, flight.interceptors, frameVelocity), INTERCEPTOR_STATS.integrity);
    const override = interceptor.screenShip ? flight.redInterceptorActor : undefined;
    pilot.actions = (override ?? kestrelInterceptorActions)(observation);
    pilot.decisionTime += POLICY_INTERVAL;
    pilot.decisions++;
  }

  const [movement, roll, fire] = pilot.actions;
  // The larger battleship presents a wider target. The live beam still has to hit its hull or shield.
  const aimRadius = flight.capital ? 100 : INTERCEPTOR_STATS.radius;
  const block = interceptorControlBlock(pilot, POLICY_MOVES[movement], true, target, POLICY_ROLL[roll], Boolean(fire), aimRadius);
  const tick = Math.round(pilot.engagementTime * 60) + 1;
  pilot.tracker.before(tick, incomingThreat(pilot, target, true), block);
  const hit = Boolean(interceptor.beam?.damageDealt && interceptor.beam !== pilot.hitBeam);
  if (hit) pilot.hitBeam = interceptor.beam;
  pilot.input = decodeInterceptorControls(block);
  if (guard) brakeAtGuardEdge(pilot, guard);
  movePilot(flight, pilot, pilot.input, dt);
  pilot.tracker.after(tick, pilot, target, hit);
  pilot.engagementTime += dt;
  return pilot;
}
