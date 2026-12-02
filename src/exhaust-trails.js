import * as THREE from 'three';

export const EXHAUST_TRAIL = {
  torpedoDrive: { lifetime: 1, speed: 32, brightness: .82 },
  torpedoRcs: { lifetime: .30, speed: 62, brightness: .67 },
  interceptorDrive: { lifetime: .80, speed: 65, brightness: .78 },
  interceptorRcs: { lifetime: .29, speed: 89, brightness: .72 },
  shipDrive: { lifetime: .88, speed: 285, brightness: .76 },
  shipRcs: { lifetime: .33, speed: 235, brightness: .65 },
};

const SAMPLE_INTERVAL = 1 / 30;
const SAMPLE_SIZE = 8;
const HISTORY_SIZE = 32;
const MAX_VERTICES = 12288;

export function makeExhaustTrails() {
  const geometry = new THREE.BufferGeometry();
  const position = new THREE.BufferAttribute(new Float32Array(MAX_VERTICES * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const color = new THREE.BufferAttribute(new Float32Array(MAX_VERTICES * 3), 3).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', position);
  geometry.setAttribute('color', color);
  geometry.setDrawRange(0, 0);
  const mesh = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
    vertexColors: true, transparent: true, opacity: .85, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending,
  }));
  mesh.frustumCulled = false;
  mesh.visible = false;

  const owners = new Map();
  const instanceMatrix = new THREE.Matrix4();
  const nozzleMatrix = new THREE.Matrix4();
  let frame = 0;
  let time = 0;
  let vertexCount = 0;

  function writeVertex(sample, offset, age, lifetime, speed, tint, brightness) {
    const drift = speed * age;
    position.setXYZ(vertexCount, sample[offset] + sample[offset + 3] * drift,
      sample[offset + 1] + sample[offset + 4] * drift, sample[offset + 2] + sample[offset + 5] * drift);
    const fade = brightness * Math.max(0, 1 - age / lifetime) ** 1.8;
    color.setXYZ(vertexCount++, tint.r * fade, tint.g * fade, tint.b * fade);
  }

  return {
    mesh,
    reset() {
      owners.clear();
      geometry.setDrawRange(0, 0);
      mesh.visible = false;
    },
    begin(now) {
      time = now;
      frame++;
    },
    sample(owner, plume, style, slots) {
      const count = plume.isInstancedMesh ? plume.count : 1;
      if (!owner || !plume.visible || count === 0) return;
      let emitters = owners.get(owner);
      if (!emitters) owners.set(owner, emitters = new Map());
      let nozzles = emitters.get(plume);
      if (!nozzles) emitters.set(plume, nozzles = new Map());
      plume.updateWorldMatrix(true, false);
      for (let index = 0; index < count; index++) {
        const slot = slots ? slots[index] : index;
        let trail = nozzles.get(slot);
        if (!trail) {
          trail = {
            style, tint: new THREE.Color(), history: new Float32Array(HISTORY_SIZE * SAMPLE_SIZE),
            head: new Float32Array(SAMPLE_SIZE), next: 0, count: 0, lastSample: -Infinity, lastFrame: -Infinity, run: 0,
          };
          nozzles.set(slot, trail);
        }
        let matrix = plume.matrixWorld;
        if (plume.isInstancedMesh) {
          plume.getMatrixAt(index, instanceMatrix);
          matrix = nozzleMatrix.multiplyMatrices(matrix, instanceMatrix);
        }
        const m = matrix.elements;
        // Every plume starts at its nozzle and points along local +Z.
        const length = Math.hypot(m[8], m[9], m[10]);
        if (!length) continue;
        const fresh = trail.lastFrame < frame - 1;
        if (fresh) trail.run++;
        const head = trail.head;
        head[0] = m[12];
        head[1] = m[13];
        head[2] = m[14];
        head[3] = m[8] / length;
        head[4] = m[9] / length;
        head[5] = m[10] / length;
        trail.tint.copy(plume.material.color);
        trail.lastFrame = frame;
        if (fresh || time - trail.lastSample >= SAMPLE_INTERVAL - 1e-6) {
          head[6] = time;
          head[7] = trail.run;
          trail.history.set(head, trail.next * SAMPLE_SIZE);
          trail.next = (trail.next + 1) % HISTORY_SIZE;
          trail.count = Math.min(HISTORY_SIZE, trail.count + 1);
          trail.lastSample = time;
        }
      }
    },
    end(reducedMotion, hiddenOwner) {
      vertexCount = 0;
      for (const [owner, emitters] of owners) {
        for (const [plume, nozzles] of emitters) {
          for (const [slot, trail] of nozzles) {
            const { history, head, style, tint } = trail;
            const lifetime = style.lifetime * (reducedMotion ? .68 : 1);
            if (trail.lastFrame !== frame && time - trail.lastSample > lifetime) {
              nozzles.delete(slot);
              continue;
            }
            if (owner === hiddenOwner || vertexCount >= MAX_VERTICES) continue;
            const brightness = style.brightness * (reducedMotion ? .55 : 1);
            const live = trail.lastFrame === frame;
            let newer = live ? head : null;
            let newerOffset = 0;
            let newerAge = 0;
            let newerRun = live ? trail.run : 0;
            const latestOffset = ((trail.next - 1 + HISTORY_SIZE) % HISTORY_SIZE) * SAMPLE_SIZE;
            const firstVertex = vertexCount;
            for (let index = 0; index < trail.count && vertexCount < MAX_VERTICES; index++) {
              const offset = ((trail.next - index - 1 + HISTORY_SIZE) % HISTORY_SIZE) * SAMPLE_SIZE;
              const age = Math.max(0, time - history[offset + 6]);
              if (age >= lifetime) break;
              const run = history[offset + 7];
              if (newer && run === newerRun && age > newerAge) {
                writeVertex(newer, newerOffset, newerAge, lifetime, style.speed, tint, brightness);
                writeVertex(history, offset, age, lifetime, style.speed, tint, brightness);
              }
              newer = history;
              newerOffset = offset;
              newerAge = age;
              newerRun = run;
            }
            // A brief RCS tap still gets a short wake before a second sample arrives.
            if (newer && vertexCount === firstVertex) {
              const sample = live ? head : history;
              const offset = live ? 0 : latestOffset;
              const age = live ? 0 : Math.max(0, time - history[offset + 6]);
              writeVertex(sample, offset, age, lifetime, style.speed, tint, brightness);
              writeVertex(sample, offset, age + SAMPLE_INTERVAL, lifetime, style.speed, tint, brightness * .28);
            }
          }
          if (nozzles.size === 0) emitters.delete(plume);
        }
        if (emitters.size === 0) owners.delete(owner);
      }
      geometry.setDrawRange(0, vertexCount);
      mesh.visible = vertexCount > 0;
      if (!mesh.visible) return;
      for (const attribute of [position, color]) {
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, vertexCount * 3);
        attribute.needsUpdate = true;
      }
    },
  };
}
