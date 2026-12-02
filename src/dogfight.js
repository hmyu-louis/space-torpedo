import { Matrix4, Quaternion, Vector3 } from 'three';
import { advanceDebris, deflectGentleContact, traceDebris } from './debris.js';
import { INTERCEPTOR_STATS, advanceDogfightFighter, createDogfightFighter, traceMovingSphere } from './interceptor.js';

const EPSILON = 1e-8;
const UP = new Vector3(0, 1, 0);
const ROLL_AXIS = new Vector3(0, 0, 1);
const VIEW_MATRIX = new Matrix4();
const LOOK_POINT = new Vector3();
const MUZZLE = new Vector3();
const AIM_END = new Vector3();
const OFFSET = new Vector3();
const RELATIVE_VELOCITY = new Vector3();
const WINGMAN_OFFSETS = { 3: [-750, 0, 750], 4: [-950, -550, 550, 950] };

export function dogfightSize(value) {
  const size = Number(value);
  return Number.isInteger(size) && size >= 1 && size <= 4 ? size : 1;
}

function updateOrientation(fighter) {
  LOOK_POINT.copy(fighter.position).add(fighter.direction);
  fighter.orientation.setFromRotationMatrix(VIEW_MATRIX.lookAt(fighter.position, LOOK_POINT, UP));
  fighter.previousOrientation ??= fighter.orientation.clone();
}

function setStartingMotion(fighter, opponent, random, variation) {
  fighter.direction ??= new Vector3();
  fighter.direction.subVectors(opponent.position, fighter.position).normalize()
    .add(new Vector3((random() - .5) * .65 * variation, (random() - .5) * .65 * variation, 0)).normalize();
  updateOrientation(fighter);
  fighter.orientation.multiply(new Quaternion().setFromAxisAngle(ROLL_AXIS, (random() - .5) * Math.PI * variation));
  fighter.previousOrientation.copy(fighter.orientation);
  fighter.velocity.set((random() - .5) * 200, (random() - .5) * 200, (random() - .5) * 80)
    .addScaledVector(fighter.direction, 40 + random() * 110).multiplyScalar(variation);
}

export function createDogfight(state, { teamSize, spectator, startVariation = 0, pairStarts = false, random = Math.random } = {}) {
  teamSize = dogfightSize(teamSize);
  const green = [];
  const red = state.interceptors;
  const center = state.position.clone();
  state.team = 'green';
  state.slot = 0;
  state.id = 'green-1';
  state.radius = INTERCEPTOR_STATS.radius;
  const formation = pairStarts ? WINGMAN_OFFSETS[teamSize] : undefined;
  const lateralJitter = formation ? 250 : 1300;
  for (let slot = 0; slot < teamSize; slot++) {
    const start = center.clone();
    start.x += formation?.[slot] ?? (slot - (teamSize - 1) / 2) * 250;
    const opposite = start.clone().setZ(-start.z);
    if (startVariation) {
      const elevation = random() < .5 ? -1 : 1;
      start.x += (random() - .5) * lateralJitter * startVariation;
      opposite.x += (random() - .5) * lateralJitter * startVariation;
      start.y = elevation * (250 + 500 * random()) * startVariation;
      opposite.y = -elevation * (250 + 500 * random()) * startVariation;
      start.z *= 1 - startVariation + startVariation * (.78 + .46 * random());
      opposite.z *= 1 - startVariation + startVariation * (.78 + .46 * random());
    }
    if (slot === 0 && !spectator) {
      state.position.copy(start);
      state.previousPosition.copy(start);
      green.push(state);
    } else green.push(createDogfightFighter('green', slot, start, opposite, random));
    red.push(createDogfightFighter('red', slot, opposite, start, random));
  }
  for (let slot = 0; slot < teamSize; slot++) {
    const pair = [green[slot], red[slot]];
    for (const [index, fighter] of pair.entries()) {
      if (fighter !== state) fighter.orientation = new Quaternion();
      if (startVariation) setStartingMotion(fighter, pair[1 - index], random, startVariation);
      else if (fighter !== state) updateOrientation(fighter);
    }
  }
  // Every pilot starts in open space with an unobstructed route toward its counterpart.
  state.debris = state.debris.filter((piece) => green.every((fighter, slot) => {
    const other = red[slot];
    const clearance = (piece.radius + 420) ** 2;
    return piece.position.distanceToSquared(fighter.position) >= clearance &&
      piece.position.distanceToSquared(other.position) >= clearance &&
      !traceDebris([piece], fighter.position, other.position, INTERCEPTOR_STATS.radius + 20);
  }));
  return { teamSize, spectator: Boolean(spectator), green, red, followed: green[0], lostPlayer: false, random };
}

export function dogfightIsWatching(state) {
  return Boolean(state?.dogfight && state.dogfight.followed !== state);
}

export function cycleDogfightFighter(state, watching = dogfightIsWatching(state)) {
  if (!watching || state.dogfight.green.length < 2) return false;
  const { green, followed } = state.dogfight;
  state.dogfight.followed = green[(green.indexOf(followed) + 1) % green.length];
  return true;
}

export function traceDogfightBeam(state, shooter, from, to) {
  const { green, red } = state.dogfight;
  let contact = traceDebris(state.debris, from, to, INTERCEPTOR_STATS.beamRadius);
  for (const team of [green, red]) {
    for (const fighter of team) {
      if (fighter === shooter) continue;
      const fraction = traceMovingSphere(from, to, fighter.position, fighter.position, fighter.radius + INTERCEPTOR_STATS.beamRadius);
      if (fraction !== null && (!contact || fraction < contact.fraction)) contact = { fraction, interceptor: fighter };
    }
  }
  return contact;
}

function assignTarget(fighter, opponents) {
  const current = fighter.target;
  let distance = Infinity;
  let nearest = current;
  for (const opponent of opponents) {
    const range = fighter.position.distanceToSquared(opponent.position);
    if (range >= distance) continue;
    distance = range;
    nearest = opponent;
  }
  const target = opponents.includes(current) && fighter.position.distanceToSquared(current.position) <= distance * 1.44
    ? current : nearest;
  if (target !== current) {
    fighter.target = target;
    fighter.trackIn = 0;
    fighter.trackedPosition.copy(target.position);
  }
  fighter.targetPosition.copy(target.position);
  fighter.targetVelocity.copy(target.velocity);
}

function steerClear(fighter, fighters) {
  let soonest = 1.55;
  fighter.avoidance.set(0, 0, 0);
  for (const other of fighters) {
    if (other === fighter) continue;
    OFFSET.subVectors(other.position, fighter.position);
    RELATIVE_VELOCITY.subVectors(fighter.velocity, other.velocity);
    const projection = OFFSET.dot(RELATIVE_VELOCITY);
    if (projection <= EPSILON) continue;
    const time = projection / RELATIVE_VELOCITY.lengthSq();
    if (time >= soonest || OFFSET.addScaledVector(RELATIVE_VELOCITY, -time).lengthSq() > 45 ** 2) continue;
    soonest = time;
    fighter.avoidance.copy(OFFSET).negate();
    if (fighter.avoidance.lengthSq() < 1) fighter.avoidance.crossVectors(fighter.direction, UP);
    fighter.avoidance.normalize();
  }
}

export function advanceDogfight(state, dt, firePlayer) {
  const { green, red, followed, random } = state.dogfight;
  const fighters = [...green, ...red];
  for (const fighter of fighters) {
    if (fighter === state || fighter.pilotControlled) continue;
    assignTarget(fighter, fighter.team === 'green' ? red : green);
    steerClear(fighter, fighters);
  }
  for (const fighter of fighters) {
    if (fighter === state || fighter.pilotControlled) continue;
    fighter.previousOrientation.copy(fighter.orientation);
    advanceDogfightFighter(fighter, fighter.targetPosition, state.debris, state.mission.boundaryRadius, dt, random, (shooter) => {
      MUZZLE.copy(shooter.position).addScaledVector(shooter.direction, INTERCEPTOR_STATS.beamMuzzle);
      const range = OFFSET.subVectors(shooter.targetPosition, MUZZLE).dot(shooter.direction) + INTERCEPTOR_STATS.radius;
      AIM_END.copy(MUZZLE).addScaledVector(shooter.direction, Math.min(INTERCEPTOR_STATS.beamRange, range));
      const contact = traceDogfightBeam(state, shooter, MUZZLE, AIM_END);
      return !contact || Boolean(contact.interceptor && contact.interceptor.team !== shooter.team);
    });
    updateOrientation(fighter);
  }

  state.time += dt;
  advanceDebris(state.debris, dt);
  for (let index = state.interceptorWrecks.length - 1; index >= 0; index--) {
    const wreck = state.interceptorWrecks[index];
    wreck.remaining -= dt;
    if (wreck.remaining <= 0) state.interceptorWrecks.splice(index, 1);
  }
  for (const fighter of fighters) {
    if (fighter.integrity <= EPSILON) continue;
    const cover = traceDebris(state.debris, fighter.previousPosition, fighter.position, fighter.radius, -dt, 0);
    if (cover && !deflectGentleContact(fighter, cover.piece, fighter.radius)) {
      fighter.integrity = 0;
      fighter.lossCause = 'wreckage';
      fighter.position.lerpVectors(fighter.previousPosition, fighter.position, cover.fraction);
    }
    if (cover && fighter === state) state.lastDebrisBumpAt = state.time;
  }
  for (const [index, fighter] of fighters.entries()) {
    if (fighter.integrity <= 0) continue;
    OFFSET.subVectors(fighter.position, fighter.previousPosition);
    for (let otherIndex = index + 1; otherIndex < fighters.length; otherIndex++) {
      const other = fighters[otherIndex];
      if (other.integrity <= 0) continue;
      RELATIVE_VELOCITY.subVectors(other.position, other.previousPosition);
      if (traceMovingSphere(fighter.previousPosition, fighter.position, other.previousPosition, other.position, fighter.radius + other.radius) === null) continue;
      if (OFFSET.distanceToSquared(RELATIVE_VELOCITY) < (40 * dt) ** 2) continue;
      fighter.integrity = other.integrity = 0;
      fighter.lossCause = other.lossCause = 'collision';
      fighter.collisionPartner = other.id;
      other.collisionPartner = fighter.id;
      break;
    }
  }
  const shooters = fighters.filter((fighter) => fighter !== state && !fighter.pilotControlled && fighter.beam && fighter.integrity > EPSILON);
  if (state.integrity > EPSILON || state.dogfight.controlledRed) firePlayer?.();
  for (const shooter of shooters) {
    const { beam } = shooter;
    const { beamMuzzle, beamRange, beamDamage } = INTERCEPTOR_STATS;
    beam.from.copy(shooter.position).addScaledVector(beam.direction, beamMuzzle);
    beam.to.copy(beam.from).addScaledVector(beam.direction, beamRange);
    const contact = traceDogfightBeam(state, shooter, beam.from, beam.to);
    if (contact) beam.to.lerp(beam.from, 1 - contact.fraction);
    const target = contact?.interceptor;
    beam.hit = !beam.warning && Boolean(target && target.team !== shooter.team);
    if (!beam.hit || beam.damageDealt) continue;
    beam.damageDealt = true;
    target.integrity -= beamDamage;
  }

  let lastDown = null;
  for (const team of [green, red]) {
    for (let index = team.length - 1; index >= 0; index--) {
      const fighter = team[index];
      if (fighter.integrity > EPSILON) continue;
      fighter.integrity = 0;
      fighter.lossCause ??= 'beam';
      if (fighter === state || fighter.pilotControlled) {
        if (fighter === state) state.dogfight.lostPlayer = true;
        fighter.weapon.beam = null;
        fighter.boostLevel = 0;
        fighter.rcsLevels.fill(0);
      }
      lastDown = fighter;
      state.interceptorWrecks.push({ position: fighter.position.clone(), remaining: .52 });
      team.splice(index, 1);
    }
  }
  if (!green.length || !red.length) return { winner: green.length ? 'green' : red.length ? 'red' : null, lastDown };
  if (followed.integrity <= 0) state.dogfight.followed = green.find((fighter) => fighter.slot > followed.slot) ?? green[0];
  return null;
}
