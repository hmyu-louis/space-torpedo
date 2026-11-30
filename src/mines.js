import { Vector3 } from 'three';

export const MINES_PER_FIELD = 8;
const FIELD_LIMIT = 5;
export const MINE_LIMIT = MINES_PER_FIELD * FIELD_LIMIT;
export const MINE_ARM_TIME = 3;
export const MINE_LIFETIME = 90;
export const MINE_TRIGGER_RANGE = 140;
export const MINE_DEFENSE_RANGE = 750;
export const MINE_SCAN_INTERVAL = .12;
export const MINE_BLAST = { radius: 280, hull: 48, shieldDamage: 40, module: 2.4, interceptorDamage: 2.4 };
const SPACING = 420;

export function deployMinefield(mines, position, orientation, velocity, time) {
  if (new Set(mines.map((mine) => mine.field)).size >= FIELD_LIMIT) {
    const oldest = mines[0].field;
    let count = 1;
    while (mines[count]?.field === oldest) count++;
    mines.splice(0, count);
  }
  const field = { armedAt: time + MINE_ARM_TIME, detonatesAt: time + MINE_LIFETIME };
  const drift = velocity.clone().multiplyScalar(.08).clampLength(0, 20);
  for (let row = 0; row < 2; row++) {
    for (let column = 0; column < MINES_PER_FIELD / 2; column++) {
      const x = (column - 1.5 + (row - .5) * .5) * SPACING;
      const point = new Vector3(x, 0, 110 + row * SPACING).applyQuaternion(orientation).add(position);
      mines.push({ field, position: point, previousPosition: point.clone(), velocity: drift, defenseBolt: null });
    }
  }
}
