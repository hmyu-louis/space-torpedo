import { Quaternion, Ray, Vector3 } from 'three';
import { debrisImpactStrength, traceDebris } from './debris.js';
import { interceptTime } from './guidance.js';
import { INTERCEPTOR_STATS, traceMovingSphere } from './interceptor.js';
import { LASER_PRE_AIM } from './laser.js';
import { MINE_DEFENSE_RANGE, MINE_SCAN_INTERVAL } from './mines.js';
import { batteryTargetId, isActiveWarship, moduleOnline } from './ships.js';
import { shieldContains, shieldReach, traceMovingShield, traceShield } from './shield-shape.js';
import { smokeObscures } from './smoke.js';

const CANNON_RANGE = 6000;
const SHIP_FLAK_RANGE = 2800;
const SHIELD_OVERLOAD_DURATION = 30;
const SHIELD_EPSILON = 1e-8;
const FIRE_CHECK_INTERVAL = .25;
const EMI_FIRE_MARGIN = .55;
const LASER_DEFENSE_RANGE = 1600;
const LASER_DEFENSE_LOOKAHEAD = 1.8;
const LASER_DEFENSE_SCAN_INTERVAL = .1;
const LASER_DEFENSE_PULSE = .18;
const LASER_INTERCEPT_COOLDOWN = 1.2;
const WRECK_SCAN_INTERVAL = .15;
const WRECK_SHIELD_MARGIN = .75;
const WRECK_FORWARD_DOT = Math.cos(Math.PI / 6);
const UNSHIELDED_WRECK_RANGE = 300;
export const SCATTER_PATTERN = [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]];
const rapidCannonBattery = {
  id: 'cannon', owner: 'rapid-cannon', range: CANNON_RANGE, speed: 630, warning: .9, interval: .2, cooldown: 2.6, shots: 6, lifetime: CANNON_RANGE / 630,
};
const heavyBattery = {
  ...rapidCannonBattery, owner: 'heavy-cannon', speed: 920, warning: 1.18, interval: .26, cooldown: 3.5,
  shots: 3, lifetime: CANNON_RANGE / 920, hitPadding: 11,
};
const cannonBracket = { lockLead: .3, nearRadius: 45, farRadius: 180 };
const deckCannonBatteries = {
  cruiser: { ...rapidCannonBattery, bracket: cannonBracket },
  battleship: { ...heavyBattery, bracket: cannonBracket },
};
const bracketAngles = [0, Math.PI, Math.PI / 2, -Math.PI / 2, Math.PI / 4, -3 * Math.PI / 4, 3 * Math.PI / 4];
const flakBattery = {
  id: 'flak', owner: 'ship-flak', range: SHIP_FLAK_RANGE, speed: 1120, warning: 1.1,
  interval: .28, cooldown: 2.8, shots: 2, lifetime: SHIP_FLAK_RANGE / 1120, trackBurst: true, burstRadius: 32,
};
const scatterBattery = {
  id: 'scatter', owner: 'scatter', range: CANNON_RANGE, speed: 800, warning: 1.05, cooldown: 3, shots: 1,
  lifetime: CANNON_RANGE / 800, spread: .047,
};
const laserBattery = {
  id: 'beam', range: 3000, warning: LASER_PRE_AIM, duration: .65, cooldown: 3.8,
};
export const RAPID_POINT_DEFENSE = {
  id: 'point-defense', owner: 'point-defense', range: 480, speed: 2200, warning: .6, interval: .09,
  cooldown: 1.45, shots: 8, lifetime: .85, trackBurst: true, hitPadding: 3,
};

export function playerRoundDamage(flight, owner) {
  const torpedo = flight.craftType === 'torpedo' || flight.craftType === 'gunner';
  return torpedo && (owner === 'rapid-cannon' || owner === 'point-defense') ? .5 : 1;
}

const mount = new Vector3();
const sight = new Vector3();
const shot = new Vector3();
const shotOrientation = new Quaternion();
const forward = new Vector3(0, 0, -1);
const interceptPoint = new Vector3();
const beamRay = new Ray();
const beamPoint = new Vector3();
const bowHeading = new Vector3();
const burstPosition = new Vector3();
const burstVelocity = new Vector3();
const proposedEnd = new Vector3();
const allyEnd = new Vector3();
const relativeShotEnd = new Vector3();
const spreadShots = SCATTER_PATTERN.map(() => new Vector3());
const bracketOffset = new Vector3();
const emiIntercept = new Vector3();
const emiShotEnd = new Vector3();
const laserRelativeEnd = new Vector3();
const laserImpact = new Vector3();
const boltAim = new Vector3();

export function addRound(rounds, owner, position, velocity, lifetime) {
  const round = { owner, position: position.clone(), previousPosition: position.clone(), velocity: velocity.clone(), lifetime };
  rounds.push(round);
  return round;
}

export function createDefense(timer = .55) {
  return { phase: 'idle', timer, trackingMount: 0, mounts: [], roundsLeft: 0, aim: new Vector3() };
}

export function resetDefense(defense) {
  defense.phase = 'idle';
  defense.timer = 0;
  defense.trackingMount = -1;
  defense.mounts.length = 0;
  defense.roundsLeft = 0;
  defense.beam = null;
  defense.beams = null;
  defense.wreckTarget = null;
}

export function mountReady(warship, id, time) {
  return moduleOnline(warship, id) && (warship.mountReadyAt[id] ?? 0) <= time + SHIELD_EPSILON;
}

export function coolMount(warship, id, time, duration) {
  warship.mountReadyAt[id] = time + duration;
}

function worldMount(offset, pose, scale) {
  return mount.fromArray(offset).multiplyScalar(scale).applyQuaternion(pose.orientation).add(pose.position);
}

function hullObstruction(flight, from, to, traceHull, warship) {
  const { scout, ship, bayShutter } = warship;
  let blocked = traceHull(from, to, 0, scout.position, scout.orientation, ship, bayShutter?.closed);
  for (const other of flight.warships) {
    if (!isActiveWarship(other) || other === warship) continue;
    const hull = traceHull(from, to, 0, other.scout.position, other.scout.orientation, other.ship, other.bayShutter?.closed);
    if (hull !== null && (blocked === null || hull < blocked)) blocked = hull;
  }
  return blocked;
}

function weaponObstruction(flight, from, to, traceHull, warship) {
  const blocked = hullObstruction(flight, from, to, traceHull, warship);
  const cover = traceDebris(flight.debris, from, to);
  return cover && (blocked === null || cover.fraction < blocked) ? cover.fraction : blocked;
}

function allyInShotPath(flight, shooter, from, to, duration, traceHull, blastRadius = 0) {
  const padding = 24 + blastRadius + Math.min(72, duration * 12);
  for (const ally of flight.warships) {
    if (!isActiveWarship(ally) || ally === shooter) continue;
    const { shield, scout, ship, bayShutter } = ally;
    if (shield && !shield.disabled && (shield.active ||
      Math.max(shield.suppressed, shield.overloadRemaining, shield.firing, ally.moduleSuppression['shield-generator'] ?? 0) <= duration + SHIELD_EPSILON)) {
      allyEnd.copy(scout.position).addScaledVector(scout.velocity, duration);
      if (traceMovingShield(from, to, shield, scout.position, allyEnd, scout.orientation, scout.orientation, padding, true) !== null) return true;
    }
    relativeShotEnd.copy(to).addScaledVector(scout.velocity, -duration);
    if (traceHull(from, relativeShotEnd, padding, scout.position, scout.orientation, ship, bayShutter?.closed) !== null) return true;
  }
  return false;
}

function unsafeProjectile(flight, shooter, muzzle, velocity, duration, traceHull, blastRadius) {
  if (flight.warships.length < 2) return false;
  proposedEnd.copy(muzzle).addScaledVector(velocity, duration);
  return allyInShotPath(flight, shooter, muzzle, proposedEnd, duration, traceHull, blastRadius);
}

export function holdFireForEmi(warship, timeToStop) {
  if (warship.emiTimeToPulse === null || timeToStop + EMI_FIRE_MARGIN < warship.emiTimeToPulse) return false;
  warship.emiHoldRemaining = FIRE_CHECK_INTERVAL + .05;
  return true;
}

function batteryShouldHold(flight, warship, battery, defense, muzzle, lifetime, delay, traceHull) {
  const count = battery.duration && defense.phase === 'burst'
    ? defense.beams.filter((beam) => !beam.damageDealt && defense.mounts.includes(beam.index)).length : defense.mounts.length;
  const salvos = Math.ceil(flight.integrity / (count * playerRoundDamage(flight, battery.owner)));
  const available = battery.duration ? 1 : defense.phase === 'idle' ? battery.shots : defense.roundsLeft;
  if (salvos > available) return holdFireForEmi(warship, Infinity);

  sight.subVectors(flight.position, muzzle).addScaledVector(flight.velocity, delay);
  const arrival = battery.speed ? interceptTime(sight, flight.velocity, battery.speed) : 0;
  if (arrival === null || arrival > lifetime) return holdFireForEmi(warship, Infinity);
  const time = delay + arrival + (salvos - 1) * (battery.interval ?? 0);
  if (holdFireForEmi(warship, time)) return true;
  emiIntercept.copy(flight.position).addScaledVector(flight.velocity, delay + arrival);
  return weaponObstruction(flight, muzzle, emiIntercept, traceHull, warship) !== null && holdFireForEmi(warship, Infinity);
}

function missesEmi(flight, warship, from, velocity, lifetime, padding) {
  if (warship.emiTimeToPulse === null) return false;
  const time = Math.min(lifetime, Math.max(0, warship.emiTimeToPulse - EMI_FIRE_MARGIN));
  emiShotEnd.copy(from).addScaledVector(velocity, time);
  emiIntercept.copy(flight.position).addScaledVector(flight.velocity, time);
  return traceMovingSphere(from, emiShotEnd, flight.position, emiIntercept, padding) === null && holdFireForEmi(warship, Infinity);
}

function selectMounts(flight, warship, defense, battery, offsets, limit, traceHull) {
  const { scout, ship } = warship;
  const { position } = flight;
  // Prefer the nearest unobstructed mounts, so a salvo follows the side facing the player.
  const candidates = [];
  for (const [index, offset] of offsets.entries()) {
    if (!mountReady(warship, batteryTargetId(battery.id, index), flight.time) ||
      defense.intercepts?.some((beam) => beam.index === index)) continue;
    worldMount(offset, scout, ship.scale ?? 1);
    if (weaponObstruction(flight, mount, position, traceHull, warship) === null) {
      candidates.push({ index, distance: mount.distanceToSquared(position) });
    }
  }
  candidates.sort((left, right) => left.distance - right.distance);
  defense.mounts.length = 0;
  for (const candidate of candidates.slice(0, limit)) defense.mounts.push(candidate.index);
}

function aimBeam(flight, { from, to }, direction, range, traceHull, warship, coverPadding = 0) {
  beamRay.origin.copy(from);
  beamRay.direction.copy(direction);
  to.copy(from).addScaledVector(direction, range);
  const hull = hullObstruction(flight, from, to, traceHull, warship);
  const cover = traceDebris(flight.debris, from, to, coverPadding);
  const wreck = cover && (hull === null || cover.fraction < hull) ? cover : null;
  const blocked = wreck?.fraction ?? hull;
  if (blocked !== null) to.lerp(from, 1 - blocked);
  return wreck?.piece ?? null;
}

function beamHit({ previousPosition, position }, beam, radius, includeEndcap = true) {
  const { from, to } = beam;
  const distanceSq = beamRay.distanceSqToSegment(previousPosition, position, beamPoint);
  const hitOnRay = distanceSq <= radius ** 2 && from.distanceToSquared(beamPoint) <= from.distanceToSquared(to);
  beam.hit = hitOnRay || (includeEndcap && traceMovingSphere(to, to, previousPosition, position, radius) !== null);
  if (hitOnRay) to.copy(beamPoint);
  if (!beam.hit || beam.damageDealt) return false;
  beam.damageDealt = true;
  return true;
}

export function advanceInterceptorBeam(flight, interceptor, torpedoRadius, traceObstruction, hitPlayerBeam) {
  const { beam, position } = interceptor;
  const { beamMuzzle, beamRange, beamRadius, beamDamage } = INTERCEPTOR_STATS;
  beam.from.copy(position).addScaledVector(beam.direction, beamMuzzle);
  beam.to.copy(beam.from).addScaledVector(beam.direction, beamRange);
  const blocked = traceObstruction(beam.from, beam.to);
  if (blocked !== null) beam.to.lerp(beam.from, 1 - blocked);
  if (beam.warning) return false;
  if (hitPlayerBeam) return hitPlayerBeam(flight, beam, beamRadius, 'interceptor-beam', beamDamage, null, interceptor);
  beamRay.origin.copy(beam.from);
  beamRay.direction.copy(beam.direction);
  return beamHit(flight, beam, torpedoRadius + beamRadius, blocked === null);
}

function openingVolleyWaiting(flight, warship) {
  return warship.openingVolleyPending && flight.time + SHIELD_EPSILON < flight.nextOpeningVolleyAt;
}

function recordOpeningVolley(flight, warship) {
  if (!warship.openingVolleyPending) return;
  warship.openingVolleyPending = false;
  flight.nextOpeningVolleyAt = flight.time + flight.mission.openingVolleyInterval;
}

function bowInCone(scout, bow, heading, offset) {
  const distanceSq = offset.lengthSq();
  if (distanceSq > bow.range ** 2) return false;
  // Check the untrimmed course as well as the muzzle so repeated trims cannot turn into a chase.
  const alignment = bow.facingDot * Math.sqrt(distanceSq);
  return offset.dot(heading) >= alignment && offset.dot(scout.crossingHeading) >= alignment;
}

function bowTargetInCone(scout, bow, heading, offset) {
  return scout.detectedPlayer && !scout.coveredByDebris && !scout.obscuredBySmoke && bowInCone(scout, bow, heading, offset);
}

function findBowWreck(flight, warship, bow, muzzle) {
  const { scout } = warship;
  if (!scout.sensorsOnline || scout.obscuredBySmoke) return null;
  let target = null;
  let nearest = Infinity;
  for (const piece of flight.debris) {
    if (!wreckInBowRange(warship, piece)) continue;
    const distance = piece.position.distanceToSquared(scout.position);
    if (distance >= nearest || !bowWreckInCone(scout, bow, piece, muzzle) || smokeObscures(flight.smoke, muzzle, piece.position)) continue;
    nearest = distance;
    target = piece;
  }
  return target;
}

function bowWreckInCone(scout, bow, piece, muzzle) {
  // The emitter is forward of the pivot. Aim the hull using the bearing from the pivot.
  return sight.subVectors(piece.position, muzzle).dot(bowHeading) > 0 &&
    bowInCone(scout, bow, bowHeading, sight.subVectors(piece.position, scout.position));
}

export function bowBeamTurnRate(flight, warship, dt) {
  const { bowDefense, scout, ship } = warship;
  const bow = ship.bowBeam;
  if (!bow || scout.phase !== 'cruise' || !moduleOnline(warship, bow.targetId)) return null;
  bowHeading.copy(forward).applyQuaternion(scout.orientation);
  if (bowDefense.phase === 'burst') return 0;
  if (bowDefense.phase === 'tracking') return bowDefense.beam?.locked ? 0 : bow.turnRate;
  if (bowDefense.timer > dt || !mountReady(warship, bow.targetId, flight.time + dt) || warship.emiHoldRemaining > 0) return null;
  worldMount(bow.muzzle, scout, ship.scale ?? 1);
  return bowTargetInCone(scout, bow, bowHeading, sight.subVectors(flight.position, mount)) ? bow.turnRate : null;
}

function advanceBowDefense(flight, warship, dt, traceHull, torpedoRadius, hitPlayerBeam, clearDebris, scanWrecks) {
  const { bowDefense, scout, ship, wreckDefense } = warship;
  const { position, velocity } = flight;
  const bow = ship.bowBeam;
  if (!bow || !moduleOnline(warship, bow.targetId)) return false;
  bowDefense.timer = Math.max(0, bowDefense.timer - dt);
  worldMount(bow.muzzle, scout, ship.scale ?? 1);
  bowHeading.copy(forward).applyQuaternion(scout.orientation);
  const chargeTime = bow.trackingTime + bow.lockTime;
  const playerVisible = scout.detectedPlayer && !scout.coveredByDebris && !scout.obscuredBySmoke;
  const playerInCone = playerVisible && bowInCone(scout, bow, bowHeading, sight.subVectors(position, mount));
  const onCourse = scout.phase === 'cruise' && bowHeading.dot(scout.crossingHeading) >= bow.facingDot - SHIELD_EPSILON;
  const firing = bowDefense.phase === 'burst';
  if (firing && (bowDefense.timer <= SHIELD_EPSILON || !onCourse || wreckDefense.holdFire)) {
    resetDefense(bowDefense);
    bowDefense.timer = bow.cooldown;
    return false;
  }

  if (bowDefense.phase === 'idle') {
    bowDefense.timer = Math.max(bowDefense.timer, (warship.mountReadyAt[bow.targetId] ?? 0) - flight.time);
    if (bowDefense.timer > SHIELD_EPSILON || !onCourse || wreckDefense.holdFire) return false;
    const wreck = scanWrecks && warship.emiTimeToPulse === null ? findBowWreck(flight, warship, bow, mount) : null;
    if (!wreck && !playerInCone) return false;
    if (!wreck && warship.emiTimeToPulse !== null) {
      emiIntercept.copy(position).addScaledVector(velocity, chargeTime);
      const canStop = flight.integrity <= bow.damage && weaponObstruction(flight, mount, emiIntercept, traceHull, warship) === null;
      if (holdFireForEmi(warship, canStop ? chargeTime : Infinity)) return false;
    }
    bowDefense.wreckTarget = wreck;
    bowDefense.phase = 'tracking';
    bowDefense.timer = chargeTime;
    bowDefense.aim.copy(wreck?.position ?? position);
    bowDefense.beam = { from: new Vector3(), to: new Vector3(), direction: new Vector3(), hit: false, damageDealt: false, warning: true };
  }

  const { beam, wreckTarget } = bowDefense;
  if (!firing) {
    if (wreckTarget?.hitsLeft === 0) {
      resetDefense(bowDefense);
      return false;
    }
    const wreckVisible = wreckTarget && scout.sensorsOnline && !scout.obscuredBySmoke &&
      !smokeObscures(flight.smoke, mount, wreckTarget.position);
    if (wreckVisible || (!wreckTarget && playerVisible)) bowDefense.aim.copy(wreckTarget?.position ?? position);
    const ready = bowDefense.timer <= SHIELD_EPSILON && (wreckTarget || !openingVolleyWaiting(flight, warship));
    if (!beam.locked && bowDefense.timer <= LASER_PRE_AIM + SHIELD_EPSILON) {
      beam.direction.copy(bowHeading);
      beam.locked = true;
    }
    if (ready) {
      const targetInRange = wreckTarget ? wreckVisible && wreckInBowRange(warship, wreckTarget) &&
        bowWreckInCone(scout, bow, wreckTarget, mount) : playerInCone;
      if (!onCourse || !targetInRange || wreckDefense.holdFire ||
        holdFireForEmi(warship, wreckTarget || flight.integrity > bow.damage ? Infinity : 0)) {
        resetDefense(bowDefense);
        bowDefense.timer = FIRE_CHECK_INTERVAL;
        return false;
      }
      beam.warning = false;
      bowDefense.phase = 'burst';
      bowDefense.timer = bow.firingTime;
    }
  }

  const direction = beam.locked ? beam.direction : bowHeading;
  beam.from.copy(mount);
  if (!beam.warning) {
    proposedEnd.copy(mount).addScaledVector(direction, bow.range);
    if (allyInShotPath(flight, warship, mount, proposedEnd, 0, traceHull, bow.radius)) {
      resetDefense(bowDefense);
      bowDefense.timer = firing ? bow.cooldown : FIRE_CHECK_INTERVAL;
      return false;
    }
  }
  const debrisHit = aimBeam(flight, beam, direction, bow.range, traceHull, warship, bow.radius);
  if (beam.warning) return false;
  const hit = hitPlayerBeam ? hitPlayerBeam(flight, beam, bow.radius, 'bow-beam', bow.damage, warship)
    : beamHit(flight, beam, torpedoRadius + bow.radius, false);
  if (!hit && holdFireForEmi(warship, Infinity)) {
    resetDefense(bowDefense);
    bowDefense.timer = bow.cooldown;
    return false;
  }
  if (debrisHit && !beam.hit && wreckInBowRange(warship, debrisHit)) {
    clearDebris?.(flight, debrisHit);
    beam.hit = true;
  }
  coolMount(warship, bow.targetId, flight.time + Math.min(dt, bowDefense.timer), bow.cooldown);
  if (!wreckTarget) recordOpeningVolley(flight, warship);
  openShieldForFire(warship.shield, Math.min(bowDefense.timer, 2 * dt));
  return hit;
}

function lockBurst(flight, defense) {
  const track = defense.burstTrack ??= { position: new Vector3(), velocity: new Vector3(), acceleration: new Vector3(), elapsed: 0 };
  track.position.copy(flight.position);
  track.velocity.copy(flight.velocity);
  track.acceleration.set(0, 0, 0);
  if (flight.boosting) {
    const acceleration = flight.profile.boostThrust * flight.boostLevel / flight.mass;
    track.acceleration.copy(forward).applyQuaternion(flight.orientation).multiplyScalar(acceleration);
  }
  track.elapsed = 0;
}

function aimBurst(battery, defense, muzzle, lifetime) {
  // Keep the trajectory captured at the start of the warning for the entire burst.
  const { position, velocity, acceleration, elapsed } = defense.burstTrack;
  burstPosition.copy(position).addScaledVector(velocity, elapsed).addScaledVector(acceleration, .5 * elapsed ** 2);
  burstVelocity.copy(velocity).addScaledVector(acceleration, elapsed);
  const offset = sight.subVectors(burstPosition, muzzle);
  let time = Math.min(lifetime, interceptTime(offset, burstVelocity, battery.speed) ?? offset.length() / battery.speed);
  for (let iteration = 0; iteration < 3; iteration++) {
    defense.aim.copy(burstPosition).addScaledVector(burstVelocity, time).addScaledVector(acceleration, .5 * time ** 2);
    time = Math.min(lifetime, defense.aim.distanceTo(muzzle) / battery.speed);
  }
}

function aimLead(aim, position, velocity, muzzle, speed, lifetime, delay) {
  sight.copy(position).sub(muzzle).addScaledVector(velocity, delay);
  const flightTime = speed ? Math.min(lifetime, interceptTime(sight, velocity, speed) ?? sight.length() / speed) : 0;
  return aim.copy(position).addScaledVector(velocity, delay + flightTime);
}

function trackCannonBracket(flight, warship, defense, offsets, battery, lifetime) {
  const { lockLead, nearRadius, farRadius } = battery.bracket;
  const openingDelay = warship.openingVolleyPending ? flight.nextOpeningVolleyAt - flight.time : 0;
  const delay = Math.max(defense.timer, openingDelay);
  if (defense.phase === 'locked' && delay <= lockLead + SHIELD_EPSILON) return;

  // Another ship can take the opening volley first and push this shot back.
  defense.phase = 'tracking';
  const muzzle = worldMount(offsets[defense.mounts[0]], warship.scout, warship.ship.scale ?? 1);
  aimLead(defense.aim, flight.position, flight.velocity, muzzle, battery.speed, lifetime, delay);
  if (delay > lockLead + SHIELD_EPSILON) return;

  const bracket = defense.bracket ??= { position: new Vector3(), velocity: new Vector3(), orientation: new Quaternion() };
  bracket.position.copy(flight.position);
  bracket.velocity.copy(flight.velocity);
  bracket.orientation.setFromUnitVectors(forward, sight.subVectors(defense.aim, muzzle).normalize());
  const rangeFraction = Math.min(1, flight.position.distanceTo(warship.scout.position) / battery.range);
  bracket.radius = nearRadius + (farRadius - nearRadius) * rangeFraction;
  bracket.lockedAt = flight.time;
  bracket.wave = 0;
  defense.phase = 'locked';
}

function bracketShotAim(battery, bracket, muzzle, slot, time, lifetime) {
  // Every wave predicts from the same locked trajectory. Put the first mount on the lead point.
  const aim = aimLead(interceptPoint, bracket.position, bracket.velocity, muzzle, battery.speed, lifetime, time - bracket.lockedAt);
  if (slot === 0) return aim;

  const { wave, radius } = bracket;
  const waveRadius = wave === 0 ? Math.min(30, radius / 3) : wave === 1 ? radius * .55 : radius;
  const angle = bracketAngles[slot - 1] + wave * Math.PI / 8;
  bracketOffset.set(Math.cos(angle) * waveRadius, Math.sin(angle) * waveRadius, 0).applyQuaternion(bracket.orientation);
  return aim.add(bracketOffset);
}

function advanceBattery(flight, warship, defense, offsets, battery, range, limit, needsContact, dt, traceHull, radius, hitPlayerBeam) {
  const { scout, ship, shield, bayShutter } = warship;
  const { position, velocity, rounds } = flight;
  const scale = ship.scale ?? 1;
  const lifetime = battery.burstRadius ? range / battery.speed : battery.lifetime;
  const hasContact = scout.obscuredBySmoke ? defense.phase === 'burst'
    : scout.detectedPlayer || (!needsContact && flight.torpedoSignature !== 'silent');
  const inRange = !scout.coveredByDebris && hasContact &&
    scout.position.distanceToSquared(position) <= range ** 2;
  defense.timer = Math.max(0, defense.timer - dt);
  if (battery.trackBurst && defense.phase !== 'idle') defense.burstTrack.elapsed += dt;
  if (defense.phase !== 'idle') {
    for (let index = defense.mounts.length - 1; index >= 0; index--) {
      const id = batteryTargetId(battery.id, defense.mounts[index]);
      const available = defense.phase === 'burst' ? moduleOnline(warship, id) : mountReady(warship, id, flight.time);
      if (!available) defense.mounts.splice(index, 1);
    }
  }
  if (defense.phase !== 'idle' && (!inRange || defense.mounts.length === 0)) {
    defense.timer = 0;
    defense.phase = 'idle';
    defense.beams = null;
    defense.roundsLeft = 0;
    defense.mounts.length = 0;
  }

  if (defense.phase === 'idle') {
    if (inRange || (needsContact && scout.detectedPlayer)) {
      defense.aim.copy(position);
      defense.trackingMount = -1;
      let nearest = Infinity;
      for (const [index, offset] of offsets.entries()) {
        if (!moduleOnline(warship, batteryTargetId(battery.id, index))) continue;
        const distance = worldMount(offset, scout, scale).distanceToSquared(position);
        if (distance < nearest) {
          nearest = distance;
          defense.trackingMount = index;
        }
      }
    }
    if (!inRange || defense.timer > 0) return;
    selectMounts(flight, warship, defense, battery, offsets, limit, traceHull);
    if (defense.mounts.length === 0) {
      defense.timer = FIRE_CHECK_INTERVAL;
      return;
    }
    worldMount(offsets[defense.mounts[0]], scout, scale);
    if (warship.emiTimeToPulse !== null && batteryShouldHold(flight, warship, battery, defense, mount, lifetime ?? 0, battery.warning, traceHull)) {
      defense.timer = FIRE_CHECK_INTERVAL;
      defense.mounts.length = 0;
      return;
    }
    aimLead(defense.aim, position, velocity, mount, battery.speed, lifetime, battery.warning);
    defense.phase = 'tracking';
    defense.timer = battery.warning;
    defense.roundsLeft = warship.emiTimeToPulse !== null && !battery.duration
      ? Math.min(battery.shots, Math.ceil(flight.integrity / (defense.mounts.length * playerRoundDamage(flight, battery.owner))))
      : battery.shots;
    if (battery.trackBurst) lockBurst(flight, defense);
    if (battery.duration) {
      defense.beams = defense.mounts.map((index) => {
        const from = worldMount(offsets[index], scout, scale).clone();
        const direction = sight.subVectors(defense.aim, from).normalize();
        const beam = { index, from, to: new Vector3(), hit: false, damageDealt: false, warning: true };
        aimBeam(flight, beam, direction, range, traceHull, warship);
        return beam;
      });
    }
    return;
  }

  if (warship.emiTimeToPulse !== null) {
    worldMount(offsets[defense.mounts[0]], scout, scale);
    const delay = battery.duration && defense.phase === 'burst' ? 0 : defense.timer;
    if (batteryShouldHold(flight, warship, battery, defense, mount, lifetime ?? 0, delay, traceHull)) {
      defense.timer = FIRE_CHECK_INTERVAL;
      defense.phase = 'idle';
      defense.mounts.length = 0;
      defense.roundsLeft = 0;
      defense.beams = null;
      return 0;
    }
  }

  if (battery.duration) {
    if (defense.timer <= SHIELD_EPSILON) {
      if (defense.phase === 'burst') {
        defense.phase = 'idle';
        defense.timer = 0;
        defense.beams = null;
        return 0;
      }
      if (openingVolleyWaiting(flight, warship)) return 0;
      defense.phase = 'burst';
      defense.timer = battery.duration;
    }
    const warning = defense.phase === 'tracking';
    let hits = 0;
    for (let index = defense.beams.length - 1; index >= 0; index--) {
      const beam = defense.beams[index];
      if (!defense.mounts.includes(beam.index)) {
        defense.beams.splice(index, 1);
        continue;
      }
      beam.from.copy(worldMount(offsets[beam.index], scout, scale));
      const direction = sight.subVectors(defense.aim, beam.from).normalize();
      beam.warning = warning;
      if (warning) {
        aimBeam(flight, beam, direction, range, traceHull, warship);
        continue;
      }
      proposedEnd.copy(beam.from).addScaledVector(direction, range);
      if (allyInShotPath(flight, warship, beam.from, proposedEnd, 0, traceHull)) {
        defense.beams.splice(index, 1);
        continue;
      }
      aimBeam(flight, beam, direction, range, traceHull, warship);
      const hit = hitPlayerBeam ? hitPlayerBeam(flight, beam, 1.5, 'ship-beam', 1, warship) : beamHit(flight, beam, radius);
      if (hit) hits++;
      else if (holdFireForEmi(warship, Infinity)) {
        defense.beams.splice(index, 1);
        continue;
      }
      coolMount(warship, batteryTargetId(battery.id, beam.index), flight.time + Math.min(dt, defense.timer), battery.cooldown);
      if (flight.result) break;
    }
    if (!warning && defense.beams.length > 0) {
      recordOpeningVolley(flight, warship);
      openShieldForFire(shield, 2 * dt);
    }
    return hits;
  }

  if (battery.bracket && defense.phase !== 'burst') trackCannonBracket(flight, warship, defense, offsets, battery, lifetime);
  if (defense.timer > 0 || (needsContact && openingVolleyWaiting(flight, warship))) return;
  let fired = false;
  for (const [slot, index] of defense.mounts.entries()) {
    worldMount(offsets[index], scout, scale);
    if (battery.trackBurst) aimBurst(battery, defense, mount, lifetime);
    const aim = battery.bracket ? bracketShotAim(battery, defense.bracket, mount, slot, flight.time, lifetime) : defense.aim;
    sight.copy(aim).sub(mount);
    if (sight.lengthSq() === 0 || traceHull(mount, aim, 0, scout.position, scout.orientation, ship, bayShutter?.closed) !== null) continue;
    if (battery.spread) {
      shotOrientation.setFromUnitVectors(forward, sight.normalize());
      for (const [index, [x, y]] of SCATTER_PATTERN.entries()) {
        spreadShots[index].set(x * battery.spread, y * battery.spread, -1).setLength(battery.speed).applyQuaternion(shotOrientation);
      }
      if (missesEmi(flight, warship, mount, spreadShots[0], lifetime, 9.5)) continue;
      if (spreadShots.some((pellet) => unsafeProjectile(flight, warship, mount, pellet, lifetime, traceHull))) continue;
      for (const pellet of spreadShots) addRound(rounds, battery.owner, mount, pellet, lifetime).warship = warship;
    } else {
      const fuseTime = battery.burstRadius ? Math.min(lifetime, sight.length() / battery.speed) : lifetime;
      shot.copy(sight).setLength(battery.speed);
      const padding = battery.burstRadius ?? battery.hitPadding ?? (battery.owner === 'point-defense' ? 5 : 7);
      if (missesEmi(flight, warship, mount, shot, fuseTime, 2.5 + padding)) continue;
      if (unsafeProjectile(flight, warship, mount, shot, fuseTime, traceHull, battery.burstRadius)) continue;
      const round = addRound(rounds, battery.owner, mount, shot, fuseTime);
      round.warship = warship;
      if (battery.hitPadding !== undefined) round.hitPadding = battery.hitPadding;
      if (battery.burstRadius) round.burstRadius = battery.burstRadius;
    }
    coolMount(warship, batteryTargetId(battery.id, index), flight.time, battery.cooldown);
    fired = true;
  }
  if (!fired && flight.warships.length > 1) {
    defense.timer = FIRE_CHECK_INTERVAL;
    defense.phase = 'idle';
    defense.roundsLeft = 0;
    defense.mounts.length = 0;
    return;
  }
  if (fired) {
    if (needsContact) recordOpeningVolley(flight, warship);
    openShieldForFire(shield);
  }
  if (battery.bracket) defense.bracket.wave++;
  defense.roundsLeft--;
  defense.phase = defense.roundsLeft > 0 ? 'burst' : 'idle';
  defense.timer = defense.roundsLeft > 0 ? battery.interval : 0;
}

function fireInterceptBolt(flight, warship, target, range, traceHull, mine = false) {
  const { scout, ship, pointDefense } = warship;
  const { id, speed, lifetime } = RAPID_POINT_DEFENSE;
  let mountIndex = -1;
  let earliest = Math.min(range / speed, mine ? target.field.detonatesAt - flight.time : target.lifetime);
  for (const [index, offset] of ship.pointDefense.entries()) {
    if (!mountReady(warship, batteryTargetId(id, index), flight.time) ||
      (pointDefense.phase === 'burst' && pointDefense.mounts.includes(index))) continue;
    worldMount(offset, scout, ship.scale ?? 1);
    const time = interceptTime(sight.subVectors(target.position, mount), target.velocity, speed);
    if (time === null || time >= earliest) continue;
    interceptPoint.copy(target.position).addScaledVector(target.velocity, time);
    if (mine && (mount.distanceToSquared(target.position) > range ** 2 || smokeObscures(flight.smoke, mount, target.position))) continue;
    if (weaponObstruction(flight, mount, interceptPoint, traceHull, warship) !== null) continue;
    shot.subVectors(interceptPoint, mount).setLength(speed);
    if (unsafeProjectile(flight, warship, mount, shot, time, traceHull)) continue;
    earliest = time;
    mountIndex = index;
    boltAim.copy(interceptPoint);
  }
  if (mountIndex === -1) return false;

  worldMount(ship.pointDefense[mountIndex], scout, ship.scale ?? 1);
  const velocity = sight.subVectors(boltAim, mount).setLength(speed);
  const bolt = addRound(flight.rounds, 'intercept', mount, velocity, mine ? earliest + .04 : lifetime);
  bolt.target = target;
  bolt.mineTarget = mine;
  bolt.mountIndex = mountIndex;
  bolt.aim = boltAim.clone();
  if (mine) target.defenseBolt = bolt;
  openShieldForFire(warship.shield);
  pointDefense.interceptBolts.push(bolt);
  coolMount(warship, batteryTargetId(id, mountIndex), flight.time, .36);
  return true;
}

function guardAgainstRounds(flight, warship, incomingRound, traceHull) {
  const { scout, ship, pointDefense } = warship;
  const range = ship.projectileDefenseRange;
  if (range && incomingRound && scout.position.distanceToSquared(incomingRound.position) <= range ** 2 &&
    flight.rounds.includes(incomingRound) && !pointDefense.interceptBolts.some((bolt) => bolt.target === incomingRound) &&
    fireInterceptBolt(flight, warship, incomingRound, range, traceHull)) return;

  if (!flight.mines.length || pointDefense.nextMineScanAt > flight.time) return;
  pointDefense.nextMineScanAt = flight.time + MINE_SCAN_INTERVAL;
  const detectionRange = MINE_DEFENSE_RANGE + (ship.shield ? shieldReach(ship.shield) : 220);
  for (const mine of flight.mines) {
    if (mine.defenseBolt || scout.position.distanceToSquared(mine.position) > detectionRange ** 2) continue;
    if (fireInterceptBolt(flight, warship, mine, MINE_DEFENSE_RANGE, traceHull, true)) return;
  }
}

function laserInterceptClear(flight, warship, from, target, traceHull) {
  return from.distanceToSquared(target) <= LASER_DEFENSE_RANGE ** 2 &&
    !smokeObscures(flight.smoke, from, target) &&
    weaponObstruction(flight, from, target, traceHull, warship) === null &&
    !allyInShotPath(flight, warship, from, target, 0, traceHull);
}

export function advanceLaserDefense(flight, warship, traceHull) {
  const { beamDefense: defense, scout, ship, shield, bayShutter } = warship;
  if (!defense) return false;
  const pulses = defense.intercepts;
  const player = warship === flight.capital;
  for (let index = (pulses?.length ?? 0) - 1; index >= 0; index--) {
    const pulse = pulses[index];
    const id = batteryTargetId('beam', pulse.index);
    if (!moduleOnline(warship, id) || flight.time + SHIELD_EPSILON >= pulse.endsAt) {
      pulses.splice(index, 1);
      continue;
    }
    pulse.from.copy(worldMount(ship.beams[pulse.index], scout, ship.scale ?? 1));
    if (!pulse.warning) continue;
    const roundIndex = flight.rounds.indexOf(pulse.target);
    if (roundIndex < 0 || scout.sensorsOnline === false || warship.wreckDefense?.holdFire) {
      pulses.splice(index, 1);
      continue;
    }
    pulse.to.copy(pulse.target.position);
    if (flight.time + SHIELD_EPSILON < pulse.readyAt) continue;
    if (!laserInterceptClear(flight, warship, pulse.from, pulse.to, traceHull)) {
      pulses.splice(index, 1);
      continue;
    }
    flight.rounds.splice(roundIndex, 1);
    pulse.target = null;
    pulse.warning = false;
    pulse.hit = true;
    pulse.endsAt = flight.time + LASER_DEFENSE_PULSE;
    coolMount(warship, id, pulse.endsAt, LASER_INTERCEPT_COOLDOWN);
    openShieldForFire(shield, LASER_DEFENSE_PULSE);
    if (flight.weapon) {
      flight.weapon.hitFlash = .65;
      flight.weapon.hitSummary = player ? 'Laser intercepted an incoming round' : `${warship.name} laser intercepted your round`;
    }
  }
  if (!flight.rounds.length || scout.sensorsOnline === false || warship.wreckDefense?.holdFire ||
    flight.time < (defense.nextScanAt ?? 0)) return false;
  defense.nextScanAt = flight.time + LASER_DEFENSE_SCAN_INTERVAL;

  const searchRadius = LASER_DEFENSE_RANGE + (shield ? shieldReach(shield) : 0);
  let targetIndex = -1;
  let mountIndex = -1;
  let soonest = Infinity;
  for (const [index, round] of flight.rounds.entries()) {
    const incomingCannon = player ? round.owner === 'rapid-cannon' || round.owner === 'heavy-cannon'
      : round.owner === 'gunner' && (round.playerProfile ?? flight.weapon?.profile)?.id === 'cannon';
    if (!incomingCannon || round.warship === warship || round.laserAimUntil > flight.time + SHIELD_EPSILON ||
      round.position.distanceToSquared(scout.position) > searchRadius ** 2) continue;
    const horizon = Math.min(round.lifetime, LASER_DEFENSE_LOOKAHEAD);
    if (horizon <= 0) continue;
    laserRelativeEnd.subVectors(round.velocity, scout.velocity);
    if (sight.subVectors(scout.position, round.position).dot(laserRelativeEnd) <= 0) continue;
    laserRelativeEnd.multiplyScalar(horizon).add(round.position);
    const shell = shield?.active
      ? traceShield(round.position, laserRelativeEnd, shield, scout.position, scout.orientation, 0, true) : null;
    const impact = shell ?? traceHull(round.position, laserRelativeEnd, 0, scout.position, scout.orientation, ship, bayShutter?.closed);
    if (impact === null || impact * horizon <= LASER_PRE_AIM || impact * horizon >= soonest) continue;
    const impactTime = impact * horizon;
    laserImpact.copy(round.position).addScaledVector(round.velocity, impactTime);
    if (traceDebris(flight.debris, round.position, laserImpact, 0, 0, impactTime)) continue;

    let nearest = LASER_DEFENSE_RANGE ** 2;
    let candidateMount = -1;
    for (const [slot, offset] of ship.beams.entries()) {
      if (!mountReady(warship, batteryTargetId('beam', slot), flight.time) ||
        (defense.phase !== 'idle' && defense.mounts.includes(slot)) ||
        pulses?.some((pulse) => pulse.index === slot)) continue;
      worldMount(offset, scout, ship.scale ?? 1);
      const distance = mount.distanceToSquared(round.position);
      if (distance >= nearest || !laserInterceptClear(flight, warship, mount, round.position, traceHull)) continue;
      nearest = distance;
      candidateMount = slot;
    }
    if (candidateMount === -1) continue;
    targetIndex = index;
    mountIndex = candidateMount;
    soonest = impactTime;
  }
  if (targetIndex === -1) return false;

  const round = flight.rounds[targetIndex];
  worldMount(ship.beams[mountIndex], scout, ship.scale ?? 1);
  const readyAt = flight.time + LASER_PRE_AIM;
  round.laserAimUntil = readyAt + 2 * SHIELD_EPSILON;
  (defense.intercepts ??= []).push({ index: mountIndex, from: mount.clone(), to: round.position.clone(), hit: false,
    intercept: true, warning: true, readyAt, target: round });
  return true;
}

const wreckStart = new Vector3();
const wreckEnd = new Vector3();
const wreckRelativeVelocity = new Vector3();
const origin = new Vector3();

function wreckAhead(offset, heading) {
  return offset.dot(heading) > WRECK_FORWARD_DOT * offset.length();
}

function wreckInBowRange({ scout, shield }, piece) {
  const offset = wreckStart.subVectors(piece.position, scout.position);
  // Use the near edge of the wreck, as the shield collision does.
  if (!wreckAhead(offset, scout.crossingHeading)) return false;
  return shield ? shieldContains(piece.position, shield, scout.position, scout.orientation, piece.radius)
    : offset.lengthSq() <= (UNSHIELDED_WRECK_RANGE + piece.radius) ** 2;
}

function scanWreckDefense(flight, warship) {
  const { wreckDefense, scout, shield } = warship;
  if (flight.time >= wreckDefense.lastShotAt + .22) wreckDefense.phase = 'idle';
  if (!flight.debris.length) {
    wreckDefense.holdFire = false;
    return false;
  }
  if (flight.time < wreckDefense.nextScanAt) return false;
  wreckDefense.nextScanAt = flight.time + WRECK_SCAN_INTERVAL;
  // The shield handles imminent side impacts while the guns clear the bow.
  wreckDefense.holdFire = Boolean(shield?.active) && flight.debris.some((piece) => {
    wreckStart.subVectors(piece.position, scout.position);
    if (wreckAhead(wreckStart, scout.crossingHeading)) return false;
    wreckRelativeVelocity.subVectors(piece.velocity, scout.velocity);
    if (wreckStart.dot(wreckRelativeVelocity) >= 0 || debrisImpactStrength(piece.radius, wreckRelativeVelocity.length()) < 1) return false;
    wreckEnd.copy(wreckStart).addScaledVector(wreckRelativeVelocity, WRECK_SHIELD_MARGIN);
    return traceShield(wreckStart, wreckEnd, shield, origin, scout.orientation, piece.radius, true) !== null;
  });
  return true;
}

function clearWreckWithBattery(flight, warship, piece, battery, offsets, defense, traceHull) {
  const { scout, ship, bayShutter, wreckDefense } = warship;
  const range = battery.id === 'point-defense' ? ship.closeRange ?? battery.range : battery.range;
  let earliest = range / battery.speed;
  let mountIndex = -1;
  for (const [index, offset] of offsets.entries()) {
    if (!mountReady(warship, batteryTargetId(battery.id, index), flight.time) ||
      (defense.phase === 'burst' && defense.mounts.includes(index))) continue;
    worldMount(offset, scout, ship.scale ?? 1);
    const arrival = interceptTime(sight.subVectors(piece.position, mount), piece.velocity, battery.speed);
    if (arrival === null || arrival >= earliest) continue;
    interceptPoint.copy(piece.position).addScaledVector(piece.velocity, arrival);
    if (smokeObscures(flight.smoke, mount, interceptPoint) ||
      traceHull(mount, interceptPoint, 0, scout.position, scout.orientation, ship, bayShutter?.closed) !== null ||
      traceDebris(flight.debris, mount, interceptPoint, 0, 0, arrival)?.piece !== piece) continue;
    shot.subVectors(interceptPoint, mount).setLength(battery.speed);
    if (unsafeProjectile(flight, warship, mount, shot, arrival, traceHull)) continue;
    earliest = arrival;
    mountIndex = index;
    wreckDefense.aim.copy(interceptPoint);
  }
  if (mountIndex < 0) return false;

  worldMount(offsets[mountIndex], scout, ship.scale ?? 1);
  shot.subVectors(wreckDefense.aim, mount).setLength(battery.speed);
  const round = addRound(flight.rounds, battery.owner, mount, shot, earliest);
  round.warship = warship;
  round.wreckTarget = piece;
  wreckDefense.lastShotAt = flight.time;
  wreckDefense.phase = 'burst';
  wreckDefense.battery = battery.id;
  wreckDefense.mounts[0] = mountIndex;
  coolMount(warship, batteryTargetId(battery.id, mountIndex), flight.time, battery.cooldown);
  openShieldForFire(warship.shield);
  return true;
}

function advanceWreckDefense(flight, warship, traceHull) {
  const { wreckDefense, scout, ship, bowDefense } = warship;
  if (wreckDefense.holdFire || !scout.sensorsOnline ||
    (bowDefense && bowDefense.phase !== 'idle') ||
    (warship.emiTimeToPulse !== null && warship.emiTimeToPulse <= WRECK_SHIELD_MARGIN)) return false;

  const candidates = flight.debris.filter((piece) => wreckInBowRange(warship, piece));
  if (!candidates.length) return false;
  candidates.sort((a, b) => a.position.distanceToSquared(scout.position) - b.position.distanceToSquared(scout.position));
  const cannon = ship.heavyCannons ? heavyBattery : rapidCannonBattery;
  const batteries = [[cannon, ship.cannons, warship.defense], [scatterBattery, ship.scatter, warship.scatterDefense],
    [RAPID_POINT_DEFENSE, ship.pointDefense, warship.pointDefense]].filter(([, offsets]) => offsets?.length);
  if (!batteries.length) return false;

  const committed = new Map();
  for (const round of flight.rounds) {
    if (round.wreckTarget) committed.set(round.wreckTarget, (committed.get(round.wreckTarget) ?? 0) + 1);
  }
  return candidates.some((piece) => (committed.get(piece) ?? 0) < piece.hitsLeft &&
    batteries.some(([battery, offsets, defense]) => clearWreckWithBattery(flight, warship, piece, battery, offsets, defense, traceHull)));
}

export function advanceDefense(flight, dt, traceHull, torpedoRadius, incomingRound, warship = flight.warships[0], hitPlayerBeam, clearDebris) {
  warship.emiHoldRemaining = warship.emiTimeToPulse === null ? 0 : Math.max(0, warship.emiHoldRemaining - dt);
  if (!isActiveWarship(warship)) return null;
  const { ship, bowDefense, wreckDefense } = warship;
  const scanWrecks = scanWreckDefense(flight, warship);
  if (advanceBowDefense(flight, warship, dt, traceHull, torpedoRadius, hitPlayerBeam, clearDebris, scanWrecks) && !hitPlayerBeam) {
    return { kind: 'bow-beam', damage: ship.bowBeam.damage };
  }
  if (flight.result) return null;
  if (scanWrecks) advanceWreckDefense(flight, warship, traceHull);
  advanceLaserDefense(flight, warship, traceHull);
  if (wreckDefense.holdFire) {
    for (const defense of [warship.defense, warship.flakDefense, warship.scatterDefense, warship.pointDefense, warship.beamDefense]) {
      if (!defense) continue;
      if (defense.phase === 'idle') defense.timer = Math.max(0, defense.timer - dt);
      else resetDefense(defense);
    }
    return null;
  }
  if (bowDefense?.phase !== 'burst') {
    if (ship.cannons.length) {
      const cannon = deckCannonBatteries[ship.id] ?? rapidCannonBattery;
      const limit = ship.cannonSalvo ?? (ship.cannons.length > 2 ? 2 : 1);
      advanceBattery(flight, warship, warship.defense, ship.cannons, cannon, cannon.range, limit, true, dt, traceHull);
    }
    if (warship.flakDefense) {
      advanceBattery(flight, warship, warship.flakDefense, ship.flak, flakBattery, ship.flakRange ?? flakBattery.range,
        ship.flakSalvo ?? 2, true, dt, traceHull);
    }
    if (warship.scatterDefense) {
      advanceBattery(flight, warship, warship.scatterDefense, ship.scatter, scatterBattery, scatterBattery.range,
        ship.scatterSalvo ?? 1, true, dt, traceHull);
    }
    guardAgainstRounds(flight, warship, incomingRound, traceHull);
    advanceBattery(flight, warship, warship.pointDefense, ship.pointDefense, RAPID_POINT_DEFENSE, ship.closeRange ?? RAPID_POINT_DEFENSE.range,
      ship.pointDefenseSalvo ?? 1, false, dt, traceHull);
  }
  if (!warship.beamDefense) return null;
  const hits = advanceBattery(flight, warship, warship.beamDefense, ship.beams, laserBattery, laserBattery.range, ship.beamSalvo ?? 1,
    true, dt, traceHull, torpedoRadius + 1.5, hitPlayerBeam);
  return hits && !hitPlayerBeam ? { kind: 'ship-beam', damage: hits } : null;
}

export function createShield(profile) {
  return profile ? { ...profile, charge: profile.capacity, active: true, disabled: false,
    suppressed: 0, overloadRemaining: 0, firing: 0, flash: 0, smokeDrain: 0 } : null;
}

export function advanceShield(shield, dt, powerlessTime = 0, smokeDrain = 0) {
  shield.flash = Math.max(0, shield.flash - dt);
  shield.smokeDrain = shield.disabled ? 0 : smokeDrain;
  if (shield.disabled) return;
  const downtime = Math.max(shield.suppressed, shield.overloadRemaining, powerlessTime);
  const firing = shield.firing;
  shield.suppressed = Math.max(0, shield.suppressed - dt);
  shield.firing = Math.max(0, shield.firing - dt);
  if (shield.overloadRemaining > 0) {
    shield.overloadRemaining = Math.max(0, shield.overloadRemaining - dt);
    if (shield.overloadRemaining <= SHIELD_EPSILON) {
      shield.overloadRemaining = 0;
      shield.charge = shield.capacity;
    }
  }
  const rechargeTime = smokeDrain > 0 ? 0 : Math.max(0, dt - downtime);
  shield.charge = Math.min(shield.capacity, shield.charge + shield.rechargeRate * rechargeTime);
  shield.active = powerlessTime <= dt + SHIELD_EPSILON && shield.overloadRemaining === 0 &&
    shield.suppressed <= SHIELD_EPSILON && shield.firing <= SHIELD_EPSILON;
  if (smokeDrain > 0) drainShieldCharge(shield, smokeDrain * Math.max(0, dt - Math.max(downtime, firing)));
}

export function absorbShieldHit(shield, damage = 0) {
  shield.flash = .24;
  return drainShieldCharge(shield, damage);
}

function drainShieldCharge(shield, damage) {
  if (!shield.active || damage <= 0) return false;
  shield.charge = Math.max(0, shield.charge - damage);
  if (shield.charge > SHIELD_EPSILON) return false;
  shield.charge = 0;
  shield.overloadRemaining = SHIELD_OVERLOAD_DURATION;
  shield.active = false;
  return true;
}

export function openShieldForFire(shield, duration = .22) {
  if (!shield || shield.disabled) return;
  shield.firing = Math.max(shield.firing, duration);
  shield.active = false;
}

export function suppressShield(shield, duration) {
  shield.suppressed = duration;
  shield.active = false;
  shield.flash = .24;
}

export function disableShield(shield) {
  shield.disabled = true;
  shield.smokeDrain = 0;
  shield.active = false;
  shield.charge = 0;
  shield.suppressed = 0;
  shield.overloadRemaining = 0;
  shield.firing = 0;
  shield.flash = 0;
}
