import { Box3, Matrix4, Quaternion, Vector3 } from 'three';
import { ambushApproach } from './ambush.js';
import { BATTLESHIP_PROFILE, advancePlayerBattleshipWeapons, createPlayerBattleship } from './battleship.js';
import { nearestBoxFace, segmentBoxFraction } from './collision.js';
import { addShipDebris, advanceDebris, advanceDebrisOrientation, bounceDebris, createDebrisField, createSchoolDebris,
  deflectGentleContact, hitDebris, randomAmbientDrift, randomAmbientTumble, traceDebris } from './debris.js';
import { advanceDogfight, createDogfight, dogfightIsWatching, dogfightSize, traceDogfightBeam } from './dogfight.js';
import { createLiveDogfightPolicy, liveDogfightInputs, observeLiveDogfightStep } from './dogfight-policy.js';
import { FLIGHT_SCHOOL, PRACTICE_DRONE_HITS, PRACTICE_DRONE_VELOCITY, SCHOOL_TARGETS, TRAINING_DRONE, TRAINING_HULK,
  advancePracticeTarget, createSchoolDrill } from './flight-school.js';
import { SCATTER_PATTERN, absorbShieldHit, addRound, advanceDefense, advanceInterceptorBeam, advanceShield, bowBeamTurnRate, createDefense, createShield, disableShield,
  holdFireForEmi, openShieldForFire, playerRoundDamage, resetDefense, suppressShield } from './combat.js';
import { GUARD_STATION_RADIUS, INTERCEPTOR_BEAM_RANGE, INTERCEPTOR_STATS, MAX_ENGAGED_RED_SQUADRONS, SCREEN_GUARD_RADIUS, SCREEN_RADIUS, advanceInterceptors,
  commitInterceptorOffense, createInterceptorWing, fireInterceptorDefenseBeam, interceptorCanIntercept,
  interceptorName, launchInterceptor, resetInterceptorBeam, suppressInterceptorBeam, traceInterceptors, traceMovingSphere,
  vacantScreenSlot } from './interceptor.js';
import { attachLatch, commitLatchMotion, projectLatchMotion, removeLatchMotion } from './latch.js';
import { LASER_PRE_AIM } from './laser.js';
import { MINE_BLAST, MINE_DEFENSE_RANGE, MINE_SCAN_INTERVAL, MINE_TRIGGER_RANGE, deployMinefield } from './mines.js';
import { RCS_JETS, rcsFuelRate, resolveRcs } from './rcs.js';
import { BATTLESHIP, CARRIER, CRUISER, FRIGATE, SCOUT, isActiveWarship, isEmiModule, moduleOnline } from './ships.js';
import { advanceScout, createScout, scanIncomingRounds, updateShipTracking } from './scout.js';
import { shieldContains, shieldDistance, shieldReach, traceMovingShield, traceShield } from './shield-shape.js';
import { SMOKE_RADIUS, advanceSmoke, createSmokeCloud, smokeObscures, smokeShieldDrain } from './smoke.js';
import { MAX_TORPEDO_DEPLOYMENT_RANGE, SILENT_DETECTION_RANGE, WRECK_ZONE_RADIUS,
  crossingExitZ, isCrossingExit } from './wreck-zone.js';

export { RCS_JETS, SCOUT };

export const FIXED_STEP = 1 / 60;
export const EMI_DURATION = 30;
const EMI_IDENTIFICATION_RANGE = 2400;
const INTERCEPTOR_SHARED_COOLDOWN = 1.2;
const SCATTER_INTERCEPT_LIMIT = 3;
export const BREAKUP_DURATION = 1.56;
const MAX_BREAKUPS = 6;
const FUEL_RESERVE_MULTIPLIER = 3;
const PROJECTILE_RANGE = 6000;

const WEAPONS = {
  beam: { id: 'beam', label: 'Beam', range: 3000, fuelFlow: .75, hull: 10, module: 1.6, interceptor: 1.55 },
  cannon: { id: 'cannon', label: 'Cannon', range: PROJECTILE_RANGE, cooldown: .56, speed: 920, fuelPerShot: .55,
    hull: 5, module: 2, interceptor: 1, shieldDamage: 5 },
  scatter: { id: 'scatter', label: 'Scatter', range: PROJECTILE_RANGE, cooldown: .62, speed: 800, fuelPerShot: .95, spread: .047,
    hull: 1, module: .65, interceptor: .56, shieldDamage: 1 },
  flak: { id: 'flak', label: 'Flak', range: 3600, cooldown: .78, speed: 950, fuelPerShot: .85,
    hull: 0, module: 1.65, interceptor: 2.2, fuseRadius: 36, burstRadius: 75 },
};

function rangedConfiguration(weapon) {
  return torpedoConfiguration({
    id: weapon.id, label: weapon.label, weapon, dryMass: 52, fuelMass: 28, boostAcceleration: 145,
    boostReserve: 15, pitchYawRate: 95, rollRate: 120, integrity: 7,
  });
}

function torpedoConfiguration(profile) {
  const fuelMass = profile.fuelMass * FUEL_RESERVE_MULTIPLIER;
  const wetMass = profile.dryMass + fuelMass;
  return {
    ...profile,
    fuelMass,
    boostReserve: profile.boostReserve * FUEL_RESERVE_MULTIPLIER,
    boostThrust: profile.boostAcceleration * wetMass,
    rcsThrustScale: wetMass / (profile.dryMass + profile.fuelMass),
    pitchYawRate: profile.pitchYawRate * Math.PI / 180,
    rollRate: profile.rollRate * Math.PI / 180,
  };
}

const PIERCING_HANDLING = {
  dryMass: 42, fuelMass: 30, boostAcceleration: 175, boostReserve: 20,
  doubleBoostDuration: 3, pitchYawRate: 110, rollRate: 140, integrity: 5, radius: 0,
};

const INTERCEPTOR_MASS = 84;
const TORPEDO_CONFIGS = {
  battleship: BATTLESHIP_PROFILE,
  interceptor: {
    id: 'interceptor', label: 'Green Interceptor', interceptor: true,
    dryMass: INTERCEPTOR_MASS, fuelMass: 0,
    boostThrust: INTERCEPTOR_MASS * INTERCEPTOR_STATS.maxSpeed / 2,
    pitchYawRate: INTERCEPTOR_STATS.turnRate, rollRate: INTERCEPTOR_STATS.turnRate,
    integrity: INTERCEPTOR_STATS.integrity,
    weapon: { id: 'interceptor-beam', label: 'Interceptor beam', range: INTERCEPTOR_STATS.beamRange,
      hull: INTERCEPTOR_STATS.shieldDamage, module: .5, interceptor: INTERCEPTOR_STATS.beamDamage,
      shieldDamage: INTERCEPTOR_STATS.shieldDamage },
  },
  'armor-piercing': torpedoConfiguration({
    ...PIERCING_HANDLING, id: 'armor-piercing', label: 'Armor-Piercing',
  }),
  latch: torpedoConfiguration({
    ...PIERCING_HANDLING, id: 'latch', label: 'Latch', impactDamage: 12, latchDuration: 30,
  }),
  smoke: torpedoConfiguration({
    id: 'smoke', label: 'Smoke', dryMass: 48, fuelMass: 34, boostAcceleration: 145,
    boostReserve: 15, pitchYawRate: 95, rollRate: 120, integrity: 6, radius: SMOKE_RADIUS,
  }),
  nuclear: torpedoConfiguration({
    id: 'nuclear', label: 'High-Explosive', dryMass: 64, fuelMass: 36, boostAcceleration: 105,
    boostReserve: 10, pitchYawRate: 70, rollRate: 90, integrity: 8, radius: 410, hull: 145, module: 4.6, shieldDamage: 195,
  }),
  emi: torpedoConfiguration({
    id: 'emi', label: 'EMI', dryMass: 48, fuelMass: 34, boostAcceleration: 145,
    boostReserve: 15, pitchYawRate: 95, rollRate: 120, integrity: 6, radius: 320,
  }),
  mine: torpedoConfiguration({
    id: 'mine', label: 'Mine', dryMass: 48, fuelMass: 34, boostAcceleration: 145,
    boostReserve: 15, pitchYawRate: 95, rollRate: 120, integrity: 6, radius: MINE_BLAST.radius,
  }),
  beam: rangedConfiguration(WEAPONS.beam),
  cannon: rangedConfiguration(WEAPONS.cannon),
  scatter: rangedConfiguration(WEAPONS.scatter),
  flak: rangedConfiguration(WEAPONS.flak),
};

export function getTorpedoConfiguration(id) {
  if (Object.hasOwn(TORPEDO_CONFIGS, id)) return TORPEDO_CONFIGS[id];
  if (id === 'ems') return TORPEDO_CONFIGS.emi;
  if (id === 'close') return TORPEDO_CONFIGS.smoke;
  if (id === 'kinetic' || id === 'needle') return TORPEDO_CONFIGS['armor-piercing'];
  return TORPEDO_CONFIGS.cannon;
}

export const DOGFIGHT = {
  id: 'dogfight',
  title: 'Dogfight',
  tag: 'Interceptor team battle',
  briefing: 'Both teams start with varied heading and drift in the wreck zone. Use debris for cover while beams recharge.',
  startingRange: 2400,
  boundaryRadius: WRECK_ZONE_RADIUS,
};

export const MISSIONS = {
  [FLIGHT_SCHOOL.id]: FLIGHT_SCHOOL,
  'listening-post': {
    id: 'listening-post',
    title: 'Listening Post',
    tag: 'Scout strike',
    briefing: 'The Scout fires six-round Rapid Cannon bursts. Watch its lateral drift, then correct toward a primary weak point while it recovers.',
    scoutSpeed: 105,
    boundaryRadius: SCOUT.boundaryRadius,
    parTime: SCOUT.parTime,
  },
  [DOGFIGHT.id]: DOGFIGHT,
  'shield-break': {
    id: 'shield-break',
    title: 'Shield Break',
    tag: 'Frigate strike',
    ship: FRIGATE,
    scoutSpeed: 60,
    boundaryRadius: SCOUT.boundaryRadius,
    parTime: 30,
    briefing: `The Frigate has ${FRIGATE.scatter.length} five-round Scatter turrets, ${FRIGATE.flak.length} flak turrets, and ${FRIGATE.beams.length} laser turrets. Overload its shield, use EMI, or strike while it fires.`,
  },
  'launch-bays': {
    id: 'launch-bays',
    title: 'Launch Bays',
    tag: 'Carrier strike',
    ship: CARRIER,
    scoutSpeed: 44,
    boundaryRadius: SCOUT.boundaryRadius,
    parTime: 36,
    medalTarget: 'upper-bay',
    briefing: `Six Red squadrons hold ${SCREEN_GUARD_RADIUS.toLocaleString('en-US')} u guard spheres centered ${SCREEN_RADIUS.toLocaleString('en-US')} u from the Carrier. Up to ${MAX_ENGAGED_RED_SQUADRONS} squadrons engage at once. The Carrier launches Red replacements, and its ${CARRIER.blueGuards} Blue guards intercept rounds and mines.`,
  },
  'iron-broadside': {
    id: 'iron-broadside',
    title: 'Iron Bastion',
    tag: 'Cruiser strike',
    ship: CRUISER,
    scoutSpeed: 52,
    boundaryRadius: SCOUT.boundaryRadius,
    parTime: 38,
    medalTarget: 'stern-drive',
    briefing: `The Cruiser has ${CRUISER.cannons.length} Rapid Cannons, ${CRUISER.flak.length} flak turrets, and ${CRUISER.beams.length} stern lasers. Overload the shield, use EMI, or strike while it fires.`,
  },
  'siege-line': {
    id: 'siege-line',
    title: 'Siege Line',
    tag: 'Battleship strike',
    ship: BATTLESHIP,
    scoutSpeed: 32,
    boundaryRadius: SCOUT.boundaryRadius,
    parTime: 68,
    medalTarget: 'bow-emitter',
    briefing: 'The Battleship has a fixed bow beam and four laser turrets at each end. Its laser turrets can intercept cannon rounds. Flank it to strike the bow emitter or shield generator.',
  },
  'scout-pack': {
    id: 'scout-pack',
    title: 'Scout Pack',
    tag: 'Three-Scout patrol',
    formation: [
      { ship: SCOUT, name: 'Scout 1', offset: [0, 0, 0], speed: 105 },
      { ship: SCOUT, name: 'Scout 2', offset: [-720, 180, 175], speed: 100 },
      { ship: SCOUT, name: 'Scout 3', offset: [720, -180, -175], speed: 110 },
    ],
    formationLabel: 'Scouts',
    clearTitle: 'Scout pack neutralized',
    boundaryRadius: SCOUT.boundaryRadius,
    parTime: 56,
    briefing: 'Three Scouts cover each other. Neutralize all three, and press Y to switch Scouts in flight.',
  },
  'carrier-group': {
    id: 'carrier-group',
    title: 'Carrier Group',
    tag: 'Fleet ambush',
    ship: CARRIER,
    formation: [
      { ship: CARRIER, name: 'Carrier', offset: [0, 0, 0], speed: 44 },
      { ship: FRIGATE, name: 'Frigate 1', offset: [-1440, 260, -580], speed: 44 },
      { ship: FRIGATE, name: 'Frigate 2', offset: [1440, -260, -580], speed: 44 },
    ],
    formationLabel: 'warships',
    clearTitle: 'Carrier group neutralized',
    boundaryRadius: SCOUT.boundaryRadius,
    parTime: 95,
    medalTarget: 'upper-bay',
    briefing: `Six red squadrons cover the ${SCREEN_RADIUS.toLocaleString('en-US')} u screen. Two shielded Frigates and ${CARRIER.blueGuards} blue guards cover the Carrier at close range.`,
  },
  'battle-line': {
    id: 'battle-line',
    title: 'Battle Line',
    tag: 'Heavy fleet ambush',
    ship: BATTLESHIP,
    formation: [
      { ship: BATTLESHIP, name: 'Battleship', offset: [0, 0, 0], speed: 32 },
      { ship: CRUISER, name: 'Cruiser 1', offset: [-2050, 310, -640], speed: 32 },
      { ship: CRUISER, name: 'Cruiser 2', offset: [2050, -310, -640], speed: 32 },
    ],
    formationLabel: 'warships',
    clearTitle: 'Battle line neutralized',
    boundaryRadius: SCOUT.boundaryRadius,
    parTime: 145,
    medalTarget: 'bow-emitter',
    briefing: 'Two shielded Cruisers flank the Battleship. Use wreckage for cover from their overlapping guns, laser turrets, and bow beam.',
  },
  'grand-fleet': {
    id: 'grand-fleet',
    title: 'Grand Fleet',
    tag: 'Eight-ship ambush',
    ship: CARRIER,
    formation: [
      { ship: CARRIER, name: 'Carrier', offset: [0, 0, 0], speed: 32 },
      { ship: BATTLESHIP, name: 'Battleship', offset: [0, 1650, -1900], speed: 32 },
      { ship: CRUISER, name: 'Cruiser 1', offset: [-1880, 310, -700], speed: 32 },
      { ship: CRUISER, name: 'Cruiser 2', offset: [1880, -310, -700], speed: 32 },
      { ship: FRIGATE, name: 'Frigate 1', offset: [-1320, 1450, -2280], speed: 32 },
      { ship: FRIGATE, name: 'Frigate 2', offset: [1320, -1450, -2280], speed: 32 },
      { ship: FRIGATE, name: 'Frigate 3', offset: [-1550, -850, 1370], speed: 32 },
      { ship: FRIGATE, name: 'Frigate 4', offset: [1550, 850, 1370], speed: 32 },
    ],
    formationLabel: 'warships',
    clearTitle: 'Grand Fleet neutralized',
    openingVolleyInterval: 1,
    boundaryRadius: SCOUT.boundaryRadius,
    parTime: 330,
    medalTarget: 'bow-emitter',
    briefing: `Four Frigates and ${CARRIER.blueGuards} blue guards screen the Carrier. The Battleship brings heavy cannons, and two Cruisers cover the flanks with Rapid Cannons. Press Y to switch targets.`,
  },
};

const FORWARD = new Vector3(0, 0, -1);
const WORLD_UP = new Vector3(0, 1, 0);
const TORPEDO_RADIUS = 2.5;
const MAX_FLIGHT_SUBSTEPS = 12;
const CAPITAL_HULL_SECTIONS = [[-664, 145], [-400, 225], [-30, 255], [300, 250], [510, 150]];
const TORPEDO_HULL_SECTIONS = [[0, TORPEDO_RADIUS]];
const INTERCEPTOR_HULL_SECTIONS = [[0, INTERCEPTOR_STATS.radius]];
const uncappedInterceptorVelocity = new Vector3();
const WRECK_CENTER = new Vector3();
const RCS_FUEL_PER_LEVEL = 0.2;
const BRAKE_STOP_SPEED = 1e-5;
const INTERCEPTOR_AVOIDANCE_MARGIN = 18;
const INTERCEPTOR_AVOIDANCE_SCAN_INTERVAL = .1;
const BEAM_ORIGIN = 7.2;
const RECOIL_FLASH = .14;
const EPSILON = 1e-8;

function collisionBox(part, scale) {
  const center = new Vector3(...part.center).multiplyScalar(scale);
  const halfSize = new Vector3(...part.size).multiplyScalar(scale * 0.5);
  return {
    part,
    min: center.clone().sub(halfSize),
    max: center.clone().add(halfSize),
  };
}

function collisionBounds(boxes) {
  const bounds = new Box3();
  for (const { min, max } of boxes) bounds.expandByPoint(min).expandByPoint(max);
  return bounds;
}

const shipCollision = new Map([SCOUT, FRIGATE, CARRIER, CRUISER, BATTLESHIP, TRAINING_HULK, TRAINING_DRONE].map((ship) => {
  const scale = ship.scale ?? 1;
  const hullBoxes = ship.hull.map((part) => collisionBox(part, scale));
  const targetBoxes = ship.targets.map((part) => collisionBox(part, scale));
  const emiBoxes = targetBoxes.filter(({ part }) => isEmiModule(ship, part));
  const hullBounds = collisionBounds(hullBoxes);
  const targetBounds = collisionBounds(targetBoxes);
  const open = { hullBoxes, targetBoxes, hullBounds, targetBounds, blastBounds: hullBounds.clone().union(targetBounds),
    blastBoxes: [...hullBoxes, ...targetBoxes] };
  const shutter = ship.bayShutter;
  const closedHull = shutter ? [...hullBoxes, collisionBox(shutter, scale)] : hullBoxes;
  const closedHullBounds = shutter ? collisionBounds(closedHull) : hullBounds;
  const closedTargets = shutter ? targetBoxes.filter(({ part }) => part.id !== shutter.targetId) : targetBoxes;
  const closed = shutter ? {
    hullBoxes: closedHull, hullBounds: closedHullBounds, targetBounds, blastBounds: closedHullBounds.clone().union(targetBounds),
    targetBoxes: closedTargets, blastBoxes: [...closedHull, ...closedTargets],
  } : open;
  const breakupCenter = hullBounds.getCenter(new Vector3());
  const hullSize = hullBounds.getSize(new Vector3());
  const hullRadius = breakupCenter.length() + hullSize.length() * .5;
  return [ship, { open, closed, emiBoxes, breakupCenter, hullSize, hullRadius }];
}));

function collisionFor(ship, shutterClosed) {
  const collision = shipCollision.get(ship);
  return shutterClosed ? collision.closed : collision.open;
}
const boundaryDelta = new Vector3();
const hullTraceFrom = new Vector3();
const hullTraceTo = new Vector3();
const traceOrientation = new Quaternion();
const sampleOrientation = new Quaternion();
const sweepFrom = new Vector3();
const sweepMiddle = new Vector3();
const sweepTo = new Vector3();
const rcsAcceleration = new Vector3();
const angularAcceleration = new Vector3();
const motionForce = new Vector3();
const mainDirection = new Vector3();
const rotationAxis = new Vector3();
const deltaRotation = new Quaternion();
const midpointOrientation = new Quaternion();
const brakeAcceleration = new Vector3();

function traceBoxes(from, to, boxes, padding, bounds) {
  if (segmentBoxFraction(from, to, bounds, padding) === null) return null;
  let nearest = null;

  for (const box of boxes) {
    const fraction = segmentBoxFraction(from, to, box, padding);
    if (fraction !== null && (!nearest || fraction < nearest.fraction)) {
      nearest = { box, fraction };
    }
  }

  return nearest;
}

export function traceHull(from, to, padding = 0, scoutPosition, scoutOrientation, ship = SCOUT, shutterClosed = false) {
  const { hullBoxes, hullBounds } = collisionFor(ship, shutterClosed);
  if (!scoutPosition && !scoutOrientation) return traceBoxes(from, to, hullBoxes, padding, hullBounds)?.fraction ?? null;
  hullTraceFrom.copy(from);
  hullTraceTo.copy(to);
  if (scoutPosition) {
    hullTraceFrom.sub(scoutPosition);
    hullTraceTo.sub(scoutPosition);
  }
  if (scoutOrientation) {
    traceOrientation.copy(scoutOrientation).invert();
    hullTraceFrom.applyQuaternion(traceOrientation);
    hullTraceTo.applyQuaternion(traceOrientation);
  }
  return traceBoxes(hullTraceFrom, hullTraceTo, hullBoxes, padding, hullBounds)?.fraction ?? null;
}

function traceScoutMotion(from, to, padding, previousOrientation, orientation, boxes, bounds) {
  // Endpoints already follow the Scout's translation. Sample its rotation in that frame.
  sweepFrom.copy(from).applyQuaternion(sampleOrientation.copy(previousOrientation).invert());
  sweepTo.copy(to).applyQuaternion(sampleOrientation.copy(orientation).invert());
  if (1 - Math.abs(previousOrientation.dot(orientation)) < EPSILON) {
    return traceBoxes(sweepFrom, sweepTo, boxes, padding, bounds);
  }

  sampleOrientation.copy(previousOrientation).slerp(orientation, 0.5).invert();
  sweepMiddle.lerpVectors(from, to, 0.5).applyQuaternion(sampleOrientation);
  const first = traceBoxes(sweepFrom, sweepMiddle, boxes, padding, bounds);
  if (first) {
    first.fraction *= 0.5;
    return first;
  }
  const second = traceBoxes(sweepMiddle, sweepTo, boxes, padding, bounds);
  if (second) second.fraction = 0.5 + second.fraction * 0.5;
  return second;
}

function traceScoutHullMotion(from, to, padding, previousOrientation, orientation, ship, shutterClosed) {
  const { hullBoxes, hullBounds } = collisionFor(ship, shutterClosed);
  return traceScoutMotion(from, to, padding, previousOrientation, orientation, hullBoxes, hullBounds)?.fraction ?? null;
}

export function createAmbushRun(missionId) {
  return { missionId, flight: null };
}

export function launchAmbushTorpedo(run, configurationId) {
  const previous = run.flight;
  if (previous && (!previous.result || !previous.warships.some(isActiveWarship))) return null;
  const next = createFlight(configurationId, run.missionId, previous);
  if (next) run.flight = next;
  return next;
}

export function abandonFlight(state) {
  if (state.result) return;
  state.result = makeResult('recalled', state.position.clone());
  finishFlight(state);
}

function createWarship(ship, speed, offset, name, entrySetback) {
  const scout = createScout(speed, ship);
  scout.position.fromArray(offset);
  if (entrySetback !== null) {
    const clearance = Math.max(shipCollision.get(ship).hullRadius, ship.shield ? shieldReach(ship.shield) : 0) + 65;
    const entryRadius = WRECK_ZONE_RADIUS - clearance;
    const { x, y } = scout.position;
    scout.position.z = Math.sqrt(Math.max(0, entryRadius ** 2 - x ** 2 - y ** 2)) - entrySetback;
  }
  scout.previousPosition.copy(scout.position);
  scout.patrolCenter.set(scout.position.x, scout.position.y, 0);
  if (entrySetback !== null) {
    const { x, y } = scout.patrolCenter;
    scout.crossingExit.set(x, y, crossingExitZ(x, y));
  }
  return {
    name, ship, scout,
    defense: createDefense(),
    flakDefense: ship.flak ? createDefense() : null,
    scatterDefense: ship.scatter ? createDefense() : null,
    beamDefense: ship.beams ? createDefense() : null,
    bowDefense: ship.bowBeam ? createDefense(0) : null,
    pointDefense: { ...createDefense(), nextMineScanAt: 0, interceptBolts: [] },
    mountReadyAt: {},
    wreckDefense: { phase: 'idle', mounts: [], aim: new Vector3(), nextScanAt: 0, lastShotAt: -Infinity, holdFire: false },
    shield: createShield(ship.shield),
    moduleSuppression: {},
    identifiedEmi: false,
    emiTimeToPulse: null,
    emiHoldRemaining: 0,
    nextInterceptorDefenseAt: 0,
    interceptorDefenseVolley: null,
    bayShutter: ship.bayShutter ? { closed: true, remaining: ship.bayShutter.closedTime } : null,
    squadron: ship.interceptorLaunch ? { launched: 0, nextLaunch: ship.interceptorLaunch.delay } : null,
    targetDurability: Object.fromEntries(ship.targets.map((target) => [target.id, target.hp])),
    scoutDamage: 0,
    launchHullDamage: 0,
    defeated: false,
    escaped: null,
    latch: null,
  };
}

function ambushPosition(origin, warships, debris, interceptors, velocity, boundaryRadius, clearance = TORPEDO_RADIUS, deploymentDistance) {
  const position = new Vector3();
  const driftEnd = new Vector3();
  const center = deploymentDistance ? origin : WRECK_CENTER;
  const limit = deploymentDistance ? boundaryRadius - 1 : WRECK_ZONE_RADIUS - 1;
  const activeWarships = warships.filter(isActiveWarship);
  const blocked = () => {
    if (position.lengthSq() > limit ** 2) return true;
    if (!deploymentDistance) {
      let nearest = Infinity;
      for (const { scout } of activeWarships) nearest = Math.min(nearest, position.distanceToSquared(scout.position));
      if (nearest <= SILENT_DETECTION_RANGE ** 2 || nearest > MAX_TORPEDO_DEPLOYMENT_RANGE ** 2) return true;
    }
    return traceDebris(debris, position, driftEnd.copy(position).add(velocity), clearance, 0, 1) ||
      interceptors.some(({ position: center, radius }) => position.distanceToSquared(center) <= (radius + clearance) ** 2) ||
      activeWarships.some((warship) => {
        const { shield, scout } = warship;
        if (shield && !shield.disabled && shieldContains(position, shield, scout.position, scout.orientation, clearance)) return true;
        return traceWarship(warship, position, position, false, clearance, 1) !== null;
      });
  };
  for (let attempt = 0; attempt < 48; attempt++) {
    position.randomDirection().multiplyScalar(deploymentDistance ?? limit * Math.cbrt(Math.random())).add(center);
    if (!blocked()) return position;
  }
  // Sample several depths so an eligible opening can be found between fleet and wreckage.
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let index = 0; index < 768; index++) {
    const radius = deploymentDistance ?? limit * Math.cbrt(((index % 11) + .5) / 11);
    const y = 1 - 2 * ((index * (Math.sqrt(2) - 1)) % 1);
    const horizontal = Math.sqrt(1 - y * y);
    position.set(horizontal * Math.cos(index * goldenAngle), y, horizontal * Math.sin(index * goldenAngle))
      .multiplyScalar(radius).add(center);
    if (!blocked()) return position;
  }
  return null;
}

export function createSchoolFlight(drillIndex = 0) {
  return createFlight('cannon', FLIGHT_SCHOOL.id, null, drillIndex);
}

function createInterceptorAssist() {
  return {
    enabled: true, nextScanAt: 0, boostRequested: false, obstacle: null, label: '',
    approach: new Vector3(), side: new Vector3(), acceleration: new Vector3(),
  };
}

export function createFlight(configurationId, missionId = 'listening-post', previous = null, drillIndex = 0, dogfightOptions) {
  const mission = Object.hasOwn(MISSIONS, missionId) ? MISSIONS[missionId] : MISSIONS['listening-post'];
  const school = mission === FLIGHT_SCHOOL ? createSchoolDrill(drillIndex) : null;
  const duel = mission === DOGFIGHT;
  if (duel) previous = null;
  const random = (duel && dogfightOptions?.random) || Math.random;
  const profile = getTorpedoConfiguration(school ? 'cannon' : duel ? 'interceptor' : configurationId);
  const gunner = Boolean(profile.weapon);
  const playerShip = profile.ship;
  const interceptorCraft = Boolean(profile.interceptor);
  const collisionRadius = interceptorCraft ? INTERCEPTOR_STATS.radius : TORPEDO_RADIUS;
  const warhead = gunner ? null : profile;
  const ship = mission.ship ?? SCOUT;
  const formation = duel ? [] : school ? SCHOOL_TARGETS : mission.formation ?? [{ ship, name: ship.name,
    offset: [0, 0, 0], speed: mission.scoutSpeed ?? 0 }];
  const rearOffset = Math.max(...formation.map(({ offset }) => offset[2]));
  const warships = previous?.warships ?? formation.map(({ ship, speed, offset, name = ship.name }) =>
    createWarship(ship, speed, offset, name, school ? null : (rearOffset - offset[2]) * .12));
  const lead = warships[0];
  const scout = lead?.scout;
  if (school) {
    const drone = warships.find(({ ship }) => ship === TRAINING_DRONE).scout;
    drone.velocity.copy(PRACTICE_DRONE_VELOCITY);
    drone.previousVelocity.copy(drone.velocity);
  }
  const anchor = warships.find(isActiveWarship) ?? lead;
  const velocity = new Vector3();
  const angularVelocity = new Vector3();
  if (!playerShip && !interceptorCraft && !school) {
    randomAmbientDrift(velocity);
    randomAmbientTumble(angularVelocity);
  }
  const wing = previous?.interceptors ?? createInterceptorWing(warships);
  // Start off the field's central axis so the opening approach has wreckage nearby.
  const position = duel ? new Vector3(1400, 0, mission.startingRange / 2) : school ? school.checkpoint.clone()
    : ambushPosition(anchor.scout.position, warships, previous?.debris ?? [], wing, velocity,
    mission.boundaryRadius, playerShip ? shieldReach(playerShip.shield) : collisionRadius, profile.deploymentDistance);
  if (!position) return null;
  const interceptors = wing;
  const clearance = playerShip ? 1250 : mission.formation ? 1150 : 420;
  const debris = previous?.debris ?? (school ? createSchoolDebris() : createDebrisField(position, random, clearance).filter((piece) => {
    if (warships.some(({ scout: pose, shield, ship, bayShutter }) => shield
      ? shieldContains(piece.position, shield, pose.position, pose.orientation, piece.radius)
      : traceHull(piece.position, piece.position, piece.radius, pose.position, pose.orientation, ship, bayShutter?.closed) !== null)) return false;
    const obstacle = [piece];
    return !interceptors.some(({ position, radius }) => traceDebris(obstacle, position, position, radius));
  }));
  const launchOffset = duel ? null : position.clone().sub(anchor.scout.position);
  const ambushDistance = launchOffset?.length() ?? mission.startingRange;
  const ambush = launchOffset && ambushApproach(launchOffset.applyQuaternion(anchor.scout.orientation.clone().invert()));
  const orientation = duel ? new Quaternion() : school?.checkpointOrientation.clone() ?? (playerShip || interceptorCraft
    ? new Quaternion().setFromRotationMatrix(new Matrix4().lookAt(position, anchor.scout.position, WORLD_UP))
    : new Quaternion().random());
  const state = {
    position,
    previousPosition: position.clone(),
    orientation,
    previousOrientation: orientation.clone(),
    velocity,
    angularVelocity,
    rcsLevels: new Float32Array(RCS_JETS.length),
    travel: new Vector3(),
    speed: 0,
    dryMass: profile.dryMass,
    mass: profile.dryMass + profile.fuelMass,
    fuelRemaining: profile.fuelMass,
    fuelCapacity: profile.fuelMass,
    fuelRate: 0,
    get boostRemaining() {
      return interceptorCraft ? Infinity : this.fuelRemaining * profile.boostReserve / profile.fuelMass;
    },
    doubleBoostRemaining: profile.doubleBoostDuration ?? 0,
    boostLevel: 0,
    get boosting() {
      return this.boostLevel > 0;
    },
    rcsBurning: false,
    braking: false,
    visualBank: 0,
    time: previous?.time ?? 0,
    launchStartTime: previous?.time ?? 0,
    recordCraft: ambushRecordCraft(previous?.recordCraft, profile),
    nextOpeningVolleyAt: previous?.time ?? 0,
    profile,
    warhead,
    craftType: playerShip ? 'battleship' : interceptorCraft ? 'interceptor' : gunner ? 'gunner' : 'torpedo',
    collisionRadius,
    collisionAvoidance: interceptorCraft ? createInterceptorAssist() : null,
    gunner,
    weapon: gunner ? {
      profile: profile.weapon,
      beam: null, cooldown: 0, shots: 0, hits: 0, hitFlash: 0, hitSummary: '', recoil: 0,
    } : null,
    integrity: profile.integrity,
    maxIntegrity: profile.integrity,
    ...(lead && {
      defense: lead.defense, flakDefense: lead.flakDefense, scatterDefense: lead.scatterDefense,
      beamDefense: lead.beamDefense, bowDefense: lead.bowDefense, pointDefense: lead.pointDefense,
      shield: lead.shield, bayShutter: lead.bayShutter, squadron: lead.squadron, targetDurability: lead.targetDurability,
    }),
    get scoutDamage() { return lead?.scoutDamage ?? 0; },
    set scoutDamage(value) { if (lead) lead.scoutDamage = value; },
    rounds: previous?.rounds.filter((round) => round.owner !== 'gunner' && round.owner !== 'intercept') ?? [],
    debris,
    smoke: previous?.smoke ?? [],
    mines: previous?.mines ?? [],
    mineEvent: null,
    interceptors,
    interceptorWrecks: [],
    flakBursts: [],
    breakups: [],
    armed: false,
    warships,
    mission,
    school,
    dogfight: null,
    torpedoSignature: school || playerShip || interceptorCraft ? null : 'silent',
    ship,
    ambush,
    ambushDistance,
    scout,
    friendlyFire: null,
    lastEscape: null,
    debrisImpact: null,
    lastDebrisBumpAt: -Infinity,
    result: null,
    boundaryWarning: false,
  };
  if (duel) {
    const trainedAI = dogfightOptions?.trainedAI !== false;
    const options = trainedAI ? { startVariation: 1, pairStarts: dogfightSize(dogfightOptions?.teamSize) >= 3, ...dogfightOptions }
      : dogfightOptions;
    state.dogfight = createDogfight(state, options);
    if (trainedAI) {
      enableDogfightSelfPlay(state, INTERCEPTOR_STATS.integrity, true);
      state.dogfight.livePolicy = createLiveDogfightPolicy(state);
    }
  }
  updateTravel(state);
  if (playerShip) state.capital = createPlayerBattleship(state);
  for (const cloud of state.smoke) cloud.previousPosition.copy(cloud.position);
  for (const mine of state.mines) {
    mine.previousPosition.copy(mine.position);
    mine.defenseBolt = null;
  }
  for (const warship of warships) {
    warship.scout.recognizesGunner = gunner;
    warship.launchHullDamage = warship.scoutDamage;
    warship.identifiedEmi = false;
    warship.emiTimeToPulse = null;
    warship.emiHoldRemaining = 0;
    warship.wreckDefense.holdFire = false;
    warship.wreckDefense.nextScanAt = state.time;
    warship.wreckDefense.phase = 'idle';
    warship.openingVolleyPending = Boolean(mission.openingVolleyInterval);
    if (!previous) continue;
    // End spent bow shots before the new torpedo spawns, including fire from an escort.
    if (warship.bowDefense?.phase === 'burst') {
      resetDefense(warship.bowDefense);
      warship.bowDefense.timer = Math.max(0, (warship.mountReadyAt[warship.ship.bowBeam.targetId] ?? 0) - state.time);
    }
    for (const defense of shipDefenses(warship)) {
      if (defense.phase === 'tracking' || defense.phase === 'locked' || defense.phase === 'intercept') resetDefense(defense);
      else if (defense.phase === 'burst') {
        if (defense !== warship.pointDefense) warship.openingVolleyPending = false;
        for (const beam of defense.beams ?? []) beam.damageDealt = false;
      }
    }
    warship.pointDefense.interceptBolts.length = 0;
    if (warship.beamDefense?.intercepts) warship.beamDefense.intercepts.length = 0;
    const pose = warship.scout;
    pose.detectedPlayer = pose.detectedIncomingFire = false;
    warship.incomingRound = null;
    pose.previousPosition.copy(pose.position);
    pose.previousVelocity.copy(pose.velocity);
    pose.previousOrientation.copy(pose.orientation);
  }
  if (previous) {
    for (const piece of state.debris) {
      piece.previousPosition.copy(piece.position);
      piece.previousOrientation.copy(piece.orientation);
      piece.stepDuration = piece.bounceStepDuration = 0;
    }
    for (const interceptor of state.interceptors) {
      interceptor.previousPosition.copy(interceptor.position);
      interceptor.previousDirection.copy(interceptor.direction);
      resetInterceptorBeam(interceptor);
      interceptor.contact = null;
      interceptor.contactRemaining = 0;
      interceptor.combatFire = false;
      if (interceptor.combatPilot) interceptor.combatPilot.active = false;
    }
  }
  return state;
}

export function ambushRecordCraft(previousCraft, profile) {
  const craft = profile.ship ? 'battleship' : profile.interceptor ? 'interceptor' : 'torpedo';
  return previousCraft && previousCraft !== craft ? 'mixed' : craft;
}

function updateTravel(state) {
  state.speed = state.velocity.length();
  if (state.profile.interceptor && state.speed > INTERCEPTOR_STATS.maxSpeed) {
    state.velocity.multiplyScalar(INTERCEPTOR_STATS.maxSpeed / state.speed);
    state.speed = INTERCEPTOR_STATS.maxSpeed;
  }
  if (state.speed > EPSILON) state.travel.copy(state.velocity).divideScalar(state.speed);
  else state.travel.set(0, 0, 0);
}

function impulsePerForce(mass, fuelRate, dt) {
  return fuelRate > 0 ? -Math.log1p(-fuelRate * dt / mass) / fuelRate : dt / mass;
}

function advanceFlight(state, thrust, fuelRate, dt) {
  const { mass } = state;
  const massFraction = fuelRate * dt / mass;
  const impulse = impulsePerForce(mass, fuelRate, dt);
  // Use the series at small fuel fractions to avoid subtracting two almost equal distances.
  const displacement = massFraction < 0.002
    ? dt ** 2 / mass * (0.5 + massFraction / 6 + massFraction ** 2 / 12)
    : (dt - (mass - fuelRate * dt) * impulse) / fuelRate;

  rotationAxis.copy(state.angularVelocity).multiplyScalar(dt).addScaledVector(angularAcceleration, mass * displacement);
  const rotationAngle = rotationAxis.length();
  midpointOrientation.copy(state.orientation);
  if (rotationAngle > EPSILON) {
    rotationAxis.normalize();
    midpointOrientation.multiply(deltaRotation.setFromAxisAngle(rotationAxis, rotationAngle * 0.5));
    state.orientation.multiply(deltaRotation.setFromAxisAngle(rotationAxis, rotationAngle)).normalize();
  }
  state.angularVelocity.addScaledVector(angularAcceleration, mass * impulse);

  mainDirection.copy(FORWARD).applyQuaternion(midpointOrientation);
  motionForce.copy(rcsAcceleration).multiplyScalar(mass).applyQuaternion(midpointOrientation)
    .addScaledVector(mainDirection, thrust);
  state.position.addScaledVector(state.velocity, dt);
  state.position.addScaledVector(motionForce, displacement);
  state.velocity.addScaledVector(motionForce, impulse);
  if (state.profile.interceptor) {
    const speed = uncappedInterceptorVelocity.copy(state.velocity).length();
    if (speed > INTERCEPTOR_STATS.maxSpeed) {
      state.position.addScaledVector(state.velocity, (INTERCEPTOR_STATS.maxSpeed / speed - 1) * dt * .5);
    }
  }
  updateTravel(state);
  return impulse;
}

function makeResult(kind, point, targetId = null) {
  return { kind, success: false, point, targetId, damage: [], hullDamage: 0, score: 0, medal: null };
}

function releaseSmoke(state, trigger, point, warship) {
  const cloud = createSmokeCloud(point, state.velocity, trigger === 'manual' ? 1 : .5);
  state.smoke.push(cloud);
  const result = makeResult('smoke', cloud.position.clone());
  result.smokeCloud = cloud;
  result.smokeTrigger = trigger;
  result.warship = warship;
  return result;
}

function damageRecord(target, strength) {
  const amount = Math.min(strength, target.hp);
  return {
    id: target.id, label: target.label, maxHp: target.hp, amount, remaining: target.hp - amount,
  };
}

function scoreWin(state, result) {
  result.success = true;
  result.score = 100;
  const medalTarget = state.mission.medalTarget;
  const medalTargetDisabled = medalTarget && state.warships.some(({ targetDurability }) => targetDurability[medalTarget] === 0);
  if (result.damage.some((entry) => entry.remaining === 0 &&
    (entry.maxHp === 3 || entry.id === 'backup')) || medalTargetDisabled) result.score += 40;
  if (state.time <= state.mission.parTime + EPSILON) result.score += 25;
  if (state.fuelCapacity > 0 && state.fuelRemaining + EPSILON >= state.fuelCapacity * 0.25) result.score += 10;
  result.medal = result.score >= 150 ? 'Gold' : result.score >= 125 ? 'Silver' : 'Bronze';
  return result;
}

function armorPiercingResult(state, warship, point, target) {
  const result = makeResult(target ? 'target' : 'hull', point, target?.id);
  result.warship = warship;
  const impactSpeed = state.velocity.distanceTo(warship.scout.velocity);
  const impact = 85 + Math.floor(15 * Math.min(1, impactSpeed / 360));
  addHullDamage(state, warship, Math.round(impact * (warship.ship === SCOUT ? 1 : warship.ship.damageScale)));
  if (target) damageSubsystem(state, warship, target, target.hp);
  if (warship.ship === SCOUT) sinkWarship(state, warship);
  return result;
}

function latchImpact(state, warship, point, box) {
  const { scout, ship, shield } = warship;
  const result = makeResult(shield?.active ? 'shield' : 'latch', point);
  result.warship = warship;
  if (shield?.active) {
    shield.flash = .24;
    return result;
  }

  const inverse = scout.orientation.clone().invert();
  const anchor = point.clone().sub(scout.position).applyQuaternion(inverse);
  const orientation = inverse.clone().multiply(state.orientation);
  const direction = FORWARD.clone().applyQuaternion(orientation);
  const approach = state.velocity.clone().sub(scout.velocity).applyQuaternion(inverse).normalize();
  const { axis, side } = nearestBoxFace(anchor, box);
  if (direction[axis] * side > -.55 || approach.dot(direction) < .55) {
    result.latchStatus = 'glanced';
    return result;
  }

  const { impactDamage, latchDuration } = state.warhead;
  addHullDamage(state, warship, Math.round(impactDamage * (ship === SCOUT ? 1 : ship.damageScale)));
  const burn = Math.min(latchDuration, state.boostRemaining);
  if (warship.defeated) result.latchStatus = 'destroyed';
  else if (warship.latch?.remaining > 0) result.latchStatus = 'occupied';
  else if (burn <= EPSILON) result.latchStatus = 'spent';
  else {
    attachLatch(warship, anchor, orientation, burn, shipCollision.get(ship).hullRadius);
    result.latchStatus = 'attached';
  }
  return result;
}

function addBreakup(state, position, radius, velocity) {
  if (state.breakups.length === MAX_BREAKUPS) state.breakups.shift();
  state.breakups.push({ position, velocity, radius, time: state.time });
}

function sinkWarship(state, warship) {
  if (!isActiveWarship(warship)) return;
  warship.defeated = true;
  warship.latch = null;
  warship.scout.detectedPlayer = false;
  if (warship.squadron) warship.squadron.nextLaunch = null;
  const { breakupCenter, hullSize } = shipCollision.get(warship.ship);
  const { position, orientation, velocity } = warship.scout;
  const center = breakupCenter.clone().applyQuaternion(orientation).add(position);
  addShipDebris(state.debris, center, hullSize, orientation, velocity);
  addBreakup(state, center, hullSize.length() * .5, velocity.clone());
}

function damageDebris(state, piece, velocity, point) {
  const outcome = hitDebris(state.debris, piece, velocity, point);
  if (piece.hitsLeft === 0) addBreakup(state, piece.position.clone(), piece.radius, piece.velocity.clone());
  return outcome;
}

function clearDebris(state, piece) {
  const index = state.debris.indexOf(piece);
  if (index < 0) return;
  state.debris.splice(index, 1);
  piece.hitsLeft = 0;
  addBreakup(state, piece.position.clone(), piece.radius, piece.velocity.clone());
}

function addHullDamage(state, warship, amount) {
  warship.scoutDamage = Math.min(100, warship.scoutDamage + amount);
  if (warship.scoutDamage === 100) sinkWarship(state, warship);
}

function damageSubsystem(state, warship, target, strength) {
  const before = warship.targetDurability[target.id];
  const remaining = Math.max(0, before - strength);
  warship.targetDurability[target.id] = remaining <= EPSILON ? 0 : remaining;
  if (before > 0 && warship.targetDurability[target.id] === 0) {
    if (target.system === 'shield') disableShield(warship.shield);
    if (target.system === 'bow-beam') resetDefense(warship.bowDefense);
    if (target.id === 'stern-drive') updateModulePower(warship);
    if (target.id === warship.ship.interceptorLaunch?.targetId) warship.squadron.nextLaunch = null;
    if (target.primary) addHullDamage(state, warship, warship.ship === SCOUT ? 100 : 14);
  }
  return before - warship.targetDurability[target.id];
}

const blastPoint = new Vector3();
const closestSurface = new Vector3();
const roundEnd = new Vector3();
const interceptedRoundEnd = new Vector3();
const roundFromScout = new Vector3();
const roundToScout = new Vector3();
const roundScoutEnd = new Vector3();
const roundScoutEndOrientation = new Quaternion();
const weaponDirection = new Vector3();

function distanceToBox(point, box) {
  return closestSurface.copy(point).clamp(box.min, box.max).distanceTo(point);
}

export function emiDistance(position, scoutPosition, scoutOrientation, warship, onlineOnly = false) {
  const { emiBoxes } = shipCollision.get(warship.ship);
  blastPoint.copy(position).sub(scoutPosition).applyQuaternion(traceOrientation.copy(scoutOrientation).invert());
  let distance = Infinity;
  for (const box of emiBoxes) {
    const { id } = box.part;
    if (warship.targetDurability[id] === 0 || (onlineOnly && !moduleOnline(warship, id))) continue;
    distance = Math.min(distance, distanceToBox(blastPoint, box));
  }
  return distance;
}

export function blastDistance(position, scoutPosition, scoutOrientation, ship = SCOUT, shutterClosed = false, limit = Infinity, surface) {
  const { blastBoxes, blastBounds } = collisionFor(ship, shutterClosed);
  blastPoint.copy(position).sub(scoutPosition).applyQuaternion(traceOrientation.copy(scoutOrientation).invert());
  if (limit < Infinity && blastBounds.distanceToPoint(blastPoint) > limit) return Infinity;
  let distance = Infinity;
  for (const box of blastBoxes) {
    const candidate = distanceToBox(blastPoint, box);
    if (candidate >= distance) continue;
    distance = candidate;
    surface?.copy(closestSurface);
  }
  surface?.applyQuaternion(scoutOrientation).add(scoutPosition);
  return distance;
}

export function blastHullDamage(warhead, distance, ship = SCOUT) {
  const armor = ship === SCOUT ? 1 : ship.damageScale * (ship.blastDamageScale ?? 1);
  return Math.round(Math.min(100, warhead.hull * armor * Math.max(0, 1 - distance / warhead.radius)));
}

function detonateWarhead(state, warhead = state.warhead, position = state.position, raisedMineShields) {
  const { interceptors, warships } = state;
  const result = makeResult('detonation', position.clone());
  result.blastRadius = warhead.radius;
  for (let index = interceptors.length - 1; index >= 0; index--) {
    const interceptor = interceptors[index];
    const distance = interceptor.position.distanceTo(position);
    if (distance >= warhead.radius) continue;
    const blocked = warships.some((warship) => {
      const { scout, shield } = warship;
      if (!isActiveWarship(warship) || !(raisedMineShields?.has(warship) ?? shield?.active)) return false;
      return traceShield(position, interceptor.position, shield, scout.position, scout.orientation) !== null;
    });
    if (blocked) continue;
    if (warhead.interceptorDamage) interceptor.integrity -= warhead.interceptorDamage * (1 - distance / warhead.radius);
    if (!warhead.interceptorDamage || interceptor.integrity <= EPSILON) destroyInterceptor(state, interceptor);
  }
  let closest = Infinity;
  for (const warship of warships) {
    if (!isActiveWarship(warship)) continue;
    const { scout, shield, ship, bayShutter } = warship;
    const raised = raisedMineShields?.has(warship) ?? shield?.active;
    let gap = raised ? shieldDistance(position, shield, scout.position, scout.orientation) : -Infinity;
    if (raised && raisedMineShields) gap = Math.abs(gap);
    if (gap >= 0) {
      let kind = 'detonation';
      if (gap <= warhead.radius) {
        const damage = warhead.shieldDamage * (1 - gap / warhead.radius);
        kind = absorbShieldHit(shield, damage) ? 'shield-overload' : 'shield';
      }
      if (gap < closest) {
        closest = gap;
        result.warship = warship;
        result.kind = kind;
      }
      continue;
    }
    const distance = blastDistance(position, scout.position, scout.orientation, ship, bayShutter?.closed,
      raisedMineShields ? warhead.radius : Infinity);
    if (distance < closest) {
      closest = distance;
      result.warship = warship;
      result.kind = 'detonation';
    }
    if (distance > warhead.radius) continue;
    const { targetBoxes } = collisionFor(warship.ship, warship.bayShutter?.closed);
    addHullDamage(state, warship, blastHullDamage(warhead, distance, warship.ship));
    for (const box of targetBoxes) {
      const strength = Math.floor(warhead.module * Math.max(0, 1 - distanceToBox(blastPoint, box) / warhead.radius));
      if (strength) damageSubsystem(state, warship, box.part, strength);
    }
  }
  return result;
}

const mineSurface = new Vector3();

function mineNearWarship(state, mine, warship) {
  if (!isActiveWarship(warship)) return false;
  const { scout, ship, shield, bayShutter } = warship;
  if (shield?.active) {
    if (Math.abs(shieldDistance(mine.position, shield, scout.position, scout.orientation, mineSurface)) > MINE_TRIGGER_RANGE) return false;
  } else if (blastDistance(mine.position, scout.position, scout.orientation, ship, bayShutter?.closed,
    MINE_TRIGGER_RANGE, mineSurface) > MINE_TRIGGER_RANGE) return false;
  return !traceDebris(state.debris, mine.position, mineSurface);
}

function advanceMines(state, elapsed) {
  const { mines, time, warships } = state;
  let detonations;
  for (let index = mines.length - 1; index >= 0; index--) {
    const mine = mines[index];
    mine.previousPosition.copy(mine.position);
    mine.position.addScaledVector(mine.velocity, elapsed);
    const expired = time >= mine.field.detonatesAt - EPSILON;
    if (!expired && (time < mine.field.armedAt - EPSILON || !warships.some((warship) => mineNearWarship(state, mine, warship)))) continue;
    mines.splice(index, 1);
    (detonations ??= []).push(mine);
  }
  if (!detonations) return;

  // Mines that fire together see the same shields, even if the first overloads one.
  const raisedShields = new Set(warships.filter(({ shield }) => shield?.active));
  for (const mine of detonations) {
    addFlakBurst(state, mine.position, MINE_BLAST.radius, false, .8);
    const result = detonateWarhead(state, MINE_BLAST, mine.position, raisedShields);
    if (!state.result && !warships.some(isActiveWarship)) {
      result.kind = 'mine-strike';
      state.result = result;
    }
  }
  state.mineEvent = { time, detonations: detonations.length };
}

function clearMine(state, mine, source) {
  const index = state.mines.indexOf(mine);
  if (index < 0) return;
  state.mines.splice(index, 1);
  addFlakBurst(state, mine.position, 32);
  if (state.mineEvent?.time !== state.time || !state.mineEvent.detonations) state.mineEvent = { time: state.time, source };
}

function beginInterceptorDefenseAim(state, emitter, origin, target, mine = false, defended = null) {
  fireInterceptorDefenseBeam(emitter, origin, target.position, mine);
  emitter.phase = 'beam-intercept-aim';
  emitter.phaseRemaining = LASER_PRE_AIM;
  const { beam } = emitter;
  beam.warning = true;
  beam.hit = false;
  beam.damageDealt = false;
  const readyAt = state.time + LASER_PRE_AIM;
  emitter.defenseAim = { target, mine, defended, readyAt };
  target.laserAimUntil = readyAt + 2 * EPSILON;
}

function advanceInterceptorDefenseAim(state, emitter, origin) {
  if (!emitter.defenseAim) return;
  const { target, mine, defended, readyAt } = emitter.defenseAim;
  const items = mine ? state.mines : state.rounds;
  const index = items.indexOf(target);
  if (index < 0 || (defended && !isActiveWarship(defended))) {
    resetInterceptorBeam(emitter);
    return;
  }
  const { beam } = emitter;
  beam.direction.subVectors(target.position, origin);
  const distance = beam.direction.length();
  beam.direction.normalize();
  beam.from.copy(origin).addScaledVector(beam.direction, Math.min(INTERCEPTOR_STATS.beamMuzzle, distance * .5));
  beam.to.copy(target.position);
  if (state.time + EPSILON < readyAt) return;
  const range = mine ? MINE_DEFENSE_RANGE : INTERCEPTOR_BEAM_RANGE;
  if (distance > range || smokeObscures(state.smoke, beam.from, beam.to) ||
    traceWarships(state, beam.from, beam.to, false, 0) || traceDebris(state.debris, beam.from, beam.to, INTERCEPTOR_STATS.beamRadius)) {
    resetInterceptorBeam(emitter);
    return;
  }
  emitter.defenseAim = null;
  fireInterceptorDefenseBeam(emitter, origin, target.position, mine);
  if (mine) {
    clearMine(state, target, interceptorName(emitter));
    return;
  }
  items.splice(index, 1);
  if (defended && defended.nextInterceptorDefenseAt <= readyAt + 2 * EPSILON) {
    defended.nextInterceptorDefenseAt = state.time + INTERCEPTOR_SHARED_COOLDOWN;
    defended.interceptorDefenseVolley = target.scatterVolley ?? null;
  }
  if (state.weapon) {
    state.weapon.hitFlash = .65;
    state.weapon.hitSummary = emitter === state.weapon ? 'Incoming round intercepted' : `${interceptorName(emitter)} intercepted your round`;
  }
}

function advanceGuardMineDefense(state) {
  for (const guard of state.interceptors) {
    if (!state.mines.length) break;
    if (!guard.guardShip || guard.nextMineScanAt > state.time || !interceptorCanIntercept(guard)) continue;
    guard.nextMineScanAt = state.time + MINE_SCAN_INTERVAL;
    let target;
    let nearest = MINE_DEFENSE_RANGE ** 2;
    for (const mine of state.mines) {
      const distance = guard.position.distanceToSquared(mine.position);
      if (distance > nearest || mine.defenseBolt || mine.laserAimUntil > state.time + EPSILON ||
        smokeObscures(state.smoke, guard.position, mine.position) ||
        traceDebris(state.debris, guard.position, mine.position) || traceWarships(state, guard.position, mine.position, false, 0)) continue;
      nearest = distance;
      target = mine;
    }
    if (!target) continue;
    beginInterceptorDefenseAim(state, guard, guard.position, target, true);
  }
}

function shipDefenses(state) {
  return [state.defense, state.flakDefense, state.scatterDefense, state.beamDefense, state.bowDefense, state.pointDefense].filter(Boolean);
}

const moduleDefenses = {
  cannon: 'defense', flak: 'flakDefense', scatter: 'scatterDefense', beam: 'beamDefense', 'point-defense': 'pointDefense',
};

function updateModulePower(warship) {
  const { scout, ship } = warship;
  scout.driveOnline = moduleOnline(warship, 'stern-drive');
  scout.sensorsOnline = !ship.sensorTargets || ship.sensorTargets.some((id) => moduleOnline(warship, id));
  if (!scout.driveOnline) scout.boosting = false;
  if (!scout.sensorsOnline) {
    scout.detectedPlayer = scout.detectedIncomingFire = false;
    warship.incomingRound = null;
  }
}

function suppressModule(warship, target) {
  warship.moduleSuppression[target.id] = EMI_DURATION;
  if (target.system === 'shield') warship.shield.active = false;
  if (target.system === 'bow-beam') resetDefense(warship.bowDefense);
  const defense = warship[moduleDefenses[target.system]];
  if (!defense) return;
  const index = target.mountIndex;
  const mount = defense.mounts.indexOf(index);
  if (mount !== -1) defense.mounts.splice(mount, 1);
  const beam = defense.beams?.findIndex((entry) => entry.index === index);
  if (beam >= 0) defense.beams.splice(beam, 1);
  if (defense.trackingMount === index) defense.trackingMount = -1;
  if (defense.phase !== 'idle' && defense.mounts.length === 0) resetDefense(defense);
}

function detonateEmi(state, point, contact = null, struck = null) {
  const { warhead, warships, interceptors } = state;
  const result = makeResult('emi-miss', point.clone());
  result.blastRadius = warhead.radius;
  const suppressedInterceptors = [];
  for (const interceptor of interceptors) {
    if (point.distanceToSquared(interceptor.position) > warhead.radius ** 2) continue;
    const shielded = warships.some((warship) => isActiveWarship(warship) && warship.shield?.active &&
      traceShield(point, interceptor.position, warship.shield, warship.scout.position, warship.scout.orientation) !== null);
    if (shielded) continue;
    suppressInterceptorBeam(interceptor, EMI_DURATION);
    suppressedInterceptors.push(interceptor);
  }
  if (suppressedInterceptors.length) {
    result.kind = suppressedInterceptors.every((interceptor) => interceptor.guardShip) ? 'emi-guards' : 'emi-interceptors';
    result.suppressedInterceptors = suppressedInterceptors;
  }
  if (contact === 'shield') {
    result.kind = 'emi-shield';
    result.warship = struck;
  }
  let blocked = null;
  const suppressedSystems = [];
  for (const warship of warships) {
    if (!isActiveWarship(warship) || (contact === 'shield' && warship === struck)) continue;
    const { scout, shield, ship } = warship;
    if (shield?.active && !shieldContains(point, shield, scout.position, scout.orientation)) {
      if (shieldDistance(point, shield, scout.position, scout.orientation) <= warhead.radius) blocked ??= warship;
      continue;
    }
    const { emiBoxes } = shipCollision.get(ship);
    blastPoint.copy(point).sub(scout.position).applyQuaternion(traceOrientation.copy(scout.orientation).invert());
    const modules = [];
    for (const box of emiBoxes) {
      const target = box.part;
      if (warship.targetDurability[target.id] === 0 || distanceToBox(blastPoint, box) > warhead.radius) continue;
      suppressModule(warship, target);
      modules.push(target.label);
    }
    if (!modules.length) continue;
    updateModulePower(warship);
    suppressedSystems.push({ ship: warship.name, modules });
    if (contact !== 'shield') result.kind = 'emi-systems';
    result.warship ??= warship;
  }
  if (contact === 'shield') {
    suppressShield(struck.shield, EMI_DURATION);
  }
  if (suppressedSystems.length) result.suppressedSystems = suppressedSystems;
  if (blocked && !result.warship) {
    if (!suppressedInterceptors.length) result.kind = 'emi-blocked';
    result.warship = blocked;
  }
  return result;
}

function destroyInterceptor(state, interceptor) {
  if (interceptor.defenseAim) resetInterceptorBeam(interceptor);
  state.interceptorWrecks.push({ position: interceptor.position.clone(), remaining: .52 });
  state.interceptors.splice(state.interceptors.indexOf(interceptor), 1);
}

function traceWarship(warship, from, to, moving, padding, stepFraction) {
  const { scout, shield, ship, bayShutter } = warship;
  const { hullBoxes, targetBoxes, hullBounds, targetBounds } = collisionFor(ship, bayShutter?.closed);
  const start = moving ? scout.previousPosition : scout.position;
  const partialStep = moving && stepFraction < 1;
  const end = partialStep ? roundScoutEnd.lerpVectors(start, scout.position, stepFraction) : scout.position;
  const endOrientation = partialStep
    ? roundScoutEndOrientation.slerpQuaternions(scout.previousOrientation, scout.orientation, stepFraction) : scout.orientation;
  roundFromScout.copy(from).sub(start);
  roundToScout.copy(to).sub(end);
  if (!moving) {
    traceOrientation.copy(scout.orientation).invert();
    roundFromScout.applyQuaternion(traceOrientation);
    roundToScout.applyQuaternion(traceOrientation);
  }
  const hull = moving
    ? traceScoutMotion(roundFromScout, roundToScout, padding, scout.previousOrientation, endOrientation, hullBoxes, hullBounds)
    : traceBoxes(roundFromScout, roundToScout, hullBoxes, padding, hullBounds);
  const module = moving
    ? traceScoutMotion(roundFromScout, roundToScout, padding, scout.previousOrientation, endOrientation, targetBoxes, targetBounds)
    : traceBoxes(roundFromScout, roundToScout, targetBoxes, padding, targetBounds);
  const target = module && (!hull || module.fraction < hull.fraction - EPSILON) ? module.box.part : null;
  let contact = target ? { fraction: module.fraction, target, box: module.box } : hull;
  if (shield?.active) {
    const fraction = traceMovingShield(from, to, shield, start, end, moving ? scout.previousOrientation : endOrientation, endOrientation, padding);
    if (fraction !== null && (!contact || fraction < contact.fraction)) contact = { fraction, shield: true };
  }
  if (contact) contact.warship = warship;
  return contact;
}

function traceWarships(state, from, to, moving, padding, stepFraction = 1) {
  let nearest = null;
  for (const warship of state.warships) {
    if (!isActiveWarship(warship)) continue;
    const contact = traceWarship(warship, from, to, moving, padding, stepFraction);
    if (contact && (!nearest || contact.fraction < nearest.fraction)) nearest = contact;
  }
  return nearest;
}

function traceWeapon(state, from, to, moving, interceptorPadding = 3, stepFraction = 1, stepDuration = 0, padding = moving ? 1.5 : 0) {
  let contact = traceWarships(state, from, to, moving, padding, stepFraction);
  const attack = traceInterceptors(state.interceptors, from, to, interceptorPadding, moving, stepFraction);
  if (attack && (!contact || attack.fraction < contact.fraction)) contact = attack;
  const cover = traceDebris(state.debris, from, to, padding, -stepDuration, (stepFraction - 1) * stepDuration);
  if (cover && (!contact || cover.fraction <= contact.fraction)) return cover;
  return contact;
}

function applyWeaponHit(state, contact, point, amount = 1, round = null, profile = state.weapon.profile) {
  if (state.school && contact.warship && contact.warship.ship !== state.school.target) return;
  const { weapon } = state;
  weapon.hits++;
  weapon.hitFlash = .23;
  weapon.hitSummary = '';
  if (contact.piece) {
    if (profile.id === 'bow-beam') {
      clearDebris(state, contact.piece);
      weapon.hitSummary = 'Wreckage destroyed';
    } else {
      weapon.hitSummary = round && profile.id === 'cannon'
        ? damageDebris(state, contact.piece, round.velocity, point) : 'Wreckage blocked shot';
    }
    weapon.hitFlash = .5;
    return;
  }
  if (contact.shield) {
    const overloaded = absorbShieldHit(contact.warship.shield, (profile.shieldDamage ?? 0) * amount);
    weapon.hitSummary = overloaded ? 'Shield overloaded' : profile.shieldDamage ? 'Shield charge hit' : 'Shield blocked';
    return;
  }
  if (contact.interceptor) {
    const { interceptor } = contact;
    interceptor.integrity -= profile.interceptor * amount;
    const destroyed = interceptor.integrity <= EPSILON;
    if (destroyed && !state.dogfight) destroyInterceptor(state, interceptor);
    weapon.hitSummary = `${interceptorName(interceptor)} ${destroyed ? 'down' : 'hit'}`;
    return;
  }
  const { target, warship } = contact;
  const practiceDrone = state.school && warship.ship === TRAINING_DRONE;
  if (target) {
    const damage = damageSubsystem(state, warship, target, profile.module * amount);
    if (target.system) {
      const durability = warship.targetDurability[target.id];
      weapon.hitFlash = .85;
      const label = state.warships.length > 1 ? `${warship.name} ${target.label.toLowerCase()}` : target.label;
      weapon.hitSummary = durability ? `${label} ${Math.ceil(durability * 10) / 10}/${target.hp}` : `${label} disabled`;
      return;
    }
    addHullDamage(state, warship, 9 * damage);
  } else {
    const damageScale = warship.ship.rangedHullDamageScale?.[profile.id] ?? warship.ship.damageScale;
    const damage = practiceDrone ? 100 / PRACTICE_DRONE_HITS : Math.round(profile.hull * damageScale) * amount;
    addHullDamage(state, warship, damage);
  }
  if (!warship.defeated) return;
  weapon.hitSummary = `${warship.name} destroyed`;
  weapon.hitFlash = .85;
  if (practiceDrone || !state.warships.some(isActiveWarship)) {
    state.result = makeResult(target ? 'target' : 'hull', point.clone(), target?.id);
    state.result.warship = warship;
    if (practiceDrone) state.result.success = true;
  }
}

function applyFriendlyFire(state, round, contact) {
  const { target, warship } = contact;
  const rapid = round.owner === 'rapid-cannon';
  const heavy = round.owner === 'heavy-cannon';
  const damage = heavy ? 22 : rapid ? 14 : round.owner === 'scatter' ? 5 : 4;
  if (contact.shield) {
    absorbShieldHit(warship.shield, damage);
  } else if (target) {
    const moduleDamage = damageSubsystem(state, warship, target, heavy ? 1.5 : rapid ? 1 : .5);
    if (!target.system) addHullDamage(state, warship, 9 * moduleDamage);
  } else {
    const armor = warship.ship === SCOUT ? 1 : warship.ship.damageScale;
    addHullDamage(state, warship, Math.round(damage * armor));
  }
  const source = round.warship.name;
  state.friendlyFire = { source, victim: warship.name, destroyed: warship.defeated, time: state.time };
  if (warship.defeated && !state.warships.some(isActiveWarship)) {
    const point = round.position.clone().lerp(roundEnd, contact.fraction);
    state.result = makeResult(target ? 'target' : 'hull', point, target?.id);
    state.result.warship = warship;
    state.result.friendlyFire = source;
  }
}

const flakInterceptorPosition = new Vector3();
const flakShipPosition = new Vector3();
const flakShipOrientation = new Quaternion();
const flakPlayerPosition = new Vector3();
const flakPlayerEnd = new Vector3();

function addFlakBurst(state, point, radius, hostile = false, duration = .42) {
  state.flakBursts.push({ position: point.clone(), radius, duration, remaining: duration, hostile });
}

function burstFlak(state, point, stepFraction, profile = state.weapon.profile) {
  const { weapon, interceptors, scout, ship, shield, bayShutter } = state;
  const { fuseRadius, burstRadius } = profile;
  addFlakBurst(state, point, burstRadius);
  if (!interceptors.length) return;

  flakShipPosition.lerpVectors(scout.previousPosition, scout.position, stepFraction);
  flakShipOrientation.slerpQuaternions(scout.previousOrientation, scout.orientation, stepFraction);
  const carrierAlive = isActiveWarship(state.warships[0]);
  const shieldUp = carrierAlive && shield?.active;
  const burstInsideShield = shieldUp && shieldContains(point, shield, flakShipPosition, flakShipOrientation);
  let destroyed = 0;
  let lastDestroyed;
  for (let index = interceptors.length - 1; index >= 0; index--) {
    const interceptor = interceptors[index];
    const target = flakInterceptorPosition.lerpVectors(interceptor.previousPosition, interceptor.position, stepFraction);
    const distance = target.distanceTo(point) - interceptor.radius;
    if (distance >= burstRadius) continue;
    if (shieldUp && (burstInsideShield
      ? !shieldContains(target, shield, flakShipPosition, flakShipOrientation)
      : traceShield(point, target, shield, flakShipPosition, flakShipOrientation) !== null)) continue;
    if (traceDebris(state.debris, point, target)) continue;
    if (carrierAlive && traceHull(point, target, 0, flakShipPosition, flakShipOrientation, ship, bayShutter?.closed) !== null) continue;

    const strength = 1 - Math.max(0, distance - fuseRadius) / (burstRadius - fuseRadius);
    applyWeaponHit(state, { interceptor }, point, strength, null, profile);
    if (interceptor.integrity <= EPSILON) {
      destroyed++;
      lastDestroyed = interceptor;
    }
  }
  if (destroyed) {
    weapon.hitSummary = destroyed === 1 ? `${interceptorName(lastDestroyed)} down` : `${destroyed} interceptors down`;
    weapon.hitFlash = .65;
  }
}

function burstShipFlak(state, round, fraction, stepFraction) {
  const { scout, ship } = round.warship ?? state;
  const time = fraction * stepFraction;
  round.position.lerp(roundEnd, fraction);
  addFlakBurst(state, round.position, round.burstRadius, true);
  flakPlayerPosition.lerpVectors(state.previousPosition, state.position, time);
  flakShipPosition.lerpVectors(scout.previousPosition, scout.position, time);
  flakShipOrientation.slerpQuaternions(scout.previousOrientation, scout.orientation, time);
  return !traceDebris(state.debris, round.position, flakPlayerPosition) &&
    traceHull(round.position, flakPlayerPosition, 0, flakShipPosition, flakShipOrientation, ship) === null;
}

function advanceBeam(state, firing, elapsed) {
  const { weapon } = state;
  if (!firing || elapsed <= 0) {
    weapon.beam = null;
    return;
  }
  if (!weapon.beam) {
    weapon.beam = { from: new Vector3(), to: new Vector3(), hit: false, warning: true };
    weapon.phaseRemaining = LASER_PRE_AIM;
  }
  const { from, to } = weapon.beam;
  const { profile } = weapon;
  const direction = weaponDirection.copy(FORWARD).applyQuaternion(state.orientation);
  from.copy(state.position).addScaledVector(direction, BEAM_ORIGIN);
  to.copy(from).addScaledVector(direction, profile.range);
  const contact = traceWeapon(state, from, to, false);
  if (contact) {
    to.lerpVectors(from, to, contact.fraction);
  }
  if (weapon.beam.warning) {
    weapon.phaseRemaining -= elapsed;
    if (weapon.phaseRemaining <= EPSILON) {
      weapon.beam.warning = false;
      weapon.shots++;
    }
  } else {
    weapon.beam.hit = Boolean(contact);
    if (contact) applyWeaponHit(state, contact, to, elapsed);
  }
}

function interceptIncomingRound(state) {
  const { beamRange, beamMuzzle, beamRadius, radius } = INTERCEPTOR_STATS;
  let nextImpact = Infinity;
  let nearest = -1;
  for (let index = 0; index < state.rounds.length; index++) {
    const round = state.rounds[index];
    const distance = state.position.distanceToSquared(round.position);
    if (!round.warship || round.owner === 'intercept' || round.laserAimUntil > state.time + EPSILON ||
      distance > beamRange ** 2 || distance < EPSILON) continue;
    relativeRoundVelocity.subVectors(round.velocity, state.velocity);
    relativeProjection.copy(round.position).addScaledVector(relativeRoundVelocity, round.lifetime);
    const fraction = traceMovingSphere(round.position, relativeProjection, state.position, state.position,
      radius + (round.burstRadius ?? round.hitPadding ?? 7));
    if (fraction === null || fraction * round.lifetime <= LASER_PRE_AIM || fraction * round.lifetime >= nextImpact) continue;
    guardAim.subVectors(round.position, state.position).normalize();
    guardPosition.copy(state.position).addScaledVector(guardAim, Math.min(beamMuzzle, Math.sqrt(distance) * .5));
    if (smokeObscures(state.smoke, guardPosition, round.position) ||
      traceWeapon(state, guardPosition, round.position, false, beamRadius, 1, 0, beamRadius)) continue;
    nearest = index;
    nextImpact = fraction * round.lifetime;
  }
  if (nearest < 0) return;
  beginInterceptorDefenseAim(state, state.weapon, state.position, state.rounds[nearest]);
}

function advancePlayerInterceptorBeam(state, fire, elapsed) {
  const { weapon } = state;
  const { pulseTime, cooldown, defenseCooldown, beamMuzzle, beamRadius } = INTERCEPTOR_STATS;
  weapon.cooldown = Math.max(0, weapon.cooldown - elapsed);
  if (weapon.defenseAim) advanceInterceptorDefenseAim(state, weapon, state.position);
  else if (weapon.beam) {
    weapon.phaseRemaining -= elapsed;
    if (weapon.phaseRemaining <= EPSILON) {
      if (weapon.beam.warning) {
        weapon.beam.warning = false;
        weapon.phaseRemaining = pulseTime;
        weapon.shots++;
      } else {
        weapon.cooldown = weapon.beam.pointDefense ? defenseCooldown : cooldown;
        weapon.beam = null;
      }
    }
  }
  if (!weapon.beam && weapon.cooldown <= EPSILON) {
    if (fire) {
      weapon.beam = { direction: FORWARD.clone().applyQuaternion(state.orientation),
        from: new Vector3(), to: new Vector3(), hit: false, damageDealt: false, warning: true };
      weapon.phaseRemaining = LASER_PRE_AIM;
    } else interceptIncomingRound(state);
  }
  const { beam } = weapon;
  if (!beam || beam.pointDefense) return;
  beam.from.copy(state.position).addScaledVector(beam.direction, beamMuzzle);
  beam.to.copy(beam.from).addScaledVector(beam.direction, weapon.profile.range);
  const contact = state.dogfight ? traceDogfightBeam(state, state, beam.from, beam.to)
    : traceWeapon(state, beam.from, beam.to, false, beamRadius, 1, 0, beamRadius);
  if (state.dogfight?.controlledPilots && !beam.warning && !beam.blockedByAlly && contact?.interceptor?.team === state.team) {
    beam.blockedByAlly = true;
    weapon.allyBlockedShots = (weapon.allyBlockedShots ?? 0) + 1;
  }
  beam.hit = Boolean(contact && !beam.warning && (!state.dogfight || contact.interceptor?.team !== state.team));
  if (contact) beam.to.lerp(beam.from, 1 - contact.fraction);
  if (beam.hit && !beam.damageDealt) {
    beam.damageDealt = true;
    applyWeaponHit(state, contact, beam.to);
  }
}

function advanceWeapon(state, fire, elapsed) {
  const { weapon } = state;
  weapon.hitFlash = Math.max(0, weapon.hitFlash - elapsed);
  if (weapon.profile.id === 'beam') {
    advanceBeam(state, fire, elapsed);
    return;
  }
  if (state.profile.interceptor) {
    advancePlayerInterceptorBeam(state, fire, elapsed);
    return;
  }

  weapon.cooldown = Math.max(0, weapon.cooldown - elapsed);
  weapon.recoil = Math.max(0, weapon.recoil - elapsed / RECOIL_FLASH);
  const { profile } = weapon;
  if (!fire || weapon.cooldown > EPSILON || state.fuelRemaining < profile.fuelPerShot) return;
  if (state.torpedoSignature === 'silent') {
    state.torpedoSignature = 'exposed';
    for (const warship of state.warships) {
      if (isActiveWarship(warship)) updateShipTracking(warship.scout, state.position, state.debris, state.smoke, state.torpedoSignature);
    }
  }
  // The projectile's recoil and the forward RCS counter-impulse cancel in the same step.
  state.fuelRemaining -= profile.fuelPerShot;
  state.mass = state.dryMass + state.fuelRemaining;
  weapon.recoil = 1;
  weapon.shots++;
  weapon.cooldown = profile.cooldown;
  const direction = weaponDirection.copy(FORWARD).applyQuaternion(state.orientation);
  const from = state.position.clone().addScaledVector(direction, BEAM_ORIGIN);
  const lifetime = profile.range / profile.speed;
  if (profile.spread) {
    const scatterVolley = { interceptionsLeft: SCATTER_INTERCEPT_LIMIT };
    for (const [x, y] of SCATTER_PATTERN) {
      direction.set(x * profile.spread, y * profile.spread, -1).normalize().applyQuaternion(state.orientation);
      const round = addRound(state.rounds, 'gunner', from, direction.multiplyScalar(profile.speed).add(state.velocity), lifetime);
      round.scatterVolley = scatterVolley;
    }
  } else {
    const round = addRound(state.rounds, 'gunner', from, direction.multiplyScalar(profile.speed).add(state.velocity), lifetime);
    if (profile.fuseRadius) round.flak = true;
  }
}

const guardEnd = new Vector3();
const guardPosition = new Vector3();
const guardAim = new Vector3();
const smokeImpact = new Vector3();
const roundProjection = new Vector3();
const relativeProjection = new Vector3();
const relativeRoundVelocity = new Vector3();
const fleetOffset = new Vector3();

function interceptorDefenseTarget(state, round, duration, dt) {
  const horizon = round.lifetime + duration;
  roundProjection.copy(round.position).addScaledVector(round.velocity, horizon);
  let impact = Infinity;
  let target = null;
  for (const warship of state.warships) {
    if (!isActiveWarship(warship)) continue;
    const { position, velocity } = warship.scout;
    relativeRoundVelocity.subVectors(round.velocity, velocity);
    if (fleetOffset.subVectors(position, round.position).dot(relativeRoundVelocity) <= 0) continue;
    relativeProjection.copy(roundProjection).addScaledVector(velocity, -horizon);
    const contact = traceWarship(warship, round.position, relativeProjection, false, 1.5, 1);
    if (contact && contact.fraction < impact) {
      impact = contact.fraction;
      target = warship;
    }
  }
  if (!target || impact * horizon <= LASER_PRE_AIM + duration) return null;
  if (target.nextInterceptorDefenseAt > state.time + EPSILON &&
    (!round.scatterVolley || target.interceptorDefenseVolley !== round.scatterVolley)) return null;
  const cover = traceDebris(state.debris, round.position, roundProjection, 1.5, -dt, horizon - dt);
  return !cover || cover.fraction > impact ? target : null;
}

function aimInterceptorAtRound(state, round, end, duration, dt) {
  const { scatterVolley } = round;
  if (scatterVolley?.interceptionsLeft === 0 || round.laserAimUntil > state.time + EPSILON || round.lifetime <= LASER_PRE_AIM) return;
  const stepFraction = duration / dt;
  let shooter = null;
  let first = Infinity;
  let closest = Infinity;
  for (const interceptor of state.interceptors) {
    if (!interceptorCanIntercept(interceptor)) continue;
    guardEnd.lerpVectors(interceptor.previousPosition, interceptor.position, stepFraction);
    const fraction = traceMovingSphere(round.position, end, interceptor.previousPosition, guardEnd, INTERCEPTOR_BEAM_RANGE);
    if (fraction === null || fraction > first) continue;
    guardPosition.lerpVectors(interceptor.previousPosition, guardEnd, fraction);
    guardAim.lerpVectors(round.position, end, fraction);
    const distance = guardPosition.distanceToSquared(guardAim);
    if (fraction === first && distance >= closest) continue;
    if (smokeObscures(state.smoke, guardPosition, guardAim) ||
      traceWarships(state, guardPosition, guardAim, false, 0) || traceDebris(state.debris, guardPosition, guardAim, .8)) continue;
    shooter = interceptor;
    first = fraction;
    closest = distance;
  }
  if (!shooter) return;
  const defended = interceptorDefenseTarget(state, round, duration, dt);
  if (!defended) return;

  guardPosition.lerpVectors(shooter.previousPosition, shooter.position, first * stepFraction);
  beginInterceptorDefenseAim(state, shooter, guardPosition, round, false, defended);
  // Reserve the shared window while the turret aims. Its cooldown starts if it fires.
  if (defended.nextInterceptorDefenseAt <= state.time + EPSILON) {
    defended.nextInterceptorDefenseAt = shooter.defenseAim.readyAt + 2 * EPSILON;
    defended.interceptorDefenseVolley = scatterVolley ?? null;
  }
  if (scatterVolley) scatterVolley.interceptionsLeft--;
}

const playerShieldDamage = { 'rapid-cannon': 14, 'heavy-cannon': 22, scatter: 5, 'ship-flak': 8,
  'point-defense': 4, 'ship-beam': 15, 'bow-beam': 65, 'interceptor-beam': INTERCEPTOR_STATS.shieldDamage };

function damagePlayer(state, kind, damage, attacker, contact, interceptor, impactPoint = state.position) {
  const { capital } = state;
  if (capital && contact?.shield) {
    absorbShieldHit(capital.shield, playerShieldDamage[kind] ?? 6);
    return;
  }
  if (capital && contact?.target) {
    const { id, system } = contact.target;
    const strength = kind === 'heavy-cannon' ? 1.5 : kind === 'rapid-cannon' ? 1 : .5;
    capital.targetDurability[id] = Math.max(0, capital.targetDurability[id] - strength);
    if (system === 'shield' && capital.targetDurability[id] === 0) disableShield(capital.shield);
  }
  state.integrity = Math.max(0, state.integrity - damage);
  if (state.integrity > 0) return;
  if (state.warhead?.id === 'smoke') {
    state.result = releaseSmoke(state, 'hit', impactPoint, attacker);
    return;
  }
  state.result = makeResult(kind, impactPoint.clone());
  state.result.warship = attacker;
  state.result.interceptor = interceptor;
}

function hitCapitalWithBeam(state, beam, radius, kind, damage, attacker, interceptor) {
  const contact = traceWarship(state.capital, beam.from, beam.to, false, radius, 1);
  beam.hit = Boolean(contact);
  if (!contact) return false;
  beam.to.lerp(beam.from, 1 - contact.fraction);
  if (beam.damageDealt) return false;
  beam.damageDealt = true;
  damagePlayer(state, kind, damage, attacker, contact, interceptor);
  return true;
}

function advanceInterceptBolt(state, warship, bolt, dt) {
  const { rounds, debris, mines, weapon } = state;
  const { target, mineTarget } = bolt;
  const index = (mineTarget ? mines : rounds).indexOf(target);
  if (bolt.lifetime <= 0 || index < 0) {
    bolt.lifetime = 0;
    if (mineTarget) target.defenseBolt = null;
    return false;
  }
  const duration = Math.min(dt, bolt.lifetime, mineTarget ? dt : target.lifetime);
  roundEnd.copy(bolt.position).addScaledVector(bolt.velocity, duration);
  const start = mineTarget ? target.previousPosition : target.position;
  if (mineTarget) interceptedRoundEnd.lerpVectors(start, target.position, duration / dt);
  else interceptedRoundEnd.copy(start).addScaledVector(target.velocity, duration);
  const interception = traceMovingSphere(bolt.position, roundEnd, start, interceptedRoundEnd, mineTarget ? 12 : 8);
  if (interception === null) return true;
  const cover = traceDebris(debris, bolt.position, roundEnd, 0, -dt, duration - dt);
  if (cover && interception >= cover.fraction) return true;
  const targetCover = mineTarget ? null : traceDebris(debris, start, interceptedRoundEnd, 1.5, -dt, duration - dt);
  if (targetCover && interception >= targetCover.fraction) return true;
  bolt.lifetime = 0;
  if (mineTarget) {
    target.defenseBolt = null;
    clearMine(state, target, `${warship.name} point defense`);
  } else {
    rounds.splice(index, 1);
    if (weapon) {
      weapon.hitFlash = .65;
      weapon.hitSummary = `${warship.name} point defense intercepted a round`;
    }
  }
  return false;
}

function advanceRounds(state, dt) {
  const { rounds, debris, warships, weapon } = state;
  for (const warship of warships) {
    const bolts = warship.pointDefense.interceptBolts;
    for (let index = bolts.length - 1; index >= 0; index--) {
      if (!advanceInterceptBolt(state, warship, bolts[index], dt)) bolts.splice(index, 1);
    }
  }
  for (let index = 0; index < rounds.length && !state.result;) {
    const round = rounds[index];
    const duration = Math.min(dt, round.lifetime);
    round.previousPosition.copy(round.position);
    roundEnd.copy(round.position).addScaledVector(round.velocity, duration);
    round.lifetime -= duration;
    const stepFraction = duration / dt;
    if (round.owner === 'gunner') {
      const profile = round.playerProfile ?? weapon.profile;
      const fuseRadius = round.flak ? profile.fuseRadius : undefined;
      const contact = traceWeapon(state, round.position, roundEnd, true, fuseRadius, stepFraction, dt);
      if (!contact) aimInterceptorAtRound(state, round, roundEnd, duration, dt);
      if (contact) {
        round.position.lerp(roundEnd, contact.fraction);
        if (!round.flak || (!round.playerProfile && !contact.interceptor)) applyWeaponHit(state, contact, round.position, 1, round, profile);
        if (round.flak) burstFlak(state, round.position, stepFraction * contact.fraction, profile);
        rounds.splice(index, 1);
        continue;
      }
      if (round.flak && round.playerProfile && round.lifetime <= EPSILON) burstFlak(state, roundEnd, stepFraction, profile);
    } else if (round.owner === 'intercept') {
      if (traceDebris(debris, round.position, roundEnd, 0, -dt, duration - dt)) round.lifetime = 0;
    } else {
      const closeDefense = round.owner === 'point-defense';
      const canHitAllies = round.warship &&
        (round.owner === 'rapid-cannon' || round.owner === 'heavy-cannon' || round.owner === 'scatter' || closeDefense);
      const partialFlakStep = round.burstRadius && stepFraction < 1;
      const playerEnd = partialFlakStep ? flakPlayerEnd.lerpVectors(state.previousPosition, state.position, stepFraction) : state.position;
      const hitPadding = round.burstRadius ?? round.hitPadding ?? (closeDefense ? 5 : 7);
      const playerContact = state.capital ? traceWarship(state.capital, round.position, roundEnd, true,
        round.burstRadius ?? Math.min(hitPadding, 7), partialFlakStep ? stepFraction : 1) : null;
      const hit = state.capital ? playerContact?.fraction ?? null
        : traceMovingSphere(round.position, roundEnd, state.previousPosition, playerEnd, state.collisionRadius + hitPadding);
      let obstruction = null;
      let friendlyContact = null;
      for (const warship of warships) {
        if (!isActiveWarship(warship)) continue;
        if (canHitAllies && warship !== round.warship) {
          const contact = traceWarship(warship, round.position, roundEnd, true, 0, stepFraction);
          if (contact && (obstruction === null || contact.fraction < obstruction)) {
            obstruction = contact.fraction;
            friendlyContact = contact;
          }
          continue;
        }
        const pose = warship.scout;
        const shipEnd = partialFlakStep ? roundScoutEnd.lerpVectors(pose.previousPosition, pose.position, stepFraction) : pose.position;
        const orientation = partialFlakStep
          ? roundScoutEndOrientation.slerpQuaternions(pose.previousOrientation, pose.orientation, stepFraction) : pose.orientation;
        roundFromScout.copy(round.position).sub(pose.previousPosition);
        roundToScout.copy(roundEnd).sub(shipEnd);
        const hull = traceScoutHullMotion(roundFromScout, roundToScout, 0, pose.previousOrientation, orientation,
          warship.ship, warship.bayShutter?.closed);
        if (hull !== null && (obstruction === null || hull < obstruction)) {
          obstruction = hull;
          friendlyContact = null;
        }
      }
      const cover = traceDebris(debris, round.position, roundEnd, 0, -dt, duration - dt);
      const coverFirst = cover && (obstruction === null || cover.fraction <= obstruction);
      const blockedAt = coverFirst ? cover.fraction : obstruction;
      if (hit !== null && (blockedAt === null || hit < blockedAt)) {
        const damaged = !round.burstRadius || burstShipFlak(state, round, hit, stepFraction) || Boolean(playerContact);
        if (damaged) {
          const point = state.warhead?.id === 'smoke' ? smokeImpact.lerpVectors(state.previousPosition, playerEnd, hit) : undefined;
          damagePlayer(state, round.owner, playerRoundDamage(state, round.owner), round.warship, playerContact, undefined, point);
        }
        rounds.splice(index, 1);
        continue;
      }
      if (blockedAt !== null) {
        if (coverFirst) {
          if (round.wreckTarget === cover.piece) {
            damageDebris(state, cover.piece, round.velocity, round.position.lerp(roundEnd, cover.fraction));
          }
        } else if (friendlyContact) {
          applyFriendlyFire(state, round, friendlyContact);
        }
        round.lifetime = 0;
      } else if (round.burstRadius && round.lifetime <= 0) addFlakBurst(state, roundEnd, round.burstRadius, true);
    }
    if (round.lifetime <= 0) rounds.splice(index, 1);
    else {
      round.position.copy(roundEnd);
      index++;
    }
  }
}

function traceBoundary(from, to, radius) {
  const radiusSquared = radius ** 2;
  if (to.lengthSq() <= radiusSquared) return null;
  if (from.lengthSq() >= radiusSquared) return 0;

  const change = boundaryDelta.subVectors(to, from);
  const a = change.lengthSq();
  const b = from.dot(change);
  const c = from.lengthSq() - radiusSquared;
  return (-b + Math.sqrt(b * b - a * c)) / a;
}

function nextEscape(warships) {
  let escape;
  for (const warship of warships) {
    if (!isActiveWarship(warship)) continue;
    const { scout } = warship;
    const crossing = traceBoundary(scout.previousPosition, scout.position, WRECK_ZONE_RADIUS);
    if (crossing === null) continue;
    if (!escape || crossing < escape.fraction - EPSILON) escape = { fraction: crossing, ships: [warship] };
    else if (crossing <= escape.fraction + EPSILON) escape.ships.push(warship);
  }
  return escape;
}

function escapeWarships(state, escaping) {
  let last;
  for (const warship of escaping) {
    if (!isActiveWarship(warship)) continue;
    const { scout } = warship;
    scout.detectedPlayer = false;
    warship.escaped = isCrossingExit(scout.position) ? 'crossed' : 'diverted';
    warship.latch = null;
    last = warship;
  }
  if (!last) return;
  state.lastEscape = { warship: last, time: state.time };
  if (!state.warships.some(isActiveWarship)) {
    state.result = makeResult('escaped', last.scout.position.clone());
    state.result.warship = last;
  }
}

const debrisRelativeFrom = new Vector3();
const debrisRelativeTo = new Vector3();
const debrisCenter = new Vector3();
const debrisLocal = new Vector3();
const debrisSurface = new Vector3();
const debrisNormal = new Vector3();
const debrisSurfaceVelocity = new Vector3();
const debrisPreviousSurface = new Vector3();
const debrisNextSurface = new Vector3();
const debrisRotation = new Quaternion();
const DEBRIS_CLEARANCE = 2;

function traceDebrisImpact(piece, warship) {
  const { scout, shield, ship, bayShutter } = warship;
  const shielded = Boolean(shield?.active);
  const reach = (shielded ? shieldReach(shield) : shipCollision.get(ship).hullRadius) + piece.radius;
  const fraction = traceMovingSphere(piece.previousPosition, piece.position, scout.previousPosition, scout.position, reach);
  if (fraction === null) return null;
  if (shielded) {
    const shieldHit = traceMovingShield(piece.previousPosition, piece.position, shield, scout.previousPosition, scout.position,
      scout.previousOrientation, scout.orientation, piece.radius, true);
    return shieldHit === null ? null : { piece, warship, fraction: shieldHit, shielded };
  }

  const { hullBoxes, hullBounds } = collisionFor(ship, bayShutter?.closed);
  const contact = traceScoutMotion(debrisRelativeFrom.subVectors(piece.previousPosition, scout.previousPosition),
    debrisRelativeTo.subVectors(piece.position, scout.position), piece.radius, scout.previousOrientation, scout.orientation, hullBoxes, hullBounds);
  return contact && { piece, warship, ...contact, shielded };
}

function firstDebrisImpact(state, piece) {
  let nearest = state.capital && state.integrity > 0 ? traceDebrisImpact(piece, state.capital) : null;
  for (const warship of state.warships) {
    if (!isActiveWarship(warship)) continue;
    const contact = traceDebrisImpact(piece, warship);
    if (contact && (!nearest || contact.fraction < nearest.fraction)) nearest = contact;
  }
  return nearest;
}

function placeDebrisOnHull(piece, scout, box, fraction, dt) {
  debrisRotation.copy(scout.previousOrientation).slerp(scout.orientation, fraction);
  debrisLocal.copy(piece.position).sub(debrisCenter).applyQuaternion(sampleOrientation.copy(debrisRotation).invert());
  const { axis, side } = nearestBoxFace(debrisLocal, box);
  debrisNormal.set(0, 0, 0)[axis] = side;
  debrisNormal.applyQuaternion(debrisRotation);

  debrisSurface.copy(debrisLocal).clamp(box.min, box.max);
  debrisSurface[axis] = side < 0 ? box.min[axis] : box.max[axis];
  debrisPreviousSurface.copy(debrisSurface).applyQuaternion(scout.previousOrientation);
  debrisNextSurface.copy(debrisSurface).applyQuaternion(scout.orientation);
  debrisSurfaceVelocity.add(debrisNextSurface.sub(debrisPreviousSurface)).divideScalar(dt);
  debrisLocal[axis] = debrisSurface[axis] + side * (piece.radius + DEBRIS_CLEARANCE);
  debrisSurface.applyQuaternion(debrisRotation).add(debrisCenter);
  piece.position.copy(debrisLocal).applyQuaternion(debrisRotation).add(debrisCenter);
}

function resolveDebrisImpact(state, contact, dt) {
  const { piece, warship, fraction, shielded, box } = contact;
  const { scout, shield, ship } = warship;
  debrisCenter.lerpVectors(scout.previousPosition, scout.position, fraction);
  debrisSurfaceVelocity.subVectors(scout.position, scout.previousPosition);
  piece.position.lerp(piece.previousPosition, 1 - fraction);
  piece.orientation.copy(piece.previousOrientation);
  advanceDebrisOrientation(piece, dt * fraction);

  if (shielded) {
    debrisRotation.copy(scout.previousOrientation).slerp(scout.orientation, fraction);
    shieldDistance(piece.position, shield, debrisCenter, debrisRotation, debrisSurface, debrisNormal);
    debrisLocal.copy(debrisSurface).sub(debrisCenter).applyQuaternion(sampleOrientation.copy(debrisRotation).invert());
    debrisPreviousSurface.copy(debrisLocal).applyQuaternion(scout.previousOrientation);
    debrisNextSurface.copy(debrisLocal).applyQuaternion(scout.orientation);
    debrisSurfaceVelocity.add(debrisNextSurface.sub(debrisPreviousSurface)).divideScalar(dt);
    piece.position.copy(debrisSurface).addScaledVector(debrisNormal, piece.radius + DEBRIS_CLEARANCE);
  } else {
    placeDebrisOnHull(piece, scout, box, fraction, dt);
  }

  const repeated = fraction === 0 && piece.impactShip === warship && piece.impactShielded === shielded;
  const strength = bounceDebris(piece, debrisNormal, debrisSurfaceVelocity, shielded, repeated);
  const remaining = dt * (1 - fraction);
  piece.position.addScaledVector(piece.velocity, remaining);
  advanceDebrisOrientation(piece, remaining);
  piece.bounceStepDuration = dt;
  piece.impactShip = warship;
  piece.impactShielded = shielded;
  if (repeated) return;

  if (shielded) {
    const overloaded = absorbShieldHit(shield, strength);
    state.debrisImpact = { warship, time: state.time, shielded, overloaded };
    return;
  }

  const hullDamage = Math.round(strength * ship.damageScale * .8);
  if (hullDamage === 0) return;
  addFlakBurst(state, debrisSurface, 24 + piece.radius * .18);
  if (warship === state.capital) {
    const integrityDamage = Math.max(1, Math.round(state.maxIntegrity * hullDamage / 100));
    damagePlayer(state, 'debris', integrityDamage, null, null, null, debrisSurface);
  } else {
    addHullDamage(state, warship, hullDamage);
    if (warship.defeated && !state.warships.some(isActiveWarship)) {
      state.result = makeResult('debris-strike', debrisSurface.clone());
      state.result.warship = warship;
    }
  }
  state.debrisImpact = { warship, time: state.time, shielded, destroyed: warship.defeated };
}

function resolveDebrisImpacts(state, dt) {
  let contacts;
  for (const piece of state.debris) {
    const contact = firstDebrisImpact(state, piece);
    if (contact) (contacts ??= []).push(contact);
  }
  if (!contacts) return;
  contacts.sort((a, b) => a.fraction - b.fraction);
  for (let index = 0; index < contacts.length && !state.result; index++) {
    const contact = contacts[index];
    if (!isActiveWarship(contact.warship) || (contact.shielded && !contact.warship.shield.active)) {
      // Once a shield collapses, the next chunk follows its remaining path toward the hull.
      const next = firstDebrisImpact(state, contact.piece);
      if (!next) continue;
      let insertAt = index + 1;
      while (insertAt < contacts.length && contacts[insertAt].fraction < next.fraction) insertAt++;
      contacts.splice(insertAt, 0, next);
      continue;
    }
    resolveDebrisImpact(state, contact, dt);
  }
}

function finishFlight(state) {
  if (state.weapon) {
    state.weapon.beam = null;
    state.weapon.recoil = 0;
  }
  if (state.capital) state.capital.bowDefense.beam = null;
  const { result, warships } = state;
  if (state.dogfight) {
    result.success = result.winner === 'green';
    result.ambushEnded = true;
  } else {
    const warship = result.warship ?? warships.find(isActiveWarship) ?? warships[0];
    result.warship = warship;
    result.hullDamage = warship.scoutDamage;
    result.launchDamage = warship.scoutDamage - warship.launchHullDamage;
    for (const target of warship.ship.targets) {
      const amount = target.hp - warship.targetDurability[target.id];
      if (amount > 0) result.damage.push(damageRecord(target, amount));
    }
    result.ambushEnded = !warships.some(isActiveWarship);
    result.partialVictory = result.ambushEnded && warships.some(({ escaped }) => escaped === 'diverted');
    if (!state.school && result.ambushEnded && warships.every((enemy) => enemy.defeated)) scoreWin(state, result);
  }
  state.rcsLevels.fill(0);
  state.boostLevel = 0;
  state.rcsBurning = false;
  state.braking = false;
  state.fuelRate = 0;
  for (const { scout } of warships) {
    scout.boosting = false;
    scout.rcsForce.set(0, 0, 0);
    scout.rcsTorque.set(0, 0, 0);
  }
}

function advanceSquadron(state, warship, elapsed) {
  const { squadron, scout, ship, shield, wreckDefense } = warship;
  if (!isActiveWarship(warship) || !squadron || squadron.nextLaunch === null || !scout.detectedPlayer) return;
  if (wreckDefense.holdFire || wreckDefense.lastShotAt === state.time) return;
  const { interceptorLaunch } = ship;
  if (!moduleOnline(warship, interceptorLaunch.targetId)) return;
  let slot = vacantScreenSlot(state.interceptors, warship);
  if (slot === -1) return;
  squadron.nextLaunch -= elapsed;
  while (squadron.nextLaunch <= EPSILON) {
    if (holdFireForEmi(warship, .8 + state.position.distanceTo(scout.position) / 460)) {
      squadron.nextLaunch = 0;
      return;
    }
    state.interceptors.push(launchInterceptor(warship, squadron.launched, slot));
    openShieldForFire(shield);
    squadron.launched++;
    if (squadron.launched === interceptorLaunch.lanes.length) {
      squadron.nextLaunch = null;
      break;
    }
    squadron.nextLaunch += interceptorLaunch.interval;
    slot = vacantScreenSlot(state.interceptors, warship);
    if (slot === -1) {
      squadron.nextLaunch = Math.max(0, squadron.nextLaunch);
      break;
    }
  }
}

function advanceInterceptorFire(state, hitPlayerBeam) {
  const traceObstruction = (from, to) => {
    const ship = traceWarships(state, from, to, false, 0);
    const cover = traceDebris(state.debris, from, to, INTERCEPTOR_STATS.beamRadius);
    const fraction = Math.min(ship?.fraction ?? Infinity, cover?.fraction ?? Infinity);
    return Number.isFinite(fraction) ? fraction : null;
  };
  for (const interceptor of state.interceptors) {
    if (!interceptor.beam || interceptor.beam.pointDefense ||
      !advanceInterceptorBeam(state, interceptor, state.collisionRadius, traceObstruction, hitPlayerBeam)) continue;
    if (!hitPlayerBeam) damagePlayer(state, 'interceptor-beam', INTERCEPTOR_STATS.beamDamage, null, null, interceptor);
    if (state.result) return;
  }
}

const emiOffset = new Vector3();
const emiVelocity = new Vector3();

function updateEmiThreat(state, warship) {
  warship.emiTimeToPulse = null;
  const { scout, shield } = warship;
  if (!isActiveWarship(warship) || state.warhead?.id !== 'emi' || !shield || shield.disabled || !moduleOnline(warship, 'shield-generator')) return;
  const distance = state.position.distanceTo(scout.position);
  if (scout.detectedPlayer && distance <= EMI_IDENTIFICATION_RANGE) warship.identifiedEmi = true;
  if (!warship.identifiedEmi || shieldContains(state.position, shield, scout.position, scout.orientation) ||
    shield.suppressed > EPSILON || shield.overloadRemaining > EPSILON) return;
  const gap = emiDistance(state.position, scout.position, scout.orientation, warship, true) - state.warhead.radius;
  if (!Number.isFinite(gap)) return;
  if (gap <= 0) {
    warship.emiTimeToPulse = 0;
    return;
  }
  emiOffset.subVectors(scout.position, state.position);
  emiVelocity.subVectors(state.velocity, scout.velocity);
  const closing = emiOffset.dot(emiVelocity) / distance;
  const acceleration = state.profile.boostThrust / state.mass;
  const speedAtRange = Math.sqrt(closing * closing + 2 * acceleration * gap);
  warship.emiTimeToPulse = closing >= 0 ? 2 * gap / (speedAtRange + closing) : (speedAtRange - closing) / acceleration;
}

function advanceWarships(state, dt) {
  if (state.school) {
    const drone = state.warships.find(({ ship }) => ship === TRAINING_DRONE);
    if (isActiveWarship(drone)) advancePracticeTarget(drone.scout, dt);
    return;
  }
  for (const warship of state.warships) {
    if (!isActiveWarship(warship)) continue;
    const { scout } = warship;
    updateModulePower(warship);
    warship.incomingRound = scanIncomingRounds(scout, state.rounds, state.debris, state.smoke);
    updateShipTracking(scout, state.position, state.debris, state.smoke, state.torpedoSignature);
    const bowTurnRate = bowBeamTurnRate(state, warship, dt);
    const bowAim = warship.bowDefense?.phase === 'tracking' ? warship.bowDefense.aim : undefined;
    const threatRadius = warship.identifiedEmi ? state.warhead.radius : undefined;
    if (warship.latch) removeLatchMotion(scout, warship.latch);
    advanceScout(scout, state.position, state.velocity, dt, warship.incomingRound,
      bowTurnRate, threatRadius, warship.latch?.motion, bowAim);
    if (warship.latch) projectLatchMotion(warship, dt);
  }
}

export function stepFlight(state, input = {}, dt = FIXED_STEP) {
  if (state.result) return;
  if (state.dogfight?.livePolicy) {
    stepDogfightPolicyTeam(state, liveDogfightInputs(state, input), dt);
    observeLiveDogfightStep(state.dogfight);
    return;
  }
  if (dogfightIsWatching(state)) {
    stepDogfight(state, dt);
    return;
  }
  const normalBoost = input.boost && !input.brake ? 1 : 0;
  const doubleBoost = input.fire && !input.brake && state.doubleBoostRemaining > EPSILON;
  const boostStep = doubleBoost ? Math.min(dt, state.doubleBoostRemaining) : dt;
  stepFlightSegment(state, input, boostStep, doubleBoost ? 2 : normalBoost);
  if (!state.result && dt - boostStep > EPSILON) {
    stepFlightSegment(state, input, dt - boostStep, normalBoost);
  }
}

export function enableDogfightSelfPlay(state, pilotIntegrity = INTERCEPTOR_STATS.integrity, useTeamControls = false) {
  const { dogfight } = state;
  dogfight.pilotIntegrity = pilotIntegrity;
  state.integrity = pilotIntegrity;
  state.direction = FORWARD.clone().applyQuaternion(state.orientation);
  Object.defineProperties(state, {
    beam: { get: () => state.weapon.beam },
    beamCooldown: { get: () => state.weapon.cooldown },
  });
  const pilots = [...dogfight.green, ...dogfight.red];
  for (const pilot of pilots) {
    if (pilot !== state) enableDogfightWingPilot(state, pilot, pilotIntegrity);
  }
  dogfight.controlledRed = dogfight.red[0];
  if (dogfight.teamSize > 1 || useTeamControls) {
    dogfight.controlledPilots = pilots;
    dogfight.controlledMotion = pilots.map(() => ({ linear: new Vector3(), angular: new Vector3(), boost: 0, canFire: false }));
  }
}

function enableDogfightWingPilot(state, pilot, integrity) {
  const { dogfight, profile, mission, debris, rounds, warships, smoke, interceptors, weapon, collisionRadius } = state;
  Object.assign(pilot, {
    dogfight, profile, mission, debris, rounds, warships, smoke, interceptors, collisionRadius,
    integrity, pilotControlled: true, dryMass: profile.dryMass, mass: profile.dryMass, fuelRemaining: 0,
    angularVelocity: new Vector3(), travel: new Vector3(), speed: 0, boostLevel: 0,
    rcsLevels: new Float32Array(RCS_JETS.length), weapon: { ...weapon }, collisionAvoidance: createInterceptorAssist(),
  });
  updateTravel(pilot);
  Object.defineProperties(pilot, {
    time: { get: () => state.time },
    boosting: { get: () => pilot.boostLevel > 0 },
    beam: { get: () => pilot.weapon.beam },
    beamCooldown: { get: () => pilot.weapon.cooldown },
    result: { get: () => state.result },
  });
}

const greenLinear = new Vector3();
const greenAngular = new Vector3();
const redLinear = new Vector3();
const redAngular = new Vector3();

function prepareDogfightPilot(pilot, input, dt, linear, angular) {
  const boost = resolveFlightControls(pilot, input, dt, Number(Boolean(input.boost && !input.brake)), 0, 0);
  linear.copy(rcsAcceleration);
  angular.copy(angularAcceleration);
  return boost;
}

function moveDogfightPilot(pilot, input, dt, boost, linear, angular) {
  rcsAcceleration.copy(linear);
  angularAcceleration.copy(angular);
  pilot.previousPosition.copy(pilot.position);
  pilot.previousOrientation.copy(pilot.orientation);
  advanceFlight(pilot, pilot.profile.boostThrust * boost, 0, dt);
  pilot.direction.copy(FORWARD).applyQuaternion(pilot.orientation);
  updateDogfightPilot(pilot, input.brake, boost);
}

function advanceCarrierPilotMotion(flight, pilot, input, dt) {
  if (!pilot.profile) {
    pilot.profile = TORPEDO_CONFIGS.interceptor;
    pilot.mass = pilot.profile.dryMass;
    pilot.fuelRemaining = 0;
    pilot.collisionRadius = INTERCEPTOR_STATS.radius;
    pilot.rcsLevels = new Float32Array(RCS_JETS.length);
    pilot.collisionAvoidance = createInterceptorAssist();
  }
  const { time, debris, warships, interceptors } = flight;
  Object.assign(pilot, { time, debris, warships, interceptors });
  pilot.previousPosition.copy(pilot.position);
  pilot.previousOrientation.copy(pilot.orientation);
  const boost = resolveFlightControls(pilot, input, dt, Number(Boolean(input.boost && !input.brake)), 0, 0);
  advanceFlight(pilot, pilot.profile.boostThrust * boost, 0, dt);
  if (input.brake && pilot.speed < BRAKE_STOP_SPEED) pilot.velocity.set(0, 0, 0);
  pilot.boostLevel = boost;
}

export function stepDogfightSelfPlay(green, greenInput, redInput, dt = FIXED_STEP) {
  if (green.result) return;
  const { controlledRed: red } = green.dogfight;
  // Both collision assists see the same start-of-tick positions.
  const greenBoost = prepareDogfightPilot(green, greenInput, dt, greenLinear, greenAngular);
  const redBoost = prepareDogfightPilot(red, redInput, dt, redLinear, redAngular);
  moveDogfightPilot(green, greenInput, dt, greenBoost, greenLinear, greenAngular);
  moveDogfightPilot(red, redInput, dt, redBoost, redLinear, redAngular);
  stepDogfight(green, dt, () => {
    const redCanFire = red.integrity > EPSILON;
    if (green.integrity > EPSILON) advanceWeapon(green, greenInput.fire, dt);
    if (redCanFire) advanceWeapon(red, redInput.fire, dt);
  });
  updateTravel(green);
  updateTravel(red);
  red.phase = red.beam ? (red.beam.warning ? 'beam-aim' : 'beam-fire') : 'chase';
}

export function stepDogfightPolicyTeam(state, inputs, dt = FIXED_STEP) {
  if (state.result) return;
  const { controlledPilots: pilots, controlledMotion: motion } = state.dogfight;
  // Each pilot's collision assist uses the same start-of-tick positions.
  for (const [index, pilot] of pilots.entries()) {
    if (pilot.integrity <= EPSILON) continue;
    const move = motion[index];
    move.boost = prepareDogfightPilot(pilot, inputs[index], dt, move.linear, move.angular);
  }
  for (const [index, pilot] of pilots.entries()) {
    if (pilot.integrity <= EPSILON) continue;
    const { boost, linear, angular } = motion[index];
    moveDogfightPilot(pilot, inputs[index], dt, boost, linear, angular);
  }
  stepDogfight(state, dt, () => {
    for (const [index, pilot] of pilots.entries()) motion[index].canFire = pilot.integrity > EPSILON;
    for (const [index, pilot] of pilots.entries()) {
      if (motion[index].canFire) advanceWeapon(pilot, inputs[index].fire, dt);
    }
  });
  for (const pilot of pilots) {
    updateTravel(pilot);
    if (pilot !== state) pilot.phase = pilot.beam ? (pilot.beam.warning ? 'beam-aim' : 'beam-fire') : 'chase';
  }
}

function stepDogfight(state, dt, firePlayer) {
  const verdict = advanceDogfight(state, dt, firePlayer);
  if (!verdict) return;
  state.result = makeResult('dogfight', verdict.lastDown.position.clone());
  state.result.winner = verdict.winner;
  state.result.impactOrientation = verdict.lastDown.orientation.clone();
  finishFlight(state);
}

function stepFlightSegment(state, input, duration, boostLevel) {
  let remaining = duration;
  // Resume the unused slice after a deflection or escape, with a bound for crowded wreckage.
  for (let pass = 0; pass < MAX_FLIGHT_SUBSTEPS && remaining > EPSILON && !state.result; pass++) {
    remaining = advanceFlightStep(state, input, remaining, boostLevel) ?? 0;
  }
}

const hullSectionStart = new Vector3();
const hullSectionEnd = new Vector3();

function sweepPlayerHull(state, dt) {
  let contact = null;
  let attack = null;
  let cover = null;
  const sections = state.capital ? CAPITAL_HULL_SECTIONS
    : state.profile.interceptor ? INTERCEPTOR_HULL_SECTIONS : TORPEDO_HULL_SECTIONS;
  for (const [z, radius] of sections) {
    const from = z ? hullSectionStart.set(0, 0, z).applyQuaternion(state.previousOrientation).add(state.previousPosition) : state.previousPosition;
    const to = z ? hullSectionEnd.set(0, 0, z).applyQuaternion(state.orientation).add(state.position) : state.position;
    const shipHit = traceWarships(state, from, to, true, radius);
    if (shipHit && (!contact || shipHit.fraction < contact.fraction)) contact = shipHit;
    const interceptorHit = traceInterceptors(state.interceptors, from, to, radius);
    if (interceptorHit && (!attack || interceptorHit.fraction < attack.fraction)) attack = interceptorHit;
    if (!state.capital) {
      const debrisHit = traceDebris(state.debris, from, to, radius, 0, dt);
      if (debrisHit && (!cover || debrisHit.fraction < cover.fraction)) cover = debrisHit;
    }
  }
  return { contact, attack, cover };
}

const avoidanceVelocity = new Vector3();
const avoidanceEnd = new Vector3();
const avoidanceRelativeEnd = new Vector3();
const obstaclePosition = new Vector3();
const obstacleVelocity = new Vector3();
const avoidanceOffset = new Vector3();
const predictedOffset = new Vector3();
const avoidanceLocal = new Vector3();
const avoidanceManual = new Vector3();
const predictedFighterVelocity = new Vector3();
const avoidanceBoostDirection = new Vector3();

function scanInterceptorCollision(state, boostRequested) {
  const { position, velocity, orientation, collisionRadius, profile, collisionAvoidance: assist } = state;
  assist.nextScanAt = state.time + INTERCEPTOR_AVOIDANCE_SCAN_INTERVAL;
  assist.boostRequested = boostRequested;
  const previousObstacle = assist.obstacle;
  const padding = collisionRadius + INTERCEPTOR_AVOIDANCE_MARGIN;
  const horizon = Math.min(5.2, 1.3 + velocity.length() / 98 + (boostRequested ? .5 : 0));
  avoidanceVelocity.copy(rcsAcceleration).applyQuaternion(orientation).multiplyScalar(.45).add(velocity);
  if (boostRequested) {
    avoidanceBoostDirection.copy(FORWARD).applyQuaternion(orientation);
    avoidanceVelocity.addScaledVector(avoidanceBoostDirection, .45 * profile.boostThrust / state.mass);
  }
  avoidanceVelocity.clampLength(0, INTERCEPTOR_STATS.maxSpeed);
  avoidanceEnd.copy(position).addScaledVector(avoidanceVelocity, horizon);
  assist.obstacle = null;
  assist.label = '';
  let first = Infinity;

  function consider(obstacle, center, motion, fraction, label) {
    if (fraction === null || fraction >= first) return;
    if (fraction <= EPSILON && predictedOffset.subVectors(center, position)
      .dot(avoidanceRelativeEnd.subVectors(avoidanceVelocity, motion)) <= 0) return;
    first = fraction;
    assist.obstacle = obstacle;
    assist.label = label;
    obstaclePosition.copy(center);
    obstacleVelocity.copy(motion);
  }

  const wreck = traceDebris(state.debris, position, avoidanceEnd, padding, 0, horizon);
  if (wreck) consider(wreck.piece, wreck.piece.position, wreck.piece.velocity, wreck.fraction, 'wreckage');
  for (const warship of state.warships) {
    if (!isActiveWarship(warship)) continue;
    const { scout, shield } = warship;
    avoidanceRelativeEnd.copy(avoidanceEnd).addScaledVector(scout.velocity, -horizon);
    const hit = traceWarship(warship, position, avoidanceRelativeEnd, false, padding);
    if (!hit) continue;
    if (hit.shield) avoidanceOffset.set(0, 0, shield.offsetZ);
    else avoidanceOffset.copy(hit.box.min).lerp(hit.box.max, .5);
    avoidanceOffset.applyQuaternion(scout.orientation).add(scout.position);
    consider(warship, avoidanceOffset, scout.velocity, hit.fraction, warship.name);
  }
  const nearbyFighters = state.dogfight ? [...state.interceptors, ...state.dogfight.green] : state.interceptors;
  for (const interceptor of nearbyFighters) {
    if (interceptor === state || interceptor === state.owner) continue;
    const motion = interceptor.velocity ?? predictedFighterVelocity.subVectors(interceptor.position, interceptor.previousPosition)
      .multiplyScalar(1 / FIXED_STEP).clampLength(0, INTERCEPTOR_STATS.maxSpeed * 1.3);
    avoidanceRelativeEnd.copy(interceptor.position).addScaledVector(motion, horizon);
    const fraction = traceMovingSphere(position, avoidanceEnd, interceptor.position, avoidanceRelativeEnd, interceptor.radius + padding);
    consider(interceptor, interceptor.position, motion, fraction, 'another interceptor');
  }
  if (!assist.obstacle) return;

  const { approach, side, acceleration } = assist;
  avoidanceRelativeEnd.subVectors(avoidanceVelocity, obstacleVelocity);
  if (assist.obstacle !== previousObstacle) {
    approach.copy(avoidanceRelativeEnd).normalize();
    if (approach.lengthSq() <= EPSILON) approach.subVectors(obstaclePosition, position).normalize();
  }
  const closingSpeed = Math.max(0, avoidanceRelativeEnd.dot(approach));
  avoidanceOffset.subVectors(position, obstaclePosition);
  avoidanceOffset.addScaledVector(approach, -avoidanceOffset.dot(approach));
  if (avoidanceOffset.lengthSq() < 16) {
    avoidanceOffset.set(1, 0, 0).applyQuaternion(orientation);
    avoidanceOffset.addScaledVector(approach, -avoidanceOffset.dot(approach));
    if (avoidanceOffset.lengthSq() < .05) {
      avoidanceOffset.set(0, 1, 0).applyQuaternion(orientation);
      avoidanceOffset.addScaledVector(approach, -avoidanceOffset.dot(approach));
    }
  }
  // Keep the chosen passing side until this obstacle is clear.
  if (assist.obstacle === previousObstacle && avoidanceOffset.dot(side) < 0) avoidanceOffset.negate();
  side.copy(avoidanceOffset).normalize();
  const urgency = 1 - Math.min(1, first * horizon / 3);
  const deceleration = Math.min(80, closingSpeed) * (.8 + .2 * urgency);
  acceleration.copy(side).multiplyScalar(38).addScaledVector(approach, -deceleration);
}

function updateDogfightPilot(state, braking, boostLevel) {
  if (braking && state.speed < BRAKE_STOP_SPEED) state.velocity.set(0, 0, 0);
  state.boostLevel = boostLevel;
  state.rcsBurning = state.rcsLevels.some((level) => level > EPSILON);
  state.braking = Boolean(braking && rcsAcceleration.lengthSq() > EPSILON);
  const radius = state.mission.boundaryRadius;
  state.boundaryWarning = state.position.lengthSq() >= (radius * .84) ** 2;
  const exit = traceBoundary(state.previousPosition, state.position, radius);
  if (exit !== null) {
    state.position.lerpVectors(state.previousPosition, state.position, exit);
    state.integrity = 0;
    state.lossCause = 'boundary';
  }
}

function resolveFlightControls(state, input, dt, boostLevel, rcsFuel, weaponFlow) {
  const { profile } = state;
  const braking = Boolean(input.brake);
  if (braking) {
    // Limit the last pulse by the largest possible impulse over this step, including fuel loss.
    const maximumFlow = Math.min(RCS_JETS.length * rcsFuel + weaponFlow, state.fuelRemaining / dt);
    const maximumImpulse = impulsePerForce(state.mass, maximumFlow, dt);
    brakeAcceleration.copy(state.velocity).multiplyScalar(-1 / (state.mass * maximumImpulse))
      .applyQuaternion(sampleOrientation.copy(state.orientation).invert());
  }
  const piloting = state.torpedoSignature !== 'silent' || boostLevel || weaponFlow > 0 ||
    input.pitch || input.yaw || input.roll || input.strafe || input.lift || input.reverse || braking;
  if (piloting) {
    resolveRcs(state.rcsLevels, state.angularVelocity, input, dt,
      rcsAcceleration, angularAcceleration, state.mass, profile, braking ? brakeAcceleration : null);
  } else {
    // Silent drift includes passive tumble. A flight command enables the rate controller.
    state.rcsLevels.fill(0);
    rcsAcceleration.set(0, 0, 0);
    angularAcceleration.set(0, 0, 0);
  }
  const assist = state.collisionAvoidance;
  if (assist?.enabled) {
    const boostRequested = boostLevel > 0;
    if (state.time >= assist.nextScanAt - EPSILON || assist.boostRequested !== boostRequested) {
      scanInterceptorCollision(state, boostRequested);
    }
    if (assist.obstacle) {
      const inverse = sampleOrientation.copy(state.orientation).invert();
      avoidanceLocal.copy(assist.acceleration).applyQuaternion(inverse);
      avoidanceManual.copy(rcsAcceleration);
      // Keep useful manual thrust while dropping the component that fights the correction.
      const opposing = avoidanceManual.dot(avoidanceLocal);
      if (opposing < 0) avoidanceManual.addScaledVector(avoidanceLocal, -opposing / avoidanceLocal.lengthSq());
      avoidanceLocal.addScaledVector(avoidanceManual, .4);
      resolveRcs(state.rcsLevels, state.angularVelocity, input, dt,
        rcsAcceleration, angularAcceleration, state.mass, profile, avoidanceLocal);
      if (boostRequested && avoidanceBoostDirection.copy(FORWARD).applyQuaternion(state.orientation).dot(assist.approach) > .1) boostLevel = 0;
    }
  }
  return boostLevel;
}

function advanceFlightStep(state, input, dt, boostLevel) {
  const { capital, gunner, debris, interceptors, interceptorWrecks, flakBursts, mission, warships } = state;
  const { dryMass, warhead, profile } = state;
  if (!profile.interceptor && state.fuelRemaining <= 0) {
    state.fuelRemaining = 0;
    state.mass = dryMass;
    state.previousPosition.copy(state.position);
    state.previousOrientation.copy(state.orientation);
    for (const { scout } of warships) {
      scout.previousPosition.copy(scout.position);
      scout.previousOrientation.copy(scout.orientation);
      scout.previousVelocity.copy(scout.velocity);
    }
    for (const interceptor of interceptors) interceptor.previousPosition.copy(interceptor.position);
    state.result = makeResult('fuel', state.position.clone());
    finishFlight(state);
    return;
  }
  if (dt <= 0) return;
  if (input.fire && warhead) {
    if (warhead.radius > 0) state.torpedoSignature = 'exposed';
    if (warhead.id === 'mine') {
      deployMinefield(state.mines, state.position, state.orientation, state.velocity, state.time);
      state.result = makeResult('mine-deployed', state.position.clone());
      finishFlight(state);
      return;
    }
    if (warhead.id === 'smoke') {
      state.result = releaseSmoke(state, 'manual', state.position);
      finishFlight(state);
      return;
    }
    if (warhead.radius > 0) {
      state.result = warhead.id === 'emi' ? detonateEmi(state, state.position) : detonateWarhead(state);
      finishFlight(state);
      return;
    }
    state.armed = true;
  }

  state.mass = dryMass + state.fuelRemaining;
  const fireWeapon = input.fire && (!state.school || Boolean(state.school.target));
  const weaponFlow = fireWeapon && state.weapon?.beam?.warning === false ? (state.weapon.profile.fuelFlow ?? 0) : 0;
  const rcsFuel = profile.interceptor ? 0 : profile.rcsFuelPerLevel ?? RCS_FUEL_PER_LEVEL;
  const braking = Boolean(input.brake);
  boostLevel = resolveFlightControls(state, input, dt, boostLevel, rcsFuel, weaponFlow);
  const rcsFlow = rcsFuelRate(state.rcsLevels) * rcsFuel;
  const thrust = profile.boostThrust * boostLevel;
  const mainFlow = profile.interceptor ? 0 : profile.fuelMass / profile.boostReserve * boostLevel;
  const fuelRate = mainFlow + rcsFlow + weaponFlow;
  if (state.torpedoSignature === 'silent' && (mainFlow > 0 || rcsFlow > 0 || weaponFlow > 0)) state.torpedoSignature = 'exposed';
  const timeToEmpty = fuelRate > 0 ? state.fuelRemaining / fuelRate : Infinity;
  const stepTime = Math.min(dt, timeToEmpty);
  state.previousPosition.copy(state.position);
  state.previousOrientation.copy(state.orientation);
  advanceWarships(state, stepTime);
  const impulse = advanceFlight(state, thrust, fuelRate, stepTime);
  if (state.dogfight) {
    updateDogfightPilot(state, braking, boostLevel);
    stepDogfight(state, stepTime, () => advanceWeapon(state, fireWeapon, stepTime));
    updateTravel(state);
    return;
  }
  for (const warship of warships) {
    if (!isActiveWarship(warship)) continue;
    const { bayShutter, ship, scout } = warship;
    if (bayShutter && !(warship.moduleSuppression[ship.bayShutter.targetId] > 0)) {
      bayShutter.remaining -= stepTime;
      while (bayShutter.remaining <= EPSILON) {
        bayShutter.closed = !bayShutter.closed;
        bayShutter.remaining += bayShutter.closed ? ship.bayShutter.closedTime : ship.bayShutter.openTime;
      }
    }
    if (!state.school) updateShipTracking(scout, state.position, debris, state.smoke, state.torpedoSignature);
  }
  advanceInterceptors(state, stepTime, traceHull, traceScoutHullMotion, advanceCarrierPilotMotion);

  const { contact, attack, cover } = sweepPlayerHull(state, stepTime);
  const boundary = traceBoundary(state.previousPosition, state.position, mission.boundaryRadius);
  const escape = nextEscape(warships);
  let fraction = contact?.fraction ?? 1;
  let kind = contact?.shield ? 'shield' : contact?.target ? 'target' : contact ? 'hull' : null;
  let debrisContact = cover;
  let resumeStep = false;
  if (attack && (!kind || attack.fraction < fraction - EPSILON)) {
    fraction = attack.fraction;
    kind = 'interceptor';
  }
  if (cover && (!kind || cover.fraction < fraction)) {
    fraction = cover.fraction;
    kind = 'debris';
  }
  if (boundary !== null && (!kind || boundary < fraction)) {
    fraction = boundary;
    kind = 'boundary';
  }
  if (escape && escape.fraction <= fraction) {
    fraction = escape.fraction;
    kind = 'escape';
    resumeStep = true;
  }
  const elapsed = stepTime * fraction;

  state.time += elapsed;
  advanceDebris(debris, elapsed);
  if (capital) {
    advanceShield(capital.shield, elapsed, 0, smokeShieldDrain(state.smoke, state.position, state.orientation, capital.shield));
    capital.scout.boosting = boostLevel > 0;
    capital.scout.rcsForce.copy(rcsAcceleration).multiplyScalar(.05).clampScalar(-1, 1);
    capital.scout.rcsTorque.copy(angularAcceleration).multiplyScalar(2).clampScalar(-1, 1);
  }
  while (state.breakups.length && state.time - state.breakups[0].time >= BREAKUP_DURATION) state.breakups.shift();
  for (const warship of warships) {
    const suppression = warship.moduleSuppression;
    if (warship.shield) {
      const drain = smokeShieldDrain(state.smoke, warship.scout.position, warship.scout.orientation, warship.shield);
      advanceShield(warship.shield, elapsed, suppression['shield-generator'] ?? 0, drain);
    }
    for (const id in suppression) {
      const remaining = suppression[id] - elapsed;
      if (remaining > EPSILON) suppression[id] = remaining;
      else delete suppression[id];
    }
  }
  advanceSmoke(state.smoke, elapsed);
  for (const interceptor of interceptors) {
    const remaining = interceptor.beamSuppression - elapsed;
    interceptor.beamSuppression = remaining > EPSILON ? remaining : 0;
  }
  if (boostLevel === 2) {
    const remaining = state.doubleBoostRemaining - elapsed;
    state.doubleBoostRemaining = remaining > EPSILON ? remaining : 0;
  }
  state.boostLevel = elapsed > 0 ? boostLevel : 0;
  state.rcsBurning = elapsed > 0 && (rcsFlow > 0 || (profile.interceptor && state.rcsLevels.some((level) => level > EPSILON)));
  state.braking = braking && rcsAcceleration.lengthSq() > EPSILON && elapsed > 0;
  state.fuelRate = fuelRate;
  if (fraction < 1) {
    state.position.lerpVectors(state.previousPosition, state.position, fraction);
    state.orientation.slerp(state.previousOrientation, 1 - fraction);
    for (const warship of warships) {
      if (!isActiveWarship(warship)) continue;
      const { scout } = warship;
      scout.position.lerpVectors(scout.previousPosition, scout.position, fraction);
      scout.velocity.lerpVectors(scout.previousVelocity, scout.velocity, fraction);
      scout.orientation.slerp(scout.previousOrientation, 1 - fraction);
    }
    const impulseDifference = impulsePerForce(state.mass, fuelRate, elapsed) - impulse;
    if (profile.interceptor) state.velocity.copy(uncappedInterceptorVelocity);
    state.velocity.addScaledVector(motionForce, impulseDifference);
    state.angularVelocity.addScaledVector(angularAcceleration, state.mass * impulseDifference);
    updateTravel(state);
    for (const interceptor of interceptors) interceptor.position.lerpVectors(interceptor.previousPosition, interceptor.position, fraction);
  }
  for (const warship of warships) {
    if (warship.latch && isActiveWarship(warship)) commitLatchMotion(warship, elapsed, fraction);
  }
  if (braking && state.speed < BRAKE_STOP_SPEED) {
    state.velocity.set(0, 0, 0);
    updateTravel(state);
  }
  state.fuelRemaining = elapsed >= timeToEmpty ? 0 : Math.max(0, state.fuelRemaining - fuelRate * elapsed);
  state.mass = dryMass + state.fuelRemaining;
  state.boundaryWarning = state.position.lengthSq() >= (mission.boundaryRadius * 0.84) ** 2;

  if (elapsed > EPSILON) {
    for (let index = interceptorWrecks.length - 1; index >= 0; index--) {
      interceptorWrecks[index].remaining -= elapsed;
      if (interceptorWrecks[index].remaining <= 0) interceptorWrecks.splice(index, 1);
    }
    for (let index = flakBursts.length - 1; index >= 0; index--) {
      flakBursts[index].remaining -= elapsed;
      if (flakBursts[index].remaining <= 0) flakBursts.splice(index, 1);
    }
    if (debris.length && !state.school) resolveDebrisImpacts(state, elapsed);
    if (kind === 'debris' && cover.piece.bounceStepDuration) {
      debrisContact = traceDebris(debris, state.previousPosition, state.position, state.collisionRadius, -elapsed, 0);
      if (!debrisContact) {
        kind = null;
        resumeStep = true;
      }
    }
    if (!state.result && state.mines.length) advanceMines(state, elapsed);
  }
  if (state.result) {
    finishFlight(state);
    return;
  }

  if (kind === 'debris' && deflectGentleContact(state, debrisContact.piece, state.collisionRadius)) {
    kind = null;
    resumeStep = true;
    state.lastDebrisBumpAt = state.time;
    updateTravel(state);
  }

  if (kind === 'interceptor' && capital) {
    destroyInterceptor(state, attack.interceptor);
    damagePlayer(state, 'interceptor-collision', 1, null, { shield: false }, attack.interceptor);
  } else if (kind === 'interceptor') {
    const { interceptor } = attack;
    destroyInterceptor(state, interceptor);
    if (warhead?.id === 'emi') state.result = detonateEmi(state, state.position);
    if (!state.result || state.result.kind === 'emi-miss') {
      const point = interceptor.position.clone().sub(state.position).setLength(state.collisionRadius).add(state.position);
      state.result = makeResult('interceptor-collision', point);
    }
    state.result.interceptor = interceptor;
  } else if (warhead?.id === 'smoke' && kind === 'shield') {
    const { warship } = contact;
    const { position, orientation } = warship.scout;
    const point = new Vector3();
    shieldDistance(state.position, warship.shield, position, orientation, point);
    state.result = releaseSmoke(state, 'shield', point, warship);
  } else if (warhead?.id === 'emi' && (kind === 'shield' || kind === 'target' || kind === 'hull')) {
    state.result = detonateEmi(state, state.position, kind, contact.warship);
  } else if (kind === 'boundary' || kind === 'shield' || kind === 'debris') {
    state.result = makeResult(kind, state.position.clone());
    if (kind === 'shield') {
      contact.warship.shield.flash = .24;
      state.result.warship = contact.warship;
    }
  } else if (kind && kind !== 'escape') {
    const { warship, target } = contact;
    const { scout } = warship;
    const point = state.position.clone().sub(scout.position)
      .applyQuaternion(sampleOrientation.copy(scout.orientation).invert()).clamp(contact.box.min, contact.box.max)
      .applyQuaternion(scout.orientation).add(scout.position);
    if (gunner || !state.armed) {
      state.result = makeResult('crash', point);
      state.result.warship = warship;
    } else if (warhead.id === 'latch') {
      state.result = latchImpact(state, warship, point, contact.box);
    } else {
      state.result = armorPiercingResult(state, warship, point, target);
    }
  }
  if (!state.result && elapsed > EPSILON) {
    advanceRounds(state, elapsed);
    if (!state.result && capital) advancePlayerBattleshipWeapons(state, input, elapsed, traceHull, traceWeapon, applyWeaponHit);
    else if (!state.result && gunner) advanceWeapon(state, fireWeapon, elapsed);
  }
  if (!state.result && kind === 'escape') escapeWarships(state, escape.ships);
  if (!state.result && elapsed > EPSILON) {
    const hitPlayerBeam = capital ? hitCapitalWithBeam : undefined;
    if (!state.result && interceptors.length) {
      for (const interceptor of interceptors) advanceInterceptorDefenseAim(state, interceptor, interceptor.position);
      if (state.mines.length) advanceGuardMineDefense(state);
      commitInterceptorOffense(interceptors);
      advanceInterceptorFire(state, hitPlayerBeam);
    }
    if (!state.result && !profile.interceptor && state.fuelRemaining === 0) state.result = makeResult('fuel', state.position.clone());
    if (!state.result && !state.school) {
      for (const warship of warships) {
        updateEmiThreat(state, warship);
        const hit = advanceDefense(state, elapsed, traceHull, state.collisionRadius, warship.incomingRound, warship, hitPlayerBeam, clearDebris);
        if (hit) damagePlayer(state, hit.kind, hit.damage, warship);
        if (state.result) break;
      }
      if (!state.result) {
        for (const warship of warships) advanceSquadron(state, warship, elapsed);
      }
    }
  }
  if (state.result) finishFlight(state);
  if (resumeStep) return stepTime - elapsed;
}
