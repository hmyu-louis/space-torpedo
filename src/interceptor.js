import { Quaternion, Vector3 } from 'three';
import { advanceCarrierCombatPilot } from './carrier-interceptor-ai.js';
import { traceDebris } from './debris.js';
import { INTERCEPTOR_STATS } from './interceptor-spec.js';
import { LASER_PRE_AIM } from './laser.js';
import { isActiveWarship } from './ships.js';
import { smokeObscures } from './smoke.js';

const LAUNCH_SPEED = 240;
const LAUNCH_TIME = .8;
export { INTERCEPTOR_STATS };
const { chaseSpeed: CHASE_SPEED, maxSpeed: CRUISE_INTERCEPT_SPEED, turnRate: TURN_RATE,
  pulseTime: BEAM_FIRE_TIME, cooldown: BEAM_COOLDOWN,
  defensePulseTime: POINT_DEFENSE_PULSE, defenseCooldown: POINT_DEFENSE_COOLDOWN } = INTERCEPTOR_STATS;
const GUARD_PATROL_SPEED = 108;
const GUARD_ENGAGE_RANGE = 1450;
const GUARD_LEASH = 1800;
export const GUARD_STATION_RADIUS = 1000;
export const SCREEN_RADIUS = 2400;
export const SCREEN_GUARD_RADIUS = 2400;
export const MAX_ENGAGED_RED_SQUADRONS = 3;
const MEMBERS_PER_SQUADRON = 3;
const SCREEN_INNER_EDGE = Math.max(0, SCREEN_RADIUS - SCREEN_GUARD_RADIUS);
const SCREEN_OUTER_EDGE = SCREEN_RADIUS + SCREEN_GUARD_RADIUS;
const SCREEN_HANDOFF_MARGIN = 200 * Math.SQRT2;
const CONTACT_MEMORY = 6;
const BREAK_OFF_RANGE = 135;
export const INTERCEPTOR_BEAM_RANGE = INTERCEPTOR_STATS.beamRange;
const SCREEN_CONTACT_REACH = SCREEN_GUARD_RADIUS + INTERCEPTOR_BEAM_RANGE;
const EPSILON = 1e-8;

const desiredDirection = new Vector3();
const candidatePosition = new Vector3();
const clearanceDirection = new Vector3();
const relativeTargetPosition = new Vector3();
const directionChange = new Quaternion();
const turn = new Quaternion();
const movementStart = new Vector3();
const turnDeflection = new Vector3();
const lastKnownRelative = new Vector3();
const patrolCenter = new Vector3();
const patrolPoint = new Vector3();
const homeOffset = new Vector3();
const sectorOffset = new Vector3();
const screenSectors = [
  { name: 'Bow', axis: 'z', sign: -1 },
  { name: 'Stern', axis: 'z', sign: 1 },
  { name: 'Port', axis: 'x', sign: -1 },
  { name: 'Starboard', axis: 'x', sign: 1 },
  { name: 'Dorsal', axis: 'y', sign: 1 },
  { name: 'Ventral', axis: 'y', sign: -1 },
];
const OTHER_AXES = { x: ['y', 'z'], y: ['x', 'z'], z: ['x', 'y'] };
const screenCenters = screenSectors.map(({ axis, sign }) => {
  const center = new Vector3();
  center[axis] = sign * SCREEN_RADIUS;
  return center;
});
const bypassPoints = [
  new Vector3(-720, 0, 0),
  new Vector3(720, 0, 0),
  new Vector3(0, -720, 0),
  new Vector3(0, 720, 0),
];
const goldenAngle = Math.PI * (3 - Math.sqrt(5));
const screenStations = screenSectors.flatMap(({ axis, sign }) => Array.from({ length: MEMBERS_PER_SQUADRON }, (_, member) => {
  const angle = member * Math.PI * 2 / MEMBERS_PER_SQUADRON;
  const [horizontal, vertical] = OTHER_AXES[axis];
  const station = new Vector3();
  station[axis] = sign * SCREEN_RADIUS;
  station[horizontal] = Math.cos(angle) * 205;
  station[vertical] = Math.sin(angle) * 205;
  return station.setLength(SCREEN_RADIUS);
}));

function screenSectorIndex(slot) {
  return Math.floor(slot / MEMBERS_PER_SQUADRON);
}

function localPatrol(station, span) {
  const tangent = new Vector3(-station.z, 0, station.x);
  if (tangent.lengthSq() < EPSILON) tangent.set(1, 0, 0);
  tangent.setLength(span);
  const high = new Vector3().crossVectors(station, tangent).setLength(span * .7);
  return [tangent, high, tangent.clone().negate(), high.clone().negate()]
    .map((offset) => offset.add(station).setLength(station.length()).sub(station));
}

function createInterceptor(id, position, direction, waypoints) {
  return {
    id,
    position,
    previousPosition: position.clone(),
    direction,
    previousDirection: direction.clone(),
    driveSpeed: 0,
    rcsTurn: new Vector3(),
    rcsBrake: 0,
    contact: null,
    lastContact: new Vector3(),
    contactRemaining: 0,
    radius: INTERCEPTOR_STATS.radius,
    integrity: INTERCEPTOR_STATS.integrity,
    waypoints,
    nextWaypoint: 0,
    phase: 'patrol',
    phaseRemaining: 0,
    beam: null,
    beamCooldown: 0,
    beamSuppression: 0,
    nextMineScanAt: 0,
  };
}

const DUEL_TRACK_INTERVAL = .18;

export function createDogfightFighter(team, slot, position, targetPosition, random) {
  const direction = targetPosition.clone().sub(position).normalize();
  return {
    ...createInterceptor(`${team}-${slot + 1}`, position, direction, []),
    team, slot,
    phase: 'chase',
    velocity: new Vector3(),
    trackedPosition: targetPosition.clone(),
    targetPosition: targetPosition.clone(),
    targetVelocity: new Vector3(),
    avoidance: new Vector3(),
    trackIn: random() * DUEL_TRACK_INTERVAL,
    strafeSide: random() < .5 ? -1 : 1,
    preferredRange: 800 + 430 * random(),
    attackIn: 2 + 2.8 * random(),
  };
}

function createScreenInterceptor(home, slot, id) {
  const station = screenStations[slot];
  const waypoints = localPatrol(station, 135);
  const position = home.scout.position.clone().add(station);
  const direction = waypoints[0].clone().normalize();
  const interceptor = createInterceptor(id, position, direction, waypoints);
  interceptor.screenShip = home;
  interceptor.screenSlot = slot;
  interceptor.screenSector = screenSectorIndex(slot);
  interceptor.screenCenter = new Vector3();
  return interceptor;
}

export function vacantScreenSlot(interceptors, home) {
  let occupied = 0;
  for (const interceptor of interceptors) {
    if (interceptor.screenShip === home) occupied |= 1 << interceptor.screenSlot;
  }
  return screenStations.findIndex((_, slot) => !(occupied & (1 << slot)));
}

export function launchInterceptor(home, index, slot) {
  const interceptor = createScreenInterceptor(home, slot, `R${screenStations.length + index + 1}`);
  const launch = home.ship.interceptorLaunch;
  const { orientation, position } = home.scout;
  interceptor.position.fromArray(launch.origin);
  interceptor.position.x += launch.lanes[index];
  interceptor.position.applyQuaternion(orientation).add(position);
  interceptor.previousPosition.copy(interceptor.position);
  interceptor.direction.set(0, 0, 1).applyQuaternion(orientation);
  interceptor.previousDirection.copy(interceptor.direction);
  interceptor.departure = interceptor.direction.clone().multiplyScalar(950);
  setPhase(interceptor, 'launch', LAUNCH_TIME);
  return interceptor;
}

export function createInterceptorWing(warships) {
  const interceptors = [];
  for (const home of warships) {
    const count = home.ship.blueGuards ?? 0;
    for (let slot = 0; slot < count; slot++) {
      const y = 1 - 2 * (slot + .5) / count;
      const ringRadius = Math.sqrt(1 - y * y);
      const angle = slot * goldenAngle;
      const station = new Vector3(ringRadius * Math.cos(angle), y, ringRadius * Math.sin(angle)).multiplyScalar(GUARD_STATION_RADIUS);
      const patrol = localPatrol(station, 150);
      const direction = patrol[0].clone().normalize();
      const waypoints = patrol.map((offset) => offset.add(station));
      const position = home.scout.position.clone().add(station);
      const guard = createInterceptor(`B${interceptors.length + 1}`, position, direction, waypoints);
      guard.guardShip = home;
      interceptors.push(guard);
    }
  }
  const carrier = warships.find((warship) => warship.squadron);
  if (carrier) {
    for (const [slot] of screenStations.entries()) interceptors.push(createScreenInterceptor(carrier, slot, `R${slot + 1}`));
  }
  return interceptors;
}

export function interceptorName(interceptor) {
  if (interceptor.team) return `${interceptor.team === 'green' ? 'Green' : 'Red'} ${interceptor.slot + 1}`;
  const group = interceptor.guardShip ? 'Guard' : `Red ${screenSectors[interceptor.screenSector].name}`;
  return `${group} ${interceptor.id}`;
}

function setPhase(interceptor, phase, duration = 0) {
  interceptor.phase = phase;
  interceptor.phaseRemaining = duration;
}

export function resetInterceptorBeam(interceptor) {
  if (!interceptor.beam) return;
  const { pointDefense, warning } = interceptor.beam;
  const pending = interceptor.defenseAim;
  if (pending?.defended && pending.target.scatterVolley) pending.target.scatterVolley.interceptionsLeft++;
  if (pending && pending.target.laserAimUntil === pending.readyAt + 2 * EPSILON) delete pending.target.laserAimUntil;
  interceptor.defenseAim = null;
  interceptor.beam = null;
  if (!warning) interceptor.beamCooldown = pointDefense ? POINT_DEFENSE_COOLDOWN : BEAM_COOLDOWN;
  setPhase(interceptor, pointDefense ? 'patrol' : 'chase');
}

export function suppressInterceptorBeam(interceptor, duration) {
  interceptor.beamSuppression = duration;
  resetInterceptorBeam(interceptor);
}

export function interceptorCanIntercept(interceptor) {
  const { guardShip, screenShip, screenSector, position, beam, beamCooldown, beamSuppression, phase } = interceptor;
  const home = guardShip ?? screenShip;
  if (!home || !isActiveWarship(home) || beamSuppression > EPSILON || beamCooldown > EPSILON || beam) return false;
  if (guardShip) return position.distanceToSquared(home.scout.position) < GUARD_LEASH ** 2;
  return phase !== 'launch' && phase !== 'deploy' && phase !== 'return' &&
    homeOffset.subVectors(position, home.scout.position).distanceToSquared(screenCenters[screenSector]) <= SCREEN_GUARD_RADIUS ** 2;
}

export function fireInterceptorDefenseBeam(interceptor, origin, target, mineDefense = false) {
  const direction = target.clone().sub(origin);
  const muzzleOffset = Math.min(INTERCEPTOR_STATS.beamMuzzle, direction.length() * .5);
  direction.normalize();
  interceptor.beam = {
    direction, from: origin.clone().addScaledVector(direction, muzzleOffset), to: target.clone(),
    hit: true, damageDealt: true, pointDefense: true, mineDefense,
  };
  setPhase(interceptor, 'beam-intercept', POINT_DEFENSE_PULSE);
}

function face(interceptor, point, dt) {
  desiredDirection.subVectors(point, interceptor.position).normalize();
  if (desiredDirection.lengthSq() < EPSILON) return;
  turnTowards(interceptor, desiredDirection, dt);
}

function turnTowards(interceptor, direction, dt) {
  const angle = interceptor.direction.angleTo(direction);
  if (angle <= TURN_RATE * dt) {
    interceptor.direction.copy(direction);
    return;
  }

  directionChange.setFromUnitVectors(interceptor.direction, direction);
  turn.identity().slerp(directionChange, TURN_RATE * dt / angle);
  interceptor.direction.applyQuaternion(turn).normalize();
}

function move(interceptor, speed, dt, traceMovement) {
  candidatePosition.copy(interceptor.position).addScaledVector(interceptor.direction, speed * dt);
  confineScreenMovement(interceptor, candidatePosition);
  const targetGap = candidatePosition.distanceToSquared(relativeTargetPosition);
  if (targetGap < 60 ** 2 && targetGap < interceptor.position.distanceToSquared(relativeTargetPosition)) return false;
  if (traceMovement(interceptor.position, candidatePosition, interceptor.radius) === null) {
    interceptor.position.copy(candidatePosition);
    return true;
  }
  if (traceMovement(interceptor.position, interceptor.position, interceptor.radius) !== null) {
    // A rotating wing can sweep into a holding drone.
    clearanceDirection.copy(interceptor.position).normalize();
    candidatePosition.copy(interceptor.position).addScaledVector(clearanceDirection, CRUISE_INTERCEPT_SPEED * dt);
    confineScreenMovement(interceptor, candidatePosition);
    if (traceMovement(interceptor.position, candidatePosition, interceptor.radius) === null) {
      interceptor.position.copy(candidatePosition);
    }
  }
  return false;
}

function patrol(interceptor, speed, dt, traceMovement, center, traceSight) {
  const { waypoints } = interceptor;
  for (let count = 0; count < waypoints.length; count++) {
    patrolPoint.copy(waypoints[interceptor.nextWaypoint]);
    patrolPoint.add(center);
    if (interceptor.position.distanceToSquared(patrolPoint) >= 24 ** 2 &&
      traceSight(interceptor.position, patrolPoint, interceptor.radius) === null) {
      face(interceptor, patrolPoint, dt);
      move(interceptor, speed, dt, traceMovement);
      return;
    }
    interceptor.nextWaypoint = (interceptor.nextWaypoint + 1) % waypoints.length;
  }
}

function fireBeam(interceptor, direction) {
  interceptor.beam = {
    direction: direction.clone(), from: new Vector3(), to: new Vector3(), hit: false, damageDealt: false, warning: true,
  };
  setPhase(interceptor, 'beam-aim', interceptor.beamAimTime ?? LASER_PRE_AIM);
}

export function commitInterceptorOffense(interceptors) {
  for (const interceptor of interceptors) {
    if (!interceptor.combatFire) continue;
    interceptor.combatFire = false;
    if (!interceptor.beam && !interceptor.defenseAim && interceptor.beamSuppression <= EPSILON && interceptor.beamCooldown <= EPSILON) {
      fireBeam(interceptor, interceptor.direction);
    }
  }
}

function advanceOffensiveBeam(interceptor) {
  if (interceptor.phaseRemaining > EPSILON) return;
  if (interceptor.beam.warning) {
    interceptor.beam.warning = false;
    setPhase(interceptor, 'beam-fire', BEAM_FIRE_TIME);
  } else resetInterceptorBeam(interceptor);
}

function bypassHull(interceptor, target, traceSight) {
  let waypoint = null;
  let cost = Infinity;
  for (const candidate of bypassPoints) {
    if (traceSight(interceptor.position, candidate, interceptor.radius) !== null) continue;
    const blocked = traceSight(candidate, target, interceptor.radius) !== null;
    const distance = interceptor.position.distanceTo(candidate) + candidate.distanceTo(target);
    const score = distance + (blocked ? 1500 : 0);
    if (score < cost) {
      cost = score;
      waypoint = candidate;
    }
  }
  return waypoint;
}

function sectorProjection(offset, index) {
  const { axis, sign } = screenSectors[index];
  return offset[axis] * sign;
}

function confineScreenMovement(interceptor, point) {
  const { screenShip, screenCenter, phase } = interceptor;
  if (!screenShip || phase === 'launch' || phase === 'deploy') return;
  sectorOffset.copy(point).sub(screenCenter);
  if (sectorOffset.lengthSq() > SCREEN_GUARD_RADIUS ** 2) {
    point.copy(sectorOffset.setLength(SCREEN_GUARD_RADIUS - .01)).add(screenCenter);
  }
}

function updateScreenEngagement(flight, home, dt, playerTrackable) {
  const engagement = flight.redScreen ??= { home, sectors: [], lastContact: new Vector3(), contactRemaining: 0 };
  if (engagement.home !== home) {
    engagement.home = home;
    engagement.sectors.length = 0;
    engagement.contactRemaining = 0;
  }
  engagement.contactRemaining = Math.max(0, engagement.contactRemaining - dt);
  homeOffset.subVectors(flight.position, home.scout.position);
  const distanceSquared = homeOffset.lengthSq();
  if (!playerTrackable || distanceSquared < SCREEN_INNER_EDGE ** 2 || distanceSquared > SCREEN_OUTER_EDGE ** 2) {
    engagement.sectors.length = 0;
    return engagement;
  }

  const eligible = new Set();
  for (const interceptor of flight.interceptors) {
    if (interceptor.screenShip !== home || interceptor.integrity <= 0 ||
        interceptor.phase === 'launch' || interceptor.phase === 'deploy') continue;
    const sector = interceptor.screenSector;
    if (homeOffset.distanceToSquared(screenCenters[sector]) <= SCREEN_CONTACT_REACH ** 2) eligible.add(sector);
  }
  // Projecting onto the sector axis ranks the stations by distance. Favor incumbents near a seam.
  const priority = (sector) => sectorProjection(homeOffset, sector) +
    (engagement.sectors.includes(sector) ? SCREEN_HANDOFF_MARGIN : 0);
  engagement.sectors = [...eligible].sort((a, b) => priority(b) - priority(a) || a - b).slice(0, MAX_ENGAGED_RED_SQUADRONS);
  return engagement;
}

const combatPoint = new Vector3();
const guardOffset = new Vector3();
const redGuard = { center: new Vector3(), velocity: null, radius: SCREEN_GUARD_RADIUS };

function moveCarrierCombatPilot(interceptor, flight, scout, center, traceMovement, canPursue, dt, movePilot) {
  const { screenShip, screenSector } = interceptor;
  if (screenShip) {
    redGuard.center.copy(screenShip.scout.previousPosition).add(screenCenters[screenSector]);
    redGuard.velocity = screenShip.scout.velocity;
  }
  const pilot = advanceCarrierCombatPilot(interceptor, flight, scout.velocity, dt, movePilot, screenShip ? redGuard : undefined);
  combatPoint.copy(pilot.position).sub(scout.position);
  if (screenShip) confineScreenMovement(interceptor, combatPoint);
  else {
    const reach = canPursue ? GUARD_LEASH - 1 : Math.min(GUARD_LEASH - 1, interceptor.position.distanceTo(center));
    combatPoint.copy(guardOffset.subVectors(combatPoint, center).clampLength(0, reach)).add(center);
  }
  if (traceMovement(interceptor.position, combatPoint, interceptor.radius) === null) interceptor.position.copy(combatPoint);
  combatPoint.copy(interceptor.position).add(scout.position);
  if (combatPoint.distanceToSquared(pilot.position) > EPSILON) {
    pilot.position.copy(combatPoint);
    pilot.velocity.subVectors(pilot.position, pilot.previousPosition).multiplyScalar(1 / dt).clampLength(0, CRUISE_INTERCEPT_SPEED);
  }
  interceptor.direction.set(0, 0, -1).applyQuaternion(pilot.orientation);
  interceptor.combatFire = pilot.input.fire && !interceptor.beam &&
    pilot.position.distanceToSquared(flight.position) <= INTERCEPTOR_BEAM_RANGE ** 2;
  return true;
}

function stepRelativeInterceptor(interceptor, targetPosition, scout, dt, traceSight, traceMovement, center, engage,
    playerTrackable, smokeBlocksSight, screenEngagement, flight, movePilot) {
  interceptor.phaseRemaining = Math.max(0, interceptor.phaseRemaining - dt);
  interceptor.contactRemaining = Math.max(0, interceptor.contactRemaining - dt);
  interceptor.beamCooldown = Math.max(0, interceptor.beamCooldown - dt);

  const defensiveBeam = interceptor.beam?.pointDefense;
  if (defensiveBeam && !interceptor.beam.warning && interceptor.phaseRemaining <= EPSILON) resetInterceptorBeam(interceptor);
  else if (!playerTrackable && interceptor.beam && !defensiveBeam) resetInterceptorBeam(interceptor);

  if (interceptor.phase === 'launch') {
    if (!move(interceptor, LAUNCH_SPEED, dt, traceMovement) || interceptor.phaseRemaining <= EPSILON) setPhase(interceptor, 'deploy');
    return;
  }

  const screen = Boolean(interceptor.screenShip);
  if (screen && (interceptor.phase === 'deploy' || !engage)) {
    const atStation = interceptor.position.distanceToSquared(center) <= 650 ** 2;
    if (!atStation || interceptor.departure) {
      if (interceptor.departure) {
        patrolPoint.copy(center).sub(screenStations[interceptor.screenSlot]).add(interceptor.departure);
        if (interceptor.position.distanceToSquared(patrolPoint) < 85 ** 2) interceptor.departure = null;
      } else {
        patrolPoint.copy(center);
      }
      if (!interceptor.beam?.pointDefense) resetInterceptorBeam(interceptor);
      if (interceptor.phase !== 'deploy') setPhase(interceptor, 'return');
      interceptor.contact = null;
      interceptor.contactRemaining = 0;
      const waypoint = traceSight(interceptor.position, patrolPoint, interceptor.radius) === null
        ? patrolPoint : bypassHull(interceptor, patrolPoint, traceSight);
      if (waypoint) {
        face(interceptor, waypoint, dt);
        move(interceptor, CRUISE_INTERCEPT_SPEED, dt, traceMovement);
      }
      return;
    }
    if (!interceptor.beam?.pointDefense) {
      resetInterceptorBeam(interceptor);
      interceptor.contact = null;
      interceptor.contactRemaining = 0;
      if (interceptor.phase !== 'patrol') setPhase(interceptor, 'patrol');
      patrol(interceptor, GUARD_PATROL_SPEED, dt, traceMovement, center, traceSight);
      return;
    }
  }

  const distance = interceptor.position.distanceTo(targetPosition);
  const inBeamRange = distance <= INTERCEPTOR_BEAM_RANGE;
  let canPursue = true;
  if (!screen) {
    const outsidePatrol = interceptor.position.distanceToSquared(center) >= GUARD_LEASH ** 2;
    const radius = interceptor.phase === 'patrol' ? GUARD_ENGAGE_RANGE : GUARD_LEASH;
    canPursue = targetPosition.distanceToSquared(center) <= radius ** 2;
    if (outsidePatrol || (!canPursue && !inBeamRange && !interceptor.beam)) {
      interceptor.contact = null;
      interceptor.contactRemaining = 0;
      resetInterceptorBeam(interceptor);
      if (interceptor.phase !== 'patrol') setPhase(interceptor, 'patrol');
      patrol(interceptor, outsidePatrol ? CHASE_SPEED : GUARD_PATROL_SPEED, dt, traceMovement, center, traceSight);
      return;
    }
  }

  if (interceptor.beam && (interceptor.beam.pointDefense || !interceptor.combatPilot?.active)) {
    const { beam } = interceptor;
    turnTowards(interceptor, beam.direction, dt);
    const clear = move(interceptor, 0, dt, traceMovement);
    if (!clear) resetInterceptorBeam(interceptor);
    else if (!beam.pointDefense) advanceOffensiveBeam(interceptor);
    return;
  }
  if (interceptor.beam) advanceOffensiveBeam(interceptor);

  const clearPath = playerTrackable && (screen ? engage : inBeamRange) &&
    !smokeBlocksSight(interceptor.position, targetPosition) && traceSight(interceptor.position, targetPosition, interceptor.radius) === null;
  interceptor.contact = clearPath ? 'own' : null;
  let destination = targetPosition;
  let visible = clearPath;
  if (interceptor.contact) {
    interceptor.lastContact.copy(targetPosition).add(scout.position);
    interceptor.contactRemaining = CONTACT_MEMORY;
    if (screenEngagement) {
      screenEngagement.lastContact.copy(interceptor.lastContact);
      screenEngagement.contactRemaining = CONTACT_MEMORY;
    }
  } else {
    const memory = screenEngagement?.contactRemaining > interceptor.contactRemaining ? screenEngagement : interceptor;
    if (memory.contactRemaining > EPSILON) lastKnownRelative.copy(memory.lastContact).sub(scout.position);
    if (memory.contactRemaining > EPSILON && interceptor.position.distanceToSquared(lastKnownRelative) > 24 ** 2) {
      interceptor.contact = 'search';
      destination = lastKnownRelative;
      visible = traceSight(interceptor.position, destination, interceptor.radius) === null;
    } else {
      interceptor.contactRemaining = 0;
    }
  }

  if (!clearPath && interceptor.beam) {
    turnTowards(interceptor, interceptor.beam.direction, dt);
    if (!move(interceptor, 0, dt, traceMovement)) resetInterceptorBeam(interceptor);
    return;
  }
  if (!interceptor.contact) {
    if (interceptor.phase !== 'patrol') setPhase(interceptor, 'patrol');
    patrol(interceptor, GUARD_PATROL_SPEED, dt, traceMovement, center, traceSight);
    return;
  }

  if (!interceptor.beam && interceptor.phase !== 'chase') setPhase(interceptor, 'chase');
  if (clearPath && distance < BREAK_OFF_RANGE) {
    clearanceDirection.subVectors(interceptor.position, targetPosition).normalize();
    turnTowards(interceptor, clearanceDirection, dt);
    if (interceptor.direction.dot(clearanceDirection) > .5) move(interceptor, CHASE_SPEED, dt, traceMovement);
    return;
  }
  if (clearPath) return moveCarrierCombatPilot(interceptor, flight, scout, center, traceMovement, canPursue, dt, movePilot);
  const waypoint = visible ? destination : bypassHull(interceptor, destination, traceSight);
  if (!waypoint) return;
  face(interceptor, waypoint, dt);
  if (canPursue) move(interceptor, CHASE_SPEED, dt, traceMovement);
}

const duelUp = new Vector3(.15, 1, .26).normalize();
const duelHeading = new Vector3();
const duelSide = new Vector3();
const duelDrift = new Vector3();
const duelPath = new Vector3();
const duelAim = new Vector3();

function dogfightBeamAim(opponent, targetPosition) {
  // The emitter moves during pre-aim, so lead by relative velocity.
  return duelAim.subVectors(opponent.targetVelocity, opponent.velocity).multiplyScalar((opponent.beamAimTime ?? LASER_PRE_AIM) + .035)
    .add(targetPosition).sub(opponent.position);
}

export function advanceDogfightFighter(opponent, targetPosition, debris, arenaRadius, dt, random, canFire) {
  const { position, previousPosition, direction, previousDirection, velocity } = opponent;
  const { beamRange, beamRadius, beamMuzzle, maxSpeed } = INTERCEPTOR_STATS;
  opponent.beamCooldown = Math.max(0, opponent.beamCooldown - dt);
  opponent.attackIn -= dt;
  if (opponent.beam) {
    opponent.phaseRemaining -= dt;
    advanceOffensiveBeam(opponent);
  }

  previousPosition.copy(position);
  previousDirection.copy(direction);
  const covered = traceDebris(debris, position, targetPosition, beamRadius, dt);
  opponent.contact = covered ? 'search' : 'own';
  // Keep the last visible position while a wreck blocks tracking.
  opponent.trackIn -= dt;
  if (covered) opponent.trackIn = 0;
  else if (opponent.trackIn <= EPSILON) {
    opponent.trackedPosition.copy(targetPosition);
    opponent.trackIn += DUEL_TRACK_INTERVAL;
  }
  duelHeading.subVectors(opponent.trackedPosition, position);
  const distance = duelHeading.length();
  if (distance > EPSILON) duelHeading.divideScalar(distance);
  else duelHeading.copy(direction);
  duelSide.crossVectors(duelHeading, duelUp).normalize();
  const speed = velocity.length();
  const travel = speed > 60 ? duelDrift.copy(velocity).divideScalar(speed) : duelHeading;
  duelPath.copy(position).addScaledVector(travel, 200 + speed * 1.7);
  const hazard = traceDebris(debris, position, duelPath, opponent.radius + 30, dt);
  const obstruction = hazard ?? (covered && traceDebris(debris, position, opponent.trackedPosition, opponent.radius + 30, dt));
  desiredDirection.copy(duelHeading);
  if (obstruction) {
    const { piece } = obstruction;
    const side = duelPath.subVectors(position, piece.position).dot(duelSide);
    const passSide = Math.abs(side) > 8 ? Math.sign(side) : opponent.strafeSide;
    desiredDirection.copy(piece.position).addScaledVector(duelSide, passSide * (piece.radius + 140)).sub(position).normalize();
  }
  const avoiding = opponent.avoidance.lengthSq() > EPSILON;
  if (avoiding) desiredDirection.addScaledVector(opponent.avoidance, 1.3).normalize();
  else if (!obstruction && !covered && opponent.beamCooldown < .38) desiredDirection.copy(dogfightBeamAim(opponent, targetPosition)).normalize();
  if (!opponent.beam) turnTowards(opponent, desiredDirection, dt);
  opponent.rcsTurn.subVectors(direction, previousDirection).multiplyScalar(1 / (TURN_RATE * dt));

  const forwardSpeed = avoiding ? 0 : obstruction ? (hazard && hazard.fraction < .25 ? 0 : 200)
    : Math.max(-CHASE_SPEED, Math.min(maxSpeed, (distance - (covered ? 100 : opponent.preferredRange)) * .65));
  const forwardChange = forwardSpeed - velocity.dot(direction);
  const axialAcceleration = forwardChange < 0 ? 80 : maxSpeed / 2;
  velocity.addScaledVector(direction, Math.max(-axialAcceleration * dt, Math.min(axialAcceleration * dt, forwardChange)));
  const strafeSpeed = obstruction ? 0 : opponent.beamCooldown > 0 ? 160 : 90;
  duelDrift.copy(direction).multiplyScalar(velocity.dot(direction)).addScaledVector(duelSide, strafeSpeed * opponent.strafeSide)
    .sub(velocity).clampLength(0, 38 * dt);
  velocity.add(duelDrift).clampLength(0, maxSpeed);
  if (avoiding) {
    velocity.clampLength(0, Math.max(0, speed - 150 * dt));
    velocity.addScaledVector(opponent.avoidance, 52 * dt);
    duelDrift.addScaledVector(opponent.avoidance, 52 * dt);
  }
  opponent.rcsTurn.addScaledVector(duelDrift, .7 / (38 * dt)).clampLength(0, 1);
  opponent.rcsBrake = forwardChange < 0 ? Math.min(1, -forwardChange / 80) : 0;
  opponent.driveSpeed = forwardChange > 0 ? velocity.length() : 0;
  position.addScaledVector(velocity, dt).clampLength(0, arenaRadius);
  if (position.lengthSq() >= arenaRadius ** 2 - EPSILON && velocity.dot(position) > 0) {
    velocity.projectOnPlane(duelHeading.copy(position).normalize());
  }

  if (covered || avoiding || opponent.beam || opponent.beamCooldown > EPSILON || opponent.attackIn > 0) return;
  const aim = dogfightBeamAim(opponent, targetPosition);
  const forward = aim.dot(direction);
  const offAxis = aim.lengthSq() - forward ** 2;
  if (forward > beamMuzzle && forward <= beamRange + beamMuzzle && offAxis <= ((opponent.radius + beamRadius) * .72) ** 2 && canFire(opponent)) {
    fireBeam(opponent, direction);
    opponent.attackIn = (opponent.beamAimTime ?? LASER_PRE_AIM) + BEAM_FIRE_TIME + BEAM_COOLDOWN + .2 + 1.4 * random();
    opponent.strafeSide *= -1;
  }
}

const worldFrom = new Vector3();
const worldTo = new Vector3();
const escortFrom = new Vector3();
const escortTo = new Vector3();

function nearestActiveWarship(warships, position) {
  let nearest = Infinity;
  let home;
  for (const warship of warships) {
    if (!isActiveWarship(warship)) continue;
    const distance = position.distanceToSquared(warship.scout.position);
    if (distance >= nearest) continue;
    nearest = distance;
    home = warship;
  }
  return home;
}

export function advanceInterceptors(flight, dt, traceHull, traceHullMotion, movePilot) {
  const { scout, ship, interceptors, bayShutter, debris, warships } = flight;
  if (!interceptors.length) return;
  const carrierAlive = isActiveWarship(warships[0]);
  const frameStart = carrierAlive ? scout.previousPosition : scout.position;
  relativeTargetPosition.subVectors(flight.position, scout.position);
  const traceCover = (from, to, padding, duration, hull) => {
    worldFrom.copy(from).add(duration ? frameStart : scout.position);
    worldTo.copy(to).add(scout.position);
    const cover = traceDebris(debris, worldFrom, worldTo, padding, 0, duration);
    let first = Math.min(hull ?? Infinity, cover?.fraction ?? Infinity);
    for (let index = 1; index < warships.length; index++) {
      const escort = warships[index];
      if (!isActiveWarship(escort)) continue;
      const pose = escort.scout;
      const hit = duration
        ? traceHullMotion(escortFrom.copy(worldFrom).sub(pose.previousPosition), escortTo.copy(worldTo).sub(pose.position),
          padding, pose.previousOrientation, pose.orientation, escort.ship, escort.bayShutter?.closed)
        : traceHull(worldFrom, worldTo, padding, pose.position, pose.orientation, escort.ship, escort.bayShutter?.closed);
      if (hit !== null) first = Math.min(first, hit);
    }
    if (duration && flight.capital) {
      const hit = traceHullMotion(escortFrom.copy(worldFrom).sub(flight.previousPosition), escortTo.copy(worldTo).sub(flight.position),
        padding, flight.previousOrientation, flight.orientation, flight.capital.ship);
      if (hit !== null) first = Math.min(first, hit);
    }
    return Number.isFinite(first) ? first : null;
  };
  const traceSight = (from, to, padding) =>
    traceCover(from, to, padding, 0,
      carrierAlive ? traceHull(from, to, padding, undefined, scout.orientation, ship, bayShutter?.closed) : null);
  const traceMovement = (from, to, padding) =>
    traceCover(from, to, padding, dt, carrierAlive
      ? traceHullMotion(from, to, padding, scout.previousOrientation, scout.orientation, ship, bayShutter?.closed) : null);
  const smokeBlocksSight = (from, to) => flight.smoke.length > 0 && smokeObscures(flight.smoke,
    worldFrom.copy(from).add(scout.position), worldTo.copy(to).add(scout.position));
  const previousScreenHome = interceptors.find(({ screenShip }) => screenShip)?.screenShip;
  const screenHome = previousScreenHome && (isActiveWarship(previousScreenHome) ? previousScreenHome
    : nearestActiveWarship(warships, previousScreenHome.scout.position));
  for (const interceptor of interceptors) {
    interceptor.previousPosition.copy(interceptor.position);
    interceptor.previousDirection.copy(interceptor.direction);
    interceptor.combatFire = false;
    const home = interceptor.guardShip ?? interceptor.screenShip;
    if (!home || isActiveWarship(home)) continue;
    const nextHome = interceptor.screenShip ? screenHome : nearestActiveWarship(warships, interceptor.position);
    if (!nextHome) continue;
    if (interceptor.screenShip) interceptor.screenShip = nextHome;
    else interceptor.guardShip = nextHome;
    interceptor.contact = null;
    interceptor.contactRemaining = 0;
    interceptor.departure = null;
    if (interceptor.combatPilot) interceptor.combatPilot.active = false;
    resetInterceptorBeam(interceptor);
    setPhase(interceptor, interceptor.screenShip ? 'deploy' : 'patrol');
  }
  const playerTrackable = flight.torpedoSignature !== 'silent' ||
    warships.some((warship) => isActiveWarship(warship) && warship.scout.detectedPlayer);
  const engagement = screenHome ? updateScreenEngagement(flight, screenHome, dt, playerTrackable) : null;
  if (!engagement && flight.redScreen) flight.redScreen.sectors.length = 0;
  for (const interceptor of interceptors) {
    const { guardShip, screenShip, screenSlot } = interceptor;
    const home = guardShip ?? screenShip;
    if (!home || !isActiveWarship(home)) continue;
    patrolCenter.subVectors(home.scout.position, scout.position);
    if (screenShip) {
      interceptor.screenCenter.copy(patrolCenter).add(screenCenters[interceptor.screenSector]);
      patrolCenter.add(screenStations[screenSlot]);
    }
    const engage = !screenShip || (screenShip === screenHome && engagement.sectors.includes(interceptor.screenSector));
    // Patrols follow the warship's translation while its hull rotates within that frame.
    interceptor.position.sub(frameStart);
    movementStart.copy(interceptor.position);
    const learned = stepRelativeInterceptor(interceptor, relativeTargetPosition, scout, dt, traceSight, traceMovement,
      patrolCenter, engage, playerTrackable, smokeBlocksSight, screenShip && engage ? engagement : null, flight, movePilot);
    if (!learned && interceptor.combatPilot) interceptor.combatPilot.active = false;
    if (dt > 0) {
      const speed = interceptor.position.distanceTo(movementStart) / dt;
      const braking = (interceptor.driveSpeed - speed) / (dt * 175);
      interceptor.rcsBrake = Math.min(1, Math.max(braking, interceptor.rcsBrake - dt * 3.2, 0));
      interceptor.driveSpeed = speed;
      turnDeflection.subVectors(interceptor.direction, interceptor.previousDirection).multiplyScalar(1 / (TURN_RATE * dt));
      if (turnDeflection.lengthSq() > .0064) interceptor.rcsTurn.copy(turnDeflection).clampLength(0, 1);
      else interceptor.rcsTurn.multiplyScalar(Math.max(0, 1 - dt * 9));
    }
    interceptor.position.add(scout.position);
  }
}

const relativeStart = new Vector3();
const relativeChange = new Vector3();
const interceptorEnd = new Vector3();

export function traceInterceptors(interceptors, from, to, padding, moving = true, stepFraction = 1) {
  let nearest = null;
  let earliest = Infinity;
  for (const interceptor of interceptors) {
    const start = moving ? interceptor.previousPosition : interceptor.position;
    const end = moving && stepFraction < 1
      ? interceptorEnd.lerpVectors(start, interceptor.position, stepFraction) : interceptor.position;
    const fraction = traceMovingSphere(from, to, start, end, interceptor.radius + padding);
    if (fraction === null || fraction >= earliest) continue;
    earliest = fraction;
    nearest = interceptor;
  }
  return nearest ? { fraction: earliest, interceptor: nearest } : null;
}

export function traceMovingSphere(from, to, previousPosition, position, radius) {
  relativeStart.subVectors(from, previousPosition);
  relativeChange.subVectors(to, position).sub(relativeStart);

  const c = relativeStart.lengthSq() - radius ** 2;
  if (c <= 0) return 0;

  const a = relativeChange.lengthSq();
  const b = relativeStart.dot(relativeChange);
  const discriminant = b ** 2 - a * c;
  if (a <= EPSILON || b >= 0 || discriminant < 0) return null;

  const fraction = c / (-b + Math.sqrt(discriminant));
  return fraction <= 1 ? fraction : null;
}
