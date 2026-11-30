const approaches = {
  astern: { id: 'astern', label: 'Astern' },
  port: { id: 'port', label: 'Port flank' },
  starboard: { id: 'starboard', label: 'Starboard flank' },
  above: { id: 'above', label: 'Above' },
  below: { id: 'below', label: 'Below' },
  ahead: { id: 'ahead', label: 'Ahead' },
};

export function ambushApproach({ x, y, z }) {
  if (Math.abs(z) >= Math.max(Math.abs(x), Math.abs(y))) return z < 0 ? approaches.ahead : approaches.astern;
  if (Math.abs(y) >= Math.abs(x)) return y < 0 ? approaches.below : approaches.above;
  return x < 0 ? approaches.port : approaches.starboard;
}
