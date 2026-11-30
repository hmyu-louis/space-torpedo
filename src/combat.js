import { Quaternion, Ray, Vector3 } from 'three';
import { debrisImpactStrength, traceDebris } from './debris.js';
import { interceptTime } from './guidance.js';
import { INTERCEPTOR_BEAM_RANGE, traceMovingSphere } from './interceptor.js';
import { MINE_DEFENSE_RANGE, MINE_SCAN_INTERVAL } from './mines.js';
import { batteryTargetId, isActiveWarship, moduleOnline } from './ships.js';
import { smokeObscures } from './smoke.js';

const CANNON_RANGE = 6000;
const SHIP_FLAK_RANGE = 2800;
const SHIELD_OVERLOAD_DURATION = 30;
const SHIELD_EPSILON = 1e-8;
const FIRE_CHECK_INTERVAL = .25;
const EMS_FIRE_MARGIN = .55;
const WRECK_LOOKAHEAD = 4.5;
const WRECK_SCAN_INTERVAL = .15;
const WRECK_SHOT_INTERVAL = .32;
const WRECK_SHIELD_MARGIN = .75;
const WRECK_SHIELD_RESERVE = .33;
export const SCATTER_PATTERN = [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]];
const mainBattery = {
  id: 'cannon', owner: 'scout', range: CANNON_RANGE, speed: 630, warning: .9, interval: .2, cooldown: 2.6, shots: 2, lifetime: CANNON_RANGE / 630,
};
const heavyBattery = {
  ...mainBattery, owner: 'heavy-cannon', speed: 920, warning: 1.18, interval: .26, cooldown: 3.5,
  shots: 3, lifetime: CANNON_RANGE / 920, hitPadding: 11,
};
const flakBattery = {
  id: 'flak', owner: 'ship-flak', range: SHIP_FLAK_RANGE, speed: 1120, warning: 1.1,
  interval: .28, cooldown: 2.8, shots: 2, lifetime: SHIP_FLAK_RANGE / 1120, trackBurst: true, burstRadius: 32,
};
const scatterBattery = {
  id: 'scatter', owner: 'scatter', range: CANNON_RANGE, speed: 800, warning: 1.05, cooldown: 3, shots: 1,
  lifetime: CANNON_RANGE / 800, spread: .047,
};
const beamBattery = {
  id: 'beam', range: 2400, warning: 1.25, duration: .55, cooldown: 3.4,
};
const sternLaserBattery = {
  ...beamBattery, range: 3000, warning: 1.35, duration: .65, cooldown: 3.8,
};
const closeBattery = {
  id: 'point-defense', owner: 'point-defense', range: 480, speed: 1040, warning: .64, interval: .14, cooldown: 2.2, shots: 4, lifetime: .68,
};
const rapidCloseBattery = {
  ...closeBattery, speed: 2200, warning: .6, interval: .09, cooldown: 1.45, shots: 8, lifetime: .85, trackBurst: true, hitPadding: 3,
};
const mount = new Vector3();
const sight = new Vector3();
const shot = new Vector3();
const shotOrientation = new Quaternion();
const forward = new Vector3(0, 0, -1);
const interceptPoint = new Vector3();
const beamRay = new Ray();
const beamPoint = new Vector3();
const bowHeading = new Vector3();
const bowPosition = new Vector3();
const burstPosition = new Vector3();
const burstVelocity = new Vector3();
const proposedEnd = new Vector3();
const allyEnd = new Vector3();
const relativeShotEnd = new Vector3();
const spreadShots = SCATTER_PATTERN.map(() => new Vector3());
const emsIntercept = new Vector3();
const emsShotEnd = new Vector3();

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
}

function worldMount(offset, pose, scale) {
  return mount.fromArray(offset).multiplyScalar(scale).applyQuaternion(pose.orientation).add(pose.position);
}

function weaponObstruction(flight, from, to, traceHull, warship, coverPadding = 0, hullPosition = warship.scout.position) {
  const { scout, ship, bayShutter } = warship;
  let blocked = traceHull(from, to, 0, hullPosition, scout.orientation, ship, bayShutter?.closed);
  for (const other of flight.warships) {
    if (!isActiveWarship(other) || other === warship) continue;
    const hull = traceHull(from, to, 0, other.scout.position, other.scout.orientation, other.ship, other.bayShutter?.closed);
    if (hull !== null && (blocked === null || hull < blocked)) blocked = hull;
  }
  const cover = traceDebris(flight.debris, from, to, coverPadding);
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
      if (traceMovingSphere(from, to, scout.position, allyEnd, shield.radius + padding) !== null) return true;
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

export function holdFireForEms(warship, timeToStop) {
  if (warship.emsTimeToPulse === null || timeToStop + EMS_FIRE_MARGIN < warship.emsTimeToPulse) return false;
  warship.emsHoldRemaining = FIRE_CHECK_INTERVAL + .05;
  return true;
}

function batteryShouldHold(flight, warship, battery, defense, muzzle, lifetime, delay, traceHull) {
  const count = battery.duration && defense.phase === 'burst'
    ? defense.beams.filter((beam) => !beam.damageDealt && defense.mounts.includes(beam.index)).length : defense.mounts.length;
  const salvos = Math.ceil(flight.integrity / count);
  const available = battery.duration ? 1 : defense.phase === 'idle' ? battery.shots : defense.roundsLeft;
  if (salvos > available) return holdFireForEms(warship, Infinity);

  sight.subVectors(flight.position, muzzle).addScaledVector(flight.velocity, delay);
  const arrival = battery.speed ? interceptTime(sight, flight.velocity, battery.speed) : 0;
  if (arrival === null || arrival > lifetime) return holdFireForEms(warship, Infinity);
  const time = delay + arrival + (salvos - 1) * (battery.interval ?? 0);
  if (holdFireForEms(warship, time)) return true;
  emsIntercept.copy(flight.position).addScaledVector(flight.velocity, delay + arrival);
  return weaponObstruction(flight, muzzle, emsIntercept, traceHull, warship) !== null && holdFireForEms(warship, Infinity);
}

function missesEms(flight, warship, from, velocity, lifetime, padding) {
  if (warship.emsTimeToPulse === null) return false;
  const time = Math.min(lifetime, Math.max(0, warship.emsTimeToPulse - EMS_FIRE_MARGIN));
  emsShotEnd.copy(from).addScaledVector(velocity, time);
  emsIntercept.copy(flight.position).addScaledVector(flight.velocity, time);
  return traceMovingSphere(from, emsShotEnd, flight.position, emsIntercept, padding) === null && holdFireForEms(warship, Infinity);
}

function selectMounts(flight, warship, defense, battery, offsets, limit, traceHull) {
  const { scout, ship } = warship;
  const { position } = flight;
  // Prefer the nearest unobstructed mounts, so a salvo follows the side facing the player.
  const candidates = [];
  for (const [index, offset] of offsets.entries()) {
    if (!moduleOnline(warship, batteryTargetId(battery.id, index))) continue;
    worldMount(offset, scout, ship.scale ?? 1);
    if (weaponObstruction(flight, mount, position, traceHull, warship) === null) {
      candidates.push({ index, distance: mount.distanceToSquared(position) });
    }
  }
  candidates.sort((left, right) => left.distance - right.distance);
  defense.mounts.length = 0;
  for (const candidate of candidates.slice(0, limit)) defense.mounts.push(candidate.index);
}

function aimBeam(flight, { from, to }, direction, range, traceHull, warship, coverPadding = 0, hullPosition) {
  beamRay.origin.copy(from);
  beamRay.direction.copy(direction);
  to.copy(from).addScaledVector(direction, range);
  const blocked = weaponObstruction(flight, from, to, traceHull, warship, coverPadding, hullPosition);
  if (blocked !== null) to.lerp(from, 1 - blocked);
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
  beam.from.copy(position).addScaledVector(beam.direction, 9);
  beam.to.copy(beam.from).addScaledVector(beam.direction, INTERCEPTOR_BEAM_RANGE);
  const blocked = traceObstruction(beam.from, beam.to);
  if (blocked !== null) beam.to.lerp(beam.from, 1 - blocked);
  if (beam.warning) return false;
  if (hitPlayerBeam) return hitPlayerBeam(flight, beam, .8, 'interceptor-beam', 1, null, interceptor);
  beamRay.origin.copy(beam.from);
  beamRay.direction.copy(beam.direction);
  return beamHit(flight, beam, torpedoRadius + .8, blocked === null);
}

function openingVolleyWaiting(flight, warship) {
  return warship.openingVolleyPending && flight.time + SHIELD_EPSILON < flight.nextOpeningVolleyAt;
}

function recordOpeningVolley(flight, warship) {
  if (!warship.openingVolleyPending) return;
  warship.openingVolleyPending = false;
  flight.nextOpeningVolleyAt = flight.time + flight.mission.openingVolleyInterval;
}

function advanceBowDefense(flight, warship, dt, traceHull, torpedoRadius, hitPlayerBeam) {
  const { bowDefense, scout, ship } = warship;
  const { position } = flight;
  const bow = ship.bowBeam;
  if (!bow || !moduleOnline(warship, bow.targetId)) return false;
  bowDefense.timer = Math.max(0, bowDefense.timer - dt);
  worldMount(bow.muzzle, scout, ship.scale ?? 1);
  bowHeading.copy(forward).applyQuaternion(scout.orientation);
  const offset = sight.subVectors(position, mount);
  const distanceSq = offset.lengthSq();
  const hasContact = scout.detectedPlayer && !scout.coveredByDebris && distanceSq <= bow.range ** 2;
  if (scout.obscuredBySmoke && (bowDefense.phase === 'tracking' || bowDefense.phase === 'locked')) {
    bowDefense.phase = 'idle';
    bowDefense.timer = 0;
    bowDefense.beam = null;
    return false;
  }

  if (bowDefense.phase === 'idle') {
    // Wait until the hull can line up within the tracking portion of the charge.
    const alignment = Math.max(bow.facingDot, Math.cos(bow.turnRate * bow.trackingTime));
    if (bowDefense.timer > 1e-8 || !hasContact || scout.phase !== 'cruise' || offset.dot(bowHeading) < alignment * Math.sqrt(distanceSq)) return false;
  }

  if (warship.emsTimeToPulse !== null) {
    const phase = bowDefense.phase;
    const delay = phase === 'idle' ? bow.trackingTime + bow.lockTime
      : phase === 'tracking' ? bowDefense.timer + bow.lockTime : phase === 'locked' ? bowDefense.timer : 0;
    emsIntercept.copy(position).addScaledVector(flight.velocity, delay);
    const canStop = flight.integrity <= bow.damage && !bowDefense.beam?.damageDealt &&
      weaponObstruction(flight, mount, emsIntercept, traceHull, warship) === null;
    if (holdFireForEms(warship, canStop ? delay : Infinity)) {
      bowDefense.timer = phase === 'burst' ? bow.cooldown : FIRE_CHECK_INTERVAL;
      bowDefense.phase = 'idle';
      bowDefense.beam = null;
      return false;
    }
  }

  proposedEnd.copy(mount).addScaledVector(bowHeading, bow.range);
  if (allyInShotPath(flight, warship, mount, proposedEnd, 0, traceHull, bow.radius)) {
    bowDefense.timer = bowDefense.phase === 'burst' ? bow.cooldown : FIRE_CHECK_INTERVAL;
    bowDefense.phase = 'idle';
    bowDefense.beam = null;
    return false;
  }

  if (bowDefense.phase === 'idle') {
    bowDefense.phase = 'tracking';
    bowDefense.timer = bow.trackingTime;
    bowDefense.beam = { from: new Vector3(), to: new Vector3(), hit: false, damageDealt: false, warning: true };
  } else if (bowDefense.phase === 'tracking') {
    if (!hasContact) {
      bowDefense.phase = 'idle';
      bowDefense.timer = 0;
      bowDefense.beam = null;
      return false;
    }
    if (bowDefense.timer <= 1e-8) {
      bowDefense.phase = 'locked';
      bowDefense.timer = bow.lockTime;
    }
  } else if (bowDefense.timer <= 1e-8) {
    if (bowDefense.phase === 'burst') {
      bowDefense.phase = 'idle';
      bowDefense.timer = bow.cooldown;
      bowDefense.beam = null;
      return false;
    }
    if (!openingVolleyWaiting(flight, warship)) {
      bowDefense.phase = 'burst';
      bowDefense.timer = bow.firingTime;
      bowDefense.beam.warning = false;
    }
  }

  const beam = bowDefense.beam;
  beam.from.copy(mount);
  bowPosition.copy(scout.position);
  if (bowDefense.phase === 'locked') {
    beam.from.addScaledVector(scout.velocity, bowDefense.timer);
    bowPosition.addScaledVector(scout.velocity, bowDefense.timer);
  }
  aimBeam(flight, beam, bowHeading, bow.range, traceHull, warship, bow.radius, bowPosition);
  if (beam.warning) return false;
  const hit = hitPlayerBeam ? hitPlayerBeam(flight, beam, bow.radius, 'bow-beam', bow.damage, warship)
    : beamHit(flight, beam, torpedoRadius + bow.radius, false);
  if (!hit && holdFireForEms(warship, Infinity)) {
    bowDefense.timer = FIRE_CHECK_INTERVAL;
    bowDefense.phase = 'idle';
    bowDefense.beam = null;
    return false;
  }
  recordOpeningVolley(flight, warship);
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
      if (!moduleOnline(warship, batteryTargetId(battery.id, defense.mounts[index]))) defense.mounts.splice(index, 1);
    }
  }
  if (defense.phase !== 'idle' && (!inRange || defense.mounts.length === 0)) {
    defense.timer = defense.phase === 'burst' ? battery.cooldown : 0;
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
      if (flight.warships.length > 1) defense.timer = FIRE_CHECK_INTERVAL;
      return;
    }
    worldMount(offsets[defense.mounts[0]], scout, scale);
    if (warship.emsTimeToPulse !== null && batteryShouldHold(flight, warship, battery, defense, mount, lifetime ?? 0, battery.warning, traceHull)) {
      defense.timer = FIRE_CHECK_INTERVAL;
      defense.mounts.length = 0;
      return;
    }
    sight.copy(position).sub(mount).addScaledVector(velocity, battery.warning);
    const flightTime = battery.speed
      ? Math.min(lifetime, interceptTime(sight, velocity, battery.speed) ?? sight.length() / battery.speed) : 0;
    defense.aim.copy(position).addScaledVector(velocity, battery.warning + flightTime);
    defense.phase = 'tracking';
    defense.timer = battery.warning;
    defense.roundsLeft = warship.emsTimeToPulse !== null && !battery.duration
      ? Math.min(battery.shots, Math.ceil(flight.integrity / defense.mounts.length)) : battery.shots;
    if (battery.trackBurst) lockBurst(flight, defense);
    return;
  }

  if (warship.emsTimeToPulse !== null) {
    worldMount(offsets[defense.mounts[0]], scout, scale);
    const delay = battery.duration && defense.phase === 'burst' ? 0 : defense.timer;
    if (batteryShouldHold(flight, warship, battery, defense, mount, lifetime ?? 0, delay, traceHull)) {
      defense.timer = defense.phase === 'burst' ? battery.cooldown : FIRE_CHECK_INTERVAL;
      defense.phase = 'idle';
      defense.mounts.length = 0;
      defense.roundsLeft = 0;
      defense.beams = null;
      return 0;
    }
  }

  if (battery.duration) {
    if (defense.timer <= 0) {
      if (defense.phase === 'burst') {
        defense.phase = 'idle';
        defense.timer = battery.cooldown;
        defense.beams = null;
        return 0;
      }
      if (openingVolleyWaiting(flight, warship)) return 0;
      defense.phase = 'burst';
      defense.timer = battery.duration;
      defense.beams = defense.mounts.map((index) => ({
        index, from: new Vector3(), to: new Vector3(), hit: false, damageDealt: false,
      }));
    }
    if (defense.phase !== 'burst') return 0;
    let hits = 0;
    for (let index = defense.beams.length - 1; index >= 0; index--) {
      const beam = defense.beams[index];
      if (!defense.mounts.includes(beam.index)) {
        defense.beams.splice(index, 1);
        continue;
      }
      beam.from.copy(worldMount(offsets[beam.index], scout, scale));
      const direction = sight.subVectors(defense.aim, beam.from).normalize();
      proposedEnd.copy(beam.from).addScaledVector(direction, range);
      if (allyInShotPath(flight, warship, beam.from, proposedEnd, 0, traceHull)) {
        defense.beams.splice(index, 1);
        continue;
      }
      aimBeam(flight, beam, direction, range, traceHull, warship);
      const hit = hitPlayerBeam ? hitPlayerBeam(flight, beam, 1.5, 'ship-beam', 1, warship) : beamHit(flight, beam, radius);
      if (hit) hits++;
      else if (holdFireForEms(warship, Infinity)) defense.beams.splice(index, 1);
      if (flight.result) break;
    }
    if (defense.beams.length > 0) {
      recordOpeningVolley(flight, warship);
      openShieldForFire(shield, 2 * dt);
    }
    return hits;
  }

  if (defense.timer > 0 || (needsContact && openingVolleyWaiting(flight, warship))) return;
  let fired = false;
  for (const index of defense.mounts) {
    worldMount(offsets[index], scout, scale);
    if (battery.trackBurst) aimBurst(battery, defense, mount, lifetime);
    sight.copy(defense.aim).sub(mount);
    if (sight.lengthSq() === 0 || traceHull(mount, defense.aim, 0, scout.position, scout.orientation, ship, bayShutter?.closed) !== null) continue;
    if (battery.spread) {
      shotOrientation.setFromUnitVectors(forward, sight.normalize());
      for (const [index, [x, y]] of SCATTER_PATTERN.entries()) {
        spreadShots[index].set(x * battery.spread, y * battery.spread, -1).setLength(battery.speed).applyQuaternion(shotOrientation);
      }
      if (missesEms(flight, warship, mount, spreadShots[0], lifetime, 9.5)) continue;
      if (spreadShots.some((pellet) => unsafeProjectile(flight, warship, mount, pellet, lifetime, traceHull))) continue;
      for (const pellet of spreadShots) addRound(rounds, battery.owner, mount, pellet, lifetime).warship = warship;
    } else {
      const fuseTime = battery.burstRadius ? Math.min(lifetime, sight.length() / battery.speed) : lifetime;
      shot.copy(sight).setLength(battery.speed);
      const padding = battery.burstRadius ?? battery.hitPadding ?? (battery.owner === 'point-defense' ? 5 : 7);
      if (missesEms(flight, warship, mount, shot, fuseTime, 2.5 + padding)) continue;
      if (unsafeProjectile(flight, warship, mount, shot, fuseTime, traceHull, battery.burstRadius)) continue;
      const round = addRound(rounds, battery.owner, mount, shot, fuseTime);
      round.warship = warship;
      if (battery.hitPadding !== undefined) round.hitPadding = battery.hitPadding;
      if (battery.burstRadius) round.burstRadius = battery.burstRadius;
    }
    fired = true;
  }
  if (!fired && flight.warships.length > 1) {
    defense.timer = defense.phase === 'burst' ? battery.cooldown : FIRE_CHECK_INTERVAL;
    defense.phase = 'idle';
    defense.roundsLeft = 0;
    defense.mounts.length = 0;
    return;
  }
  if (fired) {
    if (needsContact) recordOpeningVolley(flight, warship);
    openShieldForFire(shield);
  }
  defense.roundsLeft--;
  defense.phase = defense.roundsLeft > 0 ? 'burst' : 'idle';
  defense.timer = defense.roundsLeft > 0 ? battery.interval : battery.cooldown;
}

function fireInterceptBolt(flight, warship, target, range, traceHull, mine = false) {
  const { scout, ship, pointDefense } = warship;
  let mountIndex = -1;
  let earliest = Math.min(range / closeBattery.speed, mine ? target.field.detonatesAt - flight.time : target.lifetime);
  for (const [index, offset] of ship.pointDefense.entries()) {
    if (!moduleOnline(warship, batteryTargetId(closeBattery.id, index))) continue;
    worldMount(offset, scout, ship.scale ?? 1);
    const time = interceptTime(sight.subVectors(target.position, mount), target.velocity, closeBattery.speed);
    if (time === null || time >= earliest) continue;
    interceptPoint.copy(target.position).addScaledVector(target.velocity, time);
    if (mine && (mount.distanceToSquared(target.position) > range ** 2 || smokeObscures(flight.smoke, mount, target.position))) continue;
    if (weaponObstruction(flight, mount, interceptPoint, traceHull, warship) !== null) continue;
    shot.subVectors(interceptPoint, mount).setLength(closeBattery.speed);
    if (unsafeProjectile(flight, warship, mount, shot, closeBattery.lifetime, traceHull)) continue;
    earliest = time;
    mountIndex = index;
    pointDefense.aim.copy(interceptPoint);
  }
  if (mountIndex === -1) return false;

  worldMount(ship.pointDefense[mountIndex], scout, ship.scale ?? 1);
  const velocity = sight.subVectors(pointDefense.aim, mount).setLength(closeBattery.speed);
  const bolt = addRound(flight.rounds, 'intercept', mount, velocity, mine ? earliest + .04 : closeBattery.lifetime);
  bolt.target = target;
  bolt.mineTarget = mine;
  if (mine) target.defenseBolt = bolt;
  openShieldForFire(warship.shield);
  pointDefense.interceptBolt = bolt;
  pointDefense.phase = 'intercept';
  pointDefense.timer = .36;
  pointDefense.mounts.length = 0;
  pointDefense.mounts.push(mountIndex);
  return true;
}

function guardAgainstRounds(flight, warship, incomingRound, dt, traceHull) {
  const { scout, ship, pointDefense } = warship;
  if (pointDefense.phase === 'intercept') {
    pointDefense.timer = Math.max(0, pointDefense.timer - dt);
    if (pointDefense.timer > 0) return true;
    pointDefense.phase = 'idle';
    pointDefense.mounts.length = 0;
  }
  if (pointDefense.phase !== 'idle' || pointDefense.timer > 0 || pointDefense.interceptBolt) return false;

  const range = ship.projectileDefenseRange;
  if (range && incomingRound && scout.position.distanceToSquared(incomingRound.position) <= range ** 2 &&
    flight.rounds.includes(incomingRound) && fireInterceptBolt(flight, warship, incomingRound, range, traceHull)) return true;

  if (!flight.mines.length || pointDefense.nextMineScanAt > flight.time) return false;
  pointDefense.nextMineScanAt = flight.time + MINE_SCAN_INTERVAL;
  const detectionRange = MINE_DEFENSE_RANGE + (ship.shield?.radius ?? 220);
  for (const mine of flight.mines) {
    if (mine.defenseBolt || scout.position.distanceToSquared(mine.position) > detectionRange ** 2) continue;
    if (fireInterceptBolt(flight, warship, mine, MINE_DEFENSE_RANGE, traceHull, true)) return true;
  }
  return false;
}

const wreckStart = new Vector3();
const wreckEnd = new Vector3();
const wreckRelativeVelocity = new Vector3();
const wreckNormal = new Vector3();
const origin = new Vector3();

function predictWreckThreats(flight, warship, traceHull) {
  const { scout, ship, shield, bayShutter, moduleSuppression } = warship;
  const readyIn = shield && !shield.disabled ? Math.max(shield.suppressed, shield.overloadRemaining,
    moduleSuppression['shield-generator'] ?? 0) : Infinity;
  const threats = [];
  for (const piece of flight.debris) {
    wreckStart.subVectors(piece.position, scout.position);
    wreckRelativeVelocity.subVectors(piece.velocity, scout.velocity);
    if (wreckStart.dot(wreckRelativeVelocity) >= 0) continue;
    wreckEnd.copy(wreckStart).addScaledVector(wreckRelativeVelocity, WRECK_LOOKAHEAD);
    const shell = readyIn <= WRECK_LOOKAHEAD
      ? traceMovingSphere(wreckStart, wreckEnd, origin, origin, shield.radius + piece.radius) : null;
    if (readyIn === 0 && shell === null) continue;
    if (shell !== null && shell * WRECK_LOOKAHEAD >= readyIn) {
      wreckNormal.lerpVectors(wreckStart, wreckEnd, shell).normalize();
      const loss = debrisImpactStrength(piece.radius, Math.max(0, -wreckRelativeVelocity.dot(wreckNormal)));
      if (loss >= 1) threats.push({ piece, time: shell * WRECK_LOOKAHEAD, loss, shielded: true });
      continue;
    }
    // The swept hull test filters chunks that will pass clear of an exposed ship.
    const hull = traceHull(wreckStart, wreckEnd, piece.radius, undefined, scout.orientation, ship, bayShutter?.closed);
    if (hull === null) continue;
    const loss = debrisImpactStrength(piece.radius, wreckRelativeVelocity.length()) * ship.damageScale * .8;
    if (loss >= 3) threats.push({ piece, time: hull * WRECK_LOOKAHEAD, loss, shielded: false });
  }
  return threats;
}

function wreckThreatensShield(shield, threats) {
  let charge = shield.overloadRemaining > 0 ? shield.capacity : shield.charge;
  const reserve = Math.min(shield.capacity * WRECK_SHIELD_RESERVE, Math.max(0, charge - 6));
  let previous = Math.max(shield.overloadRemaining, shield.suppressed);
  const recharge = shield.smokeDrain > 0 ? 0 : shield.rechargeRate;
  for (const { time, loss, shielded } of threats) {
    if (!shielded) continue;
    charge = Math.min(shield.capacity, charge + Math.max(0, time - previous) * recharge) - loss;
    if (charge <= reserve) return true;
    previous = time;
  }
  return false;
}

function clearWreckWithBattery(flight, warship, threat, remainingHits, battery, offsets, traceHull) {
  const { scout, ship, bayShutter, wreckDefense } = warship;
  const { piece } = threat;
  const timeBudget = threat.time - .24 - (remainingHits - 1) * (WRECK_SHOT_INTERVAL + WRECK_SCAN_INTERVAL);
  const range = battery.id === 'point-defense' ? ship.closeRange ?? battery.range : battery.range;
  let earliest = Math.min(timeBudget, range / battery.speed);
  let mountIndex = -1;
  for (const [index, offset] of offsets.entries()) {
    if (!moduleOnline(warship, batteryTargetId(battery.id, index))) continue;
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
  openShieldForFire(warship.shield);
  return true;
}

function advanceWreckDefense(flight, warship, traceHull) {
  const { wreckDefense, scout, shield, ship } = warship;
  const time = flight.time;
  if (time >= wreckDefense.lastShotAt + .22) wreckDefense.phase = 'idle';
  if (!flight.debris.length) {
    wreckDefense.holdFire = false;
    return false;
  }
  if (time < wreckDefense.nextScanAt) return false;
  wreckDefense.nextScanAt = time + WRECK_SCAN_INTERVAL;
  const threats = predictWreckThreats(flight, warship, traceHull);
  wreckDefense.holdFire = threats.some((threat) => threat.shielded && threat.time <= WRECK_SHIELD_MARGIN);
  if (!threats.length || wreckDefense.holdFire || !scout.sensorsOnline || time < wreckDefense.lastShotAt + WRECK_SHOT_INTERVAL ||
    (warship.emsTimeToPulse !== null && warship.emsTimeToPulse <= WRECK_SHIELD_MARGIN)) return false;

  const committed = new Map();
  for (const round of flight.rounds) {
    if (round.wreckTarget) committed.set(round.wreckTarget, (committed.get(round.wreckTarget) ?? 0) + 1);
  }
  const unhandled = threats.filter(({ piece }) => (committed.get(piece) ?? 0) < piece.hitsLeft);
  unhandled.sort((a, b) => a.time - b.time);
  const clearForCharge = shield && !shield.disabled && wreckThreatensShield(shield, unhandled);
  unhandled.sort((a, b) => b.loss - a.loss || a.time - b.time);
  const cannon = ship.heavyCannons ? heavyBattery : mainBattery;
  const pointDefense = ship.rapidPointDefense ? rapidCloseBattery : closeBattery;
  for (const threat of unhandled) {
    if (threat.shielded && !clearForCharge) continue;
    const remainingHits = threat.piece.hitsLeft - (committed.get(threat.piece) ?? 0);
    if (clearWreckWithBattery(flight, warship, threat, remainingHits, cannon, ship.cannons, traceHull) ||
      clearWreckWithBattery(flight, warship, threat, remainingHits, pointDefense, ship.pointDefense, traceHull)) return true;
  }
  return false;
}

export function advanceDefense(flight, dt, traceHull, torpedoRadius, incomingRound, warship = flight.warships[0], hitPlayerBeam) {
  warship.emsHoldRemaining = warship.emsTimeToPulse === null ? 0 : Math.max(0, warship.emsHoldRemaining - dt);
  if (!isActiveWarship(warship)) return null;
  if (advanceWreckDefense(flight, warship, traceHull) || warship.wreckDefense.holdFire) {
    for (const defense of [warship.defense, warship.flakDefense, warship.scatterDefense, warship.pointDefense, warship.bowDefense, warship.beamDefense]) {
      if (!defense) continue;
      if (defense.phase === 'idle') defense.timer = Math.max(0, defense.timer - dt);
      else resetDefense(defense);
    }
    return null;
  }
  const { ship } = warship;
  if (ship.cannons.length) {
    const cannon = ship.heavyCannons ? heavyBattery : mainBattery;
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
  const pointDefense = ship.rapidPointDefense ? rapidCloseBattery : closeBattery;
  if (!guardAgainstRounds(flight, warship, incomingRound, dt, traceHull)) {
    advanceBattery(flight, warship, warship.pointDefense, ship.pointDefense, pointDefense, ship.closeRange ?? pointDefense.range,
      ship.pointDefenseSalvo ?? 1, false, dt, traceHull);
  }
  if (advanceBowDefense(flight, warship, dt, traceHull, torpedoRadius, hitPlayerBeam) && !hitPlayerBeam) {
    return { kind: 'bow-beam', damage: ship.bowBeam.damage };
  }
  if (flight.result || !warship.beamDefense) return null;
  const laser = ship.heavyCannons ? sternLaserBattery : beamBattery;
  const hits = advanceBattery(flight, warship, warship.beamDefense, ship.beams, laser, laser.range, ship.beamSalvo ?? 1,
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
