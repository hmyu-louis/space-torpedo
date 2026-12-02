import { Vector3 } from 'three';

const offset = new Vector3();
const ray = new Vector3();
const LOOKBACK_TICKS = 60;
const MIN_THRUST_TICKS = 12;
const NEAR_MISS_RADIUS = 95;

export function incomingThreat(flight, red, canSee) {
  if (!canSee || !red || (red.beam && !red.beam.warning) || red.beamCooldown > .35) return false;
  offset.subVectors(flight.position, red.position);
  const distance = offset.length();
  return distance > 25 && distance <= 2200 && red.direction.dot(offset) >= .975 * distance;
}

function beamGap(beam, target) {
  ray.subVectors(beam.to, beam.from);
  offset.subVectors(target, beam.from);
  const lengthSq = ray.lengthSq();
  const projection = offset.dot(ray);
  if (projection <= 0 || projection >= lengthSq) return Infinity;
  return Math.sqrt(Math.max(0, offset.lengthSq() - projection ** 2 / lengthSq));
}

export function createEvasionTracker() {
  const lateralTicks = [];
  let watchingBeam = null;
  let greenBeam = null;
  let greenAimTick = 0;
  let dodge = null;
  let counter = null;
  let count = 0;
  let redShots = 0;
  let redMisses = 0;
  let rewardedThrust = 0;

  return {
    before(tick, threatens, controls) {
      while (lateralTicks.length && lateralTicks[0] < tick - LOOKBACK_TICKS) lateralTicks.shift();
      if (!threatens || (!controls[3] && !controls[4])) return 0;
      lateralTicks.push(tick);
      if (dodge || rewardedThrust >= LOOKBACK_TICKS) return 0;
      rewardedThrust++;
      return .004;
    },

    after(tick, flight, red, greenHit) {
      const threatBeam = red.beam;
      const ownBeam = flight.weapon.beam;
      if (ownBeam && ownBeam !== greenBeam) greenAimTick = tick;
      greenBeam = ownBeam;
      if (threatBeam && threatBeam !== watchingBeam?.beam && threatBeam.warning) {
        watchingBeam = { beam: threatBeam, thrustTick: null, aimTick: tick, fireTick: null, gap: Infinity };
      }
      if (watchingBeam && threatBeam === watchingBeam.beam && !threatBeam.warning) {
        if (watchingBeam.fireTick === null) {
          watchingBeam.fireTick = tick;
          redShots++;
          if (lateralTicks.length >= MIN_THRUST_TICKS) watchingBeam.thrustTick = lateralTicks[0];
        }
        watchingBeam.gap = Math.min(watchingBeam.gap, beamGap(threatBeam, flight.position));
      }

      let reward = 0;
      if (watchingBeam && (threatBeam !== watchingBeam.beam || flight.result)) {
        const { beam, thrustTick, aimTick, fireTick, gap } = watchingBeam;
        if (fireTick && !beam.damageDealt) redMisses++;
        if (thrustTick && fireTick - thrustTick >= MIN_THRUST_TICKS && !beam.damageDealt && gap <= NEAR_MISS_RADIUS) {
          count++;
          if (!dodge) {
            dodge = { thrustTick, aimTick, fireTick, beamGap: Math.round(gap * 10) / 10 };
            reward += 1.4;
          }
        }
        watchingBeam = null;
      }
      if (greenHit && dodge && !counter && greenAimTick > dodge.fireTick) {
        counter = { ...dodge, counterAimTick: greenAimTick, counterHitTick: tick };
        reward += 2.5;
      }
      return reward;
    },

    get dodges() { return count; },
    get redShots() { return redShots; },
    get redMisses() { return redMisses; },
    get counter() { return counter; },
    get progress() { return Math.min(lateralTicks.length / MIN_THRUST_TICKS, 1); },
  };
}
