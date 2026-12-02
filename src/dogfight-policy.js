import { Vector3 } from 'three';
import { kestrelInterceptorActions } from './carrier-interceptor-actor.js';
import { traceDebris } from './debris.js';
import { createEvasionTracker, incomingThreat } from './interceptor-evasion.js';
import { POLICY_INTERVAL, POLICY_MOVES, POLICY_ROLL, appendWingmateObservation, decodeInterceptorControls,
  interceptorControlBlock, interceptorObservation } from './interceptor-policy-inputs.js';
import { INTERCEPTOR_STATS } from './interceptor-spec.js';

const TRAINING_MATCH_SECONDS = 90;
const EPSILON = 1e-8;
const idleInput = Object.freeze({});
const pursuitOffset = new Vector3();
const pursuitVelocity = new Vector3();

export function assignWingTargets(pilots, targets, first, teamSize, opponents) {
  const loads = new Map(opponents.map((opponent) => [opponent, 0]));
  for (let index = first; index < first + teamSize; index++) {
    const target = targets[index];
    if (pilots[index].integrity > 0 && loads.has(target)) loads.set(target, loads.get(target) + 1);
    else targets[index] = null;
  }
  for (let index = first; index < first + teamSize; index++) {
    if (pilots[index].integrity <= 0 || targets[index]) continue;
    let best = null;
    let fewest = Infinity;
    let nearest = Infinity;
    for (const [opponent, assigned] of loads) {
      const distance = pilots[index].position.distanceToSquared(opponent.position);
      if (assigned > fewest || (assigned === fewest && distance >= nearest)) continue;
      best = opponent;
      fewest = assigned;
      nearest = distance;
    }
    if (best) {
      targets[index] = best;
      loads.set(best, fewest + 1);
    }
  }
  return [...loads.values()].some((assigned) => assigned >= 3);
}

export function createLiveDogfightPolicy(state) {
  const { controlledPilots, green, red } = state.dogfight;
  return {
    targets: [...red, ...green], nextDecisionAt: 0, tick: 0,
    tracks: controlledPilots.map((pilot) => pilot === state ? null : { tracker: createEvasionTracker(), decisions: 0 }),
    inputs: controlledPilots.map(() => idleInput),
  };
}

export function liveDogfightWingmate(pilots, index, teamSize) {
  const pilot = pilots[index];
  const first = index - pilot.slot;
  const pairedSlot = pilot.slot ^ 1;
  const paired = pairedSlot < teamSize ? pilots[first + pairedSlot] : null;
  if (teamSize !== 3 || paired?.integrity > EPSILON) return paired;

  let nearest = null;
  let distance = Infinity;
  for (let slot = first; slot < first + teamSize; slot++) {
    const ally = pilots[slot];
    if (ally === pilot || ally.integrity <= EPSILON) continue;
    const range = pilot.position.distanceToSquared(ally.position);
    if (range >= distance) continue;
    distance = range;
    nearest = ally;
  }
  return nearest;
}

function recoverFiringRange(state, pilot, target, track, visible, input) {
  if (!visible || pilot.position.distanceToSquared(target.position) <= (INTERCEPTOR_STATS.beamRange + 120) ** 2) {
    track.distantSince = undefined;
    return;
  }
  if (track.distantTarget !== target) {
    track.distantTarget = target;
    track.distantSince = undefined;
  }
  pursuitOffset.subVectors(target.position, pilot.position).normalize();
  const closing = pursuitVelocity.subVectors(pilot.velocity, target.velocity).dot(pursuitOffset);
  if (closing >= 75) {
    track.distantSince = undefined;
    return;
  }
  track.distantSince ??= state.time;
  const roomAhead = pilot.position.length() < state.mission.boundaryRadius - 1100 || pilot.position.dot(pursuitOffset) < 0;
  if (state.time - track.distantSince < 1.5 || !roomAhead || input.reverse ||
    pilot.direction.dot(pursuitOffset) < .9 || pilot.velocity.lengthSq() >= 340 ** 2) return;
  // Close on the visible target while preserving the actor's roll and lateral thrust.
  input.boost = true;
  input.brake = false;
}

export function liveDogfightInputs(state, humanInput) {
  const { controlledPilots: pilots, livePolicy, green, red, teamSize, pilotIntegrity } = state.dogfight;
  const { targets, tracks, inputs } = livePolicy;
  const deciding = state.time + EPSILON >= livePolicy.nextDecisionAt;
  if (deciding) {
    assignWingTargets(pilots, targets, 0, teamSize, red);
    assignWingTargets(pilots, targets, teamSize, teamSize, green);
    livePolicy.nextDecisionAt += POLICY_INTERVAL;
  }
  livePolicy.tick++;
  for (const [index, pilot] of pilots.entries()) {
    const track = tracks[index];
    if (track) track.hitsBeforeStep = pilot.weapon.hits;
    if (!track || pilot.integrity <= EPSILON) {
      inputs[index] = track ? idleInput : humanInput;
      continue;
    }
    const target = targets[index];
    const visible = Boolean(target?.integrity > EPSILON && !traceDebris(state.debris, pilot.position, target.position));
    if (deciding || !track.actions) {
      const observation = interceptorObservation(pilot, target, track.tracker, visible, state.debris,
        state.mission.boundaryRadius, pilotIntegrity);
      observation.push(Math.max(0, 1 - state.time / TRAINING_MATCH_SECONDS));
      const wingmate = liveDogfightWingmate(pilots, index, teamSize);
      appendWingmateObservation(observation, pilot, wingmate, pilotIntegrity);
      track.actions = kestrelInterceptorActions(observation);
      track.decisions++;
    }
    const [movement, roll, fire] = track.actions;
    const block = interceptorControlBlock(pilot, POLICY_MOVES[movement], visible, target, POLICY_ROLL[roll], Boolean(fire));
    track.tracker.before(livePolicy.tick, incomingThreat(pilot, target, visible), block);
    const input = decodeInterceptorControls(block);
    if (teamSize === 3) recoverFiringRange(state, pilot, target, track, visible, input);
    inputs[index] = input;
  }
  return inputs;
}

export function observeLiveDogfightStep({ controlledPilots, livePolicy }) {
  const { targets, tracks, tick } = livePolicy;
  for (const [index, track] of tracks.entries()) {
    if (!track || !targets[index]) continue;
    const pilot = controlledPilots[index];
    track.tracker.after(tick, pilot, targets[index], pilot.weapon.hits > track.hitsBeforeStep);
  }
}
