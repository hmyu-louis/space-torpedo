const AXES = ['x', 'y', 'z'];
const EPSILON = 1e-8;

export function nearestBoxFace(point, box) {
  let axis = 'x';
  let side = 1;
  let distance = Infinity;
  for (const key of AXES) {
    const low = point[key] - box.min[key];
    const high = box.max[key] - point[key];
    const gap = Math.min(low, high);
    if (gap >= distance) continue;
    axis = key;
    side = low < high ? -1 : 1;
    distance = gap;
  }
  return { axis, side };
}

export function segmentBoxFraction(from, to, box, padding) {
  let enter = 0;
  let exit = 1;

  for (const axis of AXES) {
    const start = from[axis];
    const change = to[axis] - start;
    const min = box.min[axis] - padding;
    const max = box.max[axis] + padding;

    if (Math.abs(change) < EPSILON) {
      if (start < min || start > max) return null;
      continue;
    }

    const first = (min - start) / change;
    const last = (max - start) / change;
    enter = Math.max(enter, Math.min(first, last));
    exit = Math.min(exit, Math.max(first, last));
    if (enter > exit) return null;
  }

  return enter;
}
