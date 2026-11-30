import { Quaternion, Vector3 } from 'three';
import { traceDebris } from './debris.js';
import { isActiveWarship } from './ships.js';
import { smokeObscures } from './smoke.js';

const LAUNCH_SPEED = 240;
const LAUNCH_TIME = .8;
const CHASE_SPEED = 135;
const CRUISE_INTERCEPT_SPEED = 460;
const GUARD_PATROL_SPEED = 108;
const GUARD_ENGAGE_RANGE = 1450;
const GUARD_LEASH = 1800;
const POINT_DEFENSE_PULSE = .16;
const POINT_DEFENSE_COOLDOWN = 1.35;
export const SCREEN_RADIUS = 4000;
const SCREEN_SIZE = 16;
const SCREEN_DEPTH = 1200;
const SCREEN_INNER_EDGE = SCREEN_RADIUS - SCREEN_DEPTH;
const SCREEN_OUTER_EDGE = SCREEN_RADIUS + SCREEN_DEPTH;
const SCREEN_ENGAGE_RANGE = 2400;
const SCREEN_LEASH = 2900;
const SCREEN_ENGAGEMENT_LIMIT = 2;
const CONTACT_MEMORY = 6;
const BREAK_OFF_RANGE = 135;
const FIRING_DISTANCE = 1550;
export const INTERCEPTOR_BEAM_RANGE = 2000;
const BEAM_WARNING_TIME = .8;
const BEAM_FIRE_TIME = .24;
const BEAM_COOLDOWN = 3.2;
const TURN_RATE = Math.PI * 1.3;
const EPSILON = 1e-8;

const desiredDirection = new Vector3();
const candidatePosition = new Vector3();
const clearanceDirection = new Vector3();
const relativeTargetPosition = new Vector3();
const relativeTargetVelocity = new Vector3();
const directionChange = new Quaternion();
const turn = new Quaternion();
const movementStart = new Vector3();
const turnDeflection = new Vector3();
const lastKnownRelative = new Vector3();
const patrolCenter = new Vector3();
const patrolPoint = new Vector3();
const homeOffset = new Vector3();
const screenCandidates = [];
const guardRoute = [
  [760, 220, 310], [280, 290, 730], [-620, 250, 540],
  [-760, 220, -310], [-280, 290, -730], [620, 250, -540],
];
const bypassPoints = [
  new Vector3(-720, 0, 0),
  new Vector3(720, 0, 0),
  new Vector3(0, -720, 0),
  new Vector3(0, 720, 0),
];
const goldenAngle = Math.PI * (3 - Math.sqrt(5));
const screenStations = Array.from({ length: SCREEN_SIZE }, (_, slot) => {
  // A golden-angle spiral distributes the stations across the full sphere.
  const y = 1 - 2 * (slot + .5) / SCREEN_SIZE;
  const ringRadius = Math.sqrt(1 - y * y);
  const angle = slot * goldenAngle;
  return new Vector3(ringRadius * Math.cos(angle), y, ringRadius * Math.sin(angle)).multiplyScalar(SCREEN_RADIUS);
});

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
    radius: 10,
    integrity: 2,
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

function createScreenInterceptor(home, slot, id) {
  const station = screenStations[slot];
  const tangent = new Vector3(-station.z, 0, station.x).setLength(260);
  const high = new Vector3().crossVectors(station, tangent).setLength(180);
  const waypoints = [tangent, high, tangent.clone().negate(), high.clone().negate()]
    .map((offset) => offset.clone().add(station).setLength(SCREEN_RADIUS).sub(station));
  const position = home.scout.position.clone().add(station).add(waypoints[0]);
  const direction = waypoints[1].clone().sub(waypoints[0]).normalize();
  const interceptor = createInterceptor(id, position, direction, waypoints);
  interceptor.screenShip = home;
  interceptor.screenSlot = slot;
  interceptor.nextWaypoint = 1;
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
  const carrier = warships.find((warship) => warship.squadron);
  if (!carrier) return [];
  const frigates = warships.filter(({ ship }) => ship.id === 'frigate');
  const guards = Array.from({ length: 8 }, (_, index) => {
    const home = (index >= 4 ? frigates[Math.floor((index - 4) * frigates.length / 4)] : null) ?? carrier;
    const altitude = index % 2 ? -1 : 1;
    const waypoints = guardRoute.map(([x, y, z]) => new Vector3(x, altitude * y, z));
    const start = (Math.floor(index / 2) + (altitude < 0 ? 3 : 0)) % waypoints.length;
    const next = (start + 1) % waypoints.length;
    const position = waypoints[start].clone().add(home.scout.position);
    const direction = waypoints[next].clone().sub(waypoints[start]).normalize();
    const guard = createInterceptor(`B${index + 1}`, position, direction, waypoints);
    guard.guardShip = home;
    guard.nextWaypoint = next;
    return guard;
  });
  return [...guards, ...screenStations.map((_, slot) => createScreenInterceptor(carrier, slot, `R${slot + 1}`))];
}

export function interceptorName(interceptor) {
  return `${interceptor.guardShip ? 'Guard' : 'Red screen'} ${interceptor.id}`;
}

function setPhase(interceptor, phase, duration = 0) {
  interceptor.phase = phase;
  interceptor.phaseRemaining = duration;
}

export function resetInterceptorBeam(interceptor) {
  if (!interceptor.beam) return;
  const pointDefense = interceptor.beam.pointDefense;
  interceptor.beam = null;
  interceptor.beamCooldown = pointDefense ? POINT_DEFENSE_COOLDOWN : BEAM_COOLDOWN;
  setPhase(interceptor, pointDefense ? 'patrol' : 'chase');
}

export function suppressInterceptorBeam(interceptor, duration) {
  interceptor.beamSuppression = duration;
  resetInterceptorBeam(interceptor);
}

export function interceptorCanIntercept(interceptor) {
  const { guardShip, screenShip, screenSlot, position, beam, beamCooldown, beamSuppression, phase } = interceptor;
  const home = guardShip ?? screenShip;
  if (!home || !isActiveWarship(home) || beamSuppression > EPSILON || beamCooldown > EPSILON || (beam && !beam.warning)) return false;
  if (guardShip) return position.distanceToSquared(home.scout.position) < GUARD_LEASH ** 2;
  return phase !== 'launch' && phase !== 'deploy' && phase !== 'return' &&
    positionInScreen(position, home, screenSlot);
}

export function fireInterceptorDefenseBeam(interceptor, origin, target, mineDefense = false) {
  const direction = target.clone().sub(origin);
  const muzzleOffset = Math.min(9, direction.length() * .5);
  direction.normalize();
  interceptor.beam = {
    direction, from: origin.clone().addScaledVector(direction, muzzleOffset), to: target.clone(),
    warning: false, hit: true, damageDealt: true, pointDefense: true, mineDefense,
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

function lockBeam(interceptor, position, velocity) {
  const direction = desiredDirection.subVectors(position, interceptor.position).addScaledVector(velocity, BEAM_WARNING_TIME).normalize();
  if (direction.dot(interceptor.direction) < .55) return false;
  interceptor.beam = {
    direction: direction.clone(), from: new Vector3(), to: new Vector3(), warning: true, hit: false, damageDealt: false,
  };
  setPhase(interceptor, 'beam-charge', BEAM_WARNING_TIME);
  return true;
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

function positionInScreen(position, home, slot) {
  homeOffset.subVectors(position, home.scout.position);
  const radiusSquared = homeOffset.lengthSq();
  return radiusSquared >= SCREEN_INNER_EDGE ** 2 && radiusSquared <= SCREEN_OUTER_EDGE ** 2 &&
    homeOffset.distanceToSquared(screenStations[slot]) <= SCREEN_LEASH ** 2;
}

function selectScreenInterceptors(interceptors, position) {
  screenCandidates.length = 0;
  for (const interceptor of interceptors) {
    const { screenShip, screenSlot, phase } = interceptor;
    if (!screenShip || !isActiveWarship(screenShip) || phase === 'launch' || phase === 'deploy' || phase === 'return') continue;
    if (!positionInScreen(position, screenShip, screenSlot) || !positionInScreen(interceptor.position, screenShip, screenSlot)) continue;
    const distance = interceptor.position.distanceTo(position);
    const following = interceptor.contact || interceptor.beam?.warning;
    if (distance > (following ? SCREEN_LEASH : SCREEN_ENGAGE_RANGE)) continue;
    interceptor.screenPriority = distance - (following ? 250 : 0);
    screenCandidates.push(interceptor);
  }
  screenCandidates.sort((a, b) => a.screenPriority - b.screenPriority);
  screenCandidates.length = Math.min(screenCandidates.length, SCREEN_ENGAGEMENT_LIMIT);
}

function stepRelativeInterceptor(interceptor, targetPosition, targetVelocity, scout, dt, traceSight, traceMovement, center, engage,
  playerTrackable, smokeBlocksSight) {
  interceptor.phaseRemaining = Math.max(0, interceptor.phaseRemaining - dt);
  interceptor.contactRemaining = Math.max(0, interceptor.contactRemaining - dt);
  interceptor.beamCooldown = Math.max(0, interceptor.beamCooldown - dt);

  const defensiveBeam = interceptor.beam?.pointDefense;
  if (defensiveBeam && interceptor.phaseRemaining <= EPSILON) resetInterceptorBeam(interceptor);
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

  if (interceptor.beam?.warning && smokeBlocksSight(interceptor.position, targetPosition)) resetInterceptorBeam(interceptor);
  if (interceptor.beam) {
    const { beam } = interceptor;
    turnTowards(interceptor, beam.direction, dt);
    const clear = move(interceptor, 0, dt, traceMovement);
    if (!clear || (interceptor.phaseRemaining <= EPSILON && !beam.warning)) resetInterceptorBeam(interceptor);
    else if (interceptor.phaseRemaining <= EPSILON) {
      beam.warning = false;
      setPhase(interceptor, 'beam-fire', BEAM_FIRE_TIME);
    }
    return;
  }

  const clearPath = playerTrackable && (screen ? distance <= SCREEN_LEASH : inBeamRange) &&
    !smokeBlocksSight(interceptor.position, targetPosition) && traceSight(interceptor.position, targetPosition, interceptor.radius) === null;
  interceptor.contact = clearPath ? 'own' : null;
  let destination = targetPosition;
  let visible = clearPath;
  if (interceptor.contact) {
    interceptor.lastContact.copy(targetPosition).add(scout.position);
    interceptor.contactRemaining = CONTACT_MEMORY;
  } else if (interceptor.contactRemaining > EPSILON) {
    lastKnownRelative.copy(interceptor.lastContact).sub(scout.position);
    if (interceptor.position.distanceToSquared(lastKnownRelative) > 24 ** 2) {
      interceptor.contact = 'search';
      destination = lastKnownRelative;
      visible = traceSight(interceptor.position, destination, interceptor.radius) === null;
    } else {
      interceptor.contactRemaining = 0;
    }
  }

  if (!interceptor.contact) {
    if (interceptor.phase !== 'patrol') setPhase(interceptor, 'patrol');
    patrol(interceptor, GUARD_PATROL_SPEED, dt, traceMovement, center, traceSight);
    return;
  }

  if (interceptor.phase !== 'chase') setPhase(interceptor, 'chase');
  if (clearPath && distance < BREAK_OFF_RANGE) {
    clearanceDirection.subVectors(interceptor.position, targetPosition).normalize();
    turnTowards(interceptor, clearanceDirection, dt);
    if (interceptor.direction.dot(clearanceDirection) > .5) move(interceptor, CHASE_SPEED, dt, traceMovement);
    return;
  }
  const waypoint = visible ? destination : bypassHull(interceptor, destination, traceSight);
  if (!waypoint) return;
  face(interceptor, waypoint, dt);
  if (clearPath && inBeamRange && interceptor.beamSuppression <= EPSILON &&
    interceptor.beamCooldown <= EPSILON && lockBeam(interceptor, targetPosition, targetVelocity)) return;
  if (!canPursue || (clearPath && distance <= FIRING_DISTANCE)) return;
  const approach = clearPath ? Math.min(1, (distance - FIRING_DISTANCE) / 1000) : 0;
  move(interceptor, CHASE_SPEED + (CRUISE_INTERCEPT_SPEED - CHASE_SPEED) * approach, dt, traceMovement);
}

const worldFrom = new Vector3();
const worldTo = new Vector3();
const escortFrom = new Vector3();
const escortTo = new Vector3();

export function advanceInterceptors(flight, dt, traceHull, traceHullMotion) {
  const { scout, ship, interceptors, bayShutter, debris, warships } = flight;
  if (!interceptors.length) return;
  const carrierAlive = isActiveWarship(warships[0]);
  const frameStart = carrierAlive ? scout.previousPosition : scout.position;
  relativeTargetPosition.subVectors(flight.position, scout.position);
  relativeTargetVelocity.copy(flight.velocity);
  if (carrierAlive) relativeTargetVelocity.sub(scout.velocity);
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
  for (const interceptor of interceptors) {
    const home = interceptor.guardShip ?? interceptor.screenShip;
    if (!home || isActiveWarship(home)) continue;
    let nearest = Infinity;
    for (const warship of warships) {
      if (!isActiveWarship(warship)) continue;
      const distance = interceptor.position.distanceToSquared(warship.scout.position);
      if (distance >= nearest) continue;
      nearest = distance;
      if (interceptor.guardShip) interceptor.guardShip = warship;
      else interceptor.screenShip = warship;
    }
    interceptor.contact = null;
    interceptor.contactRemaining = 0;
    interceptor.departure = null;
    resetInterceptorBeam(interceptor);
    setPhase(interceptor, 'patrol');
  }
  const playerTrackable = flight.torpedoSignature !== 'silent' ||
    warships.some((warship) => isActiveWarship(warship) && warship.scout.detectedPlayer);
  if (playerTrackable) selectScreenInterceptors(interceptors, flight.position);
  else screenCandidates.length = 0;
  for (const interceptor of interceptors) {
    const { guardShip, screenShip, screenSlot } = interceptor;
    const home = guardShip ?? screenShip;
    if (!home || !isActiveWarship(home)) continue;
    patrolCenter.subVectors(home.scout.position, scout.position);
    if (screenShip) patrolCenter.add(screenStations[screenSlot]);
    // Patrols follow the warship's translation while its hull rotates within that frame.
    interceptor.previousPosition.copy(interceptor.position);
    interceptor.previousDirection.copy(interceptor.direction);
    interceptor.position.sub(frameStart);
    movementStart.copy(interceptor.position);
    stepRelativeInterceptor(interceptor, relativeTargetPosition, relativeTargetVelocity, scout, dt, traceSight, traceMovement,
      patrolCenter, !screenShip || screenCandidates.includes(interceptor), playerTrackable, smokeBlocksSight);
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
