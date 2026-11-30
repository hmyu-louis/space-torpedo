import { Euler, Quaternion, Vector3 } from 'three';
import { addRound, createShield, openShieldForFire } from './combat.js';
import { traceDebris } from './debris.js';
import { smokeObscures } from './smoke.js';
import { interceptTime } from './guidance.js';
import { traceMovingSphere } from './interceptor.js';
import { BATTLESHIP, batteryTargetId, isActiveWarship, moduleOnline } from './ships.js';

const CANNON = { id: 'cannon', label: 'Heavy cannons', range: 6000, speed: 920, cooldown: 3.5,
  hull: 28, module: 1.5, interceptor: 2, shieldDamage: 22 };
const BOW_BEAM = { id: 'bow-beam', hull: 90, module: 6, interceptor: 3, shieldDamage: 135 };
const FLAK = { id: 'flak', hull: 0, module: 0, interceptor: 2.2, speed: 1120, range: BATTLESHIP.flakRange,
  fuseRadius: 32, burstRadius: 55 };
const FORWARD = new Vector3(0, 0, -1);
const UP = new Vector3(0, 1, 0);
const EPSILON = 1e-8;
const sightAngles = new Euler(0, 0, 0, 'YXZ');
const sightRotation = new Quaternion();
const invertDeck = new Quaternion().setFromAxisAngle(FORWARD, Math.PI);

export const BATTLESHIP_PROFILE = {
  id: 'battleship', label: 'Battleship', ship: BATTLESHIP, weapon: CANNON,
  deploymentDistance: 10000,
  dryMass: 60000, fuelMass: 18000, boostReserve: 150, boostThrust: 32 * 78000,
  rcsThrustScale: 420, rcsFuelPerLevel: 2.2, rateResponseTime: .6,
  pitchYawRate: 8 * Math.PI / 180, rollRate: 10 * Math.PI / 180, integrity: 42,
};

export function battleshipSight(position, orientation, look, origin, direction, up) {
  origin.set(0, look.lower ? -160 : 216, -219).applyQuaternion(orientation).add(position);
  sightRotation.setFromEuler(sightAngles.set(look.pitch, look.yaw, 0));
  if (look.lower) sightRotation.premultiply(invertDeck);
  sightRotation.premultiply(orientation);
  direction.copy(FORWARD).applyQuaternion(sightRotation);
  if (up) up.copy(UP).applyQuaternion(sightRotation);
}

export function createPlayerBattleship(state) {
  const { position, previousPosition, orientation, previousOrientation, velocity } = state;
  return {
    ship: BATTLESHIP, shield: createShield(BATTLESHIP.shield), scoutDamage: 0,
    scout: { position, previousPosition, orientation, previousOrientation, velocity,
      boosting: false, rcsForce: new Vector3(), rcsTorque: new Vector3() },
    sight: { yaw: 0, pitch: 0, lower: false, distance: CANNON.range },
    targetDurability: Object.fromEntries(BATTLESHIP.targets.map(({ id, hp }) => [id, hp])),
    moduleSuppression: {},
    defense: { phase: 'idle', mounts: [], aims: BATTLESHIP.cannons.map(() => new Vector3()), trackingMount: -1 },
    bowDefense: { phase: 'idle', timer: 0, beam: null, hits: new Set() },
    scanIn: 0, flakCooldown: 0, pointDefenseCooldown: 0,
  };
}

const targetPoint = new Vector3();
const targetOffset = new Vector3();
const targetVelocity = new Vector3();
const sightOrigin = new Vector3();
const sightDirection = new Vector3();
const muzzle = new Vector3();
const shot = new Vector3();
const aim = new Vector3();
const relativeAim = new Vector3();
const end = new Vector3();
const mountCandidates = [];

function leadShot(state, offset, point, velocity, profile, traceHull) {
  muzzle.fromArray(offset).applyQuaternion(state.orientation).add(state.position);
  shot.subVectors(point, muzzle);
  targetVelocity.subVectors(velocity, state.velocity);
  const time = interceptTime(shot, targetVelocity, profile.speed);
  if (time === null || time > profile.range / profile.speed || time <= EPSILON) return null;
  shot.addScaledVector(targetVelocity, time).setLength(profile.speed);
  aim.copy(muzzle).addScaledVector(shot, time);
  if (traceHull(muzzle, aim, 0, state.position, state.orientation, BATTLESHIP) !== null) return null;
  shot.add(state.velocity);
  end.copy(muzzle).addScaledVector(shot, time);
  if (traceDebris(state.debris, muzzle, end, 0, 0, time)) return null;
  for (const enemy of state.warships) {
    if (!isActiveWarship(enemy)) continue;
    const { scout, ship, shield, bayShutter } = enemy;
    relativeAim.copy(end).addScaledVector(scout.velocity, -time);
    if (traceHull(muzzle, relativeAim, 0, scout.position, scout.orientation, ship, bayShutter?.closed) !== null) return null;
    if (shield?.active && traceMovingSphere(muzzle, relativeAim, scout.position, scout.position, shield.radius) !== null) return null;
  }
  return time;
}

function aimCannons(state, fire, traceHull, traceWeapon) {
  const { capital, weapon } = state;
  const { defense, sight } = capital;
  defense.mounts.length = 0;
  defense.phase = 'idle';
  battleshipSight(state.position, state.orientation, sight, sightOrigin, sightDirection);
  targetPoint.copy(sightOrigin).addScaledVector(sightDirection, CANNON.range);
  const contact = traceWeapon(state, sightOrigin, targetPoint, false, 0);
  const hull = traceHull(sightOrigin, targetPoint, 0, state.position, state.orientation, BATTLESHIP);
  const distanceFraction = contact?.fraction ?? 1;
  sight.distance = Math.max(100, CANNON.range * Math.min(hull ?? 1, distanceFraction));
  if (hull !== null && hull <= distanceFraction) return;
  targetPoint.copy(sightOrigin).addScaledVector(sightDirection, sight.distance);
  mountCandidates.length = 0;
  for (const [index, offset] of BATTLESHIP.cannons.entries()) {
    if ((offset[1] < 0) !== sight.lower || !moduleOnline(capital, batteryTargetId('cannon', index))) continue;
    muzzle.fromArray(offset).applyQuaternion(state.orientation).add(state.position);
    if (traceHull(muzzle, targetPoint, 0, state.position, state.orientation, BATTLESHIP) !== null) continue;
    defense.aims[index].copy(targetPoint);
    mountCandidates.push({ index, distance: muzzle.distanceToSquared(targetPoint) });
  }
  mountCandidates.sort((a, b) => a.distance - b.distance);
  for (const candidate of mountCandidates.slice(0, BATTLESHIP.cannonSalvo)) {
    defense.mounts.push(candidate.index);
    if (!fire) continue;
    muzzle.fromArray(BATTLESHIP.cannons[candidate.index]).applyQuaternion(state.orientation).add(state.position);
    shot.subVectors(targetPoint, muzzle).setLength(CANNON.speed).add(state.velocity);
    const round = addRound(state.rounds, 'gunner', muzzle, shot, CANNON.range / CANNON.speed);
    round.playerProfile = CANNON;
    round.heavy = true;
  }
  if (!defense.mounts.length) return;
  defense.phase = 'tracking';
  if (fire) {
    weapon.shots++;
    weapon.cooldown = CANNON.cooldown;
    openShieldForFire(capital.shield);
  }
}

function advanceBow(state, fire, dt, traceWeapon, applyHit) {
  const { capital } = state;
  const { bowDefense: bow, shield } = capital;
  const profile = BATTLESHIP.bowBeam;
  if (!moduleOnline(capital, profile.targetId)) {
    bow.beam = null;
    bow.phase = 'disabled';
    return;
  }
  bow.timer = Math.max(0, bow.timer - dt);
  if (bow.phase === 'cooldown' && bow.timer <= EPSILON) bow.phase = 'idle';
  if (bow.phase === 'idle' && fire) {
    bow.phase = 'charging';
    bow.timer = profile.trackingTime + profile.lockTime;
    bow.hits.clear();
    bow.beam = { from: new Vector3(), to: new Vector3(), hit: false, warning: true };
  } else if (bow.phase === 'charging' && bow.timer <= EPSILON) {
    bow.phase = 'firing';
    bow.timer = profile.firingTime;
    bow.beam.warning = false;
  } else if (bow.phase === 'firing' && bow.timer <= EPSILON) {
    bow.phase = 'cooldown';
    bow.timer = profile.cooldown;
    bow.beam = null;
  }
  if (!bow.beam) return;
  const { from, to, warning } = bow.beam;
  from.fromArray(profile.muzzle).applyQuaternion(state.orientation).add(state.position);
  to.copy(FORWARD).applyQuaternion(state.orientation).multiplyScalar(profile.range).add(from);
  const contact = traceWeapon(state, from, to, false, profile.radius, 1, 0, profile.radius);
  bow.beam.hit = Boolean(contact);
  if (contact) to.lerp(from, 1 - contact.fraction);
  if (warning) return;
  openShieldForFire(shield, Math.min(bow.timer, 2 * dt));
  if (!contact || contact.piece) return;
  const target = contact.warship ?? contact.interceptor;
  if (bow.hits.has(target)) return;
  bow.hits.add(target);
  applyHit(state, contact, to, 1, null, BOW_BEAM);
}

function defendBattleship(state, dt, traceHull) {
  const { capital, interceptors, rounds, position } = state;
  capital.flakCooldown = Math.max(0, capital.flakCooldown - dt);
  capital.pointDefenseCooldown = Math.max(0, capital.pointDefenseCooldown - dt);
  if (capital.flakCooldown <= EPSILON && interceptors.length) {
    let nearest = null;
    let rangeSquared = FLAK.range ** 2;
    for (const interceptor of interceptors) {
      const distance = interceptor.position.distanceToSquared(position);
      if (distance >= rangeSquared || smokeObscures(state.smoke, position, interceptor.position)) continue;
      rangeSquared = distance;
      nearest = interceptor;
    }
    if (nearest) {
      const velocity = new Vector3().subVectors(nearest.position, nearest.previousPosition).divideScalar(dt);
      for (const [index, offset] of BATTLESHIP.flak.entries()) {
        if (!moduleOnline(capital, batteryTargetId('flak', index))) continue;
        const time = leadShot(state, offset, nearest.position, velocity, FLAK, traceHull);
        if (time === null) continue;
        const round = addRound(rounds, 'gunner', muzzle, shot, time);
        round.flak = true;
        round.playerProfile = FLAK;
        capital.flakCooldown = 1.4;
        openShieldForFire(capital.shield);
        break;
      }
    }
  }
  if (capital.pointDefenseCooldown > EPSILON) return;
  for (const [index, round] of rounds.entries()) {
    if (!round.warship || round.owner === 'intercept' || round.position.distanceToSquared(position) > 1150 ** 2) continue;
    if (targetOffset.subVectors(position, round.position).dot(round.velocity) <= 0) continue;
    end.copy(round.position).addScaledVector(round.velocity, Math.min(.75, round.lifetime));
    if (traceHull(round.position, end, round.burstRadius ?? 0, position, state.orientation, BATTLESHIP) === null) continue;
    for (const [mountIndex, offset] of BATTLESHIP.pointDefense.entries()) {
      if (!moduleOnline(capital, batteryTargetId('point-defense', mountIndex))) continue;
      muzzle.fromArray(offset).applyQuaternion(state.orientation).add(position);
      const distance = muzzle.distanceTo(round.position);
      if (distance > 720 || distance < EPSILON || traceHull(muzzle, round.position, 0, position, state.orientation, BATTLESHIP) !== null ||
        traceDebris(state.debris, muzzle, round.position) || smokeObscures(state.smoke, muzzle, round.position)) continue;
      shot.subVectors(round.position, muzzle).setLength(3600);
      rounds.splice(index, 1);
      addRound(rounds, 'intercept', muzzle, shot, distance / 3600);
      capital.pointDefenseCooldown = .85;
      openShieldForFire(capital.shield, .1);
      return;
    }
  }
  capital.pointDefenseCooldown = .12;
}

export function advancePlayerBattleshipWeapons(state, input, dt, traceHull, traceWeapon, applyHit) {
  if (dt <= 0) return;
  const { capital, weapon } = state;
  weapon.cooldown = Math.max(0, weapon.cooldown - dt);
  weapon.hitFlash = Math.max(0, weapon.hitFlash - dt);
  capital.scanIn -= dt;
  if (input.secondary || capital.scanIn <= 0) {
    aimCannons(state, input.secondary && weapon.cooldown <= EPSILON, traceHull, traceWeapon);
    capital.scanIn = .1;
  }
  advanceBow(state, input.bow, dt, traceWeapon, applyHit);
  if (!state.result) defendBattleship(state, dt, traceHull);
}
