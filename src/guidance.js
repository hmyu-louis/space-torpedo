export function closingSpeed(offset, relativeVelocity) {
  const range = offset.length();
  return range > 0 ? offset.dot(relativeVelocity) / range : 0;
}

export function interceptTime(offset, targetVelocity, pursuerSpeed) {
  const c = offset.lengthSq();
  if (c <= 1e-8) return 0;
  if (pursuerSpeed <= 0) return null;

  // Find when the target's predicted position is one constant-speed flight away.
  const targetSpeedSquared = targetVelocity.lengthSq();
  const pursuerSpeedSquared = pursuerSpeed ** 2;
  const a = targetSpeedSquared - pursuerSpeedSquared;
  const b = offset.dot(targetVelocity);
  const linearThreshold = 1e-10 * Math.max(1, targetSpeedSquared, pursuerSpeedSquared);
  if (Math.abs(a) <= linearThreshold) return b < 0 ? -c / (2 * b) : null;

  const discriminant = b ** 2 - a * c;
  if (discriminant < 0) return null;
  const q = -b - (b < 0 ? -1 : 1) * Math.sqrt(discriminant);
  const first = q / a;
  const second = c / q;
  const earliest = Math.min(first >= 0 ? first : Infinity, second >= 0 ? second : Infinity);
  return Number.isFinite(earliest) ? earliest : null;
}
