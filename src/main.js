import { Euler, Quaternion, Vector3 } from 'three';
import { MAX_AMBIENT_DRIFT_SPEED, traceDebris } from './debris.js';
import { FIXED_STEP, MISSIONS, SCOUT, abandonFlight, ambushRecordCraft, blastDistance, blastHullDamage,
  createAmbushRun, createSchoolFlight, emiDistance, getTorpedoConfiguration, launchAmbushTorpedo, stepFlight, traceHull } from './flight.js';
import { FLIGHT_SCHOOL, SCHOOL_DRILL_COUNT, advanceSchoolDrill, createSchoolDrill,
  practiceDroneLead, schoolAdvice, schoolProgress } from './flight-school.js';
import { closingSpeed, interceptTime } from './guidance.js';
import { interceptorName, vacantScreenSlot } from './interceptor.js';
import { MINES_PER_FIELD, MINE_ARM_TIME, MINE_LIFETIME, MINE_LIMIT } from './mines.js';
import { createRadar } from './radar.js';
import { createScene } from './scene.js';
import { isActiveWarship, moduleOnline } from './ships.js';
import { SMOKE_DURATION, smokeObscures } from './smoke.js';

const byId = (id) => document.getElementById(id);
const canvas = byId('scene-canvas');
const screens = Object.fromEntries(['garage', 'flight', 'pause', 'debrief'].map((name) => [name, byId(name)]));
const storageKey = 'space-torpedo.prototype.v1';
const firstMission = 'listening-post';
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
  'beam-charge': 'beam locked · Strafe',
  'beam-fire': 'beam firing',
  'beam-intercept': 'point defense intercepted a round',
};
const threatPriority = { 'beam-fire': 4, 'beam-charge': 3, 'beam-intercept': 2, chase: 1 };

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
const recordLabels = { torpedo: 'Torpedo', battleship: 'Battleship', mixed: 'Mixed craft', ambush: 'Earlier combined' };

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
  view: saved.view === 'nose' ? 'nose' : 'chase',
  inputStyle: saved.inputStyle === 'mouse' ? 'mouse' : 'keyboard',
  invertY: saved.invertY === true,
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

function createPreview(element, yaw, pitch) {
  const preview = { element, yaw, pitch, viewport: null };
  let drag;

  function rotate(horizontal, vertical) {
    preview.yaw = (preview.yaw + horizontal) % (2 * Math.PI);
    preview.pitch = (preview.pitch + vertical) % (2 * Math.PI);
  }

  element.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || drag) return;
    element.focus({ preventScroll: true });
    element.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    element.classList.add('is-dragging');
  });
  element.addEventListener('pointermove', (event) => {
    if (drag?.id !== event.pointerId) return;
    rotate((drag.x - event.clientX) * .012, (event.clientY - drag.y) * .012);
    drag.x = event.clientX;
    drag.y = event.clientY;
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    element.addEventListener(type, (event) => {
      if (drag?.id !== event.pointerId) return;
      drag = null;
      element.classList.remove('is-dragging');
    });
  }
  element.addEventListener('keydown', (event) => {
    const horizontal = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft');
    const vertical = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp');
    if (!horizontal && !vertical) return;
    event.preventDefault();
    rotate(horizontal * .16, vertical * .16);
  });

  return preview;
}

function startGame(scene) {
  const torpedoPreview = createPreview(byId('torpedo-preview'), 2.24, .39);
  const shipPreview = createPreview(byId('ship-preview'), .91, .43);
  let previewConfiguration;
  let phase = 'garage';
  let flight;
  let ambushRun;
  let mouseStatus = 'keyboard';
  let mouseX = 0;
  let mouseY = 0;
  let playerShipView = 'bridge';
  let schoolView = 'chase';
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

  function updateMission() {
    const mission = MISSIONS[preferences.mission];
    const school = mission === FLIGHT_SCHOOL;
    const ship = mission.ship ?? SCOUT;
    const ongoing = hasNextLaunch();
    const preview = ongoing ? ambushRun.flight.warships.find(isActiveWarship) : null;
    const previewShip = preview?.ship ?? ship;
    previewConfiguration = getTorpedoConfiguration(school ? 'cannon' : preferences.configuration);
    setText(byId('garage-torpedo-name'), previewConfiguration.label);
    const isGunner = Boolean(previewConfiguration.weapon);
    const isBattleship = Boolean(previewConfiguration.ship);
    const craft = isBattleship ? 'battleship' : isGunner ? 'gunner' : 'torpedo';
    setText(byId('garage-craft-label'), isBattleship ? 'Your battleship' : 'Your torpedo');
    torpedoPreview.element.setAttribute('aria-label', isBattleship ? 'Rotate your battleship' : 'Rotate your torpedo');
    scene.selectShip(previewShip);
    setText(byId('garage-target-name'), previewShip.name);
    byId('radar-interceptor-name').hidden = !ship.interceptorLaunch;
    byId('radar-guard-name').hidden = !ship.interceptorLaunch;
    const radarLabel = mission.formationLabel ?? ship.name;
    setText(byId('radar-ship-name'), radarLabel);
    byId('flight-radar').setAttribute('aria-label', `${radarLabel}${ship.interceptorLaunch ? ' and interceptors' : ''} radar`);
    screens.garage.dataset.craft = craft;
    setText(byId('mission-title'), mission.title);
    setText(byId('mission-tag'), mission.tag);
    const shieldPlan = 'Overload the shield, use EMI, or strike while the ship is firing.';
    const escapeObjective = school ? 'Complete five flight and gunnery drills.'
      : mission.formation ? 'Intercept the fleet before it completes the crossing.'
      : `Intercept the ${ship.name} before it completes the crossing.`;
    const briefing = mission.briefing ?? shieldPlan;
    setText(byId('mission-objective'), `${escapeObjective} ${briefing}`);
    setText(byId('flight-mission-title'), mission.title);
    setText(byId('flight-mission-objective'), escapeObjective);
    setText(byId('pause-mission-title'), mission.title);
    setText(byId('debrief-mission-title'), `${mission.title} debrief`);
    const garageRecord = byId('garage-record');
    const recordCraft = ambushRecordCraft(ongoing ? ambushRun.flight.recordCraft : null, isBattleship);
    const categories = recordCraft === 'mixed' ? ['mixed', 'ambush'] : [recordCraft, 'mixed', 'ambush'];
    const recordLines = categories.flatMap((category) => {
      const record = preferences.records[recordKey(mission.id, category)];
      return record ? [`${recordLabels[category]} · Best ${record.score} pts · Fastest ${record.time.toFixed(1)} s`] : [];
    });
    garageRecord.hidden = !recordLines.length;
    setText(garageRecord, recordLines.join('\n'));
    setText(byId('launch-label'), school ? 'Start Flight School' : isBattleship ? 'Deploy battleship' : ongoing ? 'Launch next torpedo' : 'Launch torpedo');
    byId('craft-configurations').hidden = school;
    byId('skip-school').hidden = !school;
    const progress = byId('garage-ambush-progress');
    progress.hidden = !ongoing;
    byId('end-ambush').hidden = !ongoing;
    for (const choice of document.querySelectorAll('input[name="mission"]')) choice.disabled = ongoing;
    if (ongoing) {
      const previous = ambushRun.flight;
      const { shield } = preview;
      const status = [previous.mission.formation
        ? formationStatus(previous) : `${Math.floor(previous.scoutDamage)}% ship damage`];
      status.push(`${preview.name} · ${Math.ceil(preview.scout.position.distanceTo(preview.scout.crossingExit)).toLocaleString()} u to far-side exit`);
      if (shield?.disabled) status.push('shield generator disabled');
      else if (shield) {
        const generatorEmi = preview.moduleSuppression['shield-generator'];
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

  function captureMouse() {
    if (!flight?.capital && preferences.inputStyle !== 'mouse') return;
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

  function launch() {
    if (preferences.mission === FLIGHT_SCHOOL.id) {
      schoolView = 'chase';
      startFlight(createSchoolFlight());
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
    screens.flight.dataset.craft = flight.craftType;
    screens.flight.dataset.weapon = flight.weapon?.profile.id ?? flight.warhead.id;
    setText(hud.weaponName, flight.weapon?.profile.label ?? flight.warhead.label);
    setText(hud.weaponKey, flight.capital ? 'F' : 'Space');
    hud.playerBow.hidden = hud.playerShield.hidden = hud.bridgeDeck.hidden = hud.heavyReticle.hidden = !flight.capital;
    hud.doubleBoost.hidden = !flight.profile.doubleBoostDuration;
    scene.resetFlight();
    for (const marker of [noseMarker, driftMarker, brakeMarker, schoolMarker, schoolLeadMarker]) marker.hidden = true;
    for (const { marker } of interceptorMarkers.values()) marker.remove();
    interceptorMarkers.clear();
    for (const { marker } of fleetMarkers) marker.hidden = true;
    byId('warship-button').hidden = !flight.mission.formation;
    setText(hud.ambush, `${flight.ambush.label} · ${Math.round(flight.ambushDistance).toLocaleString()} u`);
    hud.threat.hidden = true;
    hud.scoutAction.hidden = true;
    hud.defense.hidden = Boolean(flight.school);
    hud.weaponPanel.hidden = false;
    hud.escape.hidden = Boolean(flight.school);
    hud.latch.hidden = true;
    hud.signature.hidden = Boolean(flight.school || flight.capital);
    setText(byId('flight-nav-label'), flight.school ? 'Training range' : 'Ambush');
    setText(byId('pause-refit'), flight.school ? 'Restart current drill' : 'End this launch');
    byId('pause-skip-school').hidden = !flight.school;
    if (flight.school) {
      updateSchoolObjective();
      for (const status of [hud.shield, hud.smoke, hud.mines, hud.radarMines, hud.systemsSuppressed, hud.guardsSuppressed, hud.bay, hud.bowBeam]) status.hidden = true;
    } else trackWarship(flight.warships.find(isActiveWarship));
    changeScreen('flight', canvas);
    updateCameraLabel();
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
    if (!hasNextLaunch()) ambushRun = null;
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
    if (!flight.school) refit();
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
    if (flight.school) {
      startFlight(createSchoolFlight(flight.school.index), true);
      return;
    }
    abandonFlight(flight);
    finish(lastFrame);
  }

  function flightView() {
    return flight.capital ? playerShipView : flight.school ? schoolView : preferences.view;
  }

  function updateCameraLabel() {
    const mode = flightView();
    screens.flight.dataset.view = mode;
    const lower = flight.capital?.sight.lower;
    const view = mode === 'bridge' ? (lower ? 'Lower bridge' : 'Upper bridge') : mode === 'nose' ? 'Nose' : 'Chase';
    setText(hud.camera, zoomed ? `${view} · 2×` : view);
    if (flight.capital) {
      setText(hud.bridgeDeckLabel, lower ? 'Lower guns' : 'Upper guns');
      hud.bridgeDeck.setAttribute('aria-label', lower ? 'Switch to upper bridge' : 'Switch to lower bridge');
    }
    byId('camera-toggle').setAttribute('aria-label', mode === 'chase'
      ? (flight.capital ? 'Switch to bridge view' : 'Switch to nose view') : 'Switch to chase view');
  }

  function switchCamera() {
    if (phase !== 'flight') return;
    if (flight.capital) {
      playerShipView = playerShipView === 'bridge' ? 'chase' : 'bridge';
    } else if (flight.school) {
      schoolView = schoolView === 'chase' ? 'nose' : 'chase';
    } else {
      preferences.view = preferences.view === 'chase' ? 'nose' : 'chase';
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
    byId('result-metrics').hidden = false;
    byId('debrief-skip-school').hidden = true;
    const { result, warhead, weapon } = flight;
    const { ship } = result.warship;
    const hitTarget = ship.targets.find((target) => target.id === result.targetId);
    const name = result.warship.name;
    const craftName = flight.capital ? 'battleship' : 'torpedo';
    const interceptor = result.interceptor ? interceptorName(result.interceptor) : 'An interceptor';
    const next = hasNextLaunch();
    const timerHint = next ? ' The timer resumes on your next launch.' : '';
    const messages = {
      fuel: 'The propellant tank emptied.',
      crash: weapon ? `Your ${craftName} collided with the ${name}. Fire from a distance and brake before reaching the hull.`
        : `The Torpedo hit the ${name} before the warhead triggered. Press Space to use it on your approach.`,
      cannon: `${name} cannon fire depleted your hull integrity. Change your drift when the cannon starts tracking.`,
      'heavy-cannon': `The ${name}’s heavy deck cannons caught your approach. Change your drift during their lock warning.`,
      'ship-flak': `The ${name}’s flak burst near your ${craftName}. Change your drift when the flak turrets lock on.`,
      scatter: `${name} Scatter fire depleted your hull integrity. Strafe when the turret starts tracking.`,
      'ship-beam': `The ${name}’s laser fire depleted your hull integrity. Change your drift during the lock warning.`,
      'bow-beam': `The Battleship’s bow beam destroyed your ${craftName}. Strafe during the fixed-line warning or take cover behind wreckage.`,
      'point-defense': `The ${name}’s close defense caught you. Change course at the warning or make a faster pass.`,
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
      'interceptor-beam': `${interceptor} destroyed your ${craftName} with its beam. Strafe when the firing line appears.`,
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
      crash: 'Hull collision', cannon: 'Shot down', 'heavy-cannon': 'Heavy cannon hit', scatter: 'Shot down', 'ship-beam': 'Beam hit',
      'bow-beam': 'Bow beam hit',
      'ship-flak': 'Flak hit', boundary: 'Left flight area', debris: 'Wreckage collision', 'debris-strike': 'Wreckage strike',
      'point-defense': 'Close defense hit', shield: 'Shield blocked', 'shield-overload': 'Shield overloaded',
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
    setText(byId('retry'), next ? (flight.capital ? 'Choose next craft' : 'Choose next torpedo') : 'Plan new ambush');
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
        const reach = flight.capital?.shield.radius ?? 18;
        if (roundOffset.addScaledVector(roundMotion, -nearest).lengthSq() > reach ** 2) return false;
      }
      return !smokeObscures(flight.smoke, renderPosition, round.position);
    });
    const beamName = ship.heavyCannons ? 'laser' : 'beam';
    const firingShip = flight.warships.find((warship) => isActiveWarship(warship) && warship.beamDefense?.beams?.length);
    const lockingShip = flight.warships.find((warship) => isActiveWarship(warship) && warship !== trackedWarship &&
      (warship.flakDefense?.phase === 'tracking' || warship.beamDefense?.phase === 'tracking' ||
        warship.scatterDefense?.phase === 'tracking' || warship.defense.phase === 'tracking'));
    let alert = '';
    if (firingShip) alert = `${firingShip.name} ${firingShip.ship.heavyCannons ? 'laser' : 'beam'} firing`;
    else if (incoming('point-defense')) alert = 'Incoming close fire';
    else if (wreckDefense.holdFire) alert = `${name} holding fire for wreckage`;
    else if (flight.time - wreckDefense.lastShotAt < 1) alert = `${name} clearing wreckage`;
    else if (flakDefense?.phase === 'tracking') alert = `${name} flak locking`;
    else if (incoming('ship-flak')) alert = 'Incoming flak shells';
    else if (beamDefense?.phase === 'tracking') alert = `${name} ${beamName} locking`;
    else if (pointDefense.phase === 'intercept') alert = 'Point defense engaging your rounds';
    else if (pointDefense.phase === 'tracking') alert = 'Point defense locking';
    else if (scatterDefense?.phase === 'tracking') alert = `${name} Scatter locking`;
    else if (defense.phase === 'tracking') alert = `${name} ${ship.heavyCannons ? 'deck cannons' : 'cannon'} locking`;
    else if (incoming('heavy-cannon')) alert = 'Incoming heavy cannon rounds';
    else if (incoming('scatter')) alert = 'Incoming Scatter';
    else if (incoming('scout')) alert = 'Incoming cannon rounds';
    else if (lockingShip) {
      const battery = lockingShip.flakDefense?.phase === 'tracking' ? 'flak'
        : lockingShip.beamDefense?.phase === 'tracking' ? (lockingShip.ship.heavyCannons ? 'laser' : 'beam')
          : lockingShip.scatterDefense?.phase === 'tracking' ? 'Scatter'
            : (lockingShip.ship.heavyCannons ? 'deck cannons' : 'cannon');
      alert = `${lockingShip.name} ${battery} locking`;
    }
    else if (shield?.active && trackedWarship.emiHoldRemaining > 0) alert = 'Holding fire · EMI threat';
    else if (flight.time - flight.lastDebrisBumpAt < 1.1) alert = 'Wreckage bump';
    else if (trackedWarship.scout.detectedPlayer) alert = `${name} tracking`;
    hud.defense.dataset.alert = alert ? 'active' : 'idle';
    setText(hud.defense, `Hull ${integrity}/${maxIntegrity}${alert ? ` · ${alert}` : ''}`);
    const bowDefense = bowShip?.bowDefense;
    const bowTarget = bowShip?.ship.bowBeam?.targetId;
    const bowDisabled = bowDefense && bowShip.targetDurability[bowTarget] === 0;
    const bowEmi = bowTarget ? bowShip.moduleSuppression[bowTarget] : 0;
    hud.bowBeam.hidden = !bowDefense || (!bowDisabled && !bowEmi && bowDefense.phase === 'idle' && bowDefense.timer <= 0);
    if (!hud.bowBeam.hidden) {
      const { phase, timer } = bowDefense;
      hud.bowBeam.dataset.phase = phase;
      setText(hud.bowBeam, bowDisabled ? 'Bow beam disabled' : bowEmi > 0 ? `Bow emitter EMI · ${bowEmi.toFixed(1)} s`
        : phase === 'burst' ? 'Bow beam firing'
          : phase === 'tracking' ? `Bow beam charging · ${(timer + bowShip.ship.bowBeam.lockTime).toFixed(1)} s`
            : phase === 'locked' ? `Bow beam locked · ${timer.toFixed(1)} s` : `Bow beam cooling · ${timer.toFixed(1)} s`);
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
    for (const interceptor of interceptors) {
      let entry = interceptorMarkers.get(interceptor.id);
      if (!entry) {
        entry = makeContactMarker('threat');
        entry.marker.dataset.interceptor = interceptor.id;
        entry.marker.dataset.squadron = interceptor.guardShip ? 'guard' : 'screen';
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
      if (!contact.obscured) visibleCount++;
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
      const name = compact ? interceptor.id : interceptorName(interceptor);
      const armor = flight.gunner ? ` · ${Math.ceil(interceptor.integrity * 10) / 10}/2` : '';
      const attack = interceptor.beamSuppression > 0 ? ` · EMI ${Math.ceil(interceptor.beamSuppression)} s`
        : interceptor.beam?.pointDefense ? ' · PD' : interceptor.beam ? ' · Beam' : '';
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
    const threat = activeInterceptorMarkers.find((entry) => !entry.obscured)?.interceptor;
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
    const status = threat.beam?.mineDefense ? 'cleared a mine'
      : phase === 'chase' && threat.contact === 'search' ? threatLabels.search : threatLabels[phase];
    setText(hud.threat, `${visibleCount} active · ${threat.guardShip ? 'Blue guard' : 'Red screen'} ${status}`);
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
    const { interceptors } = flight;
    radarContacts.interceptors.length = 0;
    for (const [index, interceptor] of interceptors.entries()) {
      const contact = radarInterceptorPool[index] ??= { position: new Vector3(), velocity: new Vector3() };
      const sensed = sensorContacts.get(interceptor);
      if (!sensed?.known) continue;
      contact.position.copy(sensed.position);
      contact.obscured = sensed.obscured;
      contact.velocity.subVectors(interceptor.position, interceptor.previousPosition).divideScalar(FIXED_STEP);
      contact.guard = Boolean(interceptor.guardShip);
      radarContacts.interceptors.push(contact);
    }
    radarContacts.mines = flight.mines;
    radarContacts.time = flight.time;
    radar.draw(radarContacts);
  }

  function updateFuelGauge() {
    const { fuelCapacity, fuelRemaining, boostRemaining } = flight;
    const fraction = Math.max(0, Math.min(1, fuelRemaining / fuelCapacity));
    const display = `${(boostRemaining > 0 ? Math.max(0.1, boostRemaining) : 0).toFixed(1)} s`;
    setText(hud.boost, display);
    hud.fill.style.width = `${100 * fraction}%`;
    const meter = hud.fill.parentElement;
    meter.setAttribute('aria-valuenow', String(Math.round(100 * fraction)));
    meter.setAttribute('aria-valuetext', `${display} of booster burn`);
  }

  function updateFlightInstruments(brakingDistance) {
    inverseOrientation.copy(renderOrientation).invert();
    localVelocity.copy(flight.velocity).applyQuaternion(inverseOrientation);
    attitude.setFromQuaternion(renderOrientation);
    setText(hud.forward, axisSpeed(-localVelocity.z, 'Fwd', 'Aft'));
    setText(hud.lateral, axisSpeed(localVelocity.x, 'R', 'L'));
    setText(hud.vertical, axisSpeed(localVelocity.y, 'Up', 'Down'));
    setText(hud.pitch, attitudeAngle(attitude.x, 'Up', 'Down'));
    setText(hud.bank, attitudeAngle(-attitude.z, 'R', 'L'));
    setText(hud.brakeRange, brakingDistance === null ? '—' : `${Math.ceil(brakingDistance)} u`);

    if (flight.school) return;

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

  function updateWeaponStatus(obscured) {
    const { warhead, weapon } = flight;
    const { shield, ship, bayShutter, name, scoutDamage } = trackedWarship;
    if (flight.capital) {
      const { bowDefense: bow, defense, shield: ownShield } = flight.capital;
      const ready = defense.mounts.length;
      noseMarker.classList.toggle('is-firing', bow.phase === 'firing');
      hud.heavyReticle.dataset.ready = String(weapon.cooldown <= 0 && ready > 0);
      hud.weapon.dataset.state = weapon.cooldown > 0 ? 'cooldown' : ready ? 'ready' : 'cooling';
      setText(hud.weapon, weapon.hitFlash > 0 && weapon.hitSummary ? weapon.hitSummary
        : weapon.cooldown > 0 ? `Reloading · ${weapon.cooldown.toFixed(1)} s` : ready ? `${ready} turrets ready` : 'No clear guns');
      const bowStatus = bow.phase === 'firing' ? 'firing' : bow.phase === 'disabled' ? 'emitter disabled'
        : bow.phase === 'charging' ? `charging · ${bow.timer.toFixed(1)} s`
          : bow.phase === 'cooldown' ? `cooling · ${bow.timer.toFixed(1)} s` : 'ready';
      setText(hud.playerBow, `Space · Bow beam ${bowStatus}`);
      const charge = shieldChargeLabel(ownShield);
      const shieldStatus = ownShield.disabled ? 'generator disabled' : ownShield.overloadRemaining > 0
        ? `overloaded · ${ownShield.overloadRemaining.toFixed(1)} s`
        : ownShield.active ? (ownShield.smokeDrain > 0 ? 'smoke draining' : 'up') : 'open for fire';
      setText(hud.playerShield, `Own shield ${charge} · ${shieldStatus}`);
      return;
    }
    noseMarker.classList.toggle('is-firing', Boolean(weapon?.beam || weapon?.recoil));
    if (weapon) {
      const { profile } = weapon;
      const hasHit = weapon.hitFlash > 0;
      const lowFuel = profile.fuelPerShot && flight.fuelRemaining < profile.fuelPerShot;
      const active = Boolean(weapon.beam || weapon.recoil);
      const ready = !lowFuel && weapon.cooldown <= 0;
      const status = lowFuel ? 'Low fuel' : active ? 'Firing' : hasHit ? 'Hit' : ready ? 'Ready' : 'Cycling';
      hud.weapon.dataset.state = lowFuel ? 'cooling' : active || hasHit ? 'hit' : ready ? 'ready' : 'cooling';
      const damage = Math.floor(scoutDamage);
      setText(hud.weapon, !lowFuel && hasHit && weapon.hitSummary ? weapon.hitSummary : obscured ? status : `${status} · ${name} ${damage}%`);
      return;
    }

    if (warhead.id === 'mine') {
      hud.weapon.dataset.state = 'ready';
      setText(hud.weapon, `Deploy ${MINES_PER_FIELD} mines`);
    } else if (warhead.id === 'smoke') {
      const shieldGap = shield?.active ? Math.abs(renderPosition.distanceTo(scoutPosition) - shield.radius) : Infinity;
      hud.weapon.dataset.state = 'ready';
      setText(hud.weapon, !obscured && shieldGap <= warhead.radius ? 'Shield in smoke range' : `Ready · ${warhead.radius} u radius`);
    } else if (warhead.doubleBoostDuration) {
      const inside = warhead.id !== 'latch' && !obscured && shield?.active &&
        renderPosition.distanceToSquared(scoutPosition) < shield.radius ** 2;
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
      const shieldGap = shield?.active ? renderPosition.distanceTo(scoutPosition) - shield.radius : Infinity;
      const inside = shieldGap < 0;
      const blocked = shield?.active && !inside;
      const shieldInBlastRange = warhead.shieldDamage && blocked && shieldGap <= warhead.radius;
      hud.weapon.dataset.state = (!blocked && inRange) || shieldInBlastRange ? 'ready' : 'cooling';
      if (emi) setText(hud.weapon, blocked ? 'Impact the shield' : inRange ? 'System in pulse range' : `Pulse range ${warhead.radius} u`);
      else setText(hud.weapon, blocked ? (shieldInBlastRange ? 'Shield in blast range' : 'Shield up')
        : inRange ? `Hull estimate ${blastHullDamage(warhead, distance, ship)}%` : `Blast range ${warhead.radius} u`);
    }
  }

  function updateFlightReadouts() {
    const recoil = Boolean(flight.weapon?.recoil);
    const rcsActive = flight.rcsBurning || recoil;
    const boost = flight.boostLevel === 2 ? (rcsActive ? '2× boost + RCS' : '2× boost') : (rcsActive ? 'Main + RCS' : 'Booster');
    const drive = flight.braking ? 'RCS braking'
      : flight.boosting ? boost : recoil ? 'Recoil RCS' : rcsActive ? 'RCS' : 'Coasting';
    setText(hud.speed, String(Math.round(flight.speed)));
    setText(hud.mass, flight.capital ? `${(flight.mass / 1000).toFixed(1)} t` : `${flight.mass.toFixed(1)} kg`);
    setText(hud.drive, drive);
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
      if (school.index === 4) setText(hud.weapon, `${Math.floor(scoutDamage / 50)} / 2 hits`);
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
    renderPosition.lerpVectors(flight.previousPosition, flight.position, alpha);
    renderOrientation.slerpQuaternions(flight.previousOrientation, flight.orientation, alpha);
    if (flight.school) {
      updateSchoolHud(alpha);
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
    const weaponRange = flight.weapon && shield?.active ? Math.max(0, range - shield.radius) : range;
    updateWeaponStatus(contact.obscured);

    relativeVelocity.subVectors(flight.velocity, scout.velocity);
    front.set(0, 0, -1).applyQuaternion(renderOrientation);
    const closing = closingSpeed(scoutOffset, relativeVelocity);
    const relativeSpeed = relativeVelocity.length();
    brakeDirection.copy(relativeVelocity).multiplyScalar(-1).normalize();
    let brakingDistance = null;
    if (!contact.obscured && closing > 0 && flight.fuelRemaining > 0) {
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

    brakeMarker.hidden = contact.obscured || relativeSpeed < 20 || flight.fuelRemaining <= 0;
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

    const shieldGap = shield?.active ? renderPosition.distanceTo(scoutPosition) - shield.radius : Infinity;
    let advice = '';
    if (flight.boundaryWarning) advice = 'You’re leaving the flight area · Turn and thrust toward the fleet';
    else if (bowDefense?.phase === 'locked') advice = 'Bow beam locked · Thrust sideways out of the firing line';
    else if (bowDefense?.phase === 'tracking') advice = 'Bow beam charging · Prepare to strafe or take cover';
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
    else if (ship.rapidPointDefense && pointDefense.phase === 'tracking') {
      advice = hasDoubleBoost ? 'Point defense lock · Change drift or hold Space for double boost' : 'Point defense lock · Change your drift';
    } else if (flakDefense?.phase === 'tracking') {
      advice = 'Flak lock · Thrust sideways to evade the burst';
    } else if (ship.heavyCannons && beamDefense?.phase === 'tracking') {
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
    else if (flight.gunner && sortieTime < 4) advice = flight.weapon.profile.speed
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

  function frame(timestamp) {
    const time = timestamp / 1000;
    const delta = lastFrame === undefined ? 0 : Math.min(time - lastFrame, 0.1);
    lastFrame = time;

    if (phase === 'flight') {
      if (flight.capital || mouseStatus !== 'pending') accumulator += delta;
      while (accumulator >= FIXED_STEP && !flight.result) {
        const controls = readInput();
        stepFlight(flight, controls);
        accumulator -= FIXED_STEP;
        if (flight.school && !flight.result && advanceSchoolDrill(flight, controls, FIXED_STEP)) {
          flight.school = createSchoolDrill(flight.school.index + 1, flight.time, flight.position);
          updateSchoolObjective();
        }
      }
      if (flight.result) {
        finish(time);
        scene.renderDebrief(flight, 0, preferences.reducedMotion);
      } else {
        const alpha = accumulator / FIXED_STEP;
        scene.renderFlight(flight, flightView(), delta, alpha, preferences.reducedMotion, zoomed);
        updateHud(alpha);
        updateRadar(time);
      }
    } else if (phase === 'garage') {
      torpedoPreview.viewport = torpedoPreview.element.getBoundingClientRect();
      shipPreview.viewport = shipPreview.element.getBoundingClientRect();
      scene.renderGarage(previewConfiguration, torpedoPreview, shipPreview, ambushRun?.flight);
    } else if (phase === 'debrief') {
      if (debriefStart === undefined) debriefStart = time;
      scene.renderDebrief(flight, time - debriefStart, preferences.reducedMotion);
    } else if (redrawPause) {
      scene.renderFlight(flight, flightView(), 0, 1, preferences.reducedMotion, zoomed);
      redrawPause = false;
    }

    requestAnimationFrame(frame);
  }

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
    ['pause-skip-school', leaveSchool], ['debrief-skip-school', leaveSchool]]) {
    byId(id).addEventListener('click', action);
  }

  byId('camera-toggle').addEventListener('click', (event) => {
    switchCamera();
    if (event.detail > 0) canvas.focus({ preventScroll: true });
  });
  hud.bridgeDeck.addEventListener('click', (event) => {
    switchBridge();
    if (event.detail > 0) canvas.focus({ preventScroll: true });
  });

  byId('warship-button').addEventListener('click', (event) => {
    cycleWarship();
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
    } else if (flight.capital && (event.code === 'KeyF' || event.code === 'Space')) {
      if (event.code === 'Space' && event.target instanceof HTMLButtonElement) return;
      event.preventDefault();
      if (event.repeat) return;
      if (event.code === 'KeyF') secondaryPressed = true;
      else bowPressed = true;
    } else if (flightKeys.has(event.code)) {
      if (event.code === 'Space' && event.target instanceof HTMLButtonElement) return;
      event.preventDefault();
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
      if (phase === 'flight') mouseStatus = 'locked';
      else releaseMouse();
    } else if (phase === 'flight' && mouseStatus === 'locked') {
      pause();
    }
  });

  document.addEventListener('mousemove', (event) => {
    const dragAim = phase === 'flight' && flight.capital && mouseStatus === 'unavailable' && (event.buttons & 1) && event.target === canvas;
    if (mouseStatus !== 'locked' && !dragAim) return;
    const scale = 0.009 * preferences.sensitivity;
    const vertical = preferences.invertY ? 1 : -1;
    if (flight.capital) {
      const { sight } = flight.capital;
      const gain = scale * (zoomed ? .225 : .45);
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
