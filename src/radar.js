import { Quaternion, Vector3 } from 'three';

const RANGES = [400, 800, 1600, 3200, 6400, 12800, 16000];
const SCOUT = '#8ee7f8';
const INTERCEPTOR = '#ff9085';
const GUARD = '#629eff';
const ALLY = '#75ffa9';
const MINE = '#d9ef83';

export function createRadar(canvas) {
  const context = canvas?.getContext('2d');
  if (!context) return { draw() {}, resize() {} };

  const bodyRotation = new Quaternion();
  const scout = new Vector3();
  const interceptor = new Vector3();
  const minePoint = new Vector3();
  const travel = new Vector3();
  let width = 0;
  let height = 0;
  let centerX = 0;
  let centerY = 0;
  let horizontal = 0;
  let depth = 0;
  let altitude = 0;
  let rangeIndex = 2;

  function resize() {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (!width || !height) return;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
    const pixelWidth = Math.round(width * pixelRatio);
    const pixelHeight = Math.round(height * pixelRatio);
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    context.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
    centerX = width / 2;
    centerY = (height - 10) * .49;
    horizontal = width * (width < 140 ? .37 : .40);
    depth = height * .24;
    altitude = height * .27;
  }

  function label(text, x, y, color) {
    context.fillStyle = color;
    context.fillText(text, x, y);
  }

  function drawGrid(range) {
    context.clearRect(0, 0, width, height);
    context.lineWidth = 1;
    context.setLineDash([]);
    context.strokeStyle = '#839bae49';
    for (const scale of [1, 2 / 3, 1 / 3]) {
      context.beginPath();
      context.ellipse(centerX, centerY, horizontal * scale, depth * scale, 0, 0, 2 * Math.PI);
      context.stroke();
    }

    context.strokeStyle = '#839bae66';
    context.beginPath();
    context.moveTo(centerX, centerY - depth);
    context.lineTo(centerX, centerY + depth);
    context.moveTo(centerX - horizontal, centerY);
    context.lineTo(centerX + horizontal, centerY);
    context.stroke();

    context.font = '600 9px ui-monospace, SFMono-Regular, Consolas, monospace';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    label('FWD', centerX, 9, '#c3dbe6');
    label('AFT', centerX, height - 22, '#9fb7c8');
    const rangeText = range < 1000 ? `${range} u` : `${range / 1000}k u`;
    label(rangeText, centerX, height - 7, '#899fb1');
  }

  function drawOwnship() {
    context.beginPath();
    context.moveTo(centerX, centerY - 5.4);
    context.lineTo(centerX + 4.5, centerY + 4.2);
    context.lineTo(centerX, centerY + 2.6);
    context.lineTo(centerX - 4.5, centerY + 4.2);
    context.closePath();
    context.lineWidth = 2.3;
    context.strokeStyle = '#101923';
    context.stroke();
    context.fillStyle = '#e7f7fc';
    context.fill();
  }

  function drawDepthMotion(x, y, color, towardViewer) {
    const cx = Math.min(width - 5, x + 9);
    const cy = Math.max(5, y - 8);
    context.lineWidth = 1;
    context.strokeStyle = color;
    context.fillStyle = '#101d2b';
    context.beginPath();
    context.arc(cx, cy, 3.5, 0, 2 * Math.PI);
    context.fill();
    context.stroke();
    context.beginPath();
    if (towardViewer) {
      context.arc(cx, cy, 1.15, 0, 2 * Math.PI);
      context.fillStyle = color;
      context.fill();
    } else {
      context.moveTo(cx - 1.3, cy - 1.3);
      context.lineTo(cx + 1.3, cy + 1.3);
      context.moveTo(cx + 1.3, cy - 1.3);
      context.lineTo(cx - 1.3, cy + 1.3);
      context.stroke();
    }
  }

  function drawTravel(x, y, velocity, color) {
    if (!velocity) return;
    travel.copy(velocity).applyQuaternion(bodyRotation);
    const speed = travel.length();
    if (speed < .001) return;
    const horizontalSpeed = travel.x * horizontal;
    const verticalSpeed = travel.z * depth - travel.y * altitude;
    const magnitude = Math.hypot(horizontalSpeed, verticalSpeed);
    if (magnitude < speed * depth * .045) {
      const towardViewer = travel.y * depth + travel.z * altitude > 0;
      drawDepthMotion(x, y, color, towardViewer);
      return;
    }

    const dx = horizontalSpeed / magnitude;
    const dy = verticalSpeed / magnitude;
    const horizontalRoom = dx > 0 ? (width - 2 - x) / dx : (2 - x) / dx;
    const verticalRoom = dy > 0 ? (height - 2 - y) / dy : (2 - y) / dy;
    const length = Math.min(width < 140 ? 13 : 17,
      dx ? horizontalRoom : Infinity, dy ? verticalRoom : Infinity);
    if (length < 8) return;
    const tipX = x + dx * length;
    const tipY = y + dy * length;
    context.lineWidth = 1.35;
    context.strokeStyle = color;
    context.beginPath();
    context.moveTo(x + dx * 5.5, y + dy * 5.5);
    context.lineTo(tipX, tipY);
    context.moveTo(tipX - dx * 4 - dy * 2.8, tipY - dy * 4 + dx * 2.8);
    context.lineTo(tipX, tipY);
    context.lineTo(tipX - dx * 4 + dy * 2.8, tipY - dy * 4 - dx * 2.8);
    context.stroke();
  }

  function drawContact(relative, velocity, color, isInterceptor, range, obscured) {
    // Nose is local -Z. Tilt the XZ plane toward the viewer, then lift the contact above or below it.
    const divisor = Math.max(range, relative.length());
    const x = centerX + relative.x * horizontal / divisor;
    const groundY = centerY + relative.z * depth / divisor;
    const y = groundY - relative.y * altitude / divisor;
    const alpha = obscured ? .45 : 1;
    if (Math.abs(y - groundY) > 1) {
      context.globalAlpha = .63 * alpha;
      context.lineWidth = 1;
      context.strokeStyle = color;
      if (relative.y < 0) context.setLineDash([2, 2]);
      context.beginPath();
      context.moveTo(x, groundY);
      context.lineTo(x, y);
      context.stroke();
      context.setLineDash([]);
      context.beginPath();
      context.arc(x, groundY, 2, 0, 2 * Math.PI);
      context.stroke();
    }

    context.globalAlpha = alpha;
    if (!obscured) drawTravel(x, y, velocity, color);
    const radius = 4.6;
    context.beginPath();
    if (isInterceptor) {
      context.arc(x, y, radius, 0, 2 * Math.PI);
    } else {
      context.moveTo(x, y - radius);
      context.lineTo(x + radius, y);
      context.lineTo(x, y + radius);
      context.lineTo(x - radius, y);
      context.closePath();
    }
    context.lineWidth = 1.35;
    context.strokeStyle = color;
    context.fillStyle = '#101d2b';
    context.fill();
    context.stroke();
    context.beginPath();
    context.arc(x, y, 1.55, 0, 2 * Math.PI);
    context.fillStyle = color;
    context.fill();
    context.globalAlpha = 1;
  }

  function draw(contacts) {
    if (!width || !height) resize();
    if (!width || !height) return;

    const warships = contacts?.warships ?? [];
    const interceptors = contacts?.interceptors ?? [];
    const mines = contacts?.mines ?? [];
    let furthest = 0;
    if (warships.length || interceptors.length || mines.length) {
      bodyRotation.copy(contacts.orientation).invert();
      for (const contact of warships) furthest = Math.max(furthest, contact.position.distanceTo(contacts.position));
      for (const contact of interceptors) {
        const distance = contact.position.distanceTo(contacts.position);
        // Distant screen fighters stay visible at the edge without crowding the inner guard line.
        if (contact.guard || distance <= 3200) furthest = Math.max(furthest, distance);
      }
    }

    // Keep the current scale through small variations near each range threshold.
    while (rangeIndex < RANGES.length - 1 && furthest > RANGES[rangeIndex]) rangeIndex++;
    while (rangeIndex > 0 && furthest < RANGES[rangeIndex - 1] * .85) rangeIndex--;
    const range = RANGES[rangeIndex];
    drawGrid(range);
    context.fillStyle = MINE;
    for (const mine of mines) {
      minePoint.copy(mine.position).sub(contacts.position).applyQuaternion(bodyRotation);
      const scale = Math.max(range, minePoint.length());
      const x = centerX + minePoint.x * horizontal / scale;
      const y = centerY + (minePoint.z * depth - minePoint.y * altitude) / scale;
      context.globalAlpha = mine.field.armedAt <= contacts.time ? .9 : .42;
      context.fillRect(x - 1.5, y - 1.5, 3, 3);
    }
    context.globalAlpha = 1;
    drawOwnship();
    for (const contact of warships) {
      scout.copy(contact.position).sub(contacts.position).applyQuaternion(bodyRotation);
      drawContact(scout, contact.velocity, SCOUT, false, range, contact.obscured);
    }
    for (const contact of interceptors) {
      interceptor.copy(contact.position).sub(contacts.position).applyQuaternion(bodyRotation);
      drawContact(interceptor, contact.velocity, contact.ally ? ALLY : contact.guard ? GUARD : INTERCEPTOR, true, range, contact.obscured);
    }
  }

  resize();
  return { draw, resize };
}
