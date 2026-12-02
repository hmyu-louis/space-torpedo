import { DOGFIGHT, FIXED_STEP, createFlight, enableDogfightSelfPlay, stepDogfightPolicyTeam, stepDogfightSelfPlay, stepFlight } from './flight.js';
import { POLICY_AXIS_SCALE as DOGFIGHT_AXIS_SCALE, decodeInterceptorControls as decodeDogfightControls } from './interceptor-policy-inputs.js';
import { LASER_PRE_AIM } from './laser.js';

export const DOGFIGHT_REPLAY_FORMAT = 'space-torpedo.dogfight';
export const DOGFIGHT_REPLAY_VERSION = 1;
export const DOGFIGHT_CONTROL_REPLAY_VERSION = 2;
export const DOGFIGHT_SELF_PLAY_REPLAY_VERSION = 3;
export const DOGFIGHT_ONE_HIT_REPLAY_VERSION = 4;
export const DOGFIGHT_3D_REPLAY_VERSION = 5;
export const DOGFIGHT_TWO_HIT_3D_REPLAY_VERSION = 6;
export const DOGFIGHT_TEAM_REPLAY_VERSION = 7;
export const DOGFIGHT_4V4_REPLAY_VERSION = 8;
export const MAX_DOGFIGHT_SEED = 0xffffffff;
export const MAX_DOGFIGHT_REPLAY_TICKS = Math.round(180 / FIXED_STEP);
export const MAX_DOGFIGHT_REPLAY_BYTES = 2 * 1024 * 1024;
export { DOGFIGHT_AXIS_SCALE, decodeDogfightControls };
export const DOGFIGHT_EVASION_DRILL = 'evasion';
const DRILL_BEAM_AIM_TIME = .85;
const MAX_DOGFIGHT_4V4_REPLAY_TICKS = Math.round(90 / FIXED_STEP);

export function isDogfightSeed(seed) {
  return Number.isInteger(seed) && seed >= 0 && seed <= MAX_DOGFIGHT_SEED;
}

function seededRandom(seed) {
  // Mulberry32 keeps every draw local to this match, including interleaved matches.
  return () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let value = Math.imul(seed ^ (seed >>> 15), seed | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 0x100000000;
  };
}

export function createSeededDogfight(seed, { pilotGreen = false, selfPlay = false, teamSize = 1, oneHit = false,
    hitsToKill = oneHit ? 1 : undefined, variedStarts = false, startVariation = Number(variedStarts),
    drill, aimLock = DRILL_BEAM_AIM_TIME } = {}) {
  if (!isDogfightSeed(seed)) throw new RangeError('Use a seed from 0 to 4294967295.');
  if (!Number.isFinite(startVariation) || startVariation < 0 || startVariation > 1) {
    throw new RangeError('Dogfight start variation must be between zero and one.');
  }
  const flight = createFlight('interceptor', DOGFIGHT.id, null, 0, {
    teamSize, spectator: !(pilotGreen || selfPlay), startVariation, pairStarts: selfPlay && teamSize === 4, random: seededRandom(seed),
    trainedAI: false,
  });
  if (selfPlay) enableDogfightSelfPlay(flight, hitsToKill);
  if (drill === DOGFIGHT_EVASION_DRILL) flight.dogfight.red[0].beamAimTime = aimLock;
  return flight;
}

export function dogfightOutcome(flight) {
  return flight.result ? flight.result.winner ?? 'draw' : 'unfinished';
}

function validControlTrack(controls, ticks, withRoll = false) {
  if (!Array.isArray(controls) || controls.length < 1 || controls.length > ticks) return false;
  let total = 0;
  for (const block of controls) {
    if (!Array.isArray(block) || block.length !== (withRoll ? 7 : 6) || !block.every(Number.isInteger)) return false;
    const [duration, pitch, yaw, strafe, lift, flags, roll = 0] = block;
    if (duration < 1 || duration > ticks || flags < 0 || flags > 15 ||
      Math.max(Math.abs(pitch), Math.abs(yaw), Math.abs(strafe), Math.abs(lift), Math.abs(roll)) > DOGFIGHT_AXIS_SCALE) return false;
    total += duration;
  }
  return total === ticks;
}

function readEvasion(value, ticks) {
  const { thrustTick, aimTick, fireTick, counterAimTick, counterHitTick, beamGap } = value ?? {};
  if (![thrustTick, aimTick, fireTick, counterAimTick, counterHitTick].every(Number.isInteger) ||
    thrustTick < 1 || aimTick < 1 || thrustTick >= fireTick || aimTick >= fireTick || fireTick >= counterAimTick ||
    counterAimTick >= counterHitTick || counterHitTick > ticks || !Number.isFinite(beamGap) || beamGap < 0) {
    throw new Error('The replay evasion timing is invalid.');
  }
  return { thrustTick, aimTick, fireTick, counterAimTick, counterHitTick, beamGap };
}

export function readDogfightReplay(text) {
  let record;
  try {
    record = JSON.parse(text);
  } catch {
    throw new Error('The replay file must contain valid JSON.');
  }
  if (record?.format !== DOGFIGHT_REPLAY_FORMAT) throw new Error('Select a Space Torpedo Dogfight replay.');
  const fourPerSide = record.version === DOGFIGHT_4V4_REPLAY_VERSION;
  const teamSize = fourPerSide ? 4 : record.version === DOGFIGHT_TEAM_REPLAY_VERSION ? 2 : 1;
  const teamReplay = teamSize > 1;
  const twoHit = teamReplay || record.version === DOGFIGHT_TWO_HIT_3D_REPLAY_VERSION;
  const withRoll = twoHit || record.version === DOGFIGHT_3D_REPLAY_VERSION;
  const oneHit = record.version === DOGFIGHT_3D_REPLAY_VERSION || record.version === DOGFIGHT_ONE_HIT_REPLAY_VERSION;
  const selfPlay = twoHit || oneHit || record.version === DOGFIGHT_SELF_PLAY_REPLAY_VERSION;
  if (!selfPlay && ![DOGFIGHT_REPLAY_VERSION, DOGFIGHT_CONTROL_REPLAY_VERSION].includes(record.version)) {
    throw new Error('This Dogfight replay version is unsupported.');
  }
  const { seed, ticks, outcome, controls, drill, aimLock } = record;
  const maxTicks = fourPerSide ? MAX_DOGFIGHT_4V4_REPLAY_TICKS : MAX_DOGFIGHT_REPLAY_TICKS;
  if (!isDogfightSeed(seed) || !Number.isInteger(ticks) || ticks < 1 || ticks > maxTicks ||
    !['green', 'red', 'draw', 'unfinished'].includes(outcome)) throw new Error('The replay seed, duration, or outcome is invalid.');
  if (selfPlay) {
    const { teamControls } = record;
    const validTracks = teamReplay ? Array.isArray(teamControls) && teamControls.length === teamSize * 2 &&
      teamControls.every((track) => validControlTrack(track, ticks, true))
      : validControlTrack(controls, ticks, withRoll) && validControlTrack(record.redControls, ticks, withRoll);
    if (!validTracks) {
      throw new Error('The self-play control tracks are invalid.');
    }
    if (withRoll && record.variedStarts !== undefined && typeof record.variedStarts !== 'boolean') {
      throw new Error('The replay start layout is invalid.');
    }
    const startVariation = withRoll ? record.startVariation ?? Number(record.variedStarts ?? true) : 0;
    if (!Number.isFinite(startVariation) || startVariation < 0 || startVariation > 1) {
      throw new Error('The replay start layout is invalid.');
    }
    const { candidateSide } = record;
    if (candidateSide !== undefined && candidateSide !== 'green' && candidateSide !== 'red') {
      throw new Error('The replay candidate side is invalid.');
    }
    return { seed, ticks, outcome, controls, redControls: record.redControls, candidateSide, oneHit,
      hitsToKill: twoHit ? 2 : undefined, startVariation, ...(teamReplay ? { teamControls } : {}) };
  }
  if (record.version === DOGFIGHT_CONTROL_REPLAY_VERSION) {
    if (!validControlTrack(controls, ticks)) throw new Error('The replay control track is invalid.');
    if (drill !== undefined && drill !== DOGFIGHT_EVASION_DRILL) throw new Error('The replay drill is unsupported.');
    if (aimLock !== undefined && (drill !== DOGFIGHT_EVASION_DRILL || !Number.isFinite(aimLock) ||
      aimLock < LASER_PRE_AIM || aimLock > DRILL_BEAM_AIM_TIME)) throw new Error('The replay aim lock is invalid.');
    const playback = { seed, ticks, outcome, controls, drill, aimLock };
    if (Object.hasOwn(record, 'evasion')) playback.evasion = readEvasion(record.evasion, ticks);
    return playback;
  }
  return { seed, ticks, outcome };
}

export function startDogfightReplay(record) {
  const teamSize = record.teamControls ? record.teamControls.length / 2 : 1;
  const flight = createSeededDogfight(record.seed, { pilotGreen: Boolean(record.controls), teamSize,
    selfPlay: Boolean(record.redControls || record.teamControls),
    oneHit: record.oneHit, hitsToKill: record.hitsToKill, variedStarts: record.variedStarts, startVariation: record.startVariation,
    drill: record.drill, aimLock: record.aimLock });
  return { record, flight, tick: 0, status: null, greenTrack: makeControlTrack(record.controls),
    redTrack: makeControlTrack(record.redControls), teamTracks: record.teamControls?.map(makeControlTrack) };
}

function makeControlTrack(controls) {
  return controls ? { controls, block: 0, remaining: 0, input: null } : null;
}

function nextControls(track) {
  if (!track) return undefined;
  if (track.remaining === 0) {
    const block = track.controls[track.block++];
    track.remaining = block[0];
    track.input = decodeDogfightControls(block);
  }
  track.remaining--;
  return track.input;
}

export function advanceDogfightReplay(playback) {
  if (playback.status) return;
  const { flight, record } = playback;
  if (playback.teamTracks) stepDogfightPolicyTeam(flight, playback.teamTracks.map(nextControls));
  else {
    const green = nextControls(playback.greenTrack);
    if (playback.redTrack) stepDogfightSelfPlay(flight, green, nextControls(playback.redTrack));
    else stepFlight(flight, green);
  }
  playback.tick++;
  if (flight.result || playback.tick >= record.ticks) {
    playback.status = playback.tick === record.ticks && dogfightOutcome(flight) === record.outcome ? 'verified' : 'mismatch';
  }
}
