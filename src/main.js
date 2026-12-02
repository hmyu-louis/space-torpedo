import { Euler, Quaternion, Vector3 } from 'three';
import { MAX_AMBIENT_DRIFT_SPEED, traceDebris } from './debris.js';
import { cycleDogfightFighter, dogfightIsWatching, dogfightSize } from './dogfight.js';
import { MAX_DOGFIGHT_REPLAY_BYTES, advanceDogfightReplay, readDogfightReplay, startDogfightReplay } from './dogfight-replay.js';
import { DOGFIGHT, EMI_DURATION, FIXED_STEP, MISSIONS, SCOUT, abandonFlight, ambushRecordCraft, blastDistance, blastHullDamage,
  createAmbushRun, createFlight, createSchoolFlight, emiDistance, getTorpedoConfiguration, launchAmbushTorpedo, stepFlight, traceHull } from './flight.js';
import { FLIGHT_SCHOOL, PRACTICE_DRONE_HITS, SCHOOL_DRILL_COUNT, SCHOOL_TARGETS, advanceSchoolDrill, createSchoolDrill,
  practiceDroneLead, schoolAdvice, schoolProgress } from './flight-school.js';
import { closingSpeed, interceptTime } from './guidance.js';
import { INTERCEPTOR_STATS, interceptorName, vacantScreenSlot } from './interceptor.js';
import { LASER_PRE_AIM } from './laser.js';
import { MINES_PER_FIELD, MINE_ARM_TIME, MINE_LIFETIME, MINE_LIMIT } from './mines.js';
import { createRadar } from './radar.js';
import { createScene } from './scene.js';
import { shieldDistance, traceShield } from './shield-shape.js';
import { isActiveWarship, moduleOnline } from './ships.js';
import { SMOKE_DURATION, smokeObscures } from './smoke.js';

const byId = (id) => document.getElementById(id);
const canvas = byId('scene-canvas');
const screens = Object.fromEntries(['garage', 'flight', 'pause', 'debrief'].map((name) => [name, byId(name)]));
const storageKey = 'space-torpedo.prototype.v1';
const firstMission = 'listening-post';
const REPLAY_CAMERA_VIEWS = ['chase', 'nose', 'wide-chase'];
const CAMERA_LABELS = { chase: 'Chase', nose: 'Nose', 'wide-chase': 'Wide Chase', bridge: 'Bridge' };
const flightKeys = new Set([
  'KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyQ', 'KeyE',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'ShiftLeft', 'ShiftRight', 'KeyR', 'KeyB',
]);
const threatLabels = {
  launch: 'launching from the lower bay',
  deploy: 'moving to its sector',
  patrol: 'on patrol',
  return: 'returning to its sector',
  search: 'searching last contact',
  chase: 'closing to beam range',
  'beam-aim': 'aiming beam',
  'beam-fire': 'beam firing',
  'beam-intercept-aim': 'point defense aiming',
  'beam-intercept': 'point defense intercepted a round',
};
const threatPriority = { 'beam-fire': 5, 'beam-aim': 4, 'beam-intercept': 3, 'beam-intercept-aim': 2, chase: 1 };

function readSave() {
  try {
    return JSON.parse(localStorage.getItem(storageKey)) ?? {};
  } catch {
    return {};
  }
}

const saved = readSave();
const savedMission = saved.mission === 'escort-screen' ? 'launch-bays' : saved.mission;
const savedConfiguration = saved.configuration ?? (saved.craft === 'gunner' ? 'gunner' : saved.warhead);
const configuration = savedConfiguration === 'gunner' ? (saved.weapon === 'cannon' ? 'cannon' : 'beam') : savedConfiguration;
const records = {};
const recordLabels = { torpedo: 'Torpedo', interceptor: 'Interceptor', battleship: 'Battleship', mixed: 'Mixed craft', ambush: 'Earlier combined' };

function recordKey(mission, craft) {
  return `${craft}/${mission}`;
}

function mergeRecord(key, record) {
  if (!Number.isFinite(record?.score) || !Number.isFinite(record?.time)) return;
  const previous = records[key];
  records[key] = {
    score: Math.max(record.score, previous?.score ?? 0),
    time: Math.min(record.time, previous?.time ?? Infinity),
  };
}

for (const missionId of Object.keys(MISSIONS)) {
  for (const craft of Object.keys(recordLabels)) {
    const key = recordKey(missionId, craft);
    mergeRecord(key, saved.records?.[key]);
  }
  const torpedoKey = recordKey(missionId, 'torpedo');
  mergeRecord(torpedoKey, saved.records?.[missionId]);
  mergeRecord(torpedoKey, saved.records?.[`gunner/${missionId}`]);
  if (missionId === firstMission) mergeRecord(torpedoKey, saved.record);
}
const preferences = {
  mission: Object.hasOwn(MISSIONS, savedMission) ? savedMission : (saved.schoolCompleted ? firstMission : FLIGHT_SCHOOL.id),
  schoolCompleted: saved.schoolCompleted === true,
  configuration: getTorpedoConfiguration(configuration).id,
  dogfightSize: dogfightSize(saved.dogfightSize),
  dogfightMode: saved.dogfightMode === 'spectator' ? 'spectator' : 'pilot',
  view: saved.view === 'nose' ? 'nose' : 'chase',
  inputStyle: saved.inputStyle === 'mouse' ? 'mouse' : 'keyboard',
  invertY: saved.invertY === true,
  collisionAssist: saved.collisionAssist !== false,
  reducedMotion: typeof saved.reducedMotion === 'boolean'
    ? saved.reducedMotion
    : matchMedia('(prefers-reduced-motion: reduce)').matches,
  sensitivity: Number.isFinite(saved.sensitivity) ? Math.max(0.5, Math.min(1.75, saved.sensitivity)) : 1,
  records,
};

function savePreferences() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(preferences));
  } catch {
    // Flight and records still work for the current session.
  }
}

function setText(element, text) {
  if (element && element.textContent !== text) element.textContent = text;
}

function systemSuppressionLabel(warship) {
  const timers = Object.entries(warship.moduleSuppression).filter(([id]) => warship.targetDurability[id] > 0);
  if (!timers.length) return '';
  const remaining = timers.map(([, time]) => time);
  const earliest = Math.min(...remaining);
  const next = Math.max(...remaining) - earliest > .05 ? 'next recovery ' : '';
  return `${timers.length} ${timers.length === 1 ? 'system' : 'systems'} offline · ${next}${Math.max(.1, earliest).toFixed(1)} s`;
}

function interceptorSuppressionLabel(interceptors) {
  let count = 0;
  let blueOnly = true;
  let remaining = Infinity;
  for (const interceptor of interceptors) {
    if (interceptor.beamSuppression <= 0) continue;
    count++;
    blueOnly &&= Boolean(interceptor.guardShip);
    remaining = Math.min(remaining, interceptor.beamSuppression);
  }
  const label = blueOnly ? 'guard' : 'interceptor';
  return count ? `${count} ${label} ${count === 1 ? 'beam' : 'beams'} offline · ${Math.max(.1, remaining).toFixed(1)} s` : '';
}

function shieldChargeLabel(shield) {
  return `${Math.ceil(100 * shield.charge / shield.capacity)}%`;
}

function makeMarker(type, label) {
  const marker = document.createElement('div');
  marker.className = `flight-marker marker-${type}`;
  marker.hidden = true;
  if (label) {
    const caption = document.createElement('span');
    caption.className = 'marker-label';
    marker.append(caption);
  }
  byId('flight-markers').append(marker);
  return marker;
}

function makeContactMarker(type) {
  const marker = makeMarker(type, true);
  const label = marker.firstElementChild;
  const connector = document.createElement('span');
  connector.className = 'marker-connector';
  marker.prepend(connector);
  return { marker, label, connector };
}

function axisSpeed(value, positive, negative) {
  const speed = Math.round(value);
  return speed === 0 ? '0 u/s' : `${Math.abs(speed)} ${speed > 0 ? positive : negative}`;
}

function attitudeAngle(value, positive, negative) {
  const degrees = Math.round(value * 180 / Math.PI);
  return degrees === 0 ? '0°' : `${Math.abs(degrees)}° ${degrees > 0 ? positive : negative}`;
}

function dogfightScore({ green, red, teamSize }) {
  return `Green ${green.length}/${teamSize} · Red ${red.length}/${teamSize}`;
}

const previewAngles = {
  fleet: { yaw: -.27, pitch: 1.01, zoom: 1 },
  craft: { yaw: 2.24, pitch: .39, zoom: 1 },
  ship: { yaw: .91, pitch: .43, zoom: 1 },
};
const specNumber = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const spec = (value) => specNumber.format(value);

function loadoutStats(profile) {
  const { id, ship, weapon, integrity, boostReserve, radius, dryMass, fuelMass, boostThrust, pitchYawRate, rollRate } = profile;
  const mass = dryMass + fuelMass;
  const details = [['Turn / roll', `${Math.round(pitchYawRate * 180 / Math.PI)}°/s · ${Math.round(rollRate * 180 / Math.PI)}°/s`]];
  const summary = [`${integrity} hull HP`];
  if (profile.interceptor) {
    summary.push(`${spec(weapon.range)} u beam`, `${spec(INTERCEPTOR_STATS.maxSpeed)} u/s top speed`);
    details.push(['Pulse / cooldown', `${INTERCEPTOR_STATS.pulseTime} s · ${INTERCEPTOR_STATS.cooldown} s`],
      ['Fuel', 'Unlimited'], ['Defense', 'Automatic point defense']);
    return { summary, details };
  }

  const range = ship?.bowBeam?.range ?? weapon?.range;
  if (range) summary.push(`${spec(range)} u ${ship ? 'bow beam' : 'range'}`);
  else if (id === 'latch') summary.push(`Up to ${profile.latchDuration} s attached`);
  else if (id === 'armor-piercing') summary.push(`${profile.doubleBoostDuration} s double boost`);
  else if (id === 'mine') summary.push(`${MINES_PER_FIELD} mines`);
  else summary.push(`${spec(radius)} u radius`);
  summary.push(`${boostReserve} s boost reserve`);
  details.push(['Launch mass / fuel', `${spec(mass)} kg · ${spec(fuelMass)} kg`],
    ['Launch acceleration', `${Math.round(boostThrust / mass)} u/s²`]);
  if (ship) {
    details.push(['Heavy cannons', `${ship.cannons.length} mounts · ${spec(weapon.range)} u range`],
      ['Shield capacity', spec(ship.shield.capacity)]);
  } else if (weapon) {
    const unit = weapon.fuelFlow ? '/s' : weapon.spread ? '/pellet' : '/round';
    const fuel = weapon.fuelFlow ? `${weapon.fuelFlow} kg/s` : `${weapon.fuelPerShot} kg/${weapon.spread ? 'burst' : 'shot'}`;
    details.push(['Base hull / shield', `${weapon.hull} hull · ${weapon.shieldDamage ?? 0} shield${unit}`], ['Fuel when firing', fuel]);
    if (weapon.speed) details.push(['Muzzle speed', `${spec(weapon.speed)} u/s`]);
    if (weapon.burstRadius) details.push(['Burst radius', `${weapon.burstRadius} u`]);
    if (weapon.fuelFlow) details.push(['Pre-aim', `${LASER_PRE_AIM} s`]);
  } else if (id === 'smoke') details.push(['Cloud', `${radius} u manual · ${radius / 2} u on shield impact or shootdown · ${SMOKE_DURATION} s`]);
  else if (id === 'emi') details.push(['Shutdown', `${EMI_DURATION} s`]);
  else if (id === 'mine') details.push(['Mine timing', `${MINE_ARM_TIME} s to arm · ${MINE_LIFETIME} s lifetime`], ['Blast radius', `${radius} u per mine`]);
  else if (profile.doubleBoostDuration && id === 'latch') details.push(['Double boost', `${profile.doubleBoostDuration} s`]);
  else if (id === 'nuclear') details.push(['Base blast', `${profile.hull} hull · ${profile.shieldDamage} shield`]);
  return { summary, details };
}

function createPreview(element, pick) {
  const preview = { element, orbit: { ...previewAngles.fleet }, viewport: null };
  let drag;

  function rotate(horizontal, vertical) {
    const { orbit } = preview;
    orbit.yaw = (orbit.yaw + horizontal) % (2 * Math.PI);
    orbit.pitch = (orbit.pitch + vertical) % (2 * Math.PI);
  }
  preview.zoomBy = (factor) => {
    preview.orbit.zoom = Math.max(.65, Math.min(1.9, preview.orbit.zoom * factor));
  };

  element.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || drag) return;
    element.focus({ preventScroll: true });
    element.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, moving: false };
  });
  element.addEventListener('pointermove', (event) => {
    if (drag?.id !== event.pointerId) return;
    if (!drag.moving && Math.hypot(drag.x - event.clientX, drag.y - event.clientY) < 5) return;
    drag.moving = true;
    element.classList.add('is-dragging');
    rotate((drag.x - event.clientX) * .012, (event.clientY - drag.y) * .012);
    drag.x = event.clientX;
    drag.y = event.clientY;
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    element.addEventListener(type, (event) => {
      if (drag?.id !== event.pointerId) return;
      if (type === 'pointerup' && !drag.moving) pick(event.clientX, event.clientY);
      drag = null;
      element.classList.remove('is-dragging');
    });
  }
  element.addEventListener('wheel', (event) => {
    event.preventDefault();
    const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
    preview.zoomBy(Math.exp(-Math.max(-160, Math.min(160, delta)) * .002));
  }, { passive: false });
  element.addEventListener('keydown', (event) => {
    if (event.key === '+' || event.key === '=' || event.key === '-') {
      event.preventDefault();
      preview.zoomBy(event.key === '-' ? 1 / 1.18 : 1.18);
      return;
    }
    const horizontal = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft');
    const vertical = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp');
    if (!horizontal && !vertical) return;
    event.preventDefault();
    rotate(horizontal * .16, vertical * .16);
  });

  return preview;
}

function startGame(scene) {
  const preview = createPreview(byId('garage-preview'), (x, y) => {
    if (previewMode !== 'fleet' || inspectedShip !== null) return;
    const index = scene.pickGarageShip(x, y);
    if (index !== null) inspectShip(index);
  });
  const orbits = Object.fromEntries(Object.entries(previewAngles).map(([mode, angle]) => [mode, { ...angle }]));
  let previewMode = 'fleet';
  let inspectedShip = null;
  let previewMission;
  let previewRun;
  let previewFleet = [];
  let fleetSummary = '';
  let fleetButtons = [];
  let previewConfiguration;
  let phase = 'garage';
  let flight;
  let ambushRun;
  let mouseStatus = 'keyboard';
  let mouseX = 0;
  let mouseY = 0;
  let playerShipView = 'bridge';
  let schoolView = 'chase';
  let replayView = 'chase';
  let playback;
  let secondaryPressed = false;
  let bowPressed = false;
  let lastFrame;
  let accumulator = 0;
  let debriefStart = 0;
  let redrawPause = false;
  let zoomed = false;
  let markerAspect = 1;
  let markerVerticalLimit = 0.76;
  let lastRadarDraw = -Infinity;
  const radar = createRadar(byId('flight-radar'));
  const keys = new Set();
  const input = { pitch: 0, yaw: 0, roll: 0, strafe: 0, lift: 0, reverse: false, boost: false, brake: false,
    fire: false, secondary: false, bow: false };
  const front = new Vector3();
  const aimPoint = new Vector3();
  const renderPosition = new Vector3();
  const renderOrientation = new Quaternion();
  const inverseOrientation = new Quaternion();
  const scoutOrientation = new Quaternion();
  const attitude = new Euler(0, 0, 0, 'YXZ');
  const localVelocity = new Vector3();
  const scoutPosition = new Vector3();
  const scoutOffset = new Vector3();
  const relativeVelocity = new Vector3();
  const brakeDirection = new Vector3();
  const roundOffset = new Vector3();
  const roundMotion = new Vector3();
  const interceptorPoint = new Vector3();
  const fleetPoint = new Vector3();
  const fleetOrientation = new Quaternion();
  const fleetMarkers = [];
  const activeFleetMarkers = [];
  const interceptorMarkers = new Map();
  const sensorContacts = new WeakMap();
  const activeInterceptorMarkers = [];
  const markerObstacles = screens.flight.querySelectorAll(
    '.flight-objective, .flight-sidebar, .flight-threat, .flight-advice, .flight-nav, .flight-bottom',
  );
  const radarInterceptorPool = [];
  const radarShipPool = [];
  const radarContacts = {
    position: renderPosition,
    orientation: renderOrientation,
    warships: [],
    interceptors: [],
    mines: [],
    time: 0,
  };
  const noseMarker = makeMarker('nose');
  const driftMarker = makeMarker('drift');
  const brakeMarker = makeMarker('brake', true);
  setText(brakeMarker.firstElementChild, 'Brake aim');
  const schoolMarker = makeMarker('fleet', true);
  schoolMarker.classList.add('is-tracked');
  const schoolLeadMarker = makeMarker('fleet', true);
  schoolLeadMarker.classList.add('is-tracked', 'marker-school-lead');
  setText(schoolLeadMarker.firstElementChild, 'Lead aim');
  let trackedWarship;

  const hud = {
    camera: byId('camera-label'),
    speed: byId('flight-speed'),
    closing: byId('flight-closing'),
    mass: byId('flight-mass'),
    drive: byId('flight-drive'),
    weapon: byId('flight-weapon'),
    weaponPanel: byId('flight-weapon-panel'),
    weaponName: byId('flight-weapon-name'),
    weaponKey: byId('flight-weapon-key'),
    playerBow: byId('flight-player-bow'),
    playerShield: byId('flight-player-shield'),
    collisionAssist: byId('collision-assist-toggle'),
    collisionAssistStatus: byId('collision-assist-status'),
    bridgeDeck: byId('bridge-deck'),
    bridgeDeckLabel: byId('bridge-deck-label'),
    heavyReticle: byId('flight-heavy-reticle'),
    doubleBoost: byId('flight-double-boost'),
    shield: byId('flight-shield'),
    smoke: byId('flight-smoke'),
    mines: byId('flight-mines'),
    latch: byId('flight-latch'),
    radarMines: byId('radar-mine-name'),
    systemsSuppressed: byId('flight-emi-systems'),
    guardsSuppressed: byId('flight-emi-guards'),
    ambushProgress: byId('flight-ambush-progress'),
    escape: byId('flight-escape'),
    signature: byId('flight-signature'),
    bay: byId('flight-bay'),
    defense: byId('flight-defense'),
    bowBeam: byId('flight-bow-beam'),
    boost: byId('boost-text'),
    fill: byId('boost-fill'),
    time: byId('flight-time'),
    advice: byId('flight-advice'),
    threat: byId('flight-threat'),
    inputHint: byId('flight-input-hint'),
    ambush: byId('flight-ambush'),
    forward: byId('flight-forward'),
    lateral: byId('flight-lateral'),
    vertical: byId('flight-vertical'),
    pitch: byId('flight-pitch'),
    bank: byId('flight-bank'),
    brakeRange: byId('flight-brake-range'),
    scoutAction: byId('flight-scout-action'),
  };

  function defaultPreviewOrbit(mode) {
    if (mode === 'fleet' && previewFleet.length < 2) return previewAngles.ship;
    if (mode === 'fleet' && previewMission?.id === 'grand-fleet') return { yaw: -1.4, pitch: .83, zoom: 1 };
    return previewAngles[mode];
  }

  function buildFleetPreview(mission, run) {
    if (previewMission === mission && previewRun === run &&
      (mission !== DOGFIGHT || previewFleet.length === preferences.dogfightSize * 2)) return;
    previewMission = mission;
    previewRun = run;
    previewMode = 'fleet';
    inspectedShip = null;
    if (run) {
      previewFleet = run.warships.map((warship) => ({
        ship: warship.ship, name: warship.name, warship, status: warship.defeated ? 'Sunk' : warship.escaped ? 'Escaped' : '',
      }));
    } else if (mission === DOGFIGHT) {
      const size = preferences.dogfightSize;
      previewFleet = ['green', 'red'].flatMap((team) => Array.from({ length: size }, (_, slot) => ({
        team, slot, name: interceptorName({ team, slot }), offset: [(slot - (size - 1) / 2) * 26, 0, team === 'green' ? 48 : -48],
      })));
    } else {
      const targets = mission === FLIGHT_SCHOOL ? SCHOOL_TARGETS : mission.formation ?? [{ ship: mission.ship ?? SCOUT, offset: [0, 0, 0] }];
      previewFleet = targets.map(({ ship, name = ship.name, offset }) => ({ ship, name, offset }));
    }
    Object.assign(orbits.fleet, defaultPreviewOrbit('fleet'));
    const classes = new Map();
    for (const target of previewFleet) {
      const name = target.ship?.name ?? target.name;
      classes.set(name, (classes.get(name) ?? 0) + 1);
    }
    fleetSummary = mission === DOGFIGHT ? `${preferences.dogfightSize} Green vs ${preferences.dogfightSize} Red`
      : Array.from(classes, ([name, count]) => `${count} ${name}${count === 1 ? '' : 's'}`).join(' · ');
    const active = previewFleet.filter((target) => !target.status).length;
    if (active < previewFleet.length) fleetSummary += ` · ${active} active`;

    fleetButtons = previewFleet.map((target, index) => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = target.status ? `${target.name} · ${target.status}` : target.name;
      if (target.status) button.dataset.status = target.status;
      button.addEventListener('click', () => inspectShip(index));
      item.append(button);
      return button;
    });
    byId('fleet-roster').replaceChildren(...fleetButtons.map((button) => button.parentElement));
  }

  function syncPreview() {
    const fleet = previewMode === 'fleet';
    const focus = fleet && inspectedShip !== null ? previewFleet[inspectedShip] : null;
    preview.orbit = orbits[focus ? 'ship' : previewMode];
    for (const mode of ['fleet', 'craft']) {
      const tab = byId(`preview-${mode}-tab`);
      tab.setAttribute('aria-selected', String(mode === previewMode));
      tab.tabIndex = mode === previewMode ? 0 : -1;
    }
    byId('garage-preview-panel').setAttribute('aria-labelledby', `preview-${previewMode}-tab`);
    byId('fleet-roster').hidden = !fleet;
    byId('show-fleet').hidden = !focus;
    for (const [index, button] of fleetButtons.entries()) button.setAttribute('aria-pressed', String(index === inspectedShip));
    const overview = previewMission === FLIGHT_SCHOOL ? 'Training targets' : previewMission === DOGFIGHT ? 'Interceptor wings' : 'Formation';
    setText(byId('preview-title'), focus?.name ?? (fleet ? overview : previewConfiguration.label));
    const stats = focus?.warship ? `${Math.floor(focus.warship.scoutDamage)}% hull damage` : '';
    const description = focus ? [focus.status, stats].filter(Boolean).join(' · ') : fleet ? fleetSummary : '';
    setText(byId('preview-summary'), description);
    byId('preview-summary').hidden = !description;
    preview.element.setAttribute('aria-label', focus ? `Inspect ${focus.name}` : fleet ? 'Rotate the fleet' : `Rotate ${previewConfiguration.label}`);
    const hint = fleet && !focus ? `Select ${previewMission === DOGFIGHT ? 'an interceptor' : 'a ship'} to inspect it. ` : '';
    setText(byId('preview-controls'), `${hint}Drag or use arrow keys to rotate. Scroll or use + and − to zoom.`);
  }

  function inspectShip(index) {
    if (!previewFleet[index]) return;
    if (inspectedShip !== index) Object.assign(orbits.ship, previewAngles.ship);
    inspectedShip = index;
    previewMode = 'fleet';
    syncPreview();
  }

  function updateMission() {
    const mission = MISSIONS[preferences.mission];
    const school = mission === FLIGHT_SCHOOL;
    const duel = mission === DOGFIGHT;
    const watching = duel && preferences.dogfightMode === 'spectator';
    const ship = mission.ship ?? SCOUT;
    const ongoing = hasNextLaunch();
    const leadActive = ongoing ? ambushRun.flight.warships.find(isActiveWarship) : null;
    previewConfiguration = getTorpedoConfiguration(school ? 'cannon' : duel ? 'interceptor' : preferences.configuration);
    setText(byId('garage-torpedo-name'), previewConfiguration.label);
    const { summary, details } = loadoutStats(previewConfiguration);
    setText(byId('craft-fuel-note'), summary.join(' · '));
    byId('loadout-specs').replaceChildren(...details.flatMap(([name, value]) => {
      const term = document.createElement('dt');
      const definition = document.createElement('dd');
      term.textContent = name;
      definition.textContent = value;
      return [term, definition];
    }));
    const isGunner = Boolean(previewConfiguration.weapon);
    const isBattleship = Boolean(previewConfiguration.ship);
    const isInterceptor = Boolean(previewConfiguration.interceptor);
    const craft = isBattleship ? 'battleship' : isInterceptor ? 'interceptor' : isGunner ? 'gunner' : 'torpedo';
    const craftName = isGunner && !isInterceptor ? 'torpedo' : craft;
    buildFleetPreview(mission, ongoing ? ambushRun.flight : null);
    syncPreview();
    setText(byId('preview-craft-tab'), watching ? 'Interceptor' : 'Your Craft');
    byId('pilot-control-guide').hidden = watching;
    byId('spectator-control-guide').hidden = !watching;
    byId('radar-ship-name').hidden = duel;
    byId('radar-interceptor-name').hidden = !duel && !ship.interceptorLaunch;
    setText(byId('radar-interceptor-name'), duel ? 'Red wing' : 'Red screen');
    byId('radar-guard-name').hidden = !ship.interceptorLaunch;
    byId('radar-ally-name').hidden = !duel || preferences.dogfightSize < 2;
    const radarLabel = mission.formationLabel ?? ship.name;
    setText(byId('radar-ship-name'), radarLabel);
    byId('flight-radar').setAttribute('aria-label', duel ? 'Green and Red interceptor radar' : `${radarLabel}${ship.interceptorLaunch ? ' and interceptors' : ''} radar`);
    screens.garage.dataset.craft = craft;
    setText(byId('mission-title'), mission.title);
    setText(byId('mission-tag'), mission.tag);
    const shieldPlan = 'Overload the shield, use EMI, or strike while the ship is firing.';
    const escapeObjective = school ? 'Complete five flight and gunnery drills.' : duel ? (watching ? 'Watch the fight from the Green wing.' : 'Eliminate the Red wing.')
      : mission.formation ? 'Intercept the fleet before it completes the crossing.'
      : `Intercept the ${ship.name} before it completes the crossing.`;
    const briefing = mission.briefing ?? shieldPlan;
    setText(byId('mission-objective'), escapeObjective);
    setText(byId('mission-briefing-copy'), briefing);
    setText(byId('flight-mission-title'), duel ? `${mission.title} · ${preferences.dogfightSize} vs ${preferences.dogfightSize}` : mission.title);
    setText(byId('flight-mission-objective'), escapeObjective);
    setText(byId('pause-mission-title'), mission.title);
    setText(byId('debrief-mission-title'), `${mission.title} debrief`);
    const garageRecord = byId('garage-record');
    const recordCraft = ambushRecordCraft(ongoing ? ambushRun.flight.recordCraft : null, previewConfiguration);
    const categories = recordCraft === 'mixed' ? ['mixed', 'ambush'] : [recordCraft, 'mixed', 'ambush'];
    const recordLines = categories.flatMap((category) => {
      const record = preferences.records[recordKey(mission.id, category)];
      return record ? [`${recordLabels[category]} · Best ${record.score} pts · Fastest ${record.time.toFixed(1)} s`] : [];
    });
    garageRecord.hidden = !recordLines.length;
    setText(garageRecord, recordLines.join('\n'));
    setText(byId('launch-label'), school ? 'Start Flight School' : duel ? (watching ? 'Watch Dogfight' : 'Launch Dogfight') : isBattleship ? 'Deploy battleship'
      : ongoing ? `Launch next ${craftName}` : `Launch ${craftName}`);
    byId('dogfight-setup').hidden = !duel;
    byId('open-dogfight-replay').hidden = !duel;
    byId('dogfight-replay-error').hidden = true;
    byId('craft-configurations').hidden = school || duel;
    byId('skip-school').hidden = !school;
    const progress = byId('garage-ambush-progress');
    progress.hidden = !ongoing;
    byId('end-ambush').hidden = !ongoing;
    for (const choice of document.querySelectorAll('input[name="mission"]')) choice.disabled = ongoing;
    if (ongoing) {
      const previous = ambushRun.flight;
      const { shield } = leadActive;
      const status = [previous.mission.formation
        ? formationStatus(previous) : `${Math.floor(previous.scoutDamage)}% ship damage`];
      status.push(`${leadActive.name} · ${Math.ceil(leadActive.scout.position.distanceTo(leadActive.scout.crossingExit)).toLocaleString()} u to far-side exit`);
      if (shield?.disabled) status.push('shield generator disabled');
      else if (shield) {
        const generatorEmi = leadActive.moduleSuppression['shield-generator'];
        if (generatorEmi > 0) status.push(`shield generator EMI ${generatorEmi.toFixed(1)} s paused`);
        else if (shield.overloadRemaining > 0) status.push(`shield recovery ${shield.overloadRemaining.toFixed(1)} s paused`);
        else if (shield.suppressed > 1e-8) status.push(`shield EMI ${shield.suppressed.toFixed(1)} s paused`);
        else status.push(`shield charge ${shieldChargeLabel(shield)}`);
      }
      for (const warship of previous.warships) {
        const outages = isActiveWarship(warship) && systemSuppressionLabel(warship);
        if (outages) status.push(`${warship.name} · ${outages} paused`);
        if (warship.latch?.remaining > 0) status.push(`${warship.name} · Latch ${latchBurnLabel(warship.latch)} paused`);
      }
      const interceptorOutages = interceptorSuppressionLabel(previous.interceptors);
      if (interceptorOutages) status.push(`${interceptorOutages} paused`);
      const smoke = smokeTimerLabel(previous.smoke);
      if (smoke) status.push(`${smoke} paused`);
      const mines = mineTimerLabel(previous);
      if (mines) status.push(`${mines} · paused`);
      setText(progress, status.join(' · '));
    }
  }

  function changeScreen(screen, focus) {
    phase = screen;
    for (const [name, element] of Object.entries(screens)) element.hidden = name !== screen;
    if (screen === 'flight') {
      radar.resize();
      lastRadarDraw = -Infinity;
    }
    focus?.focus({ preventScroll: true });
  }

  function clearInput() {
    keys.clear();
    secondaryPressed = bowPressed = false;
    mouseX = 0;
    mouseY = 0;
    accumulator = 0;
    lastFrame = undefined;
  }

  function releaseMouse() {
    mouseStatus = 'keyboard';
    if (document.pointerLockElement === canvas) document.exitPointerLock();
  }

  function mouseUnavailable() {
    if (phase === 'flight' && mouseStatus === 'pending') mouseStatus = 'unavailable';
  }

  function watchingFlight() {
    return Boolean(playback) || dogfightIsWatching(flight);
  }

  function replayMouseLook() {
    return Boolean(playback) && replayView === 'wide-chase';
  }

  function canCaptureMouse() {
    return replayMouseLook() || (!watchingFlight() && (flight?.capital || preferences.inputStyle === 'mouse'));
  }

  function captureMouse() {
    if (!canCaptureMouse() || mouseStatus === 'pending') return;
    if (document.pointerLockElement === canvas) {
      mouseStatus = 'locked';
      return;
    }

    mouseStatus = 'pending';
    try {
      if (!canvas.requestPointerLock) {
        mouseUnavailable();
        return;
      }
      canvas.requestPointerLock()?.catch(mouseUnavailable);
    } catch {
      mouseUnavailable();
    }
  }

  function createDogfightMatch() {
    return createFlight('interceptor', DOGFIGHT.id, null, 0, {
      teamSize: preferences.dogfightSize, spectator: preferences.dogfightMode === 'spectator',
    });
  }

  function playReplay(record) {
    playback = startDogfightReplay(record);
    replayView = 'chase';
    startFlight(playback.flight);
  }

  async function openReplay(file) {
    if (!file) return;
    const button = byId('open-dogfight-replay');
    const errorMessage = byId('dogfight-replay-error');
    button.disabled = true;
    errorMessage.hidden = true;
    try {
      if (file.size > MAX_DOGFIGHT_REPLAY_BYTES) {
        throw new Error(`Select a Dogfight replay JSON file up to ${MAX_DOGFIGHT_REPLAY_BYTES / 1024 ** 2} MB.`);
      }
      const record = readDogfightReplay(await file.text());
      if (phase === 'garage' && preferences.mission === DOGFIGHT.id) playReplay(record);
    } catch (error) {
      if (phase === 'garage' && preferences.mission === DOGFIGHT.id) {
        setText(errorMessage, error.message);
        errorMessage.hidden = false;
      }
    } finally {
      button.disabled = false;
    }
  }

  function launch() {
    playback = null;
    if (preferences.mission === FLIGHT_SCHOOL.id) {
      schoolView = 'chase';
      startFlight(createSchoolFlight());
      return;
    }
    if (preferences.mission === DOGFIGHT.id) {
      startFlight(createDogfightMatch());
      return;
    }
    if (!ambushRun) ambushRun = createAmbushRun(preferences.mission);
    const next = launchAmbushTorpedo(ambushRun, preferences.configuration);
    if (next) startFlight(next);
    else {
      const progress = byId('garage-ambush-progress');
      progress.hidden = false;
      setText(progress, 'No clear deployment point. Try launching again.');
    }
  }

  function startFlight(next, keepZoom = false) {
    clearInput();
    if (!keepZoom) zoomed = false;
    playerShipView = 'bridge';
    flight = next;
    const duel = Boolean(flight.dogfight);
    hud.collisionAssist.hidden = !flight.collisionAvoidance || watchingFlight();
    if (flight.collisionAvoidance && !playback) {
      flight.collisionAvoidance.enabled = preferences.collisionAssist;
      updateCollisionAssistHud();
    }
    screens.flight.dataset.craft = flight.craftType;
    screens.flight.dataset.weapon = flight.weapon?.profile.id ?? flight.warhead.id;
    setText(hud.weaponName, flight.weapon?.profile.label ?? flight.warhead.label);
    setText(hud.weaponKey, flight.capital ? 'F' : 'Space');
    hud.weaponKey.hidden = watchingFlight();
    byId('dogfight-follow').hidden = true;
    hud.playerBow.hidden = hud.playerShield.hidden = hud.bridgeDeck.hidden = hud.heavyReticle.hidden = !flight.capital;
    hud.doubleBoost.hidden = !flight.profile.doubleBoostDuration;
    scene.resetFlight(flight.dogfight?.followed.orientation);
    for (const marker of [noseMarker, driftMarker, brakeMarker, schoolMarker, schoolLeadMarker]) marker.hidden = true;
    for (const { marker } of interceptorMarkers.values()) marker.remove();
    interceptorMarkers.clear();
    for (const { marker } of fleetMarkers) marker.hidden = true;
    activeFleetMarkers.length = 0;
    byId('warship-button').hidden = !flight.mission.formation;
    setText(hud.ambush, duel ? `${DOGFIGHT.startingRange.toLocaleString()} u`
      : `${flight.ambush.label} · ${Math.round(flight.ambushDistance).toLocaleString()} u`);
    hud.threat.hidden = true;
    hud.scoutAction.hidden = true;
    hud.defense.hidden = Boolean(flight.school);
    hud.weaponPanel.hidden = false;
    hud.escape.hidden = Boolean(flight.school) || duel;
    hud.latch.hidden = true;
    hud.signature.hidden = Boolean(flight.school || flight.capital || flight.profile.interceptor);
    setText(byId('flight-nav-label'), flight.school ? 'Training range' : duel ? 'Target range' : 'Ambush');
    setText(byId('pause-refit'), flight.school ? 'Restart current drill' : duel ? 'Restart match' : 'End this launch');
    byId('pause-skip-school').hidden = !flight.school;
    byId('pause-garage').hidden = byId('debrief-garage').hidden = !duel;
    if (flight.school) {
      updateSchoolObjective();
    } else if (duel) {
      if (playback) {
        const teamSize = flight.dogfight.teamSize;
        setText(byId('flight-mission-title'), playback.record.redControls || playback.record.teamControls ? `Self-play replay · ${teamSize} vs ${teamSize}`
          : playback.record.drill ? 'Beam-evasion drill replay' : 'Dogfight replay · 1 vs 1');
        const slowed = playback.record.drill || playback.record.evasion;
        const { candidateSide } = playback.record;
        const pilots = candidateSide === 'green' ? ' · Trained Green vs frozen Red'
          : candidateSide === 'red' ? ' · Trained Red vs frozen Green' : '';
        setText(byId('flight-mission-objective'), `Seed ${playback.record.seed}${pilots}${slowed ? ' · Half-speed playback' : ''}`);
        setText(byId('pause-mission-title'), 'Dogfight replay');
        setText(byId('pause-refit'), 'Restart replay');
        setText(byId('debrief-mission-title'), 'Dogfight replay');
      } else {
        setText(byId('flight-mission-objective'), flight.dogfight.spectator ? 'Watch the fight from the Green wing.' : 'Eliminate the Red wing.');
      }
    } else trackWarship(flight.warships.find(isActiveWarship));
    if (flight.school || duel) {
      for (const status of [hud.shield, hud.smoke, hud.mines, hud.radarMines, hud.systemsSuppressed, hud.guardsSuppressed, hud.bay, hud.bowBeam]) status.hidden = true;
    }
    changeScreen('flight', canvas);
    updateCameraLabel();
    if (duel) updateDogfightFollow();
    captureMouse();
  }

  function updateSchoolObjective() {
    const { school, warships } = flight;
    trackWarship(warships.find(({ ship }) => ship === school.target) ?? warships[0]);
    const label = school.label ?? trackedWarship.name;
    hud.weaponPanel.hidden = !school.target;
    setText(byId('radar-ship-name'), label);
    byId('flight-radar').setAttribute('aria-label', `${label} radar`);
    setText(byId('flight-mission-objective'), school.title);
    setText(hud.ambushProgress, `Drill ${school.index + 1} of ${SCHOOL_DRILL_COUNT}`);
    lastRadarDraw = -Infinity;
  }

  function pause() {
    if (phase !== 'flight') return;
    changeScreen('pause', byId('resume'));
    releaseMouse();
    clearInput();
    redrawPause = true;
  }

  function resume() {
    clearInput();
    changeScreen('flight', canvas);
    captureMouse();
  }

  function refit() {
    playback = null;
    if (!hasNextLaunch()) ambushRun = null;
    previewMode = 'fleet';
    inspectedShip = null;
    updateMission();
    changeScreen('garage', byId('launch'));
    releaseMouse();
    clearInput();
  }

  function leaveSchool() {
    preferences.mission = firstMission;
    byId('garage').querySelector(`input[name="mission"][value="${firstMission}"]`).checked = true;
    savePreferences();
    refit();
  }

  function retry() {
    if (playback) playReplay(playback.record);
    else if (flight.dogfight) launch();
    else if (!flight.school) refit();
    else if (flight.result.success && flight.school.index === SCHOOL_DRILL_COUNT - 1) leaveSchool();
    else endLaunch();
  }

  function hasNextLaunch() {
    return ambushRun?.flight?.result?.ambushEnded === false;
  }

  function endAmbush() {
    ambushRun = null;
    refit();
  }

  function endLaunch() {
    if (playback) {
      playReplay(playback.record);
      return;
    }
    if (flight.school) {
      startFlight(createSchoolFlight(flight.school.index), true);
      return;
    }
    if (flight.dogfight) {
      startFlight(createDogfightMatch(), true);
      return;
    }
    abandonFlight(flight);
    finish(lastFrame);
  }

  function flightView() {
    if (playback) return replayView;
    return flight.capital ? playerShipView : flight.school ? schoolView : preferences.view;
  }

  function nextCameraView(mode) {
    if (playback) return REPLAY_CAMERA_VIEWS[(REPLAY_CAMERA_VIEWS.indexOf(mode) + 1) % REPLAY_CAMERA_VIEWS.length];
    return mode === 'chase' ? (flight.capital ? 'bridge' : 'nose') : 'chase';
  }

  function updateCameraLabel() {
    const mode = flightView();
    screens.flight.dataset.view = mode;
    const lower = flight.capital?.sight.lower;
    const view = mode === 'bridge' ? (lower ? 'Lower bridge' : 'Upper bridge') : CAMERA_LABELS[mode];
    setText(hud.camera, zoomed ? `${view} · 2×` : view);
    if (flight.capital) {
      setText(hud.bridgeDeckLabel, lower ? 'Lower guns' : 'Upper guns');
      hud.bridgeDeck.setAttribute('aria-label', lower ? 'Switch to upper bridge' : 'Switch to lower bridge');
    }
    byId('camera-toggle').setAttribute('aria-label', `Switch to ${CAMERA_LABELS[nextCameraView(mode)].toLowerCase()} view`);
  }

  function switchCamera() {
    if (phase !== 'flight') return;
    const next = nextCameraView(flightView());
    if (playback) {
      replayView = next;
      if (replayMouseLook()) captureMouse();
      else releaseMouse();
    } else if (flight.capital) {
      playerShipView = next;
    } else if (flight.school) {
      schoolView = next;
    } else {
      preferences.view = next;
      savePreferences();
    }
    updateCameraLabel();
  }

  function switchBridge() {
    if (phase !== 'flight' || !flight.capital) return;
    const { sight } = flight.capital;
    // Keep the current line of sight as the lower deck rolls the camera over.
    sight.lower = !sight.lower;
    sight.yaw = -sight.yaw;
    sight.pitch = -sight.pitch;
    flight.capital.scanIn = 0;
    playerShipView = 'bridge';
    updateCameraLabel();
  }

  function formationStatus(state) {
    const sunk = state.warships.filter((warship) => warship.defeated).length;
    const crossed = state.warships.filter((warship) => warship.escaped === 'crossed').length;
    const diverted = state.warships.filter((warship) => warship.escaped === 'diverted').length;
    const total = state.warships.length;
    return `${total - sunk - crossed - diverted}/${total} ${state.mission.formationLabel} inside · ${sunk} sunk · ${crossed} crossed · ${diverted} diverted`;
  }

  function escapeMessage(warship) {
    return warship.escaped === 'diverted'
      ? `${warship.name} left the wreck zone away from the far-side exit.`
      : `${warship.name} completed the crossing.`;
  }

  function latchBurnLabel({ remaining }) {
    return `${Math.max(.1, remaining).toFixed(1)} s`;
  }

  function trackWarship(warship) {
    trackedWarship = warship;
    setText(byId('warship-label'), warship.name);
  }

  function cycleWarship() {
    if (phase !== 'flight' || !flight.mission.formation) return;
    const { warships } = flight;
    const index = warships.indexOf(trackedWarship);
    for (let offset = 1; offset < warships.length; offset++) {
      const candidate = warships[(index + offset) % warships.length];
      if (!isActiveWarship(candidate)) continue;
      trackWarship(candidate);
      return;
    }
  }

  function finish(time) {
    if (flight.school) {
      finishSchool(time);
      return;
    }
    if (flight.dogfight) {
      finishDogfight(time);
      return;
    }
    byId('result-metrics').hidden = false;
    byId('debrief-skip-school').hidden = true;
    const { result, warhead, weapon } = flight;
    const { ship } = result.warship;
    const hitTarget = ship.targets.find((target) => target.id === result.targetId);
    const name = result.warship.name;
    const craftName = flight.capital ? 'battleship' : flight.profile.interceptor ? 'interceptor' : 'torpedo';
    const interceptor = result.interceptor ? interceptorName(result.interceptor) : 'An interceptor';
    const next = hasNextLaunch();
    const timerHint = next ? ' The timer resumes on your next launch.' : '';
    const messages = {
      fuel: 'The propellant tank emptied.',
      crash: weapon ? `Your ${craftName} collided with the ${name}. Fire from a distance and brake before reaching the hull.`
        : `The Torpedo hit the ${name} before the warhead triggered. Press Space to use it on your approach.`,
      'rapid-cannon': `${name} Rapid Cannon fire depleted your hull integrity. Change your drift when the cannon starts tracking.`,
      'heavy-cannon': `The ${name}’s heavy deck cannons caught your approach. Change your drift during their lock warning.`,
      'ship-flak': `The ${name}’s flak burst near your ${craftName}. Change your drift when the flak turrets lock on.`,
      scatter: `${name} Scatter fire depleted your hull integrity. Strafe when the turret starts tracking.`,
      'ship-beam': `The ${name}’s laser fire depleted your hull integrity. Change your drift during the lock warning.`,
      'bow-beam': `The Battleship’s bow beam destroyed your ${craftName}. Move off its bow while the beam charges.`,
      'point-defense': `The ${name}’s Rapid Point Defense caught you. Change course at the warning or make a faster pass.`,
      shield: `The ${name}’s shield absorbed the strike. Use EMI, overload the shield, or strike while it is open.`,
      'shield-overload': `The blast overloaded the ${name}’s shield for 30 seconds of flight.${timerHint}`,
      'emi-shield': `EMI shut down the ${name}’s shield for 30 seconds of flight.`,
      'emi-blocked': 'The shield blocked the EMI pulse. Hit the shield directly to shut it down.',
      'emi-miss': 'The EMI pulse reached no exposed systems.',
      smoke: result.smokeCloud && `${result.smokeTrigger === 'manual' ? 'Manual release' : result.smokeTrigger === 'shield' ? 'Shield impact' : 'Enemy fire'} deployed a ${result.smokeCloud.radius} u cloud for ${SMOKE_DURATION} seconds of flight.${timerHint}`,
      'mine-deployed': `${MINES_PER_FIELD} mines deployed. They arm after ${MINE_ARM_TIME} seconds of flight and detonate by ${MINE_LIFETIME} seconds.${timerHint}`,
      'mine-strike': `A mine blast destroyed the ${name}.`,
      latch: ({
        attached: `Latch is lodged in the ${name}. Its ${result.warship.latch ? latchBurnLabel(result.warship.latch) : ''} burn resumes on your next launch.`,
        occupied: `The hit damaged the ${name}. The first Latch resumes on your next launch.`,
        spent: `Latch hit the ${name} with an empty tank.`,
        glanced: `Latch glanced off the ${name}. Aim nose-first into exposed hull.`,
        destroyed: `The impact destroyed the ${name}.`,
      })[result.latchStatus],
      recalled: 'This launch ended. Any damage dealt to the ship carries forward.',
      boundary: `You left the flight area. Use the radar to turn back toward the ${name}.`,
      escaped: escapeMessage(result.warship),
      debris: `Your ${craftName} struck wreckage. Use RCS to drift around debris, or clear a path with ${flight.capital ? 'heavy cannon' : 'Cannon'} fire.`,
      'debris-strike': `Drifting wreckage destroyed the ${name}.`,
      'interceptor-collision': `Your ${craftName} and ${interceptor} were destroyed in the collision.`,
      'interceptor-beam': `${interceptor} destroyed your ${craftName} with its beam. Use wreckage for cover or stay outside its 2,000 u range.`,
    };
    let copy = messages[result.kind];
    if (result.friendlyFire) {
      copy = `${result.friendlyFire} destroyed ${name} with friendly fire.`;
    } else if (result.kind === 'detonation') {
      copy = result.launchDamage ? `${warhead.label} blast damaged the ${name}.` : `The blast dealt no hull damage to the ${name}.`;
    } else if (result.kind === 'target') {
      const attacker = weapon ? `${weapon.profile.label} fire` : 'The armor-piercing strike';
      copy = `${attacker} hit the ${name}’s ${hitTarget?.label.toLowerCase() ?? 'subsystem'}.`;
    } else if (result.kind === 'hull') {
      copy = weapon ? `Sustained fire destroyed the ${name}’s hull.` : `The armor-piercing strike damaged the ${name}’s hull.`;
    }
    const interceptorCount = result.suppressedInterceptors?.length ?? 0;
    if (result.suppressedSystems?.length) {
      const affected = result.suppressedSystems.map(({ ship, modules }) => {
        if (modules.length === 1) return `the ${modules[0].toLowerCase()} on ${ship}`;
        return `${modules.length} systems on ${ship}`;
      });
      const message = `EMI disabled ${affected.join(' and ')} for 30 seconds of flight.`;
      copy = copy ? `${copy} ${message}` : message;
    }
    if (interceptorCount) {
      const blueOnly = result.suppressedInterceptors.every((entry) => entry.guardShip);
      const group = blueOnly ? 'blue guard' : 'interceptor';
      const message = `EMI disabled the beams on ${interceptorCount} ${group}${interceptorCount === 1 ? '' : 's'} for 30 seconds of flight.`;
      copy = copy ? `${copy} ${message}` : message;
    }
    if (interceptorCount || result.suppressedSystems?.length || result.kind === 'emi-shield') copy += timerHint;

    const resultTitles = { target: 'Weak point damaged', hull: 'Hull breached', 'interceptor-collision': 'Interceptor collision',
      'interceptor-beam': 'Interceptor beam hit', fuel: 'Out of fuel',
      crash: 'Hull collision', 'rapid-cannon': 'Rapid Cannon hit', 'heavy-cannon': 'Heavy cannon hit', scatter: 'Shot down', 'ship-beam': 'Laser hit',
      'bow-beam': 'Bow beam hit',
      'ship-flak': 'Flak hit', boundary: 'Left flight area', debris: 'Wreckage collision', 'debris-strike': 'Wreckage strike',
      'point-defense': 'Rapid Point Defense hit', shield: 'Shield blocked', 'shield-overload': 'Shield overloaded',
      'emi-shield': 'Shield suppressed', 'emi-systems': 'Systems disabled', 'emi-guards': 'Guard beams disabled',
      'emi-interceptors': 'Interceptor beams disabled', 'emi-blocked': 'EMI pulse blocked',
      'emi-miss': 'EMI pulse missed', recalled: 'Launch ended',
      smoke: 'Smoke deployed',
      'mine-deployed': 'Minefield deployed', 'mine-strike': 'Mine strike',
      latch: ({ attached: 'Latch attached', occupied: 'Latch already burning', spent: 'Latch out of fuel',
        glanced: 'Glancing impact', destroyed: 'Hull breached' })[result.latchStatus],
      detonation: result.launchDamage ? 'Warhead detonated' : 'Blast ended' };
    const formation = Boolean(flight.mission.formation);
    const clearTitle = flight.mission.clearTitle ?? `${name} destroyed`;
    const neutralized = formation && result.warship.defeated && result.launchDamage > 0;
    let title = resultTitles[result.kind] ?? 'Strike failed';
    if (result.success) title = clearTitle;
    else if (result.partialVictory) title = 'Partial ambush success';
    else if (result.ambushEnded) {
      title = formation ? 'Ambush lost' : `${name} crossed the zone`;
      if (formation) copy = `${copy} A full win requires sinking every ship.`;
    } else if (neutralized) title = `${name} neutralized`;
    setText(byId('result-title'), title);
    const progress = byId('result-formation');
    progress.hidden = !formation;
    if (formation) setText(progress, formationStatus(flight));
    setText(byId('result-copy'), copy);
    setText(byId('result-score'), result.medal ? `${result.medal} · ${result.score} pts` : '—');
    setText(byId('result-hull'), `${Math.floor(result.hullDamage)}%`);
    setText(byId('result-time'), `${flight.time.toFixed(1)} s`);
    setText(byId('retry'), next ? 'Choose next craft' : 'Plan new ambush');
    updateFuelGauge();

    const damageRows = result.damage.map((entry) => {
      const row = document.createElement('li');
      const name = document.createElement('span');
      const damage = document.createElement('strong');
      name.textContent = entry.label;
      damage.textContent = entry.remaining === 0 ? 'Disabled' : `${Number(entry.amount.toFixed(1))}/${entry.maxHp} damage`;
      row.append(name, damage);
      return row;
    });
    const damageList = byId('result-damage');
    damageList.replaceChildren(...damageRows);
    damageList.hidden = damageRows.length === 0;

    if (result.success) {
      mergeRecord(recordKey(flight.mission.id, flight.recordCraft), { score: result.score, time: flight.time });
      savePreferences();
      updateMission();
    }

    debriefStart = time;
    changeScreen('debrief', byId('retry'));
    releaseMouse();
    clearInput();
  }

  function finishDogfight(time) {
    const { result, dogfight } = flight;
    const outcome = playback?.status === 'mismatch' ? 'Replay differs from recording' : !result ? 'Replay ended at time limit'
      : result.winner === 'green' ? 'Green wins' : result.winner === 'red' ? 'Red wins' : 'Draw';
    setText(byId('result-title'), outcome);
    const summary = `${flight.time.toFixed(playback ? 2 : 1)} s · ${dogfightScore(dogfight)}`;
    const evasion = playback?.record.evasion;
    const maneuver = evasion ? ` · Dodge ${(evasion.thrustTick * FIXED_STEP).toFixed(2)} s · Return hit ${(evasion.counterHitTick * FIXED_STEP).toFixed(2)} s` : '';
    setText(byId('result-copy'), playback?.status === 'mismatch'
      ? `Seed ${playback.record.seed} produced a different result or duration. Try a replay generated with this game build.`
      : playback ? `Seed ${playback.record.seed} · ${summary}${maneuver}` : summary);
    for (const id of ['result-metrics', 'result-damage', 'result-formation', 'debrief-skip-school']) byId(id).hidden = true;
    setText(byId('retry'), playback ? 'Watch again' : 'Rematch');
    debriefStart = time;
    changeScreen('debrief', byId('retry'));
    releaseMouse();
    clearInput();
  }

  function finishSchool(time) {
    const complete = flight.result.success && flight.school.index === SCHOOL_DRILL_COUNT - 1;
    const failure = {
      fuel: 'You ran out of fuel.', boundary: 'You flew outside the practice range.',
      crash: 'You collided with the target. Fire from a distance.', debris: 'You hit drifting wreckage.',
    };
    setText(byId('result-title'), complete ? 'Flight School complete' : flight.school.title);
    setText(byId('result-copy'), complete
      ? 'You’re ready for Listening Post. Choose a loadout and intercept the Scout before it escapes.'
      : `${failure[flight.result.kind] ?? 'This attempt ended.'} Restart this drill with a fresh tank.`);
    byId('result-metrics').hidden = true;
    byId('result-damage').hidden = true;
    byId('result-formation').hidden = true;
    byId('debrief-skip-school').hidden = complete;
    setText(byId('retry'), complete ? 'Continue to Listening Post' : 'Restart current drill');
    if (complete) {
      preferences.schoolCompleted = true;
      savePreferences();
    }
    debriefStart = time;
    changeScreen('debrief', byId('retry'));
    releaseMouse();
    clearInput();
  }

  function axis(positive, negative) {
    return Number(keys.has(positive)) - Number(keys.has(negative));
  }

  function readInput() {
    const steeringScale = zoomed ? 0.5 : 1;
    input.pitch = (axis('KeyS', 'KeyW') || (flight.capital ? 0 : mouseY)) * steeringScale;
    input.yaw = (axis('KeyD', 'KeyA') || (flight.capital ? 0 : mouseX)) * steeringScale;
    input.roll = axis('KeyE', 'KeyQ') * steeringScale;
    input.strafe = axis('ArrowRight', 'ArrowLeft');
    input.lift = axis('ArrowUp', 'ArrowDown');
    input.reverse = keys.has('KeyR');
    input.boost = keys.has('ShiftLeft') || keys.has('ShiftRight');
    input.brake = keys.has('KeyB');
    input.fire = !flight.capital && keys.has('Space');
    input.secondary = secondaryPressed;
    input.bow = bowPressed;
    secondaryPressed = bowPressed = false;
    mouseX *= 0.87;
    mouseY *= 0.87;
    return input;
  }

  function positionMarker(marker, projected, pinToEdge = false, placement) {
    const { behind } = projected;
    let x = Number.isFinite(projected.x) ? projected.x : 0;
    let y = Number.isFinite(projected.y) ? projected.y : 0;
    if (behind) {
      x = -x;
      y = -y;
      if (Math.abs(x) + Math.abs(y) < 0.01) y = -1;
    }

    const outside = behind || Math.abs(x) > 0.87 || Math.abs(y) > markerVerticalLimit;
    marker.hidden = !pinToEdge && outside;
    marker.classList.toggle('is-offscreen', outside);
    if (marker.hidden) return;

    if (outside) {
      const bearing = Math.atan2(-y, x * markerAspect) * 180 / Math.PI;
      marker.style.setProperty('--bearing', `${bearing}deg`);
      const scale = 1 / Math.max(Math.abs(x) / 0.87, Math.abs(y) / markerVerticalLimit);
      x *= scale;
      y *= scale;
    }

    const left = .5 + x * .5;
    const top = .5 - y * .5;
    marker.style.left = `${left * 100}%`;
    marker.style.top = `${top * 100}%`;
    if (placement) {
      placement.left = left;
      placement.top = top;
    }
  }

  function smokeTimerLabel(clouds) {
    if (!clouds.length) return '';
    const remaining = clouds.at(-1).remaining.toFixed(1);
    return clouds.length === 1 ? `Smoke · ${remaining} s` : `Smoke · ${clouds.length} clouds · ${remaining} s until clear`;
  }

  function mineTimerLabel({ mines, time }) {
    if (!mines.length) return '';
    let arming = 0;
    let nextArm = Infinity;
    for (const { field } of mines) {
      if (field.armedAt - time <= 1e-8) continue;
      arming++;
      nextArm = Math.min(nextArm, field.armedAt - time);
    }
    const timeout = Math.ceil(Math.max(0, mines[0].field.detonatesAt - time - 1e-8));
    const status = arming ? ` · ${arming} arming (${Math.ceil(nextArm)} s)` : ' · armed';
    return `Mines ${mines.length}/${MINE_LIMIT}${status} · ${timeout} s to timed blast`;
  }

  function senseContact(entity, point) {
    let contact = sensorContacts.get(entity);
    if (!contact) {
      contact = { position: new Vector3(), known: false, obscured: false };
      sensorContacts.set(entity, contact);
    }
    contact.obscured = smokeObscures(flight.smoke, renderPosition, point);
    if (contact.obscured) {
      if (contact.known) {
        point.copy(contact.position);
      }
    } else {
      contact.known = true;
      contact.position.copy(point);
    }
    return contact;
  }

  function updateThreat(alpha, bowShip, sensorsObscured) {
    const { defense, pointDefense, flakDefense, scatterDefense, beamDefense, ship, shield, bayShutter, name, moduleSuppression, wreckDefense } = trackedWarship;
    const { integrity, maxIntegrity } = flight;
    const incoming = (owner) => flight.rounds.some((round) => {
      if (round.owner !== owner || roundOffset.subVectors(renderPosition, round.position).dot(round.velocity) <= 0) return false;
      if (round.wreckTarget) {
        roundMotion.subVectors(round.velocity, flight.velocity);
        const closing = roundOffset.dot(roundMotion);
        if (closing <= 0) return false;
        const nearest = Math.min(round.lifetime, closing / roundMotion.lengthSq());
        if (flight.capital) {
          const end = roundOffset.copy(round.position).addScaledVector(roundMotion, nearest);
          if (traceShield(round.position, end, flight.capital.shield, renderPosition, renderOrientation, 0, true) === null) return false;
        } else if (roundOffset.addScaledVector(roundMotion, -nearest).lengthSq() > 18 ** 2) return false;
      }
      return !smokeObscures(flight.smoke, renderPosition, round.position);
    });
    const firingShip = flight.warships.find((warship) => isActiveWarship(warship) && warship.beamDefense?.phase === 'burst' && warship.beamDefense.beams?.length);
    const interceptingShip = flight.warships.find((warship) => isActiveWarship(warship) && warship.beamDefense?.intercepts?.length);
    const lockingShip = flight.warships.find((warship) => isActiveWarship(warship) && warship !== trackedWarship &&
      (warship.flakDefense?.phase === 'tracking' || warship.beamDefense?.phase === 'tracking' ||
        warship.scatterDefense?.phase === 'tracking' || warship.defense.phase === 'tracking' || warship.defense.phase === 'locked'));
    let alert = '';
    if (flight.capital?.beamDefense.intercepts?.length) alert = flight.capital.beamDefense.intercepts.some((beam) => !beam.warning)
      ? 'Own laser intercepting a cannon round' : 'Own laser aiming at a cannon round';
    else if (interceptingShip) alert = interceptingShip.beamDefense.intercepts.some((beam) => !beam.warning)
      ? `${interceptingShip.name} laser intercepting a cannon round` : `${interceptingShip.name} laser aiming at a cannon round`;
    else if (firingShip) alert = `${firingShip.name} laser firing`;
    else if (incoming('point-defense')) alert = 'Incoming Rapid Point Defense';
    else if (wreckDefense.holdFire) alert = `${name} holding fire for wreckage`;
    else if (flight.time - wreckDefense.lastShotAt < 1) alert = `${name} clearing wreckage`;
    else if (flakDefense?.phase === 'tracking') alert = `${name} flak locking`;
    else if (incoming('ship-flak')) alert = 'Incoming flak shells';
    else if (beamDefense?.phase === 'tracking') alert = `${name} laser locking`;
    else if (pointDefense.interceptBolts.length) alert = 'Rapid Point Defense engaging your rounds';
    else if (pointDefense.phase === 'tracking') alert = 'Rapid Point Defense locking';
    else if (scatterDefense?.phase === 'tracking') alert = `${name} Scatter locking`;
    else if (defense.phase === 'locked') alert = `${name} ${ship.heavyCannons ? 'deck cannons' : 'Rapid Cannons'} locked`;
    else if (defense.phase === 'tracking') alert = `${name} ${ship.heavyCannons ? 'deck cannons' : 'Rapid Cannon'} locking`;
    else if (incoming('heavy-cannon')) alert = 'Incoming heavy cannon rounds';
    else if (incoming('scatter')) alert = 'Incoming Scatter';
    else if (incoming('rapid-cannon')) alert = 'Incoming Rapid Cannon rounds';
    else if (lockingShip?.defense.phase === 'locked') alert = `${lockingShip.name} ${lockingShip.ship.heavyCannons ? 'deck cannons' : 'Rapid Cannons'} locked`;
    else if (lockingShip) {
      const battery = lockingShip.flakDefense?.phase === 'tracking' ? 'flak'
        : lockingShip.beamDefense?.phase === 'tracking' ? 'laser'
          : lockingShip.scatterDefense?.phase === 'tracking' ? 'Scatter'
            : (lockingShip.ship.heavyCannons ? 'deck cannons' : 'Rapid Cannon');
      alert = `${lockingShip.name} ${battery} locking`;
    }
    else if (shield?.active && trackedWarship.emiHoldRemaining > 0) alert = 'Holding fire · EMI threat';
    else if (flight.time - flight.lastDebrisBumpAt < 1.1) alert = 'Wreckage bump';
    else if (trackedWarship.scout.detectedPlayer) alert = `${name} tracking`;
    hud.defense.dataset.alert = alert || integrity < maxIntegrity ? 'active' : 'idle';
    setText(hud.defense, `Hull ${integrity}/${maxIntegrity}${alert ? ` · ${alert}` : ''}`);
    const bowDefense = bowShip?.bowDefense;
    const bowTarget = bowShip?.ship.bowBeam?.targetId;
    const bowDisabled = bowDefense && bowShip.targetDurability[bowTarget] === 0;
    const bowEmi = bowTarget ? bowShip.moduleSuppression[bowTarget] : 0;
    hud.bowBeam.hidden = !bowDefense || (!bowDisabled && !bowEmi && bowDefense.phase === 'idle' && bowDefense.timer <= 0);
    if (!hud.bowBeam.hidden) {
      const { phase, timer, wreckTarget } = bowDefense;
      const purpose = wreckTarget ? ' · clearing wreckage' : '';
      hud.bowBeam.dataset.phase = phase;
      setText(hud.bowBeam, bowDisabled ? 'Bow beam disabled' : bowEmi > 0 ? `Bow emitter EMI · ${bowEmi.toFixed(1)} s`
        : phase === 'burst' ? `Bow beam firing${purpose}`
          : phase === 'tracking' ? `Bow beam ${bowDefense.beam?.locked ? 'aim locked' : 'charging'} · ${timer.toFixed(1)} s${purpose}`
            : `Bow beam cooling · ${timer.toFixed(1)} s`);
    }
    hud.shield.hidden = !shield;
    if (shield) {
      const charge = `Shield ${shieldChargeLabel(shield)}`;
      hud.shield.dataset.state = shield.active ? 'up' : shield.overloadRemaining > 0 ? 'overloaded' : 'down';
      const generatorEmi = moduleSuppression['shield-generator'];
      setText(hud.shield, shield.disabled ? `${charge} · generator disabled`
        : generatorEmi > 0 ? `${charge} · generator EMI ${generatorEmi.toFixed(1)} s`
        : shield.overloadRemaining > 0 ? `${charge} · overload recovery ${shield.overloadRemaining.toFixed(1)} s`
          : shield.suppressed > 1e-8 ? `${charge} · EMI ${shield.suppressed.toFixed(1)} s`
            : shield.active ? (shield.smokeDrain > 0 ? `${charge} · smoke draining` : charge) : `${charge} · open for enemy fire`);
    }
    const smoke = smokeTimerLabel(flight.smoke);
    hud.smoke.hidden = !smoke;
    if (smoke) setText(hud.smoke, sensorsObscured ? `${smoke} · Sensors obscured` : smoke);
    const mines = mineTimerLabel(flight);
    const event = flight.mineEvent;
    const eventText = event && flight.time - event.time < 2.5
      ? event.source ? `${event.source} cleared a mine` : `${event.detonations} ${event.detonations === 1 ? 'mine' : 'mines'} detonated`
      : '';
    hud.mines.hidden = !mines && !eventText;
    hud.radarMines.hidden = !mines;
    if (!hud.mines.hidden) setText(hud.mines, mines && eventText ? `${mines} · ${eventText}` : mines || eventText);
    const outages = systemSuppressionLabel(trackedWarship);
    hud.systemsSuppressed.hidden = !outages;
    if (outages) setText(hud.systemsSuppressed, outages);
    hud.bay.hidden = !bayShutter;
    if (!hud.bay.hidden) {
      hud.bay.dataset.state = bayShutter.closed ? 'closed' : 'open';
      const transition = bayShutter.closed ? 'opens' : 'closes';
      const shutterEmi = moduleSuppression[ship.bayShutter.targetId];
      setText(hud.bay, shutterEmi > 0 ? `Upper bay shutter EMI · ${shutterEmi.toFixed(1)} s`
        : `Upper bay ${hud.bay.dataset.state} · ${transition} in ${bayShutter.remaining.toFixed(1)} s`);
    }
    updateInterceptorThreat(alpha);
  }

  function updateInterceptorThreat(alpha) {
    const { interceptors, warships } = flight;
    const guardStatus = interceptorSuppressionLabel(interceptors);
    hud.guardsSuppressed.hidden = !guardStatus;
    setText(hud.guardsSuppressed, guardStatus);
    const carrier = warships.find((warship) => warship.squadron);
    const squadron = carrier?.squadron;
    const compact = window.innerWidth < 575;
    let visibleCount = 0;
    activeInterceptorMarkers.length = 0;
    for (const interceptor of interceptorContacts()) {
      let entry = interceptorMarkers.get(interceptor.id);
      if (!entry) {
        entry = makeContactMarker('threat');
        entry.marker.dataset.interceptor = interceptor.id;
        entry.marker.dataset.squadron = interceptor.team === 'green' ? 'ally' : interceptor.guardShip ? 'guard' : 'screen';
        entry.interceptor = interceptor;
        interceptorMarkers.set(interceptor.id, entry);
      }
      const { marker, label } = entry;
      const { phase } = interceptor;
      if (marker.dataset.phase !== phase) marker.dataset.phase = phase;
      marker.classList.toggle('is-suppressed', interceptor.beamSuppression > 0);
      entry.active = true;
      interceptorPoint.lerpVectors(interceptor.previousPosition, interceptor.position, alpha);
      const contact = senseContact(interceptor, interceptorPoint);
      if (!contact.known) {
        marker.hidden = true;
        continue;
      }
      entry.distance = interceptorPoint.distanceTo(renderPosition);
      entry.obscured = contact.obscured;
      if (!contact.obscured && interceptor.team !== 'green') visibleCount++;
      entry.priority = contact.obscured ? 0 : threatPriority[phase] ?? 0;
      const obstructed = warships.some((warship) => {
        if (!isActiveWarship(warship)) return false;
        const { scout, ship, bayShutter } = warship;
        fleetPoint.lerpVectors(scout.previousPosition, scout.position, alpha);
        fleetOrientation.slerpQuaternions(scout.previousOrientation, scout.orientation, alpha);
        const blocked = traceHull(scene.cameraPosition, interceptorPoint, 0, fleetPoint, fleetOrientation, ship, bayShutter?.closed);
        return blocked !== null && blocked < .997;
      });
      marker.classList.toggle('is-obscured', contact.obscured || obstructed || Boolean(traceDebris(flight.debris, scene.cameraPosition, interceptorPoint)));
      const name = compact && !interceptor.team ? interceptor.id : interceptorName(interceptor);
      const armor = flight.gunner ? ` · ${Math.ceil(interceptor.integrity * 10) / 10}/${INTERCEPTOR_STATS.integrity}` : '';
      const attack = interceptor.beamSuppression > 0 ? ` · EMI ${Math.ceil(interceptor.beamSuppression)} s`
        : interceptor.beam?.warning ? ' · Aiming' : interceptor.beam?.pointDefense ? ' · PD' : interceptor.beam ? ' · Beam' : '';
      setText(label, contact.obscured ? `${name} · Last known` : `${name}${armor}${attack} · ${Math.ceil(entry.distance)} u`);
      positionMarker(marker, scene.project(interceptorPoint), true, entry);
      activeInterceptorMarkers.push(entry);
    }
    for (const [id, entry] of interceptorMarkers) {
      if (entry.active) {
        entry.active = false;
        continue;
      }
      entry.marker.remove();
      interceptorMarkers.delete(id);
    }

    activeInterceptorMarkers.sort((a, b) => b.priority - a.priority || a.distance - b.distance);
    const threat = activeInterceptorMarkers.find((entry) => !entry.obscured && entry.interceptor.team !== 'green')?.interceptor;
    const launchIn = carrier?.scout.detectedPlayer && isActiveWarship(carrier) && moduleOnline(carrier, carrier.ship.interceptorLaunch.targetId) &&
      carrier.emiHoldRemaining <= 0 && vacantScreenSlot(interceptors, carrier) !== -1 ? squadron.nextLaunch : null;
    const squadronDown = squadron && squadron.nextLaunch === null && !interceptors.length;
    hud.threat.hidden = !threat && launchIn === null && !squadronDown;
    if (launchIn !== null && (!threat || !threatPriority[threat.phase])) {
      hud.threat.dataset.squadron = 'screen';
      hud.threat.dataset.phase = 'launch';
      setText(hud.threat, `Red replacement launches in ${launchIn.toFixed(1)} s`);
      return;
    }
    if (!threat) {
      if (squadronDown) {
        hud.threat.dataset.squadron = 'screen';
        hud.threat.dataset.phase = 'down';
        setText(hud.threat, 'Interceptor threat cleared');
      }
      return;
    }

    const phase = threat.phase;
    hud.threat.dataset.squadron = threat.guardShip ? 'guard' : 'screen';
    if (hud.threat.dataset.phase !== phase) hud.threat.dataset.phase = phase;
    const status = threat.team && phase === 'chase' && threat.contact === 'search' ? 'searching around wreckage'
      : threat.team && threat.beamCooldown > .05 ? `reloading · ${threat.beamCooldown.toFixed(1)} s`
      : threat.team && phase === 'chase' ? 'maneuvering' : threat.beam?.mineDefense ? 'cleared a mine'
      : phase === 'chase' && threat.contact === 'search' ? threatLabels.search : threatLabels[phase];
    setText(hud.threat, threat.team ? `${interceptorName(threat)} · ${status}` : `${visibleCount} active · ${interceptorName(threat)} ${status}`);
  }

  function placeContactLabels() {
    if (!activeFleetMarkers.length && !activeInterceptorMarkers.length) return;
    const contacts = [...activeFleetMarkers, ...activeInterceptorMarkers];
    const { innerWidth: width, innerHeight: height } = window;
    const rowHeight = 20;
    const verticalMargin = 12;
    const lastRow = Math.max(0, Math.floor((height - verticalMargin * 2) / rowHeight));
    const obstacles = Array.from(markerObstacles, (element) => element.getBoundingClientRect());
    obstacles.push(noseMarker.getBoundingClientRect());
    // Measure before writing positions so the labels share one layout pass.
    for (const entry of contacts) {
      entry.halfWidth = entry.label.getBoundingClientRect().width / 2 + 4;
      obstacles.push(entry.marker.getBoundingClientRect());
    }

    for (const [index, entry] of contacts.entries()) {
      const anchorX = entry.left * width;
      const anchorY = entry.top * height;
      const horizontalMargin = Math.min(width / 2, entry.halfWidth + 5);
      const preferredX = Math.max(horizontalMargin, Math.min(width - horizontalMargin, anchorX));
      const above = anchorY > height * .71;
      const preferredY = anchorY + (above ? -rowHeight : rowHeight);
      const preferredRow = Math.max(0, Math.min(lastRow, Math.round((preferredY - verticalMargin) / rowHeight)));
      let x = preferredX;
      let row = preferredRow;
      placement: for (const candidateX of [preferredX, width / 2, horizontalMargin, width - horizontalMargin]) {
        const left = candidateX - entry.halfWidth;
        const right = candidateX + entry.halfWidth;
        for (let step = 0; step <= lastRow * 2; step++) {
          const offset = Math.ceil(step / 2) * (step % 2 ? 1 : -1);
          const candidate = preferredRow + offset;
          if (candidate < 0 || candidate > lastRow) continue;
          const y = verticalMargin + candidate * rowHeight;
          if (obstacles.some((box) => box.width && box.height && right > box.left && left < box.right &&
            y + rowHeight / 2 > box.top && y - rowHeight / 2 < box.bottom)) continue;
          let overlaps = false;
          for (let placed = 0; placed < index && !overlaps; placed++) {
            const other = contacts[placed];
            overlaps = candidate === other.labelRow && Math.abs(candidateX - other.labelX) < entry.halfWidth + other.halfWidth;
          }
          if (overlaps) continue;
          x = candidateX;
          row = candidate;
          break placement;
        }
      }
      entry.labelX = x;
      entry.labelRow = row;
      const dx = Math.round(x - anchorX);
      const dy = Math.round(verticalMargin + row * rowHeight - anchorY);
      entry.marker.style.setProperty('--label-x', `${dx}px`);
      entry.marker.style.setProperty('--label-y', `${dy}px`);
      const length = Math.hypot(dx, dy);
      entry.connector.hidden = length < 28;
      if (!entry.connector.hidden) {
        entry.connector.style.width = `${length}px`;
        entry.connector.style.transform = `rotate(${Math.atan2(dy, dx)}rad)`;
      }
    }
  }

  function updateShipLabels(alpha, trackedContact) {
    activeFleetMarkers.length = 0;
    for (const [index, warship] of flight.warships.entries()) {
      const entry = fleetMarkers[index] ??= makeContactMarker('fleet');
      const { marker, label } = entry;
      marker.hidden = !isActiveWarship(warship);
      if (marker.hidden) continue;

      const isTracked = warship === trackedWarship;
      const { scout } = warship;
      if (isTracked) fleetPoint.copy(scoutPosition);
      else fleetPoint.lerpVectors(scout.previousPosition, scout.position, alpha);
      const sensed = isTracked ? trackedContact : senseContact(warship, fleetPoint);
      if (!sensed.known) {
        marker.hidden = true;
        continue;
      }

      marker.classList.toggle('is-obscured', sensed.obscured || Boolean(traceDebris(flight.debris, scene.cameraPosition, fleetPoint)));
      marker.classList.toggle('is-tracked', isTracked);
      positionMarker(marker, scene.project(fleetPoint), true, entry);
      const distance = Math.ceil(fleetPoint.distanceTo(renderPosition)).toLocaleString();
      const status = sensed.obscured ? 'Last known' : systemSuppressionLabel(warship);
      const name = `${warship.name} · ${distance} u`;
      setText(label, status ? `${name} · ${status}` : name);
      if (isTracked) activeFleetMarkers.unshift(entry);
      else activeFleetMarkers.push(entry);
    }
  }

  function interceptorContacts() {
    if (!flight.dogfight) return flight.interceptors;
    const { green, red, followed } = flight.dogfight;
    return [...red, ...green.filter((fighter) => fighter !== followed)];
  }

  function updateRadar(time) {
    if (time - lastRadarDraw < 1 / 30 - 1e-6) return;
    lastRadarDraw = time;
    radarContacts.warships.length = 0;
    for (const [index, warship] of flight.warships.entries()) {
      if (!isActiveWarship(warship) || (flight.school && warship !== trackedWarship)) continue;
      const pose = warship.scout;
      const contact = radarShipPool[index] ??= { position: new Vector3(), velocity: null };
      const sensed = sensorContacts.get(warship);
      if (!sensed?.known) continue;
      contact.position.copy(sensed.position);
      contact.obscured = sensed.obscured;
      contact.velocity = sensed.obscured || flight.school?.guide ? null : pose.velocity;
      radarContacts.warships.push(contact);
    }
    radarContacts.interceptors.length = 0;
    for (const [index, interceptor] of interceptorContacts().entries()) {
      const contact = radarInterceptorPool[index] ??= { position: new Vector3(), velocity: new Vector3() };
      const sensed = sensorContacts.get(interceptor);
      if (!sensed?.known) continue;
      contact.position.copy(sensed.position);
      contact.obscured = sensed.obscured;
      contact.velocity.subVectors(interceptor.position, interceptor.previousPosition).divideScalar(FIXED_STEP);
      contact.guard = Boolean(interceptor.guardShip);
      contact.ally = interceptor.team === 'green';
      radarContacts.interceptors.push(contact);
    }
    radarContacts.mines = flight.mines;
    radarContacts.time = flight.time;
    radar.draw(radarContacts);
  }

  function updateFuelGauge() {
    const { fuelCapacity, fuelRemaining, boostRemaining } = flight;
    const unlimited = flight.profile.interceptor;
    const fraction = unlimited ? 1 : Math.max(0, Math.min(1, fuelRemaining / fuelCapacity));
    const display = unlimited ? 'Unlimited' : `${(boostRemaining > 0 ? Math.max(0.1, boostRemaining) : 0).toFixed(1)} s`;
    setText(hud.boost, display);
    hud.fill.style.width = `${100 * fraction}%`;
    const meter = hud.fill.parentElement;
    meter.setAttribute('aria-valuenow', String(Math.round(100 * fraction)));
    meter.setAttribute('aria-valuetext', unlimited ? 'No fuel limit' : `${display} of booster burn`);
  }

  function updateFlightInstruments(brakingDistance, subject = flight) {
    inverseOrientation.copy(renderOrientation).invert();
    localVelocity.copy(subject.velocity).applyQuaternion(inverseOrientation);
    attitude.setFromQuaternion(renderOrientation);
    setText(hud.forward, axisSpeed(-localVelocity.z, 'Fwd', 'Aft'));
    setText(hud.lateral, axisSpeed(localVelocity.x, 'R', 'L'));
    setText(hud.vertical, axisSpeed(localVelocity.y, 'Up', 'Down'));
    setText(hud.pitch, attitudeAngle(attitude.x, 'Up', 'Down'));
    setText(hud.bank, attitudeAngle(-attitude.z, 'R', 'L'));
    setText(hud.brakeRange, brakingDistance === null ? '—' : `${Math.ceil(brakingDistance)} u`);

    if (flight.school || flight.dogfight) return;

    const { scout, name } = trackedWarship;
    const { friendlyFire, debrisImpact, lastEscape } = flight;
    if (lastEscape && flight.time - lastEscape.time < 3) {
      hud.scoutAction.hidden = false;
      setText(hud.scoutAction, escapeMessage(lastEscape.warship));
      return;
    }
    if (debrisImpact && flight.time - debrisImpact.time < 2 &&
      (debrisImpact.warship === flight.capital || debrisImpact.warship === trackedWarship || debrisImpact.destroyed)) {
      const name = debrisImpact.warship === flight.capital ? 'Your Battleship' : debrisImpact.warship.name;
      const outcome = debrisImpact.overloaded ? 'shield overloaded' : debrisImpact.shielded ? 'shield deflected wreckage'
        : debrisImpact.destroyed ? 'destroyed by wreckage' : 'hull hit by wreckage';
      hud.scoutAction.hidden = false;
      setText(hud.scoutAction, `${name} · ${outcome}`);
      return;
    }
    if (friendlyFire && flight.time - friendlyFire.time < 2.5) {
      hud.scoutAction.hidden = false;
      const { source, victim, destroyed } = friendlyFire;
      setText(hud.scoutAction, `Friendly fire · ${source} ${destroyed ? 'destroyed' : 'hit'} ${victim}`);
      return;
    }
    const firingRcs = scout.rcsForce.lengthSq() > .02 || scout.rcsTorque.lengthSq() > .02;
    const maneuver = scout.boosting ? 'boosting' : firingRcs ? 'using RCS' : '';
    const action = scout.detectedIncomingFire ? `detected your rounds${maneuver ? ` · ${maneuver}` : ''}` : maneuver;
    hud.scoutAction.hidden = !scout.obscuredBySmoke && !action && !scout.coveredByDebris;
    setText(hud.scoutAction, scout.obscuredBySmoke ? `Smoke cover · Hidden from ${name}` : scout.coveredByDebris
      ? (flight.mission.formation ? `Wreckage cover · Hidden from ${name}` : 'Wreckage cover · Hidden from ship')
      : action ? `${name} ${action}` : '');
  }

  function updateWeaponStatus(obscured, shieldGap = Infinity) {
    const { warhead, weapon } = flight;
    if (flight.profile.interceptor) {
      const { beam, cooldown } = weapon;
      const status = beam?.warning ? (beam.pointDefense ? 'Point defense aiming' : 'Aiming')
        : beam?.pointDefense ? 'Intercepting round'
        : beam ? 'Firing' : cooldown > 0 ? `Cooling · ${cooldown.toFixed(1)} s` : 'Ready';
      noseMarker.classList.toggle('is-firing', Boolean(beam && !beam.warning));
      hud.weapon.dataset.state = beam && !beam.warning ? 'hit' : beam || cooldown > 0 ? 'cooling' : 'ready';
      setText(hud.weapon, !beam?.warning && weapon.hitFlash > 0 && weapon.hitSummary ? weapon.hitSummary : status);
      return;
    }
    const { shield, ship, bayShutter, name, scoutDamage } = trackedWarship;
    if (flight.capital) {
      const { bowDefense: bow, defense, shield: ownShield } = flight.capital;
      const ready = defense.ready;
      noseMarker.classList.toggle('is-firing', bow.phase === 'firing');
      hud.heavyReticle.dataset.ready = String(weapon.cooldown <= 0 && ready > 0);
      hud.weapon.dataset.state = weapon.cooldown > 0 ? 'cooldown' : ready ? 'ready' : 'cooling';
      setText(hud.weapon, weapon.hitFlash > 0 && weapon.hitSummary ? weapon.hitSummary
        : weapon.cooldown > 0 ? `Reloading · ${weapon.cooldown.toFixed(1)} s` : ready ? `${ready} turrets ready` : 'No clear guns');
      const bowStatus = bow.phase === 'firing' ? 'firing' : bow.phase === 'disabled' ? 'emitter disabled'
        : bow.phase === 'charging' ? `${bow.beam?.locked ? 'aim locked' : 'charging'} · ${bow.timer.toFixed(1)} s`
          : bow.phase === 'cooldown' ? `cooling · ${bow.timer.toFixed(1)} s` : 'ready';
      setText(hud.playerBow, `Space · Bow beam ${bowStatus}`);
      const charge = shieldChargeLabel(ownShield);
      const shieldStatus = ownShield.disabled ? 'generator disabled' : ownShield.overloadRemaining > 0
        ? `overloaded · ${ownShield.overloadRemaining.toFixed(1)} s`
        : ownShield.active ? (ownShield.smokeDrain > 0 ? 'smoke draining' : 'up') : 'open for fire';
      setText(hud.playerShield, `Own shield ${charge} · ${shieldStatus}`);
      return;
    }
    noseMarker.classList.toggle('is-firing', Boolean(weapon?.beam && !weapon.beam.warning || weapon?.recoil));
    if (weapon) {
      const { profile } = weapon;
      const hasHit = weapon.hitFlash > 0;
      const lowFuel = profile.fuelPerShot && flight.fuelRemaining < profile.fuelPerShot;
      const aiming = Boolean(weapon.beam?.warning);
      const active = Boolean(weapon.beam && !aiming || weapon.recoil);
      const ready = !lowFuel && weapon.cooldown <= 0;
      const status = lowFuel ? 'Low fuel' : aiming ? 'Aiming' : active ? 'Firing' : hasHit ? 'Hit' : ready ? 'Ready' : 'Cycling';
      hud.weapon.dataset.state = lowFuel || aiming ? 'cooling' : active || hasHit ? 'hit' : ready ? 'ready' : 'cooling';
      const damage = Math.floor(scoutDamage);
      setText(hud.weapon, !aiming && !lowFuel && hasHit && weapon.hitSummary ? weapon.hitSummary : obscured ? status : `${status} · ${name} ${damage}%`);
      return;
    }

    if (warhead.id === 'mine') {
      hud.weapon.dataset.state = 'ready';
      setText(hud.weapon, `Deploy ${MINES_PER_FIELD} mines`);
    } else if (warhead.id === 'smoke') {
      hud.weapon.dataset.state = 'ready';
      setText(hud.weapon, !obscured && Math.abs(shieldGap) <= warhead.radius ? 'Shield in smoke range' : `Ready · ${warhead.radius} u radius`);
    } else if (warhead.doubleBoostDuration) {
      const inside = warhead.id !== 'latch' && !obscured && shieldGap < 0;
      const shieldStatus = inside ? ' · Inside shield' : !obscured && shield?.active ? ' · Shield up' : '';
      hud.weapon.dataset.state = flight.armed ? 'ready' : 'cooling';
      setText(hud.weapon, `${flight.armed ? 'Armed' : 'Safe'}${shieldStatus}`);
    } else if (obscured) {
      hud.weapon.dataset.state = 'ready';
      setText(hud.weapon, `Ready · ${warhead.radius} u radius`);
    } else {
      const emi = warhead.id === 'emi';
      const distance = emi ? emiDistance(renderPosition, scoutPosition, scoutOrientation, trackedWarship)
        : blastDistance(renderPosition, scoutPosition, scoutOrientation, ship, bayShutter?.closed);
      const inRange = distance <= warhead.radius;
      const inside = shieldGap < 0;
      const blocked = shield?.active && !inside;
      const shieldInBlastRange = warhead.shieldDamage && blocked && shieldGap <= warhead.radius;
      hud.weapon.dataset.state = (!blocked && inRange) || shieldInBlastRange ? 'ready' : 'cooling';
      if (emi) setText(hud.weapon, blocked ? 'Impact the shield' : inRange ? 'System in pulse range' : `Pulse range ${warhead.radius} u`);
      else setText(hud.weapon, blocked ? (shieldInBlastRange ? 'Shield in blast range' : 'Shield up')
        : inRange ? `Hull estimate ${blastHullDamage(warhead, distance, ship)}%` : `Blast range ${warhead.radius} u`);
    }
  }

  function updateCollisionAssistHud() {
    const assist = flight.collisionAvoidance;
    if (!assist) return;
    const state = !assist.enabled ? 'off' : assist.obstacle ? 'avoiding' : 'on';
    if (hud.collisionAssist.dataset.state === state) return;
    hud.collisionAssist.dataset.state = state;
    hud.collisionAssist.setAttribute('aria-pressed', String(assist.enabled));
    setText(hud.collisionAssistStatus, state === 'off' ? 'Off' : state === 'avoiding' ? 'Avoiding' : 'On');
  }

  function toggleCollisionAssist() {
    if (watchingFlight()) return;
    const assist = phase === 'flight' && flight.collisionAvoidance;
    if (!assist) return;
    assist.enabled = !assist.enabled;
    assist.obstacle = null;
    assist.label = '';
    assist.nextScanAt = flight.time;
    preferences.collisionAssist = assist.enabled;
    savePreferences();
    updateCollisionAssistHud();
  }

  function updateFlightReadouts(subject = flight) {
    const recoil = Boolean(flight.weapon?.recoil);
    const rcsActive = flight.rcsBurning || recoil;
    const boost = flight.boostLevel === 2 ? (rcsActive ? '2× boost + RCS' : '2× boost') : (rcsActive ? 'Main + RCS' : 'Booster');
    const drive = subject !== flight ? (subject.avoidance.lengthSq() > 0 ? 'RCS avoiding'
      : subject.driveSpeed > 0 ? 'Booster' : subject.rcsBrake > .07 || subject.rcsTurn.lengthSq() > .005 ? 'RCS' : 'Coasting')
      : flight.collisionAvoidance?.obstacle ? 'RCS avoiding'
      : flight.braking ? 'RCS braking'
      : flight.boosting ? boost : recoil ? 'Recoil RCS' : rcsActive ? 'RCS' : 'Coasting';
    setText(hud.speed, String(Math.round(subject === flight ? flight.speed : subject.velocity.length())));
    setText(hud.mass, flight.capital ? `${(flight.mass / 1000).toFixed(1)} t` : `${flight.mass.toFixed(1)} kg`);
    setText(hud.drive, drive);
    updateCollisionAssistHud();
    updateFuelGauge();
    setText(hud.time, `${flight.time.toFixed(1)} s`);
  }

  function updateSchoolHud(alpha) {
    const { school, weapon } = flight;
    const { scout, name, scoutDamage } = trackedWarship;
    const targetLabel = school.label ?? name;
    if (school.guide) scoutPosition.copy(school.guide);
    else scoutPosition.lerpVectors(scout.previousPosition, scout.position, alpha);
    senseContact(trackedWarship, scoutPosition);
    scoutOffset.subVectors(scoutPosition, renderPosition);
    const range = scoutOffset.length();
    setText(schoolMarker.firstElementChild, `${targetLabel} · ${Math.round(range)} u`);
    positionMarker(schoolMarker, scene.project(scoutPosition), true);

    front.set(0, 0, -1).applyQuaternion(renderOrientation);
    const aimDistance = Math.max(40, range);
    aimPoint.copy(renderPosition).addScaledVector(front, aimDistance);
    positionMarker(noseMarker, scene.project(aimPoint));
    driftMarker.hidden = flight.speed <= .1;
    if (!driftMarker.hidden) {
      aimPoint.copy(renderPosition).addScaledVector(flight.travel, aimDistance);
      positionMarker(driftMarker, scene.project(aimPoint), true);
    }

    relativeVelocity.subVectors(scout.velocity, flight.velocity);
    const closing = -Math.round(closingSpeed(scoutOffset, relativeVelocity));
    setText(hud.closing, `${closing > 0 ? '+' : ''}${closing} u/s`);
    hud.closing.dataset.state = closing < 0 ? 'opening' : 'closing';
    schoolLeadMarker.hidden = school.index !== 4 ||
      !practiceDroneLead(aimPoint, scoutPosition, scout.velocity, renderPosition, flight.velocity, weapon.profile);
    if (!schoolLeadMarker.hidden) positionMarker(schoolLeadMarker, scene.project(aimPoint), true);

    if (school.target) {
      updateWeaponStatus(false);
      if (school.index === SCHOOL_DRILL_COUNT - 1) {
        setText(hud.weapon, `${Math.floor(scoutDamage / (100 / PRACTICE_DRONE_HITS))} / ${PRACTICE_DRONE_HITS} hits`);
      }
    } else noseMarker.classList.remove('is-firing');
    updateFlightInstruments(null);
    updateFlightReadouts();
    const progress = schoolProgress(flight);
    const drillCount = `Drill ${school.index + 1} of ${SCHOOL_DRILL_COUNT}`;
    setText(hud.ambushProgress, progress ? `${drillCount} · ${progress}` : drillCount);
    hud.scoutAction.hidden = school.startedAt === null || flight.time - school.startedAt >= 2.5;
    if (!hud.scoutAction.hidden) setText(hud.scoutAction, school.arrival);
    setText(hud.ambush, `${Math.round(range)} u`);
    const cameraHints = school.target ? 'C switch camera · Z zoom' : 'C switch camera · R reverse';
    setText(hud.inputHint, cameraHints);
    setText(hud.advice, schoolAdvice(school, mouseStatus === 'locked'));
  }

  function updateHud(alpha) {
    const subject = flight.dogfight?.followed ?? flight;
    renderPosition.lerpVectors(subject.previousPosition, subject.position, alpha);
    renderOrientation.slerpQuaternions(subject.previousOrientation, subject.orientation, alpha);
    if (flight.school) {
      updateSchoolHud(alpha);
      return;
    }
    if (flight.dogfight) {
      updateDogfightHud(alpha, subject);
      return;
    }
    if (!isActiveWarship(trackedWarship)) cycleWarship();
    const { scout, ship, shield, name, pointDefense, flakDefense, beamDefense, defense } = trackedWarship;
    scoutPosition.lerpVectors(scout.previousPosition, scout.position, alpha);
    scoutOrientation.slerpQuaternions(scout.previousOrientation, scout.orientation, alpha);
    const contact = senseContact(trackedWarship, scoutPosition);
    if (flight.mission.formation) {
      byId('warship-button').disabled = flight.warships.filter(isActiveWarship).length <= 1;
    }
    updateShipLabels(alpha, contact);
    scoutOffset.subVectors(scoutPosition, renderPosition);
    const range = scoutOffset.length();
    const shieldGap = shield?.active ? shieldDistance(renderPosition, shield, scoutPosition, scoutOrientation) : Infinity;
    const shieldEntry = flight.weapon && shield?.active && shieldGap >= 0
      ? traceShield(renderPosition, scoutPosition, shield, scoutPosition, scoutOrientation) : null;
    const weaponRange = range * (shieldEntry ?? 1);
    updateWeaponStatus(contact.obscured, shieldGap);

    relativeVelocity.subVectors(flight.velocity, scout.velocity);
    front.set(0, 0, -1).applyQuaternion(renderOrientation);
    const closing = closingSpeed(scoutOffset, relativeVelocity);
    const relativeSpeed = relativeVelocity.length();
    brakeDirection.copy(relativeVelocity).multiplyScalar(-1).normalize();
    let brakingDistance = null;
    const canBoost = flight.boostRemaining > 0;
    if (!contact.obscured && closing > 0 && canBoost) {
      const flipSeconds = front.angleTo(brakeDirection) / flight.profile.pitchYawRate + 0.25;
      const acceleration = flight.profile.boostThrust / flight.mass;
      brakingDistance = closing * (flipSeconds + relativeSpeed / (2 * acceleration));
    }
    const criticalClosing = closing > 125 && brakingDistance !== null && range < brakingDistance;
    const closingRounded = Math.round(closing);
    setText(hud.closing, contact.obscured ? '—' : `${closingRounded > 0 ? '+' : ''}${closingRounded} u/s`);
    hud.closing.dataset.state = contact.obscured ? '' : criticalClosing ? 'critical' : closingRounded < 0 ? 'opening' : 'closing';

    const aimDistance = Math.max(65, flight.gunner ? range : Math.min(1000, range));
    if (flight.capital) {
      const bow = flight.capital.ship.bowBeam;
      aimPoint.fromArray(bow.muzzle).applyQuaternion(renderOrientation).add(renderPosition).addScaledVector(front, bow.range);
    } else aimPoint.copy(renderPosition).addScaledVector(front, aimDistance);
    positionMarker(noseMarker, scene.project(aimPoint), Boolean(flight.capital));

    driftMarker.hidden = flight.speed <= 0.1;
    if (!driftMarker.hidden) {
      aimPoint.copy(renderPosition).addScaledVector(flight.travel, aimDistance);
      positionMarker(driftMarker, scene.project(aimPoint), true);
    }

    brakeMarker.hidden = contact.obscured || relativeSpeed < 20 || !canBoost;
    if (!brakeMarker.hidden) {
      brakeMarker.classList.toggle('is-urgent', criticalClosing);
      aimPoint.copy(renderPosition).addScaledVector(brakeDirection, aimDistance);
      positionMarker(brakeMarker, scene.project(aimPoint), true);
    }
    updateFlightInstruments(brakingDistance);

    updateFlightReadouts();
    setText(hud.ambushProgress, flight.mission.formation ? formationStatus(flight) : `Ship damage ${Math.floor(flight.scoutDamage)}%`);
    if (!hud.signature.hidden) {
      const tracked = flight.warships.some((warship) => isActiveWarship(warship) && warship.scout.detectedPlayer);
      hud.signature.dataset.state = tracked ? 'tracked' : flight.torpedoSignature;
      setText(hud.signature, tracked ? 'Enemy tracking your torpedo' : flight.torpedoSignature === 'silent'
        ? 'Silent drift · Detectable within 3,000 u' : 'Signature exposed');
    }
    const escape = contact.known ? Math.ceil(scoutPosition.distanceTo(scout.crossingExit)) : null;
    hud.escape.dataset.state = escape !== null && escape < 1000 ? 'near' : 'clear';
    setText(hud.escape, escape === null ? 'Escape distance obscured'
      : `Crossing · ${escape.toLocaleString()} u to far-side exit${contact.obscured ? ' · Last known' : ''}`);
    const attachedLatch = trackedWarship.latch;
    hud.latch.hidden = !(attachedLatch?.remaining > 0);
    if (!hud.latch.hidden) setText(hud.latch, `Latch burning · ${latchBurnLabel(attachedLatch)} left`);
    const rotationHint = flight.capital ? (mouseStatus === 'locked' ? 'WASD/QE steer · Mouse aim' : 'WASD/QE steer · Drag to aim')
      : mouseStatus === 'locked' ? 'Mouse rotate' : 'WASD/QE rotate';
    const piercing = Boolean(flight.warhead?.doubleBoostDuration);
    const latch = flight.warhead?.id === 'latch';
    const emi = flight.warhead?.id === 'emi';
    const smoke = flight.warhead?.id === 'smoke';
    const mine = flight.warhead?.id === 'mine';
    const sortieTime = flight.time - flight.launchStartTime;
    const hasDoubleBoost = flight.doubleBoostRemaining > 0;
    if (piercing) {
      hud.doubleBoost.dataset.state = hasDoubleBoost ? 'ready' : 'spent';
      setText(hud.doubleBoost, hasDoubleBoost ? `2× boost · ${Math.max(.1, flight.doubleBoostRemaining).toFixed(1)} s` : '2× boost spent');
    }
    const actionHint = flight.capital ? 'bow beam · F heavy volley · Tab switch bridge' : piercing ? 'arm / 2× boost'
      : flight.gunner ? 'fire' : emi ? 'pulse' : smoke ? 'deploy smoke' : mine ? 'deploy mines' : 'warhead';
    setText(hud.inputHint, `${rotationHint} · Arrows thrust · Shift boost · R reverse · Space ${actionHint} · B brake · Z zoom`);
    const bowShip = flight.warships.find((warship) => isActiveWarship(warship) && warship.bowDefense);
    const bowDefense = bowShip?.bowDefense;
    updateThreat(alpha, bowShip, contact.obscured);

    let advice = '';
    if (flight.boundaryWarning) advice = 'You’re leaving the flight area · Turn and thrust toward the fleet';
    else if (flight.collisionAvoidance?.obstacle) advice = `Collision assist · Avoiding ${flight.collisionAvoidance.label}`;
    else if (!bowDefense?.wreckTarget && bowDefense?.phase === 'tracking') advice = 'Bow beam charging · Move off the bow';
    else if (flight.capital) advice = flight.capital.bowDefense.phase === 'charging' ? 'Keep the bow marker on your target'
      : sortieTime < 6 ? 'Aim with the mouse · F fires the active deck · Tab switches decks' : '';
    else if (mouseStatus === 'pending') advice = 'Capturing mouse…';
    else if (mouseStatus === 'unavailable' && sortieTime < 3) advice = 'Mouse capture unavailable. Rotate with WASD or Q/E.';
    else if (flight.torpedoSignature === 'silent' && sortieTime < 5) advice = 'Drift and tumble silently. Thrust or weapon fire exposes your signature.';
    else if (flight.braking) advice = 'RCS braking · Hold B to cancel drift';
    else if (contact.obscured) advice = contact.known ? 'Smoke is blocking the target · Check the last known contact on radar'
      : 'Smoke is blocking the target · Move clear to reacquire';
    else if (sortieTime < 6 && flight.speed <= MAX_AMBIENT_DRIFT_SPEED && front.dot(scoutOffset) < .8 * range) advice = 'Use the radar to turn toward the ship before boosting';
    else if (sortieTime < 2 && flight.speed <= MAX_AMBIENT_DRIFT_SPEED) advice = hasDoubleBoost
      ? 'Hold Shift to boost or Space for double thrust' : 'Hold Shift to start your approach';
    else if (pointDefense.phase === 'tracking') {
      advice = hasDoubleBoost ? 'Rapid Point Defense lock · Change drift or hold Space for double boost' : 'Rapid Point Defense lock · Change your drift';
    } else if (flakDefense?.phase === 'tracking') {
      advice = 'Flak lock · Thrust sideways to evade the burst';
    } else if (beamDefense?.phase === 'tracking') {
      advice = 'Laser lock · Change your drift';
    } else if (ship.heavyCannons && defense.phase === 'tracking') {
      advice = 'Deck cannons locking · Change your drift';
    } else if (emi && shield?.active && shieldGap >= 0) advice = 'EMI · Hit the shield directly to suppress it';
    else if (emi) advice = `EMI · Press Space within ${flight.warhead.radius} u of an exposed system`;
    else if (smoke) advice = 'Press Space to lay a smoke screen and end the launch';
    else if (mine) advice = 'Cross the ship’s path · Space lays mines behind you and ends the launch';
    else if (latch) advice = shield?.active ? 'Latch · Wait for the shield to drop' : 'Latch · Arm with Space, then hit exposed hull nose-first';
    else if (flight.warhead?.shieldDamage && shieldGap >= 0 && shieldGap <= flight.warhead.radius) advice = 'Press Space to damage the shield';
    else if (!flight.gunner && shieldGap >= 0 && shieldGap < 600) advice = 'Shield up · Time your pass for enemy fire';
    else if (criticalClosing && flight.gunner) advice = 'Brake window · Hold B or turn toward magenta and boost';
    else if (flight.weapon?.profile.fuseRadius && flight.interceptors.some((interceptor) =>
      interceptor.position.distanceToSquared(renderPosition) <= flight.weapon.profile.range ** 2)) {
      advice = 'Flak · Lead an interceptor and hold Space for proximity fire';
    } else if (flight.gunner && weaponRange > flight.weapon.profile.range) advice = 'Out of weapon range · Boost to close the gap';
    else if (flight.profile.interceptor && !flight.weapon.beam && flight.weapon.cooldown <= 0) {
      advice = 'Interceptor beam · Aim at the target and press Space to fire';
    } else if (flight.gunner && sortieTime < 4) advice = flight.weapon.profile.speed
      ? 'Aim ahead of a moving ship and hold Space to fire' : 'Aim the reticle at a target and hold Space to fire';
    else if (!flight.gunner && closing < -60 && range > 350) advice = `Range opening · Aim back toward ${name} and burn`;
    else if (!flight.gunner && criticalClosing) advice = 'Brake window · Aim at magenta and burn if you need more time';
    else if (flight.gunner && scout.phase === 'evade') advice = `${name} dodging · Keep the reticle on the target`;
    else if (scout.phase === 'evade') advice = `${name} dodging · Adjust your approach`;
    else if (!flight.gunner && sortieTime < 5) advice = flight.warhead.radius
      ? 'Pass within blast range, then press Space'
      : hasDoubleBoost ? 'Tap Space to arm · Hold Space for double boost' : 'Use Shift to boost toward the ship';
    setText(hud.advice, advice);
    placeContactLabels();
  }

  function updateDogfightFollow() {
    const watching = watchingFlight();
    const control = byId('dogfight-follow');
    if (watching && control.hidden) {
      if (!replayMouseLook()) releaseMouse();
      keys.clear();
    }
    control.hidden = !watching;
    hud.collisionAssist.hidden = watching;
    hud.weaponKey.hidden = watching;
    if (!watching) return;
    control.disabled = flight.dogfight.green.length < 2;
    const name = interceptorName(flight.dogfight.followed);
    setText(byId('dogfight-follow-label'), `Watching ${name}`);
    control.setAttribute('aria-label', control.disabled ? `Watching ${name}` : `Next Green interceptor. Watching ${name}`);
    if (flight.dogfight.lostPlayer && !playback) setText(byId('flight-mission-objective'), 'Your interceptor was downed. Watch the Green wing finish the match.');
  }

  function nextDogfightFighter() {
    if (phase !== 'flight' || !cycleDogfightFighter(flight, watchingFlight())) return;
    updateDogfightFollow();
    lastRadarDraw = -Infinity;
  }

  function replayManeuverCue() {
    const evasion = playback?.record.evasion;
    if (!evasion) return '';
    const { tick } = playback;
    if (tick < Math.min(evasion.thrustTick, evasion.aimTick)) return 'Watch Green set up its dodge';
    if (tick < evasion.thrustTick) return 'Red locks its aim';
    if (tick < evasion.aimTick) return 'Green starts the dodge before Red locks its aim';
    if (tick < evasion.fireTick) return 'Green moves across Red’s aim before it fires';
    if (tick < evasion.counterAimTick) return 'Red’s beam misses · Green lines up the return shot';
    if (tick < evasion.counterHitTick) return 'Green lines up the return shot';
    return 'Green lands the return shot';
  }

  function updateDogfightHud(alpha, subject) {
    const { dogfight } = flight;
    const watching = watchingFlight();
    updateDogfightFollow();
    let closest = Infinity;
    let opponent;
    for (const enemy of dogfight.red) {
      fleetPoint.lerpVectors(enemy.previousPosition, enemy.position, alpha);
      const distance = fleetPoint.distanceToSquared(renderPosition);
      if (distance >= closest) continue;
      closest = distance;
      opponent = enemy;
      scoutPosition.copy(fleetPoint);
    }
    scoutOffset.subVectors(scoutPosition, renderPosition);
    const range = Math.sqrt(closest);
    relativeVelocity.subVectors(subject.velocity, opponent.velocity);
    const closing = Math.round(closingSpeed(scoutOffset, relativeVelocity));
    setText(hud.closing, `${closing > 0 ? '+' : ''}${closing} u/s`);
    hud.closing.dataset.state = closing < 0 ? 'opening' : 'closing';
    front.set(0, 0, -1).applyQuaternion(renderOrientation);
    aimPoint.copy(renderPosition).addScaledVector(front, Math.max(65, range));
    positionMarker(noseMarker, scene.project(aimPoint), false);
    driftMarker.hidden = subject.velocity.lengthSq() <= .01;
    if (!driftMarker.hidden) {
      aimPoint.copy(renderPosition).addScaledVector(front.copy(subject.velocity).normalize(), Math.max(65, range));
      positionMarker(driftMarker, scene.project(aimPoint), true);
    }
    const remaining = Math.max(0, Math.ceil(flight.mission.boundaryRadius - flight.position.length()));
    const covered = traceDebris(flight.debris, renderPosition, scoutPosition, INTERCEPTOR_STATS.beamRadius);
    setText(hud.ambush, `${Math.ceil(range).toLocaleString()} u`);
    setText(hud.defense, `${interceptorName(subject)} hull ${subject.integrity}/${flight.dogfight.pilotIntegrity ?? INTERCEPTOR_STATS.integrity}`);
    hud.defense.dataset.alert = subject.integrity < INTERCEPTOR_STATS.integrity ? 'active' : 'idle';
    setText(hud.ambushProgress, dogfightScore(dogfight));
    if (subject !== flight) {
      const beamState = subject.beam?.warning ? 'Aiming' : subject.beam ? 'Firing' : subject.beamCooldown > .05
        ? `Reloading · ${subject.beamCooldown.toFixed(1)} s` : 'Ready';
      hud.weapon.dataset.state = subject.beam?.warning || subject.beamCooldown > .05 ? 'cooling' : subject.beam ? 'hit' : 'ready';
      setText(hud.weapon, beamState);
      noseMarker.classList.toggle('is-firing', Boolean(subject.beam && !subject.beam.warning));
    } else updateWeaponStatus(true);
    if (watching) {
      setText(hud.advice, replayManeuverCue());
      const orbitHint = mouseStatus === 'locked' ? 'Mouse orbit'
        : mouseStatus === 'unavailable' ? 'Drag to orbit' : 'Click to orbit';
      const cameraHints = replayMouseLook() ? `${orbitHint} · Wheel zoom · C camera` : 'C camera · Z zoom';
      setText(hud.inputHint, `${dogfight.green.length > 1 ? 'T next Green · ' : ''}${cameraHints}`);
    } else {
      setText(hud.advice, flight.boundaryWarning ? `Arena edge · ${remaining.toLocaleString()} u · Turn back`
        : flight.collisionAvoidance.obstacle ? `Collision assist · Avoiding ${flight.collisionAvoidance.label}`
          : covered ? 'Wreckage between fighters' : range > INTERCEPTOR_STATS.beamRange ? 'Close to 2,000 u to fire'
            : flight.weapon.cooldown > 0 ? 'Strafe while your beam reloads' : 'Line up a Red interceptor and press Space');
      const rotation = mouseStatus === 'locked' ? 'Mouse rotate' : 'WASD/QE rotate';
      setText(hud.inputHint, `${rotation} · Arrows thrust · Shift boost · R reverse · Space fire · B brake · C camera · Z zoom`);
    }
    updateFlightInstruments(null, subject);
    updateFlightReadouts(subject);
    updateInterceptorThreat(alpha);
    placeContactLabels();
  }

  function frame(timestamp) {
    const time = timestamp / 1000;
    const delta = lastFrame === undefined ? 0 : Math.min(time - lastFrame, 0.1);
    lastFrame = time;

    if (phase === 'flight') {
      if (playback || flight.capital || mouseStatus !== 'pending') {
        accumulator += delta * (playback?.record.drill || playback?.record.evasion ? .5 : 1);
      }
      while (accumulator >= FIXED_STEP && !flight.result && !playback?.status) {
        accumulator -= FIXED_STEP;
        if (playback) advanceDogfightReplay(playback);
        else stepLiveFlight();
      }
      if (flight.result || playback?.status) {
        finish(time);
        renderFinishedFlight(0);
      } else {
        const alpha = accumulator / FIXED_STEP;
        scene.renderFlight(flight, flightView(), delta, alpha, preferences.reducedMotion, zoomed);
        updateHud(alpha);
        updateRadar(time);
      }
    } else if (phase === 'garage') {
      preview.viewport = preview.element.getBoundingClientRect();
      scene.renderGarage(previewConfiguration, preview, previewFleet, previewMode, inspectedShip);
    } else if (phase === 'debrief') {
      if (debriefStart === undefined) debriefStart = time;
      renderFinishedFlight(time - debriefStart);
    } else if (redrawPause) {
      scene.renderFlight(flight, flightView(), 0, 1, preferences.reducedMotion, zoomed);
      redrawPause = false;
    }

    requestAnimationFrame(frame);
  }

  function stepLiveFlight() {
    const controls = readInput();
    stepFlight(flight, controls);
    if (flight.school && !flight.result && advanceSchoolDrill(flight, controls, FIXED_STEP)) {
      flight.school = createSchoolDrill(flight.school.index + 1, flight.time, flight.position);
      updateSchoolObjective();
    }
  }

  function renderFinishedFlight(timeSince) {
    if (playback && !flight.result) scene.renderFlight(flight, flightView(), 0, 1, preferences.reducedMotion, zoomed);
    else scene.renderDebrief(flight, timeSince, preferences.reducedMotion);
  }

  for (const mode of ['fleet', 'craft']) {
    const tab = byId(`preview-${mode}-tab`);
    tab.addEventListener('click', () => {
      previewMode = mode;
      syncPreview();
    });
    tab.addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      previewMode = event.key === 'Home' ? 'fleet' : event.key === 'End' ? 'craft' : mode === 'fleet' ? 'craft' : 'fleet';
      syncPreview();
      byId(`preview-${previewMode}-tab`).focus();
    });
  }
  byId('show-fleet').addEventListener('click', () => {
    inspectedShip = null;
    syncPreview();
    preview.element.focus({ preventScroll: true });
  });
  byId('preview-zoom-in').addEventListener('click', () => preview.zoomBy(1.18));
  byId('preview-zoom-out').addEventListener('click', () => preview.zoomBy(1 / 1.18));
  byId('preview-reset').addEventListener('click', () => Object.assign(preview.orbit,
    defaultPreviewOrbit(previewMode === 'fleet' && inspectedShip !== null ? 'ship' : previewMode)));

  for (const setting of ['mission', 'configuration']) {
    for (const choice of document.querySelectorAll(`input[name="${setting}"]`)) {
      choice.checked = choice.value === preferences[setting];
      choice.addEventListener('change', () => {
        if (!choice.checked) return;
        preferences[setting] = choice.value;
        updateMission();
        savePreferences();
      });
    }
  }

  const dogfightTeam = byId('dogfight-size');
  const dogfightMode = byId('dogfight-mode');
  const replayFile = byId('dogfight-replay-file');
  byId('open-dogfight-replay').addEventListener('click', () => replayFile.click());
  replayFile.addEventListener('change', () => {
    const [file] = replayFile.files;
    replayFile.value = '';
    void openReplay(file);
  });
  dogfightTeam.value = String(preferences.dogfightSize);
  dogfightMode.value = preferences.dogfightMode;
  for (const control of [dogfightTeam, dogfightMode]) {
    control.addEventListener('change', () => {
      preferences.dogfightSize = dogfightSize(dogfightTeam.value);
      preferences.dogfightMode = dogfightMode.value;
      updateMission();
      savePreferences();
    });
  }

  for (const [id, setting, property] of [['input-style', 'inputStyle', 'value'], ['invert-y', 'invertY', 'checked'], ['reduced-motion', 'reducedMotion', 'checked']]) {
    const control = byId(id);
    control[property] = preferences[setting];
    control.addEventListener('change', () => {
      preferences[setting] = control[property];
      savePreferences();
    });
  }

  const sensitivity = byId('mouse-sensitivity');
  if (sensitivity) {
    sensitivity.value = preferences.sensitivity;
    sensitivity.addEventListener('input', () => {
      preferences.sensitivity = Number(sensitivity.value);
      savePreferences();
    });
  }

  for (const [id, action] of [['launch', launch], ['retry', retry], ['pause-button', pause], ['resume', resume],
    ['pause-refit', endLaunch], ['end-ambush', endAmbush], ['skip-school', leaveSchool],
    ['pause-skip-school', leaveSchool], ['debrief-skip-school', leaveSchool], ['pause-garage', refit], ['debrief-garage', refit]]) {
    byId(id).addEventListener('click', action);
  }

  byId('camera-toggle').addEventListener('click', (event) => {
    switchCamera();
    if (event.detail > 0) canvas.focus({ preventScroll: true });
  });
  canvas.addEventListener('click', () => {
    if (phase === 'flight' && replayMouseLook() && mouseStatus !== 'locked') captureMouse();
  });
  hud.bridgeDeck.addEventListener('click', (event) => {
    switchBridge();
    if (event.detail > 0) canvas.focus({ preventScroll: true });
  });

  byId('warship-button').addEventListener('click', (event) => {
    cycleWarship();
    if (event.detail > 0) canvas.focus({ preventScroll: true });
  });
  hud.collisionAssist.addEventListener('click', (event) => {
    toggleCollisionAssist();
    if (event.detail > 0) canvas.focus({ preventScroll: true });
  });
  byId('dogfight-follow').addEventListener('click', (event) => {
    nextDogfightFighter();
    if (event.detail > 0) canvas.focus({ preventScroll: true });
  });

  window.addEventListener('keydown', (event) => {
    if (phase === 'debrief' && event.code === 'Space' && event.repeat) event.preventDefault();
    if (phase !== 'flight') return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === 'Escape') {
      pause();
    } else if (flight.capital && event.code === 'Tab') {
      event.preventDefault();
      if (!event.repeat) switchBridge();
    } else if (event.code === 'KeyC' && !event.repeat) {
      switchCamera();
    } else if (event.code === 'KeyZ' && !event.repeat) {
      zoomed = !zoomed;
      updateCameraLabel();
    } else if (event.code === 'KeyY' && !event.repeat) {
      cycleWarship();
    } else if (event.code === 'KeyT' && flight.dogfight && watchingFlight()) {
      event.preventDefault();
      if (!event.repeat) nextDogfightFighter();
    } else if (event.code === 'KeyX' && !event.repeat) {
      toggleCollisionAssist();
    } else if (flight.capital && (event.code === 'KeyF' || event.code === 'Space')) {
      if (event.code === 'Space' && event.target instanceof HTMLButtonElement) return;
      event.preventDefault();
      if (event.repeat) return;
      if (event.code === 'KeyF') secondaryPressed = true;
      else bowPressed = true;
    } else if (flightKeys.has(event.code)) {
      if (event.code === 'Space' && event.target instanceof HTMLButtonElement) return;
      event.preventDefault();
      if (watchingFlight()) return;
      if (!flight.school || !event.repeat) keys.add(event.code);
    }
  });

  window.addEventListener('keyup', (event) => keys.delete(event.code));
  window.addEventListener('blur', pause);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause();
  });

  document.addEventListener('pointerlockerror', mouseUnavailable);
  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement === canvas) {
      if (phase === 'flight' && canCaptureMouse()) mouseStatus = 'locked';
      else releaseMouse();
    } else if (phase === 'flight' && mouseStatus === 'locked') {
      pause();
    }
  });

  document.addEventListener('wheel', (event) => {
    if (phase !== 'flight' || !replayMouseLook()) return;
    event.preventDefault();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? window.innerHeight : 1);
    const scale = Math.exp(Math.max(-240, Math.min(240, delta)) * .0025);
    scene.zoomWideChase(scale, flight.mission.boundaryRadius);
  }, { passive: false });

  document.addEventListener('mousemove', (event) => {
    if (phase !== 'flight') return;
    const wideLook = replayMouseLook();
    const dragAim = (wideLook || (flight.capital && mouseStatus === 'unavailable')) && (event.buttons & 1) && event.target === canvas;
    if (mouseStatus !== 'locked' && !dragAim) return;
    const scale = 0.009 * preferences.sensitivity;
    const vertical = preferences.invertY ? 1 : -1;
    const gain = scale * (zoomed ? .225 : .45);
    if (wideLook) {
      scene.orbitWideChase(-event.movementX * gain, event.movementY * gain * vertical);
      return;
    }
    if (flight.capital) {
      const { sight } = flight.capital;
      sight.yaw = Math.max(-2.25, Math.min(2.25, sight.yaw - event.movementX * gain));
      sight.pitch = Math.max(-1.2, Math.min(1.2, sight.pitch + event.movementY * gain * vertical));
      flight.capital.scanIn = 0;
      return;
    }
    mouseX = Math.max(-1, Math.min(1, mouseX + event.movementX * scale));
    mouseY = Math.max(-1, Math.min(1, mouseY + event.movementY * scale * vertical));
  });

  function resize() {
    scene.resize();
    radar.resize();
    lastRadarDraw = -Infinity;
    const height = Math.max(1, window.innerHeight);
    const hudMargin = 165;
    markerAspect = window.innerWidth / height;
    markerVerticalLimit = Math.max(0.35, Math.min(0.76, 1 - 2 * hudMargin / height));
    redrawPause = phase === 'pause';
  }

  window.addEventListener('resize', resize);

  canvas.addEventListener('webglcontextlost', () => {
    pause();
    byId('fatal-message').hidden = false;
    setText(byId('fatal-message'), 'The graphics context was lost. Reload this page to restart the prototype.');
  });

  canvas.tabIndex = -1;
  resize();
  updateMission();
  requestAnimationFrame(frame);
}

let scene;
try {
  scene = createScene(canvas);
} catch (error) {
  console.error(error);
  byId('launch').disabled = true;
  byId('fatal-message').hidden = false;
  setText(byId('fatal-message'), 'Could not start 3D graphics. Try a desktop browser with WebGL 2 enabled.');
}

if (scene) startGame(scene);
