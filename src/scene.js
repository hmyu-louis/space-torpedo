import * as THREE from 'three';
import { battleshipSight } from './battleship.js';
import { MAX_DEBRIS, traceDebris } from './debris.js';
import { EXHAUST_TRAIL, makeExhaustTrails } from './exhaust-trails.js';
import { BREAKUP_DURATION, RCS_JETS, SCOUT, traceHull } from './flight.js';
import { MINE_LIMIT } from './mines.js';
import { shieldContains } from './shield-shape.js';
import { BATTLESHIP, CARRIER, CRUISER, batteryTargetId, isActiveWarship } from './ships.js';
import { smokeDensityAt, smokeFade } from './smoke.js';

const UP = new THREE.Vector3(0, 1, 0);
const FORWARD = new THREE.Vector3(0, 0, -1);
const FLIGHT_CAMERA_NEAR = .3;
const FLIGHT_CAMERA_FAR = 20000;
const WIDE_CHASE_DISTANCE = 165;
const WIDE_CHASE_HEIGHT = 70;
const WIDE_CHASE_MIN_DISTANCE = 55;
const WIDE_CHASE_FRAME_MARGIN = 200;
const PLATE_NORMAL = new THREE.Vector3(0, 0, 1);
const STANDARD_DRIVE = { nozzles: [[-88, 2], [88, 2]], z: 134.5, radius: 9.2 };
const CARRIER_DRIVE = {
  nozzles: [[-222, -28], [-222, 18], [222, -28], [222, 18]], z: 464.5, radius: 14, pulseScale: [2.42, 3.7, 3.24, 2.10],
};
const CRUISER_DRIVE = {
  nozzles: [[-117, -29], [-117, 17], [117, -29], [117, 17]], z: 464.5, radius: 15, pulseScale: [1.91, 4.05, 3.25, 2.32],
};
const BATTLESHIP_DRIVE = {
  nozzles: [[-175, -34], [-175, 34], [-116, 0], [116, 0], [175, -34], [175, 34]],
  z: 623, radius: 18, pulseScale: [2.8, 4.5, 4.25, 3.45],
};
const PALE = 0x8595a0;
const SLATE = 0x435764;
const STEEL = 0x5c6b76;
const GRAPHITE = 0x202c37;
const RUST = 0xb76a42;
const AMBER = 0xffad56;
const CYAN = 0x83e9f0;
const LATCH_GLOW = 0xffd477;
const CORAL = 0xff786b;
const PULSE = 0x84ff61;
const BOX = new THREE.BoxGeometry();

const INTERCEPTOR_LOOKS = {
  launch: { color: 0xffbc83, thrust: 1.3, intensity: .83 },
  deploy: { color: 0xffa580, thrust: 1.3, intensity: .76 },
  patrol: { color: 0xd96c62, thrust: .55, intensity: .42 },
  return: { color: 0xd96c62, thrust: 1.1, intensity: .68 },
  chase: { color: CORAL, thrust: .95, intensity: .66 },
  'beam-aim': { color: 0xffba92, thrust: 0, intensity: 0 },
  'beam-intercept-aim': { color: 0xffba92, thrust: 0, intensity: 0 },
  'beam-fire': { color: 0xff5147, thrust: 0, intensity: 0 },
  'beam-intercept': { color: 0x9dcfff, thrust: 0, intensity: 0 },
};

const HULL_PROFILES = {
  spine: [[-.5, .81, .8], [-.39, 1, 1], [.42, 1, 1], [.5, .96, .95]],
  prow: [[-.5, .63, .75], [-.33, .84, .91], [.04, 1, 1], [.5, 1, 1]],
  keel: [[-.5, .76, .7], [-.26, 1, 1], [.34, 1, 1], [.5, .79, .76]],
  wing: [[-.5, .82, .7], [-.28, 1, 1], [.4, 1, 1], [.5, .9, .86]],
  engine: [[-.5, .85, .76], [-.28, 1, 1], [.42, 1, 1], [.5, .96, .93]],
  fin: [[-.5, .8, .8], [-.29, 1, .92], [.24, 1, 1], [.43, 1, 1], [.5, .85, .91]],
  mount: [[-.5, .88, .8], [-.27, 1, 1], [.4, 1, 1], [.5, .94, .93]],
  deck: [[-.5, .62, .76], [-.36, 1, 1], [.46, 1, 1], [.5, 1, 1]],
  hangar: [[-.5, 1, 1], [.5, 1, 1]],
  armor: [[-.5, .48, .78], [-.36, 1, 1], [.36, 1, 1], [.5, .66, .84]],
};

function seededRandom(seed) {
  let value = seed;
  return () => {
    value = (Math.imul(1664525, value) + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function profileGeometry(size, sections, colors, bevel = .13) {
  const [width, height, depth] = size;
  const positions = [];
  const vertexColors = [];
  const palette = colors.map(color => new THREE.Color(color));
  const rings = sections.map(([along, wide, tall]) => {
    const x = width * wide / 2;
    const y = height * tall / 2;
    const corner = Math.min(x, y) * bevel * 2;
    const z = along * depth;
    return [
      [-x, -y + corner, z], [-x + corner, -y, z], [x - corner, -y, z], [x, -y + corner, z],
      [x, y - corner, z], [x - corner, y, z], [-x + corner, y, z], [-x, y - corner, z],
    ];
  });

  function triangle(a, b, c, color) {
    positions.push(...a, ...b, ...c);
    vertexColors.push(color.r, color.g, color.b, color.r, color.g, color.b, color.r, color.g, color.b);
  }

  const faceColors = [1, 2, 1, 0, 3, 1, 3, 0];
  for (let section = 1; section < rings.length; section++) {
    const front = rings[section - 1];
    const back = rings[section];
    for (let face = 0; face < 8; face++) {
      const next = (face + 1) % 8;
      const color = palette[faceColors[face]];
      triangle(front[face], front[next], back[next], color);
      triangle(front[face], back[next], back[face], color);
    }
  }

  const front = rings[0];
  const back = rings.at(-1);
  for (let face = 0; face < 8; face++) {
    const next = (face + 1) % 8;
    triangle([0, 0, front[face][2]], front[next], front[face], palette[2]);
    triangle([0, 0, back[face][2]], back[face], back[next], palette[0]);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(vertexColors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function hullType(id) {
  if (id.endsWith('deck')) return 'deck';
  if (id.includes('hangar')) return 'hangar';
  if (id.endsWith('wing')) return 'wing';
  if (id.endsWith('engine')) return 'engine';
  if (id.endsWith('armor')) return 'armor';
  if (id.endsWith('mount')) return 'mount';
  return id;
}

function circle(radius, color, z, parent, innerRadius = 0) {
  const geometry = innerRadius === 0
    ? new THREE.CircleGeometry(radius, 32)
    : new THREE.RingGeometry(innerRadius, radius, 40);
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color, toneMapped: false }));
  mesh.position.z = z;
  parent.add(mesh);
  return mesh;
}

function addDetails(group, details, unlit = false) {
  const material = unlit
    ? new THREE.MeshBasicMaterial({ toneMapped: false })
    : new THREE.MeshStandardMaterial({ roughness: .84, metalness: .16 });
  const mesh = new THREE.InstancedMesh(BOX, material, details.length);
  const placement = new THREE.Object3D();
  const color = new THREE.Color();
  details.forEach(([position, size, tint], index) => {
    placement.position.fromArray(position);
    placement.scale.fromArray(size);
    placement.updateMatrix();
    mesh.setMatrixAt(index, placement.matrix);
    mesh.setColorAt(index, color.setHex(tint));
  });
  group.add(mesh);
  return mesh;
}

function addCarrierDetails(group, details, lights, thrusterLights) {
  const deckGold = 0xd3a36a;
  const trim = 0x777c8c;
  for (const z of [-389, -309, -229, -149, -69, 11, 91, 171, 251, 331, 398]) {
    details.push([[18, 112.25, z], [5, 1, 38], PALE]);
    for (const side of [-1, 1]) {
      details.push([[125 * side, 112.2, z], [25, .55, 47], z === 331 || z === 398 ? deckGold : trim]);
      lights.push([[148 * side, 113, z - 8], [3, 1.5, 14], z > 90 ? AMBER : CYAN]);
    }
  }
  for (const z of [355, 373, 391, 409]) {
    details.push([[18, 112.6, z], [132, .8, 4], deckGold]);
  }
  for (const z of [-222, -187, -152, -117]) {
    lights.push([[-111, 153.7, z], [43, 1.2, 5], 0x9ac4ee]);
  }
  for (const side of [-1, 1]) {
    for (const z of [-268, -180, -92, -4, 84, 172, 260, 348, 422]) {
      const aft = z > 86;
      const x = side * (aft ? 222 : 209);
      const y = aft ? 51 : 55;
      details.push([[x, y + 1, z], [58, 4, 62], z === 172 || z === -92 ? deckGold : trim]);
      details.push([[x, y + 3.4, z + 8], [44, 1.2, 4], GRAPHITE]);
      lights.push([[x + side * 23, y + 4.2, z - 12], [4, 1.1, 17], z > 0 ? AMBER : CYAN]);
      details.push([[x, aft ? -59 : -57, z], [49, 4, 57], trim]);
    }
    for (const [y, accent] of [[59, 0xffc678], [-22, 0x83e8ad]]) {
      for (const z of [344, 371, 400, 421]) {
        lights.push([[side * 109.5, y, z], [1.9, 3.6, 17], accent]);
      }
      lights.push([[side * 108, y, 425], [5.4, 35, 2.4], accent]);
    }
    for (const y of [-28, 18]) {
      const nozzle = new THREE.Group();
      nozzle.position.set(side * 222, y, 464.2);
      group.add(nozzle);
      circle(21, GRAPHITE, .05, nozzle);
      circle(19, SLATE, .12, nozzle, 16);
      thrusterLights.push(circle(15, 0x6f93ed, .2, nozzle, 11));
      thrusterLights.push(circle(9, 0xbad7ff, .28, nozzle, 6));
    }
  }
  for (const z of [-263, -194, -125, -56, 13, 82, 151, 220, 289, 358]) {
    details.push([[0, -79.8, z], [125, 3, 31], trim]);
    lights.push([[0, -81.6, z + 8], [28, 1.1, 2], 0x81a9cf]);
  }
}

function addCruiserDetails(group, details, lights, thrusterLights) {
  const belt = 0x855b4a;
  const trim = 0xb88666;
  for (const side of [-1, 1]) {
    for (const z of [-280, -210, -140, -70, 0, 70, 140, 210]) {
      details.push([[side * 207.4, 3, z], [3.5, 53, 60], z === -140 || z === 140 ? belt : GRAPHITE]);
      details.push([[side * 209.3, 23, z], [1.2, 4, 52], trim]);
      details.push([[side * 156, 52.3, z], [62, 2.6, 54], z === -280 || z === 210 ? belt : STEEL]);
      lights.push([[side * 185, 54.4, z + 12], [4, 1.4, 19], z < 0 ? CYAN : AMBER]);
    }
    for (const z of [-416, -351, 56, 122, 191, 257, 321, 379]) {
      details.push([[side * 69, 58.2, z], [65, 3.2, 47], z === -416 || z === 321 ? belt : STEEL]);
      details.push([[side * 94, 60.3, z + 10], [5.7, 1.4, 23], GRAPHITE]);
    }
    for (const z of [-208, -183, -128, -105]) {
      lights.push([[side * 34, 159, z], [9, 1.6, 13], 0x9fc8e2]);
      details.push([[side * 78, 115.6, z], [15, 5, 18], belt]);
    }
  }
  for (const z of [-371, -313, -255, 65, 136, 207, 278]) {
    details.push([[0, -101.7, z], [102, 3.6, 44], z === -313 ? belt : STEEL]);
    lights.push([[0, -104, z + 7], [26, 1.15, 4], CYAN]);
  }
  for (const [x, y] of CRUISER_DRIVE.nozzles) {
    const nozzle = new THREE.Group();
    nozzle.position.set(x, y, 464.2);
    group.add(nozzle);
    circle(20, GRAPHITE, .05, nozzle);
    circle(18.5, trim, .15, nozzle, 15.5);
    thrusterLights.push(circle(14, 0x247cae, .25, nozzle));
    thrusterLights.push(circle(11, 0x9edbf6, .35, nozzle, 8.2));
  }
}

function addBattleshipDetails(group, details, lights, thrusterLights) {
  for (const side of [-1, 1]) {
    details.push([[side * 68, 56, -680], [20, 12, 230], GRAPHITE]);
    lights.push([[side * 68, 63, -687], [4, 1.6, 188], 0xff8bd2]);
    for (const z of [-440, -345, -250, -155, -60, 35, 130, 225, 320]) {
      details.push([[side * 253, 2, z], [4, 96, 70], z < 0 ? SLATE : GRAPHITE]);
      lights.push([[side * 255.5, 28, z], [1.4, 3, 28], z < 0 ? 0xff8bd2 : CYAN]);
    }
    for (const z of [-455, -366, -277, -188, -99, -10, 79, 168, 257, 346]) {
      details.push([[side * 205, 74.5, z], [59, 3, 58], z % 2 === 0 ? STEEL : SLATE]);
    }
  }
  for (const [x, y] of BATTLESHIP_DRIVE.nozzles) {
    const nozzle = new THREE.Group();
    nozzle.position.set(x, y, 622.6);
    group.add(nozzle);
    circle(24, GRAPHITE, .1, nozzle);
    circle(20.8, STEEL, .28, nozzle, 17);
    thrusterLights.push(circle(16.5, 0x22749c, .44, nozzle));
    thrusterLights.push(circle(11, 0x9edbf6, .56, nozzle, 8.5));
  }
}

function makeShip(ship, { mistShield = false } = {}) {
  const group = new THREE.Group();
  const weaponDetails = new THREE.Group();
  group.add(weaponDetails);
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .78, metalness: .13 });
  const details = [];
  const lights = [];
  const targets = new Map();
  const thrusterLights = [];
  const links = new THREE.Group();
  const bounds = new THREE.Box3();
  const isCarrier = ship === CARRIER;
  const isCruiser = ship === CRUISER;
  const isBattleship = ship === BATTLESHIP;

  function placePart(part, sections, colors, bevel, rotation) {
    const mesh = new THREE.Mesh(profileGeometry(part.size, sections, colors, bevel), material);
    mesh.position.fromArray(part.center);
    if (rotation) mesh.quaternion.copy(rotation);
    group.add(mesh);
    bounds.expandByObject(mesh);
    return mesh;
  }

  for (const part of ship.hull) {
    const type = hullType(part.id);
    const colors = isBattleship ? [0x354456, 0x6a7988, 0x2b303d, 0x796786]
      : isCruiser ? [0x3a4651, 0x65717a, 0x303139, 0x9e714f]
      : isCarrier ? [0x4c566c, 0x969da9, 0x373e55, 0x686f88]
        : ship !== SCOUT ? [0x495866, 0x9b9c8b, 0x30363d, 0x777f83]
          : type === 'fin' || type === 'wing' ? [STEEL, PALE, SLATE, GRAPHITE] : [SLATE, STEEL, GRAPHITE, PALE];
    placePart(part, HULL_PROFILES[type], colors);
  }

  const shutter = ship.bayShutter && placePart(ship.bayShutter, HULL_PROFILES.hangar,
    [GRAPHITE, STEEL, GRAPHITE, 0x526077], .025);
  if (shutter) {
    const ribs = [[[0, 0, 10.5], [219, 8, 1.8], 0xf2ac67]];
    for (const x of [-98, -70, -42, -14, 14, 42, 70, 98]) {
      ribs.push([[x, 0, 10.55], [7, 48, 2], GRAPHITE]);
    }
    addDetails(shutter, ribs);
  }

  if (isCarrier) {
    addCarrierDetails(group, details, lights, thrusterLights);
  } else if (isBattleship) {
    addBattleshipDetails(group, details, lights, thrusterLights);
  } else if (isCruiser) {
    addCruiserDetails(group, details, lights, thrusterLights);
  } else if (ship.schoolTarget) {
    const [width, height, depth] = ship.hull[0].size;
    for (const side of [-1, 1]) {
      details.push([[side * width * .31, 0, depth * .5], [width * .13, height * .54, 4], RUST]);
      lights.push([[side * width * .31, height * .12, depth * .5 + 2.1], [width * .1, 4, .8], AMBER]);
    }
  } else if (ship === SCOUT) {
    for (const z of [-154, -108, -62, -16, 30, 76]) {
      details.push([[0, 28.2, z], [19, 2, 37], GRAPHITE]);
      details.push([[0, 29.4, z + 12], [14, 1, 3], STEEL]);
      for (const side of [-1, 1]) {
        details.push([[side * 30, 27.6, z], [34, 2.4, 41], z === 30 ? SLATE : PALE]);
        details.push([[side * 42, 29, z - 12], [4, 1.1, 14], z === -108 || z === 76 ? RUST : STEEL]);
        details.push([[side * 57.1, 13, z], [.9, 3.5, 34], GRAPHITE]);
        if (z >= -108) lights.push([[side * 57.75, 13, z - 5], [.6, .9, 9], z === 76 ? AMBER : 0x64949d]);
      }
    }

    for (const side of [-1, 1]) {
      for (const z of [-91, -55, -19, 17]) {
        details.push([[side * 81, 10.75, z], [36, 2, 30], z === -19 ? STEEL : PALE]);
        details.push([[side * 96, 12, z + 5], [4, 1, 18], z === -19 ? RUST : SLATE]);
        details.push([[side * 109, -4, z], [1.15, 6, 28], GRAPHITE]);
        lights.push([[side * 109.65, -4, z + 4], [.5, 1, 8], z === 17 ? AMBER : 0x52828c]);
      }

      for (const z of [58, 81, 104]) {
        details.push([[side * 88, 20.1, z], [28, 1.55, 18], z === 81 ? RUST : STEEL]);
        details.push([[side * 108, 4, z], [1, 8, 16], GRAPHITE]);
        details.push([[side * 108.6, 4, z], [.6, 3, 12], STEEL]);
        lights.push([[side * 108.95, 4, z], [.35, .7, 8], z === 104 ? AMBER : 0x62919b]);
      }

      const nozzle = new THREE.Group();
      nozzle.position.set(side * 88, 2, 134.05);
      group.add(nozzle);
      circle(15.6, GRAPHITE, .05, nozzle);
      circle(14, SLATE, .15, nozzle, 11.4);
      thrusterLights.push(circle(10.8, 0x257182, .2, nozzle));
      thrusterLights.push(circle(10.2, CYAN, .25, nozzle, 8.6));
      thrusterLights.push(circle(6.6, 0x51a6ba, .28, nozzle, 5.6));
      thrusterLights.push(circle(3.2, 0xaccfd5, .31, nozzle));

      for (const z of [53, 82, 107]) {
        details.push([[3 + side * 13.55, 62, z], [1.18, 43, 22], z === 82 ? SLATE : PALE]);
        details.push([[3 + side * 14.25, 75, z], [.68, 4.2, 18], z === 107 ? RUST : GRAPHITE]);
        lights.push([[3 + side * 14.65, 75, z + 2], [.44, 1.2, 8], z === 107 ? AMBER : 0x80b9bf]);
      }
    }

    for (const z of [-102, -70, -38, -6, 26, 58]) {
      details.push([[0, -42.2, z], [58, 1.6, 26], z === -6 ? SLATE : STEEL]);
      details.push([[0, -43.2, z + 2], [33, .65, 2.2], GRAPHITE]);
    }
    details.push([[0, 4, 141.05], [93, 29, 1.15], GRAPHITE]);
    details.push([[0, 5, 141.75], [30, 24, .7], STEEL]);
    details.push([[0, 6, 142.2], [23, 17, .45], SLATE]);
    details.push([[0, 15, 142.5], [16, 2, .35], RUST]);
    for (const x of [-39, -24, 24, 39]) {
      details.push([[x, 5, 141.8], [10, 21, .8], SLATE]);
      details.push([[x, -2, 142.26], [6.5, 2.8, .27], STEEL]);
      lights.push([[x, 10, 142.3], [4.1, 1.2, .2], Math.abs(x) === 39 ? AMBER : 0x619ba9]);
    }
    details.push([[0, -16, 141.03], [71, 5.6, 1.25], STEEL]);
    details.push([[3, 63, 139], [18, 70, 1.5], GRAPHITE]);
    details.push([[3, 82, 139.9], [13, 19, 1], RUST]);
    lights.push([[3, 99, 140], [10, 2, .8], AMBER]);
    lights.push([[3, 33, 140], [10, 2, .8], 0x69a0ad]);
  } else {
    for (const side of [-1, 1]) {
      for (const z of [-172, -110, -48, 20, 89, 153]) {
        const forward = z < 30;
        const x = side * (forward ? 128 : 143);
        const y = forward ? 23 : 34;
        details.push([[x, y, z], [55, 5, 37], z === -48 || z === 89 ? 0xa18561 : STEEL]);
        details.push([[x + side * 12, y + 3, z + 8], [4, 2, 16], GRAPHITE]);
        lights.push([[side * 162, y + 1, z + 4], [2.3, 1.4, 16], z < 0 ? CYAN : AMBER]);
      }
      const nozzle = new THREE.Group();
      nozzle.position.set(side * 139, 4, 216);
      group.add(nozzle);
      circle(27, GRAPHITE, .15, nozzle);
      thrusterLights.push(circle(22, 0x258db8, .3, nozzle, 16));
      thrusterLights.push(circle(12, 0xa2eeff, .48, nozzle, 9));
    }
    for (const z of [-235, -195, -150, 44, 91, 136]) {
      details.push([[0, 33, z], [76, 8, 23], z === -150 ? 0xa18561 : GRAPHITE]);
      lights.push([[0, 37.5, z], [24, 1.5, 4], 0x80c9ea]);
    }
    for (const z of [-72, -44, -16, 12]) {
      lights.push([[0, 95.2, z], [30, 1.4, 3], 0x7cd7ff]);
    }
  }

  for (const target of ship.targets) {
    const normal = target.normal ? new THREE.Vector3(...target.normal) : PLATE_NORMAL.clone();
    const rotation = new THREE.Quaternion().setFromUnitVectors(PLATE_NORMAL, normal);
    const size = new THREE.Vector3(...target.size).applyQuaternion(rotation.clone().invert()).toArray().map(Math.abs);
    const [width, height, depth] = size;
    const face = new THREE.Group();
    const accent = target.accent ?? (target.id === 'dorsal' ? CYAN : AMBER);
    const steel = new THREE.Color(accent).lerp(new THREE.Color(GRAPHITE), .79).getHex();
    if (target.mountIndex === undefined) {
      placePart({ ...target, size }, [[-.5, .89, .88], [-.24, 1, 1], [.5, 1, 1]], [STEEL, PALE, GRAPHITE, steel], .2, rotation);
    }
    face.position.fromArray(target.center).addScaledVector(normal, depth / 2);
    face.quaternion.copy(rotation);
    (target.mountIndex === undefined ? group : weaponDetails).add(face);

    const radius = target.coreRadius;
    circle(radius * 1.22, GRAPHITE, .06, face);
    circle(radius * 1.1 + .45, steel, .11, face, radius + .65);
    const ring = circle(radius, accent, .17, face, radius - (target.id === 'backup' ? .68 : 1.05));
    const center = circle(radius * .18, accent, .2, face);
    targets.set(target.id, { ring, center, accent, normal, face: face.position, disabled: false });

    function faceDetail(at, dimensions, color) {
      const position = new THREE.Vector3(...at).applyQuaternion(rotation).add(face.position);
      const rotatedSize = new THREE.Vector3(...dimensions).applyQuaternion(rotation).toArray().map(Math.abs);
      return [position.toArray(), rotatedSize, color];
    }
    for (const side of [-1, 1]) {
      const sideX = side * (width * .38);
      const marker = Math.min(width * .08, 4);
      lights.push(faceDetail([sideX, height * .27, .38], [marker, 1, .42], accent));
      lights.push(faceDetail([sideX, -height * .27, .38], [marker, 1, .42], accent));
      details.push(faceDetail([sideX, 0, .38], [marker * .72, height * .27, .5], GRAPHITE));
    }
  }

  const drawnLinks = new Set();
  for (const target of ship.targets) {
    for (const id of target.links) {
      const key = [target.id, id].sort().join('/');
      if (drawnLinks.has(key)) continue;
      drawnLinks.add(key);
      const first = targets.get(target.id);
      const second = targets.get(id);
      if (!second) continue;
      const across = second.face.clone().sub(first.face).normalize();
      const from = first.face.clone().addScaledVector(across, target.coreRadius * 1.35).addScaledVector(first.normal, 1.1);
      const to = second.face.clone().addScaledVector(across, -7).addScaledVector(second.normal, 1.1);
      const elbow = from.clone().lerp(to, .53).addScaledVector(first.normal, 3.8);
      const geometry = new THREE.BufferGeometry().setFromPoints([from, elbow, to]);
      links.add(new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: target.accent ?? 0xc68647, toneMapped: false })));
    }
  }
  group.add(links);
  const armor = addDetails(group, details);
  const runningLights = addDetails(group, lights, true);
  const drive = new THREE.Group();
  if (ship !== SCOUT && !isCarrier && !isCruiser && !isBattleship) drive.scale.set(1.58, 1.33, 1.61);
  group.add(drive);
  const showDrive = makeScoutDrive(drive, isBattleship ? BATTLESHIP_DRIVE : isCruiser ? CRUISER_DRIVE : isCarrier ? CARRIER_DRIVE : STANDARD_DRIVE);
  const turretGeometry = new THREE.CylinderGeometry(2.5, 4.3, 17, 8);
  const turretLampGeometry = new THREE.IcosahedronGeometry(3.2, 0);
  const turretMaterial = new THREE.MeshStandardMaterial({ color: STEEL, roughness: .7 });
  const gunAim = new THREE.Vector3();
  const inverse = new THREE.Quaternion();
  function makeTurret(offset, type) {
    const close = type === 'point-defense';
    const flak = type === 'flak';
    const deckCannon = ship.deckMountedCannons && type === 'cannon';
    const heavy = ship.heavyCannons && type === 'cannon';
    const deckLaser = ship.deckMountedCannons && type === 'beam';
    const base = new THREE.Mesh(BOX, turretMaterial);
    base.position.fromArray(offset);
    if (deckCannon) {
      base.position.y -= Math.sign(offset[1]) * 8;
    } else if (flak) {
      base.position.y -= Math.sign(offset[1]) * 6;
    } else if (close) {
      base.position.y -= Math.sign(offset[1]) * 4;
      if (ship !== SCOUT && offset[1] > 0) base.position.x -= Math.sign(offset[0]) * 7;
    } else if (type === 'cannon') {
      base.position.x -= Math.sign(offset[0]) * 8;
    } else if (deckLaser) {
      base.position.y -= Math.sign(offset[1]) * 7;
    } else if (type === 'scatter') {
      base.position.y -= Math.sign(offset[1]) * 5;
    } else {
      base.position.y -= 5;
    }
    if (heavy) base.scale.set(42, 18, 41);
    else if (deckCannon) base.scale.set(25, 12, 20);
    else if (flak) base.scale.set(31, 15, 29);
    else if (deckLaser) base.scale.set(25, 12, 22);
    else base.scale.set(close ? 12 : 19, 7, 8);
    weaponDetails.add(base);
    const mount = new THREE.Group();
    mount.position.fromArray(offset);
    const barrelOffsets = heavy ? [-8, 8] : flak ? [-5, 5] : close ? [-2.6, 2.6] : type === 'scatter' ? [-5, 0, 5] : [0];
    for (const x of barrelOffsets) {
      const barrel = new THREE.Mesh(turretGeometry, turretMaterial);
      barrel.position.set(x, heavy ? 19 : flak ? 11 : close ? 4 : 7, 0);
      if (heavy) barrel.scale.set(1.35, 2.3, 1.35);
      else if (flak) barrel.scale.set(.86, 1.25, .86);
      else if (close) barrel.scale.set(.53, .66, .53);
      else if (type === 'scatter') barrel.scale.set(.65, .83, .65);
      else if (deckLaser) barrel.scale.set(1.5, .85, 1.5);
      else if (type === 'beam') barrel.scale.set(1.1, .65, 1.1);
      mount.add(barrel);
    }
    const lamp = new THREE.Mesh(turretLampGeometry,
      new THREE.MeshBasicMaterial({ color: 0x844b32, toneMapped: false }));
    mount.add(lamp);
    weaponDetails.add(mount);
    return { mount, lamp };
  }
  const turrets = ship.cannons.map((offset) => makeTurret(offset, 'cannon'));
  const flakTurrets = ship.flak?.map((offset) => makeTurret(offset, 'flak')) ?? [];
  const scatterTurrets = ship.scatter?.map((offset) => makeTurret(offset, 'scatter')) ?? [];
  const beamTurrets = ship.beams?.map((offset) => makeTurret(offset, 'beam')) ?? [];
  const closeTurrets = ship.pointDefense.map((offset) => makeTurret(offset, 'point-defense'));
  const showShield = mistShield ? makeShieldMist(group, ship.shield) : makeShieldView(group, ship.shield);

  function aimTurrets(battery, defense, tracking, triggerColor, id, durability, suppression) {
    for (const [index, { mount, lamp }] of battery.entries()) {
      const targetId = batteryTargetId(id, index);
      const disabled = durability?.[targetId] === 0;
      const offline = disabled || suppression?.[targetId] > 0;
      const pulse = defense?.intercepts?.find((beam) => beam.index === index);
      const bolt = defense?.interceptBolts?.findLast((shot) => shot.mountIndex === index && shot.lifetime > 0);
      const active = !offline && (pulse || bolt || (defense && defense.phase !== 'idle' && defense.mounts.includes(index)));
      if (offline) {
        gunAim.set(Math.sign(mount.position.x) || 1, -.65, 0).normalize();
      } else if (active || (tracking && defense?.trackingMount === index)) {
        gunAim.copy(pulse?.to ?? bolt?.aim ?? defense.aims?.[index] ?? defense.aim).sub(group.position).applyQuaternion(inverse.copy(group.quaternion).invert())
          .sub(mount.position).normalize();
      } else if (id === 'flak') {
        gunAim.set(Math.sign(mount.position.x), Math.sign(mount.position.y) * .55, 0).normalize();
      } else if (ship.deckMountedCannons && (id === 'cannon' || id === 'beam')) {
        gunAim.set(0, 0, Math.sign(mount.position.z));
      } else {
        gunAim.set(Math.sign(mount.position.x) || 1, 0, 0);
      }
      mount.quaternion.setFromUnitVectors(UP, gunAim);
      lamp.material.color.setHex(disabled ? 0x29323a : offline ? 0x73b9d3 : active ? triggerColor : 0x844b32);
      lamp.scale.setScalar(active ? 1.65 : 1);
    }
  }

  function showDefense(state, showTracking = true) {
    const durability = state?.targetDurability;
    const suppression = state?.moduleSuppression;
    const tracking = showTracking && state?.scout.detectedPlayer;
    const wreckDefense = state?.wreckDefense?.phase === 'burst' ? state.wreckDefense : null;
    const cannon = wreckDefense?.battery === 'cannon' ? wreckDefense : state?.defense;
    const pointDefense = wreckDefense?.battery === 'point-defense' ? wreckDefense : state?.pointDefense;
    const scatter = wreckDefense?.battery === 'scatter' ? wreckDefense : state?.scatterDefense;
    aimTurrets(turrets, showTracking && cannon, tracking, 0xff8c45, 'cannon', durability, suppression);
    aimTurrets(flakTurrets, showTracking && state?.flakDefense, tracking, 0xffb67c, 'flak', durability, suppression);
    aimTurrets(scatterTurrets, showTracking && scatter, tracking, 0xffa064, 'scatter', durability, suppression);
    aimTurrets(beamTurrets, showTracking && state?.beamDefense, tracking, 0xff7294, 'beam', durability, suppression);
    aimTurrets(closeTurrets, showTracking && pointDefense, false, 0xffdb78, 'point-defense', durability, suppression);
  }

  function showModuleDamage(state) {
    for (const [id, target] of targets) {
      const color = state?.defeated ? 0x40505b : state?.targetDurability[id] === 0 ? 0x526876
        : state?.moduleSuppression[id] > 0 ? 0x73b9d3 : target.accent;
      if (target.displayColor === color) continue;
      target.displayColor = color;
      target.ring.material.color.setHex(color);
      target.center.material.color.setHex(color);
    }
  }

  function showDamage(percent) {
    const destroyed = percent === 100;
    const tone = destroyed ? .28 : 1 - percent * .003;
    material.color.setScalar(tone);
    armor.material.color.setScalar(tone);
    runningLights.visible = !destroyed;
    links.visible = !destroyed;
    for (const light of thrusterLights) light.visible = !destroyed;
  }
  function showBay(state) {
    if (shutter) shutter.visible = Boolean(state?.closed);
  }
  const scale = ship.scale ?? 1;
  group.scale.setScalar(scale);
  bounds.min.multiplyScalar(scale);
  bounds.max.multiplyScalar(scale);
  return { group, bounds, targets, weaponDetails, showDamage, showDrive, showDefense, showShield, showBay, showModuleDamage };
}

function makeShieldMesh(profile, material) {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), material);
  mesh.scale.fromArray(profile.axes);
  mesh.position.z = profile.offsetZ;
  mesh.visible = false;
  return mesh;
}

function makeShieldView(group, profile) {
  if (!profile) return () => {};
  const material = new THREE.ShaderMaterial({
    uniforms: { strength: { value: 1 }, flash: { value: 0 }, tint: { value: new THREE.Vector3(...(profile.tint ?? [.23, .62, 1])) } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `
      varying vec3 surface;
      varying vec3 normalInView;
      varying vec3 viewDirection;
      void main() {
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        surface = normalize(position);
        normalInView = normalize(normalMatrix * normal);
        viewDirection = -view.xyz;
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: `
      uniform float strength;
      uniform float flash;
      uniform vec3 tint;
      varying vec3 surface;
      varying vec3 normalInView;
      varying vec3 viewDirection;
      void main() {
        float rim = pow(1.0 - clamp(dot(normalize(normalInView), normalize(viewDirection)), 0.0, 1.0), 2.2);
        float stripe = pow(abs(sin(surface.y * 31.4)), 24.0);
        float opacity = (0.014 + rim * 0.39 + stripe * 0.045) * (0.6 + strength * 0.4) + flash * (0.1 + rim * 0.2);
        gl_FragColor = vec4(tint + flash * vec3(0.43, 0.21, 0.0), opacity);
      }`,
  });
  const bubble = makeShieldMesh(profile, material);
  group.add(bubble);
  return (shield, flash = shield?.flash ?? 0) => {
    bubble.visible = Boolean(shield?.active || flash > 0);
    if (!bubble.visible) return;
    material.uniforms.strength.value = shield.active ? shield.charge / shield.capacity : 0;
    material.uniforms.flash.value = Math.min(1, flash / .24);
  };
}

function makeShieldMist(group, profile) {
  const material = new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 }, strength: { value: 1 }, inside: { value: false } },
    side: THREE.DoubleSide, transparent: true, forceSinglePass: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `
      uniform float time;
      varying float mist;
      varying vec3 normalInView;
      varying vec3 viewDirection;
      float hash(vec2 p) {
        vec3 q = fract(vec3(p.xyx) * 0.1031);
        q += dot(q, q.yzx + 33.33);
        return fract((q.x + q.y) * q.z);
      }
      float noise(vec2 p) {
        vec2 cell = floor(p);
        vec2 t = smoothstep(0.0, 1.0, fract(p));
        return mix(mix(hash(cell), hash(cell + vec2(1.0, 0.0)), t.x),
                   mix(hash(cell + vec2(0.0, 1.0)), hash(cell + 1.0), t.x), t.y);
      }
      void main() {
        vec3 surface = normalize(position);
        vec2 cloud = surface.xz * 3.7 + surface.y * vec2(1.4, 2.1);
        mist = 0.73 * noise(cloud + time * vec2(0.065, -0.035))
             + 0.27 * noise(cloud * 2.2 + 8.6 - time * vec2(0.023, 0.043));
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        normalInView = normalMatrix * normal;
        viewDirection = -view.xyz;
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: `
      uniform float strength;
      uniform bool inside;
      varying float mist;
      varying vec3 normalInView;
      varying vec3 viewDirection;
      void main() {
        if (gl_FrontFacing == inside) discard;
        float facing = abs(dot(normalize(normalInView), normalize(viewDirection)));
        float softEdge = smoothstep(0.01, 0.48, facing);
        float cloud = smoothstep(0.25, 0.69, mist);
        float opacity = (0.025 + 0.13 * cloud) * softEdge * (0.75 + 0.25 * strength);
        gl_FragColor = vec4(0.49, 0.77, 1.0, opacity);
      }`,
  });
  const mist = makeShieldMesh(profile, material);
  mist.name = 'Player shield mist';
  group.add(mist);

  return (shield, time = 0, inside = false) => {
    mist.visible = Boolean(shield?.active);
    if (!mist.visible) return;
    material.uniforms.time.value = time;
    material.uniforms.inside.value = inside;
    material.uniforms.strength.value = shield.charge / shield.capacity;
  };
}

function makeSky() {
  const group = new THREE.Group();
  const sky = new THREE.Mesh(new THREE.SphereGeometry(19000, 24, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: `
      varying vec3 skyDirection;
      void main() {
        skyDirection = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 skyDirection;
      void main() {
        vec3 ray = normalize(skyDirection);
        float glow = pow(max(0.0, dot(ray, normalize(vec3(-0.48, -0.16, -1.0)))), 4.0);
        float blue = pow(max(0.0, dot(ray, normalize(vec3(0.24, 0.65, -1.0)))), 15.0);
        float dust = pow(max(0.0, 1.0 - abs(dot(ray, vec3(0.53, 0.78, -0.16)))), 9.0);
        vec3 color = vec3(0.014, 0.027, 0.050) + glow * vec3(0.019, 0.038, 0.064);
        color += blue * vec3(0.019, 0.020, 0.040) + dust * vec3(0.012, 0.013, 0.020);
        gl_FragColor = vec4(color, 1.0);
      }
    `,
  }));
  sky.renderOrder = -20;
  group.add(sky);

  const random = seededRandom(7021);
  const positions = [];
  const sizes = [];
  const colors = [];
  const starDistance = 17000;
  for (let index = 0; index < 1700; index++) {
    const up = random() * 2 - 1;
    const angle = random() * Math.PI * 2;
    const radius = Math.sqrt(1 - up * up) * starDistance;
    positions.push(Math.cos(angle) * radius, up * starDistance, Math.sin(angle) * radius);
    const strength = random() ** 2;
    sizes.push(.7 + strength * 2.35);
    colors.push(.27 + strength * .54, .35 + strength * .53, .45 + strength * .52);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('size', new THREE.Float32BufferAttribute(sizes, 1));
  geometry.setAttribute('tint', new THREE.Float32BufferAttribute(colors, 3));
  const stars = new THREE.Points(geometry, new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { pixelRatio: { value: 1 } },
    vertexShader: `
      attribute float size;
      attribute vec3 tint;
      uniform float pixelRatio;
      varying vec3 starTint;
      void main() {
        starTint = tint;
        gl_PointSize = size * pixelRatio;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 starTint;
      void main() {
        float radius = distance(gl_PointCoord, vec2(0.5));
        float alpha = (1.0 - smoothstep(0.05, 0.48, radius)) * 0.76;
        gl_FragColor = vec4(starTint, alpha);
      }
    `,
  }));
  stars.renderOrder = -10;
  group.add(stars);

  const dustPositions = [];
  for (let index = 0; index < 650; index++) {
    dustPositions.push((random() - .5) * 2200, (random() - .5) * 1400, (random() - .5) * 4200);
  }
  const dustGeometry = new THREE.BufferGeometry();
  dustGeometry.setAttribute('position', new THREE.Float32BufferAttribute(dustPositions, 3));
  const dust = new THREE.Points(dustGeometry, new THREE.PointsMaterial({
    color: 0x587689, size: 2, transparent: true, opacity: .32, depthWrite: false, toneMapped: false,
  }));
  return { group, stars, dust };
}

function makePlumeGeometry(radius, sides) {
  const geometry = new THREE.ConeGeometry(radius, 8, sides, 1, true);
  geometry.rotateX(Math.PI / 2);
  geometry.translate(0, 0, 4);
  const vertices = geometry.getAttribute('position');
  const colors = new THREE.Float32BufferAttribute(new Float32Array(vertices.count * 3), 3);
  for (let index = 0; index < vertices.count; index++) {
    const brightness = 1 - vertices.getZ(index) * .12;
    colors.setXYZ(index, brightness, brightness, brightness);
  }
  geometry.setAttribute('color', colors);
  return geometry;
}

function makeScoutDrive(group, { nozzles, z: stern, radius, pulseScale }) {
  const boosterMaterial = new THREE.MeshBasicMaterial({
    color: 0x76eaff, vertexColors: true, transparent: true, depthWrite: false,
    toneMapped: false, blending: THREE.AdditiveBlending,
  });
  const boosters = new THREE.InstancedMesh(makePlumeGeometry(radius, 8), boosterMaterial, nozzles.length);
  const mount = new THREE.Object3D();
  for (const [index, [x, y]] of nozzles.entries()) {
    mount.position.set(x, y, 0);
    mount.updateMatrix();
    boosters.setMatrixAt(index, mount.matrix);
  }
  boosters.position.z = stern;
  boosters.visible = false;

  const pulseMaterial = new THREE.MeshBasicMaterial({
    color: 0xb8f9ed, vertexColors: true, transparent: true, depthWrite: false,
    toneMapped: false, blending: THREE.AdditiveBlending,
  });
  const pulses = new THREE.InstancedMesh(makePlumeGeometry(2.7, 6), pulseMaterial, 12);
  pulses.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  pulses.frustumCulled = false;
  pulses.count = 0;
  group.add(boosters, pulses);

  const axis = new THREE.Vector3();
  const trailSlots = new Uint8Array(12);
  let count = 0;
  let motionScale = 1;

  function pulse(slot, x, y, z, axisName, sign, level) {
    axis.set(0, 0, 0);
    axis[axisName] = sign;
    if (pulseScale) mount.position.set(x * pulseScale[0], y * pulseScale[1], z * (z > 0 ? pulseScale[2] : pulseScale[3]));
    else mount.position.set(x, y, z);
    mount.quaternion.setFromUnitVectors(PLATE_NORMAL, axis);
    const extent = .48 + .52 * level;
    mount.scale.set(extent, extent, (.54 + 2.1 * level) * motionScale);
    mount.updateMatrix();
    trailSlots[count] = slot * 2 + Number(sign > 0);
    pulses.setMatrixAt(count++, mount.matrix);
  }

  return (state, reducedMotion, trails) => {
    boosters.visible = Boolean(state?.boosting);
    boosters.scale.z = reducedMotion ? 5 : 9.8;
    boosterMaterial.opacity = reducedMotion ? .57 : .86;
    pulseMaterial.opacity = reducedMotion ? .50 : .74;
    motionScale = reducedMotion ? .65 : 1;
    count = 0;
    const force = state?.rcsForce;
    const torque = state?.rcsTorque;

    if (force && Math.abs(force.x) > .025) {
      const side = -Math.sign(force.x);
      pulse(0, side * 110, -3, -91, 'x', side, Math.abs(force.x));
      pulse(1, side * 109, 3, 106, 'x', side, Math.abs(force.x));
    }
    if (force && Math.abs(force.y) > .025) {
      const side = -Math.sign(force.y);
      const y = side > 0 ? 13 : -18;
      pulse(2, -81, y, -22, 'y', side, Math.abs(force.y));
      pulse(3, 81, y, -22, 'y', side, Math.abs(force.y));
    }
    if (force && Math.abs(force.z) > .025) {
      const side = -Math.sign(force.z);
      const z = side > 0 ? 143 : -248;
      const span = side > 0 ? 42 : 23;
      pulse(4, -span, -7, z, 'z', side, Math.abs(force.z));
      pulse(5, span, -7, z, 'z', side, Math.abs(force.z));
    }
    if (torque && Math.abs(torque.x) > .025) {
      const side = Math.sign(torque.x);
      pulse(6, 8, -side * 23, -224, 'y', -side, Math.abs(torque.x));
      pulse(7, -40, side * 27, 98, 'y', side, Math.abs(torque.x));
    }
    if (torque && Math.abs(torque.y) > .025) {
      const side = Math.sign(torque.y);
      pulse(8, side * 33, 5, -234, 'x', side, Math.abs(torque.y));
      pulse(9, -side * 110, -5, 123, 'x', -side, Math.abs(torque.y));
    }
    if (torque && Math.abs(torque.z) > .025) {
      const side = Math.sign(torque.z);
      pulse(10, -92, side > 0 ? 14 : -18, -66, 'y', side, Math.abs(torque.z));
      pulse(11, 92, side < 0 ? 14 : -18, -66, 'y', -side, Math.abs(torque.z));
    }
    pulses.count = count;
    if (count) pulses.instanceMatrix.needsUpdate = true;
    trails?.sample(state, boosters, EXHAUST_TRAIL.shipDrive);
    trails?.sample(state, pulses, EXHAUST_TRAIL.shipRcs, trailSlots);
  };
}

const INTERCEPTOR_RCS_COLOR = 0xa5f6ff;
let interceptorJetGeometry;

function interceptorPlumeGeometry() {
  return interceptorJetGeometry ??= makePlumeGeometry(1.15, 6);
}

function scaleInterceptorPlume(scale, level, motionScale) {
  const width = .62 + level * .48;
  scale.set(width, width, (.55 + level * 1.65) * motionScale);
}

function makeRcs(group, interceptor = false) {
  const collar = new THREE.CylinderGeometry(.22, .32, .36, 8);
  collar.rotateX(Math.PI / 2);
  if (interceptor) collar.scale(1.38, 1.38, 1.38);
  const portMaterial = new THREE.MeshStandardMaterial({ color: 0x5c8187, roughness: .7, metalness: .22 });
  const ports = new THREE.InstancedMesh(collar, portMaterial, RCS_JETS.length);
  const exhaust = new THREE.MeshBasicMaterial({
    color: interceptor ? INTERCEPTOR_RCS_COLOR : 0xb2f9eb, vertexColors: true, toneMapped: false, transparent: true, opacity: .8,
    depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const plumeGeometry = interceptor ? interceptorPlumeGeometry() : makePlumeGeometry(.25, 6);
  const plumes = new THREE.InstancedMesh(plumeGeometry, exhaust, RCS_JETS.length);
  plumes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  plumes.frustumCulled = false;
  plumes.count = 0;

  const mount = new THREE.Object3D();
  const exhaustAxis = new THREE.Vector3();
  const forwardExhaust = new THREE.Vector3(0, 0, 1);
  const trailSlots = new Uint8Array(RCS_JETS.length);
  const poses = RCS_JETS.map((jet, index) => {
    exhaustAxis.fromArray(jet.direction).negate();
    mount.position.fromArray(jet.position);
    if (interceptor) {
      // Mount the same eight jets along the wider fighter's forward hull and wing roots.
      mount.position.x *= mount.position.z < 0 ? 2.15 : 3.3;
      mount.position.y *= 1.9;
      mount.position.z *= 2.05;
    }
    mount.position.addScaledVector(exhaustAxis, .32);
    mount.quaternion.setFromUnitVectors(forwardExhaust, exhaustAxis);
    mount.updateMatrix();
    ports.setMatrixAt(index, mount.matrix);
    return { position: mount.position.clone().addScaledVector(exhaustAxis, .19), rotation: mount.quaternion.clone() };
  });
  group.add(ports, plumes);

  return (levels, recoil = 0, reducedMotion = false, trails, owner) => {
    let count = 0;
    if (interceptor) exhaust.opacity = reducedMotion ? .58 : .88;
    for (let index = 0; index < poses.length; index++) {
      const compensation = RCS_JETS[index].direction[2] < 0 ? recoil : 0;
      const level = Math.max(levels?.[index] ?? 0, compensation);
      if (level <= (interceptor ? .07 : .008)) continue;
      const pose = poses[index];
      mount.position.copy(pose.position);
      mount.quaternion.copy(pose.rotation);
      if (interceptor) scaleInterceptorPlume(mount.scale, level, reducedMotion ? .62 : 1);
      else mount.scale.set(.58 + .42 * level, .58 + .42 * level, .12 + .38 * level);
      mount.updateMatrix();
      trailSlots[count] = index;
      plumes.setMatrixAt(count++, mount.matrix);
    }
    plumes.count = count;
    if (count) plumes.instanceMatrix.needsUpdate = true;
    trails?.sample(owner, plumes, interceptor ? EXHAUST_TRAIL.interceptorRcs : EXHAUST_TRAIL.torpedoRcs, trailSlots);
  };
}

function makeTorpedo() {
  const group = new THREE.Group();
  const material = new THREE.MeshStandardMaterial({ roughness: .65, metalness: .18, vertexColors: true });
  const trim = new THREE.MeshBasicMaterial({ color: CYAN, toneMapped: false });
  const exhaust = new THREE.MeshBasicMaterial({ color: CYAN, vertexColors: true, toneMapped: false, transparent: true, opacity: .7, depthWrite: false, blending: THREE.AdditiveBlending });
  const body = new THREE.Mesh(profileGeometry([3.25, 2.9, 13.4], [
    [-.5, .17, .17], [-.27, .86, .86], [-.08, 1, 1], [.34, 1, 1], [.5, .72, .72],
  ], [SLATE, PALE, GRAPHITE, STEEL], .28), material);
  group.add(body);

  const band = new THREE.Mesh(new THREE.CylinderGeometry(1.49, 1.49, .75, 8), trim);
  band.rotation.x = Math.PI / 2;
  band.position.z = -.72;
  group.add(band);

  const hardware = new THREE.MeshStandardMaterial({ color: STEEL, roughness: .73, metalness: .18 });
  const engineFace = 7.2;
  const housingDepth = .78;
  const housing = new THREE.Mesh(new THREE.CylinderGeometry(1.38, 1.05, housingDepth, 16),
    new THREE.MeshStandardMaterial({ color: GRAPHITE, roughness: .76, metalness: .22 }));
  housing.rotation.x = Math.PI / 2;
  housing.position.z = engineFace - housingDepth / 2;
  group.add(housing);
  circle(1.23, STEEL, engineFace + .01, group, 1.08);
  circle(1.04, 0x285b6d, engineFace + .02, group);
  circle(.94, 0x99d6e2, engineFace + .03, group, .84);
  circle(.66, 0x5dabbf, engineFace + .03, group, .56);
  circle(.46, 0x88c4d0, engineFace + .03, group);

  const gunKit = new THREE.Group();
  const singleMuzzle = new THREE.Group();
  const emitter = new THREE.Mesh(new THREE.CylinderGeometry(.42, .68, 3.4, 8), hardware);
  emitter.rotation.x = -Math.PI / 2;
  emitter.position.z = -6.3;
  singleMuzzle.add(emitter);
  const lens = new THREE.Mesh(new THREE.CylinderGeometry(.27, .33, .17, 8), trim);
  lens.rotation.x = Math.PI / 2;
  lens.position.z = -8.05;
  singleMuzzle.add(lens);
  gunKit.add(singleMuzzle);
  const scatterMuzzle = new THREE.Group();
  scatterMuzzle.position.z = -6.7;
  const scatterBody = new THREE.Mesh(new THREE.CylinderGeometry(.97, .76, 1.8, 8), hardware);
  scatterBody.rotation.x = -Math.PI / 2;
  scatterMuzzle.add(scatterBody);
  const portGeometry = new THREE.CylinderGeometry(.16, .18, .7, 6);
  for (const [x, y] of [[0, 0], [-.47, 0], [.47, 0], [0, -.47], [0, .47]]) {
    const port = new THREE.Mesh(portGeometry, trim);
    port.rotation.x = Math.PI / 2;
    port.position.set(x, y, -.88);
    scatterMuzzle.add(port);
  }
  gunKit.add(scatterMuzzle);
  const podGeometry = profileGeometry([1.12, 1.08, 6.5],
    [[-.5, .5, .55], [-.28, 1, 1], [.31, 1, 1], [.5, .66, .75]], [STEEL, PALE, GRAPHITE, RUST]);
  for (const x of [-1.72, 1.72]) {
    const pod = new THREE.Mesh(podGeometry, material);
    pod.position.set(x, -.12, .22);
    gunKit.add(pod);
  }
  gunKit.visible = false;
  group.add(gunKit);

  const plume = new THREE.Mesh(makePlumeGeometry(.84, 8), exhaust);
  plume.position.z = engineFace + .04;
  plume.scale.z = 2.2;
  group.add(plume);
  const updateRcs = makeRcs(group);
  return { group, trim, exhaust, gunKit, singleMuzzle, scatterMuzzle, plume, updateRcs };
}

function makeBeamView(color = 0xc4ffaf, glow = 0x4dff36, coreRadius = .12, haloRadius = .34, warningWidth = .11) {
  const group = new THREE.Group();
  const material = new THREE.MeshBasicMaterial({ color, toneMapped: false, transparent: true, depthWrite: false });
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(coreRadius, coreRadius, 1, 8, 1, true), material);
  const halo = new THREE.Mesh(new THREE.CylinderGeometry(haloRadius, haloRadius, 1, 8, 1, true),
    new THREE.MeshBasicMaterial({ color: glow, toneMapped: false, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  shaft.add(halo);
  const spark = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 0), material);
  const direction = new THREE.Vector3();
  const visibleMuzzle = new THREE.Vector3();
  group.add(shaft, spark);
  group.visible = false;

  function show(beam, noseView, cameraUp, noseForward = 0) {
    group.visible = Boolean(beam);
    if (!beam) return;
    visibleMuzzle.copy(beam.from);
    // Lower the near end in the nose view so the beam has a visible length along the sightline.
    if (noseView) {
      if (noseForward && !beam.pointDefense) {
        visibleMuzzle.addScaledVector(beam.direction, Math.min(noseForward, beam.from.distanceTo(beam.to) * .45));
        visibleMuzzle.addScaledVector(cameraUp, -2.5);
      } else visibleMuzzle.addScaledVector(cameraUp, -1.22);
    }
    direction.subVectors(beam.to, visibleMuzzle);
    const length = direction.length();
    if (length > .001) direction.divideScalar(length);
    shaft.visible = length > .001;
    shaft.position.lerpVectors(visibleMuzzle, beam.to, .5);
    shaft.quaternion.setFromUnitVectors(UP, direction);
    const width = beam.warning ? warningWidth : noseView ? .33 : 1;
    shaft.scale.set(width, length, width);
    material.opacity = beam.warning ? .3 : .94;
    halo.material.opacity = beam.warning ? .23 : noseView ? .65 : .5;
    spark.visible = Boolean(beam.hit);
    spark.position.copy(beam.to);
    spark.scale.setScalar(THREE.MathUtils.clamp(length * .004, 2.5, 8));
  }

  function setColors(core, edge) {
    material.color.setHex(core);
    halo.material.color.setHex(edge);
  }

  return { group, show, setColors };
}

function makeCombatEffects() {
  const group = new THREE.Group();
  const tracerGeometry = new THREE.CylinderGeometry(.82, .42, 12, 5);
  const tracerMaterial = new THREE.MeshBasicMaterial({ toneMapped: false });
  const placement = new THREE.Object3D();
  const tracerColor = new THREE.Color();
  let tracers;
  let tracerCapacity = 0;
  const flashGeometry = new THREE.IcosahedronGeometry(1, 1);
  const flashes = [];
  const flakGeometry = new THREE.RingGeometry(.88, 1, 24);
  const flakRings = [];
  const blast = new THREE.Mesh(new THREE.RingGeometry(.96, 1, 48), new THREE.MeshBasicMaterial({
    color: 0xffcf79, transparent: true, opacity: .75, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
  }));
  group.add(blast);
  const heading = new THREE.Vector3();

  function showRounds(rounds, alpha) {
    const count = rounds?.length ?? 0;
    if (count > tracerCapacity) {
      if (tracers) {
        group.remove(tracers);
        tracers.dispose();
      }
      tracerCapacity = Math.max(count, tracerCapacity * 2, 16);
      tracers = new THREE.InstancedMesh(tracerGeometry, tracerMaterial, tracerCapacity);
      tracers.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      tracers.frustumCulled = false;
      tracers.setColorAt(0, tracerColor);
      tracers.instanceColor.setUsage(THREE.DynamicDrawUsage);
      group.add(tracers);
    }
    if (!tracers) return;
    tracers.count = count;
    if (!count) return;
    for (const [index, round] of rounds.entries()) {
      const rapidCannon = round.owner === 'rapid-cannon';
      const heavyCannon = round.owner === 'heavy-cannon' || round.heavy;
      const shipFlak = round.owner === 'ship-flak';
      const scatter = round.owner === 'scatter';
      const pointDefense = round.owner === 'point-defense' || round.owner === 'intercept';
      placement.position.lerpVectors(round.previousPosition, round.position, alpha);
      placement.quaternion.setFromUnitVectors(UP, heading.copy(round.velocity).normalize());
      if (heavyCannon) placement.scale.set(4.4, 3.5, 4.4);
      else if (rapidCannon) placement.scale.set(3.2, 1.8, 3.2);
      else if (pointDefense) placement.scale.set(1.9, 1.2, 1.9);
      else if (round.flak || shipFlak) placement.scale.set(2.2, 1.35, 2.2);
      else placement.scale.setScalar(1);
      placement.updateMatrix();
      tracers.setMatrixAt(index, placement.matrix);
      tracers.setColorAt(index, tracerColor.setHex(heavyCannon ? 0xff5c40 : rapidCannon ? 0xff6e46 :
        scatter ? 0xffa064 : pointDefense ? 0xffbd58 : shipFlak ? 0xffa59d : round.flak ? 0xffe1bb : 0xffdf94));
    }
    tracers.instanceMatrix.needsUpdate = true;
    tracers.instanceColor.needsUpdate = true;
  }

  function show(state, viewCamera, alpha = 1, debriefTime, reducedMotion = false) {
    showRounds(debriefTime === undefined ? state?.rounds : undefined, alpha);
    const timeSince = debriefTime ?? 0;
    const wrecks = state?.interceptorWrecks;
    while (flashes.length < (wrecks?.length ?? 0)) {
      const material = new THREE.MeshBasicMaterial({ color: 0xff8a58, transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending, toneMapped: false });
      const flash = new THREE.Mesh(flashGeometry, material);
      flashes.push(flash);
      group.add(flash);
    }
    for (const [index, flash] of flashes.entries()) {
      const wreck = wrecks?.[index];
      const remaining = (wreck?.remaining ?? 0) - timeSince;
      flash.visible = remaining > 0;
      if (!flash.visible) continue;
      flash.position.copy(wreck.position);
      flash.scale.setScalar(8 + (.52 - remaining) * 32);
      flash.material.opacity = remaining * 1.4;
    }
    const bursts = state?.flakBursts;
    while (flakRings.length < (bursts?.length ?? 0)) {
      const material = new THREE.MeshBasicMaterial({ color: 0xffa256, transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending, toneMapped: false });
      const ring = new THREE.Mesh(flakGeometry, material);
      flakRings.push(ring);
      group.add(ring);
    }
    for (const [index, ring] of flakRings.entries()) {
      const burst = bursts?.[index];
      const remaining = (burst?.remaining ?? 0) - timeSince;
      ring.visible = remaining > 0;
      if (!ring.visible) continue;
      const progress = 1 - remaining / burst.duration;
      ring.position.copy(burst.position);
      ring.quaternion.copy(viewCamera.quaternion);
      // Keep very close detonations visible inside the view as their rings expand.
      const radius = Math.min(burst.radius, viewCamera.position.distanceTo(burst.position) * .45);
      ring.scale.setScalar(radius * (reducedMotion ? 1 : .26 + .74 * Math.min(1, progress * 2)));
      ring.material.color.setHex(burst.hostile ? 0xff738e : 0xffa256);
      ring.material.opacity = (reducedMotion ? .5 : .9) * (1 - progress);
    }
    blast.visible = false;
  }

  function showBlast(point, radius, cameraRotation, time, reducedMotion, color = 0xffcf79) {
    if (!radius || (!reducedMotion && time > .9)) return;
    blast.visible = true;
    blast.position.copy(point);
    blast.quaternion.copy(cameraRotation);
    blast.scale.setScalar(radius * (reducedMotion ? 1 : .18 + .82 * Math.min(1, time / .58)));
    blast.material.color.setHex(color);
    blast.material.opacity = reducedMotion ? .55 : Math.max(0, .86 * (1 - time / .9));
  }

  show();
  return { group, show, showBlast };
}

function makeInterceptorRcs(group) {
  const material = new THREE.MeshBasicMaterial({ color: INTERCEPTOR_RCS_COLOR, vertexColors: true, transparent: true,
    depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
  const jets = new THREE.InstancedMesh(interceptorPlumeGeometry(), material, 6);
  jets.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  jets.frustumCulled = false;
  jets.count = 0;
  group.add(jets);

  const placement = new THREE.Object3D();
  const axis = new THREE.Vector3();
  const trailSlots = new Uint8Array(6);
  let count = 0;
  let motionScale = 1;
  function pulse(slot, x, y, z, dx, dy, dz, level) {
    placement.position.set(x, y, z);
    placement.quaternion.setFromUnitVectors(PLATE_NORMAL, axis.set(dx, dy, dz));
    scaleInterceptorPlume(placement.scale, level, motionScale);
    placement.updateMatrix();
    trailSlots[count] = slot * 2 + Number((dx || dy || dz) > 0);
    jets.setMatrixAt(count++, placement.matrix);
  }

  return (steering, brake, reducedMotion, trails, owner) => {
    count = 0;
    motionScale = reducedMotion ? .62 : 1;
    material.opacity = reducedMotion ? .58 : .88;
    const yaw = Math.min(1, Math.abs(steering.x));
    if (yaw > .07) {
      const side = Math.sign(steering.x);
      pulse(0, -side * 3.7, .2, -4.5, -side, 0, 0, yaw);
      pulse(1, side * 6.8, .2, 4.2, side, 0, 0, yaw);
    }
    const pitch = Math.min(1, Math.abs(steering.y));
    if (pitch > .07) {
      const side = Math.sign(steering.y);
      pulse(2, 0, -side * 2.35, -4.5, 0, -side, 0, pitch);
      pulse(3, 0, side * 2.7, 5.5, 0, side, 0, pitch);
    }
    if (brake > .07) {
      // Splay the brake jets so both remain visible head-on while their lateral thrust cancels.
      const spread = .48;
      const forward = -Math.sqrt(1 - spread ** 2);
      pulse(4, -6.4, .5, 1.8, -spread, 0, forward, brake);
      pulse(5, 6.4, .5, 1.8, spread, 0, forward, brake);
    }
    jets.count = count;
    jets.visible = count > 0;
    if (count) jets.instanceMatrix.needsUpdate = true;
    trails?.sample(owner, jets, EXHAUST_TRAIL.interceptorRcs, trailSlots);
  };
}

function makeInterceptor(green = false, manual = green) {
  const group = new THREE.Group();
  const bodyGeometry = profileGeometry([7.9, 5.4, 17.8], [
    [-.5, .23, .34], [-.27, .66, .73], [-.06, 1, 1], [.31, 1, .98], [.5, .79, .69],
  ], green ? [0x56856b, 0x486458, GRAPHITE, 0x8dbd9b] : [0xa36254, 0x74545c, GRAPHITE, 0xc5917f], .23);
  const body = new THREE.Mesh(bodyGeometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .74 }));
  group.add(body);
  const canopyGeometry = profileGeometry([3.6, 1.65, 5.5], [
    [-.5, .31, .40], [-.14, 1, 1], [.22, .90, .89], [.5, .45, .42],
  ], [0x243840, 0x436c78, 0x293844, 0x54717f], .21);
  const canopy = new THREE.Mesh(canopyGeometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .38 }));
  canopy.position.set(0, 2.35, -2.45);
  group.add(canopy);

  const wingShape = new THREE.Shape();
  wingShape.moveTo(0, -5.9);
  wingShape.lineTo(4.9, -3.2);
  wingShape.lineTo(9.6, 3.9);
  wingShape.lineTo(8.3, 5.8);
  wingShape.lineTo(3.6, 3.9);
  wingShape.lineTo(0, 5.9);
  wingShape.lineTo(-3.6, 3.9);
  wingShape.lineTo(-8.3, 5.8);
  wingShape.lineTo(-9.6, 3.9);
  wingShape.lineTo(-4.9, -3.2);
  const wingGeometry = new THREE.ExtrudeGeometry(wingShape, { depth: .85, bevelEnabled: false });
  wingGeometry.rotateX(Math.PI / 2);
  const wing = new THREE.Mesh(wingGeometry, new THREE.MeshStandardMaterial({ color: green ? 0x397d57 : 0x8d635e, roughness: .9 }));
  group.add(wing);

  const lightColor = green ? 0x75ffa9 : CORAL;
  const lightMaterial = new THREE.MeshBasicMaterial({ color: lightColor, toneMapped: false });
  const stripLayout = [
    [0, .1, -8.92, 2.7, .85, .32], [0, 2.1, -3, 2.6, .5, 2.3],
    [-6.8, .10, 2.6, 1.25, .32, 3.8], [6.8, .10, 2.6, 1.25, .32, 3.8],
    [-6.8, -.93, 2.6, 1.25, .32, 3.8], [6.8, -.93, 2.6, 1.25, .32, 3.8],
    [-2.4, -.18, 8.95, 1.1, 1, .4], [2.4, -.18, 8.95, 1.1, 1, .4],
  ];
  const lights = new THREE.InstancedMesh(BOX, lightMaterial, stripLayout.length);
  const placement = new THREE.Object3D();
  for (const [index, [x, y, z, width, height, depth]] of stripLayout.entries()) {
    placement.position.set(x, y, z);
    placement.scale.set(width, height, depth);
    placement.updateMatrix();
    lights.setMatrixAt(index, placement.matrix);
  }
  group.add(lights);

  const beaconGeometry = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-9.1, .45, 3.7), new THREE.Vector3(9.1, .45, 3.7),
  ]);
  const beaconMaterial = new THREE.PointsMaterial({ color: lightColor, size: 2.7, sizeAttenuation: false, transparent: true,
    opacity: .8, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
  group.add(new THREE.Points(beaconGeometry, beaconMaterial));

  const exhaustMaterial = new THREE.MeshBasicMaterial({
    color: lightColor, vertexColors: true, toneMapped: false, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const plumes = new THREE.InstancedMesh(makePlumeGeometry(.91, 6), exhaustMaterial, 2);
  placement.scale.setScalar(1);
  for (const [index, x] of [-2.4, 2.4].entries()) {
    placement.position.set(x, -.18, 0);
    placement.updateMatrix();
    plumes.setMatrixAt(index, placement.matrix);
  }
  plumes.position.z = 9;
  group.add(plumes);
  const showRcs = manual ? makeRcs(group, true) : makeInterceptorRcs(group);
  let showRecordedRcs;
  group.visible = false;

  const heading = new THREE.Vector3();
  const direction = new THREE.Vector3();
  const steering = new THREE.Vector3();
  const inverse = new THREE.Quaternion();
  if (manual) return {
    group,
    showDrive(state, reducedMotion, trails) {
      showRcs(state?.rcsLevels, 0, reducedMotion, trails, state);
      plumes.visible = Boolean(state?.boosting);
      plumes.scale.z = reducedMotion ? .92 : 1.6;
      exhaustMaterial.opacity = reducedMotion ? .62 : .92;
      trails?.sample(state, plumes, EXHAUST_TRAIL.interceptorDrive);
    },
  };
  return {
    group,
    show(state, alpha, reducedMotion, trails) {
      group.visible = Boolean(state);
      if (!state) return;
      const look = INTERCEPTOR_LOOKS[state.phase] ?? INTERCEPTOR_LOOKS.patrol;
      const guard = Boolean(state.guardShip);
      group.position.lerpVectors(state.previousPosition, state.position, alpha);
      const pilot = state.pilotControlled ? state : state.combatPilot?.active ? state.combatPilot : null;
      if (pilot) {
        group.quaternion.slerpQuaternions(pilot.previousOrientation, pilot.orientation, alpha);
        showRecordedRcs ??= makeRcs(group, true);
        showRecordedRcs(pilot.rcsLevels, 0, reducedMotion, trails, state);
        showRcs(steering.set(0, 0, 0), 0, reducedMotion);
      } else {
        showRecordedRcs?.(null);
        // The interceptor mesh points along local -Z; Object3D.lookAt aims local +Z.
        direction.lerpVectors(state.previousDirection, state.direction, alpha);
        if (direction.lengthSq() < .001) direction.copy(state.direction);
        heading.copy(group.position).sub(direction);
        group.lookAt(heading);
        steering.copy(state.rcsTurn).applyQuaternion(inverse.copy(group.quaternion).invert());
        if (!reducedMotion) group.rotateZ(-.23 * steering.x);
        showRcs(steering, state.rcsBrake, reducedMotion, trails, state);
      }
      const guardColor = state.beamSuppression > 0 ? 0x547197 : 0x72b0ff;
      const screenColor = state.beamSuppression > 0 ? 0x91605d : look.color;
      lightMaterial.color.setHex(green ? lightColor : guard ? guardColor : screenColor);
      body.material.color.setHex(green ? 0xffffff : guard ? 0x74aeff : 0xff9887);
      wing.material.color.setHex(green ? 0x397d57 : guard ? 0x3f71c5 : 0x9b4f4c);
      beaconMaterial.color.copy(lightMaterial.color);
      exhaustMaterial.color.copy(lightMaterial.color);
      exhaustMaterial.opacity = look.intensity * (reducedMotion ? .74 : 1);
      const thrust = pilot ? (pilot.boostLevel > 0 ? 1.6 : 0) : look.thrust * Math.min(1, state.driveSpeed / 100);
      plumes.visible = thrust > 0;
      plumes.scale.z = (reducedMotion ? .68 : 1) * thrust;
      trails?.sample(state, plumes, EXHAUST_TRAIL.interceptorDrive);
    },
  };
}

function makeImpact() {
  const group = new THREE.Group();
  const marker = circle(9, CYAN, .1, group, 7.8);
  const center = circle(1.6, CYAN, .2, group);
  marker.material.depthTest = false;
  center.material.depthTest = false;
  marker.material.depthWrite = false;
  center.material.depthWrite = false;
  marker.renderOrder = 2;
  center.renderOrder = 2;
  const seed = seededRandom(2331);
  const breach = new THREE.Group();
  const outline = new THREE.Shape();
  for (let index = 0; index < 16; index++) {
    const angle = index / 16 * Math.PI * 2;
    const radius = .70 + seed() * .30;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    if (index === 0) outline.moveTo(x, y);
    else outline.lineTo(x, y);
  }
  outline.closePath();
  const scorch = new THREE.ShapeGeometry(outline);
  const lip = new THREE.Mesh(scorch, new THREE.MeshBasicMaterial({ color: 0x6a3e31, toneMapped: false }));
  const cavity = new THREE.Mesh(scorch, new THREE.MeshBasicMaterial({ color: 0x121017, toneMapped: false }));
  cavity.position.z = .01;
  cavity.scale.set(.81, .87, 1);
  breach.add(lip, cavity);
  breach.visible = false;
  const burst = makeImpactBurst();
  group.add(burst.group);
  group.visible = false;

  return {
    group, breach,
    update(time, color, reducedMotion, contact, hullDamage) {
      marker.material.color.setHex(color);
      center.material.color.setHex(color);
      breach.visible = hullDamage > 0;
      breach.scale.setScalar(5 + hullDamage * .10);
      burst.group.visible = contact && !reducedMotion;
      if (burst.group.visible) burst.update(time, color, false);
    },
  };
}

function makeImpactBurst() {
  const group = new THREE.Group();
  const billboard = new THREE.Group();
  group.add(billboard);
  const echo = circle(10.5, CYAN, .2, billboard, 10.05);
  echo.material.transparent = true;
  echo.material.depthWrite = false;
  const seed = seededRandom(2331);

  const blast = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { strength: { value: 0 } },
    vertexShader: `
      varying vec2 texturePoint;
      void main() {
        texturePoint = uv * 2.0 - 1.0;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float strength;
      varying vec2 texturePoint;
      void main() {
        float radius = length(texturePoint);
        float falloff = exp(-5.0 * radius * radius) * (1.0 - smoothstep(0.68, 1.0, radius));
        vec3 fire = mix(vec3(1.0, 0.21, 0.06), vec3(1.0, 0.91, 0.64), 1.0 - smoothstep(0.03, 0.60, radius));
        gl_FragColor = vec4(fire, falloff * strength);
      }
    `,
  }));
  blast.position.z = .6;
  billboard.add(blast);

  const velocities = Array.from({ length: 28 }, () => {
    const angle = seed() * Math.PI * 2;
    const radius = 12 + seed() * 49;
    return new THREE.Vector3(Math.cos(angle) * radius, Math.sin(angle) * radius, seed() * 48 - 24);
  });
  const geometry = new THREE.BufferGeometry();
  const positions = new THREE.BufferAttribute(new Float32Array(velocities.length * 3), 3);
  geometry.setAttribute('position', positions);
  const material = new THREE.PointsMaterial({ size: 1.55, transparent: true, depthWrite: false, toneMapped: false });
  const sparks = new THREE.Points(geometry, material);
  sparks.frustumCulled = false;
  group.add(sparks);

  const fragments = Array.from({ length: 20 }, (_, index) => {
    const angle = seed() * Math.PI * 2;
    const speed = 25 + seed() * 104;
    return {
      movement: new THREE.Vector3(Math.cos(angle) * speed, Math.sin(angle) * speed, (seed() - .5) * speed),
      size: index < 6 ? 10 + seed() * 10 : 2 + seed() * 6,
      spin: seed() * 11,
    };
  });
  const debris = new THREE.InstancedMesh(BOX,
    new THREE.MeshStandardMaterial({ transparent: true, depthWrite: false, roughness: .87 }), fragments.length);
  debris.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  debris.frustumCulled = false;
  const chunk = new THREE.Object3D();
  const color = new THREE.Color();
  const colors = [0x8b9aa8, 0x465766, 0xad836f];
  for (let index = 0; index < fragments.length; index++) {
    debris.setColorAt(index, color.setHex(colors[index % colors.length]));
  }

  group.add(debris);
  group.visible = false;

  return {
    group, billboard,
    update(time, color, destroyed, reducedMotion = false, radius = 0) {
      const motionTime = reducedMotion ? .30 : time;
      const flashDuration = destroyed ? .83 : .34;
      blast.visible = time < flashDuration;
      if (blast.visible) {
        const progress = time / flashDuration;
        const growth = motionTime / flashDuration;
        blast.scale.setScalar(destroyed ? 42 + growth * 67 : 12 + growth * 22);
        blast.material.uniforms.strength.value = (1 - progress) ** 2 * (reducedMotion ? .65 : destroyed ? 1.25 : .55);
      }
      const waveDuration = destroyed ? 1.25 : .66;
      echo.material.color.setHex(destroyed ? 0xff9e65 : color);
      echo.visible = !reducedMotion && time < waveDuration;
      echo.scale.setScalar(destroyed ? 2.3 + motionTime * 11.4 : .84 + motionTime * 3.8);
      echo.material.opacity = Math.max(0, 1 - time / waveDuration) * (destroyed ? .88 : .52);
      const sparkDuration = destroyed ? .96 : .49;
      sparks.visible = !reducedMotion && time < sparkDuration;
      material.color.setHex(destroyed ? 0xffba81 : color);
      material.opacity = Math.max(0, 1 - time / sparkDuration);
      material.size = destroyed ? 2.6 : 1.34;
      if (sparks.visible) {
        const spread = time * (destroyed ? 2.8 : .83);
        velocities.forEach((velocity, index) => positions.setXYZ(index, velocity.x * spread, velocity.y * spread, velocity.z * spread));
        positions.needsUpdate = true;
      }
      debris.visible = destroyed && time < BREAKUP_DURATION;
      if (debris.visible) {
        debris.count = Math.min(fragments.length, 5 + Math.round(radius / 40));
        debris.material.opacity = 1 - THREE.MathUtils.smoothstep(time, .83, BREAKUP_DURATION);
        for (let index = 0; index < debris.count; index++) {
          const fragment = fragments[index];
          chunk.position.copy(fragment.movement).multiplyScalar(.34 + motionTime);
          chunk.rotation.set(index + fragment.spin * motionTime, motionTime * (5 + index % 4), index * .54);
          chunk.scale.set(fragment.size * 1.62, fragment.size * .30, fragment.size * (index % 3 ? 1.28 : .46));
          chunk.updateMatrix();
          debris.setMatrixAt(index, chunk.matrix);
        }
        debris.instanceMatrix.needsUpdate = true;
      }
    },
  };
}

function makeBreakupView() {
  const group = new THREE.Group();
  const pool = [];

  function show(breakups = [], time = 0, camera, reducedMotion) {
    let count = 0;
    for (const breakup of breakups) {
      const age = Math.max(0, time - breakup.time);
      if (age >= BREAKUP_DURATION) continue;
      if (count === pool.length) {
        const burst = makeImpactBurst();
        pool.push(burst);
        group.add(burst.group);
      }
      const burst = pool[count++];
      burst.group.visible = true;
      burst.group.position.copy(breakup.position);
      if (!reducedMotion) burst.group.position.addScaledVector(breakup.velocity, age);
      burst.group.scale.setScalar(breakup.radius / 100);
      burst.billboard.quaternion.copy(camera.quaternion);
      burst.update(age, AMBER, true, reducedMotion, breakup.radius);
    }
    for (let index = count; index < pool.length; index++) pool[index].group.visible = false;
  }

  return { group, show };
}

function makeDebrisView() {
  const group = new THREE.Group();
  const placement = new THREE.Object3D();
  const center = new THREE.Vector3();
  const color = new THREE.Color();
  const hullColors = [0xb8b9c1, 0xa3b2c4, 0xc2b19c];
  const geometry = profileGeometry([1, 1, 1], HULL_PROFILES.armor, [PALE, STEEL, GRAPHITE, SLATE], .19);
  const hulls = new THREE.InstancedMesh(geometry,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .8, metalness: .23 }), MAX_DEBRIS);
  const ribs = new THREE.InstancedMesh(BOX,
    new THREE.MeshStandardMaterial({ roughness: .9, metalness: .2 }), 2 * MAX_DEBRIS);
  for (const mesh of [hulls, ribs]) {
    mesh.count = 0;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    group.add(mesh);
  }

  function show(pieces, alpha = 1) {
    group.visible = Boolean(pieces?.length);
    if (!group.visible) return;
    hulls.count = pieces.length;
    ribs.count = pieces.length * 2;
    for (const [index, piece] of pieces.entries()) {
      const { size, previousOrientation, orientation, variant } = piece;
      center.lerpVectors(piece.previousPosition, piece.position, alpha);
      placement.position.copy(center);
      placement.quaternion.slerpQuaternions(previousOrientation, orientation, alpha);
      placement.scale.copy(size);
      placement.updateMatrix();
      hulls.setMatrixAt(index, placement.matrix);
      hulls.setColorAt(index, color.setHex(hullColors[variant]));

      placement.position.set(0, size.y * .51, -size.z * .13).applyQuaternion(placement.quaternion).add(center);
      placement.scale.set(size.x * .82, size.y * .045, size.z * .085);
      placement.updateMatrix();
      ribs.setMatrixAt(index * 2, placement.matrix);
      ribs.setColorAt(index * 2, color.setHex(variant === 1 ? 0x8a9fb4 : RUST));
      placement.position.set(size.x * .07, size.y * .49, size.z * .17).applyQuaternion(placement.quaternion).add(center);
      placement.scale.set(size.x * .55, size.y * .09, size.z * .19);
      placement.updateMatrix();
      ribs.setMatrixAt(index * 2 + 1, placement.matrix);
      ribs.setColorAt(index * 2 + 1, color.setHex(GRAPHITE));
    }
    hulls.instanceMatrix.needsUpdate = true;
    hulls.instanceColor.needsUpdate = true;
    ribs.instanceMatrix.needsUpdate = true;
    ribs.instanceColor.needsUpdate = true;
  }

  show();
  return { group, show };
}

function makeSmokeView(haze) {
  const group = new THREE.Group();
  const geometry = new THREE.SphereGeometry(1, 24, 16);
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { fade: { value: 1 } },
    vertexShader: `
      varying vec3 surface;
      varying float facing;
      void main() {
        surface = position;
        vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
        facing = max(0.0, dot(normalize(normalMatrix * normal), normalize(-viewPosition.xyz)));
        gl_Position = projectionMatrix * viewPosition;
      }`,
    fragmentShader: `
      uniform float fade;
      varying vec3 surface;
      varying float facing;
      void main() {
        float wisps = sin(surface.x * 13.0 + surface.y * 10.0) * sin(surface.z * 14.0 - surface.y * 8.0);
        float folds = sin(surface.x * 7.0 - surface.z * 8.0 + wisps * 1.8);
        float opacity = smoothstep(0.0, 0.68, facing + wisps * 0.16 * facing);
        vec3 gray = vec3(0.51, 0.53, 0.55) + folds * 0.065 + wisps * 0.035;
        gl_FragColor = vec4(gray, fade * opacity * (0.9 + folds * 0.065));
      }`,
  });
  const meshes = [];
  const point = new THREE.Vector3();

  function show(clouds, camera, alpha = 1) {
    let count = 0;
    if (clouds?.length) {
      for (const cloud of clouds) {
        point.lerpVectors(cloud.previousPosition, cloud.position, alpha);
        if (point.distanceToSquared(camera.position) < cloud.radius ** 2) continue;
        if (!meshes[count]) {
          const mesh = new THREE.Mesh(geometry, material.clone());
          meshes.push(mesh);
          group.add(mesh);
        }
        const mesh = meshes[count++];
        mesh.position.copy(point);
        mesh.scale.setScalar(cloud.radius);
        mesh.material.uniforms.fade.value = smokeFade(cloud);
        mesh.visible = true;
      }
    }
    for (let index = count; index < meshes.length; index++) meshes[index].visible = false;
    const density = clouds?.length ? smokeDensityAt(clouds, camera.position) : 0;
    haze.hidden = density === 0;
    if (density > 0) haze.style.opacity = String(density * .9);
  }

  return { group, show };
}

function makeMineView() {
  const geometry = new THREE.IcosahedronGeometry(9, 0);
  const material = new THREE.MeshBasicMaterial({ toneMapped: false });
  const mesh = new THREE.InstancedMesh(geometry, material, MINE_LIMIT);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.count = 0;
  const pose = new THREE.Object3D();
  const color = new THREE.Color();

  function show(mines = [], time = 0, alpha = 1, reducedMotion = false) {
    mesh.count = mines.length;
    if (!mesh.count) return;
    const pulse = reducedMotion ? 1 : .62 + .38 * Math.sin(time * 7) ** 2;
    for (const [index, mine] of mines.entries()) {
      const armed = time >= mine.field.armedAt;
      pose.position.lerpVectors(mine.previousPosition, mine.position, alpha);
      pose.updateMatrix();
      mesh.setMatrixAt(index, pose.matrix);
      mesh.setColorAt(index, color.setHex(armed ? 0xd9ef83 : 0x7a9165).multiplyScalar(armed ? pulse : 1));
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
  }

  return { mesh, show };
}

export function createScene(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.13;
  renderer.setClearColor(0x060a14);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(56, 1, FLIGHT_CAMERA_NEAR, FLIGHT_CAMERA_FAR);
  const previewCamera = new THREE.PerspectiveCamera(34, 1, .1, 60000);
  const shipViews = new Map();
  const sky = makeSky();
  const torpedo = makeTorpedo();
  const latchHull = profileGeometry([3.25, 2.9, 13.4], [
    [-.5, .17, .17], [-.27, .86, .86], [-.08, 1, 1], [.34, 1, 1], [.5, .72, .72],
  ], [SLATE, PALE, GRAPHITE, LATCH_GLOW], .28);
  const latchHullMaterial = new THREE.MeshStandardMaterial({ roughness: .65, vertexColors: true });
  const latchPlume = makePlumeGeometry(1.45, 7);
  const latchPlumeMaterial = new THREE.MeshBasicMaterial({
    color: LATCH_GLOW, vertexColors: true, toneMapped: false, transparent: true,
    opacity: .82, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const beamView = makeBeamView();
  const auxiliaryBeamViews = Array.from({ length: BATTLESHIP.beamSalvo }, () => makeBeamView(0xffadb8, 0xff335c));
  const bowBeamView = makeBeamView(0xffe8f7, 0xff42ad, BATTLESHIP.bowBeam.radius, 26);
  const combat = makeCombatEffects();
  const debrisView = makeDebrisView();
  const smokeView = makeSmokeView(document.getElementById('smoke-haze'));
  const mineView = makeMineView();
  const breakupView = makeBreakupView();
  const schoolGuide = new THREE.Group();
  const guideMaterial = new THREE.MeshBasicMaterial({ color: CYAN, side: THREE.DoubleSide, toneMapped: false });
  const guideStripeMaterial = new THREE.MeshBasicMaterial({ color: 0xffe4b8, toneMapped: false });
  const guideRing = new THREE.RingGeometry(.91, 1, 32);
  schoolGuide.add(new THREE.Mesh(guideRing, guideMaterial));
  const guideStripe = new THREE.Mesh(BOX, guideStripeMaterial);
  guideStripe.position.y = 1.04;
  guideStripe.scale.set(.38, .19, .07);
  schoolGuide.add(guideStripe);
  const schoolHeading = new THREE.Group();
  schoolHeading.add(new THREE.Mesh(guideRing, new THREE.MeshBasicMaterial({
    color: CYAN, transparent: true, opacity: .45, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
  })), guideStripe.clone());
  const schoolBankReference = new THREE.Mesh(BOX, new THREE.MeshBasicMaterial({ color: CYAN, toneMapped: false }));
  schoolBankReference.scale.set(.1, .22, .07);
  schoolHeading.add(schoolBankReference);
  schoolHeading.scale.setScalar(11);
  schoolGuide.visible = schoolHeading.visible = false;
  const interceptorViews = [];
  const greenInterceptorViews = [];
  const interceptorBeamViews = [];
  const interceptorPreviewBounds = new THREE.Sphere(new THREE.Vector3(), 11);
  const interceptorPreview = {
    position: new THREE.Vector3(), previousPosition: new THREE.Vector3(),
    direction: new THREE.Vector3(), previousDirection: new THREE.Vector3(), rcsTurn: new THREE.Vector3(),
    rcsBrake: 0, driveSpeed: 0, phase: 'patrol',
  };
  const wingViews = new Map();
  let playerBattleship;
  let playerInterceptor;
  let playerBowBeam;
  let cameraSubject;
  const exhaustTrails = makeExhaustTrails();
  const impact = makeImpact();
  scene.add(sky.group, sky.dust, torpedo.group, beamView.group, bowBeamView.group,
    ...auxiliaryBeamViews.map(({ group }) => group),
    combat.group, debrisView.group, smokeView.group, mineView.mesh, breakupView.group, exhaustTrails.mesh, impact.group, impact.breach);
  scene.add(schoolGuide, schoolHeading);
  scene.add(new THREE.HemisphereLight(0xd9e9f7, 0x4b647c, 1.64));
  const daylight = new THREE.DirectionalLight(0xcfedff, 2.85);
  daylight.position.set(170, 240, 140);
  const rim = new THREE.DirectionalLight(0x9ccbf0, 1.50);
  rim.position.set(-225, 80, -280);
  const reflected = new THREE.DirectionalLight(0x7396af, 1.42);
  reflected.position.set(70, -150, 250);
  scene.add(daylight, rim, reflected);

  const torpedoBounds = new THREE.Sphere(new THREE.Vector3(0, 0, -.55), 9.1);

  function ownBattleshipView() {
    if (!playerBattleship) {
      playerBattleship = makeShip(BATTLESHIP, { mistShield: true });
      playerBattleship.previewBounds = playerBattleship.bounds.getBoundingSphere(new THREE.Sphere());
      scene.add(playerBattleship.group);
    }
    return playerBattleship;
  }

  function ownInterceptorView() {
    if (!playerInterceptor) {
      const craft = makeInterceptor(true);
      const beam = makeBeamView(0xd2ffe2, 0x57ff82, .72, 1.7);
      scene.add(craft.group, beam.group);
      playerInterceptor = { ...craft, beam, previewBounds: interceptorPreviewBounds };
    }
    return playerInterceptor;
  }

  function showAuxiliaryBeam(beam, slot) {
    if (slot === auxiliaryBeamViews.length) {
      const view = makeBeamView(0xffadb8, 0xff335c);
      auxiliaryBeamViews.push(view);
      scene.add(view.group);
    }
    const view = auxiliaryBeamViews[slot];
    view.setColors(beam.intercept ? 0xe7f5ff : 0xffadb8, beam.intercept ? 0x539bff : 0xff335c);
    view.show(beam);
  }

  function showShipBeams(state) {
    let slot = 0;
    let bowBeam;
    for (const warship of state?.warships ?? []) {
      if (!isActiveWarship(warship)) continue;
      bowBeam ??= warship.bowDefense?.beam;
      for (const beam of warship.beamDefense?.beams ?? []) showAuxiliaryBeam(beam, slot++);
      for (const beam of warship.beamDefense?.intercepts ?? []) showAuxiliaryBeam(beam, slot++);
    }
    for (const beam of state?.capital?.beamDefense?.intercepts ?? []) showAuxiliaryBeam(beam, slot++);
    for (; slot < auxiliaryBeamViews.length; slot++) auxiliaryBeamViews[slot].show(null);
    bowBeamView.show(bowBeam);
    const ownBeam = state?.capital?.bowDefense.beam;
    if (ownBeam && !playerBowBeam) {
      playerBowBeam = makeBeamView(0xe3edff, 0x886aff, 16, 24, .13);
      scene.add(playerBowBeam.group);
    }
    playerBowBeam?.show(ownBeam);
  }

  function ensureInterceptorViews(views, count, green) {
    while (views.length < count) {
      const view = makeInterceptor(green, false);
      views.push(view);
      scene.add(view.group);
    }
  }

  function showInterceptors(interceptors, alpha, reducedMotion, beamShooter, trails, allies, hiddenFighter) {
    ensureInterceptorViews(interceptorViews, interceptors?.length ?? 0, false);
    ensureInterceptorViews(greenInterceptorViews, allies?.length ?? 0, true);
    for (const [index, view] of interceptorViews.entries()) view.show(interceptors?.[index], alpha, reducedMotion, trails);
    for (const [index, view] of greenInterceptorViews.entries()) {
      const fighter = allies?.[index];
      view.show(fighter, alpha, reducedMotion, trails);
      if (fighter && fighter === hiddenFighter) view.group.visible = false;
    }
    let slot = 0;
    for (const interceptor of allies?.length ? [...(interceptors ?? []), ...allies] : interceptors ?? []) {
      if (!interceptor.beam || (beamShooter !== undefined && interceptor !== beamShooter)) continue;
      if (slot === interceptorBeamViews.length) {
        const view = makeBeamView(0xffa49c, 0xff4a5c, 1.05, 2.6);
        interceptorBeamViews.push(view);
        scene.add(view.group);
      }
      const view = interceptorBeamViews[slot++];
      if (interceptor.team === 'green') view.setColors(0xd2ffe2, 0x57ff82);
      else if (interceptor.guardShip) view.setColors(0xcde9ff, 0x489bff);
      else view.setColors(0xffa49c, 0xff4a5c);
      view.show(interceptor.beam, interceptor === hiddenFighter, camera.up, 7);
    }
    for (; slot < interceptorBeamViews.length; slot++) interceptorBeamViews[slot].show(null);
  }

  function warshipView(index, type) {
    const views = index === 0 ? shipViews : wingViews;
    const key = index === 0 ? type : `${index}/${type.id}`;
    if (!views.has(key)) {
      const view = makeShip(type);
      views.set(key, view);
      scene.add(view.group);
    }
    return views.get(key);
  }

  function hideWarships() {
    for (const view of shipViews.values()) view.group.visible = false;
    for (const view of wingViews.values()) view.group.visible = false;
  }

  function showLatch(view, latch, burnVisible = true, trails) {
    const active = latch?.remaining > 0;
    if (active && !view.latch) {
      const group = new THREE.Group();
      const body = new THREE.Mesh(latchHull, latchHullMaterial);
      body.position.z = 6.5;
      const plume = new THREE.Mesh(latchPlume, latchPlumeMaterial);
      plume.position.z = 13;
      plume.scale.set(1.75, 1.75, 5);
      group.add(body, plume);
      view.group.add(group);
      view.latch = { group, plume };
    }
    if (!view.latch) return;
    const { group, plume } = view.latch;
    group.visible = active;
    if (active) {
      group.position.copy(latch.anchor);
      group.quaternion.copy(latch.orientation);
      plume.visible = burnVisible;
      trails?.sample(latch, plume, EXHAUST_TRAIL.torpedoDrive);
    }
  }

  function showWarships(state, alpha, reducedMotion, focus = null, zoomed = false, trails) {
    hideWarships();
    const detailRange = state.warships.length <= 3 ? Infinity : (zoomed ? 3600 : 1800) ** 2;
    for (const [index, warship] of state.warships.entries()) {
      const view = warshipView(index, warship.ship);
      view.group.visible = isActiveWarship(warship);
      if (!view.group.visible && warship !== focus) continue;
      const pose = warship.scout;
      view.group.position.lerpVectors(pose.previousPosition, pose.position, alpha);
      view.group.quaternion.slerpQuaternions(pose.previousOrientation, pose.orientation, alpha);
      view.weaponDetails.visible = focus ? warship === focus : view.group.position.distanceToSquared(state.position) <= detailRange;
      if (!view.group.visible) continue;
      view.showDrive(focus ? null : pose, reducedMotion, trails);
      if (view.weaponDetails.visible) view.showDefense(warship, !focus);
      view.showShield(warship.shield, focus ? 0 : undefined);
      view.showBay(warship.bayShutter);
      view.showDamage(warship.scoutDamage);
      view.showModuleDamage(warship);
      showLatch(view, warship.latch, true, trails);
    }
  }

  const garageAnchor = new THREE.Vector3(0, 23, -45);
  const pose = new THREE.Vector3();
  const orientation = new THREE.Quaternion();
  const bridgePosition = new THREE.Vector3();
  const bridgeForward = new THREE.Vector3();
  const bridgeUp = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const localUp = new THREE.Vector3();
  const transport = new THREE.Quaternion();
  const cameraUp = new THREE.Vector3();
  const lastForward = new THREE.Vector3();
  const desiredUp = new THREE.Vector3();
  const chaseOffset = new THREE.Vector3();
  const desiredOffset = new THREE.Vector3();
  const wideChaseOffset = new THREE.Vector3(0, WIDE_CHASE_HEIGHT, WIDE_CHASE_DISTANCE);
  const wideChaseAngles = new THREE.Spherical().setFromVector3(wideChaseOffset);
  const aim = new THREE.Vector3();
  const projected = new THREE.Vector3();
  const cameraRelative = new THREE.Vector3();
  const surfaceNormal = new THREE.Vector3();
  const worldTargetNormal = new THREE.Vector3();
  const scratch = new THREE.Vector3();
  const direction = new THREE.Vector3();
  let width = 0;
  let height = 0;
  let pixelRatio = 0;
  let viewMode = '';
  let garageFrame;
  const garageModels = [];
  const previewBox = new THREE.Box3();
  const previewCenter = new THREE.Vector3();
  const previewRight = new THREE.Vector3();
  const pickRay = new THREE.Raycaster();
  const pickPosition = new THREE.Vector2();
  let overviewViewport;
  let activeResult = null;

  function resize() {
    const nextWidth = Math.max(1, canvas.clientWidth);
    const nextHeight = Math.max(1, canvas.clientHeight);
    const nextRatio = Math.min(window.devicePixelRatio || 1, 1.5, 2560 / nextWidth, 1600 / nextHeight);
    if (nextWidth === width && nextHeight === height && nextRatio === pixelRatio) return;
    width = nextWidth;
    height = nextHeight;
    pixelRatio = nextRatio;
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height, false);
    sky.stars.material.uniforms.pixelRatio.value = pixelRatio;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }

  function render() {
    sky.group.position.copy(camera.position);
    camera.updateMatrixWorld();
    renderer.render(scene, camera);
  }

  function clearOffset(fov, near = FLIGHT_CAMERA_NEAR, far = FLIGHT_CAMERA_FAR) {
    if (camera.view?.enabled) camera.clearViewOffset();
    if (camera.fov !== fov || camera.near !== near || camera.far !== far) {
      camera.fov = fov;
      camera.near = near;
      camera.far = far;
      camera.updateProjectionMatrix();
    }
  }

  function resetFlight(replayOpeningOrientation) {
    schoolGuide.visible = schoolHeading.visible = false;
    exhaustTrails.reset();
    cameraSubject = undefined;
    viewMode = '';
    activeResult = null;
    lastForward.set(0, 0, 0);
    if (replayOpeningOrientation) {
      wideChaseOffset.copy(FORWARD).applyQuaternion(replayOpeningOrientation);
      wideChaseOffset.y = 0;
      if (wideChaseOffset.lengthSq() < 1e-6) wideChaseOffset.copy(FORWARD);
      wideChaseOffset.normalize().multiplyScalar(-WIDE_CHASE_DISTANCE).addScaledVector(UP, WIDE_CHASE_HEIGHT);
      wideChaseAngles.setFromVector3(wideChaseOffset);
    }
    hideWarships();
    if (playerBattleship) playerBattleship.group.visible = false;
    if (playerInterceptor) {
      playerInterceptor.group.visible = false;
      playerInterceptor.beam.show(null);
    }
    impact.group.visible = false;
    impact.breach.visible = false;
    beamView.show(null);
    showShipBeams();
    combat.show();
    debrisView.show();
    smokeView.show();
    mineView.show();
    breakupView.show();
    showInterceptors();
  }

  function renderPreview({ viewport, orbit: { yaw, pitch, zoom } }) {
    const left = Math.max(0, Math.floor(viewport.left));
    const right = Math.min(width, Math.ceil(viewport.right));
    const top = Math.max(0, Math.floor(viewport.top));
    const bottom = Math.min(height, Math.ceil(viewport.bottom));
    if (right <= left || bottom <= top) return;

    previewCamera.aspect = viewport.width / viewport.height;
    previewCamera.updateProjectionMatrix();
    const tangentY = Math.tan(THREE.MathUtils.degToRad(previewCamera.fov / 2)) * .88;
    const tangentX = tangentY * previewCamera.aspect;
    const sinYaw = Math.sin(yaw);
    const cosYaw = Math.cos(yaw);
    const cosPitch = Math.cos(pitch);
    const sinPitch = Math.sin(pitch);
    direction.set(sinYaw * cosPitch, sinPitch, cosYaw * cosPitch);
    previewCamera.up.set(-sinYaw * sinPitch, cosPitch, -cosYaw * sinPitch);
    previewRight.crossVectors(previewCamera.up, direction);
    previewBox.makeEmpty();
    for (const { bounds: { center, radius } } of garageModels) {
      previewBox.expandByPoint(scratch.setScalar(-radius).add(center));
      previewBox.expandByPoint(scratch.setScalar(radius).add(center));
    }
    previewBox.getCenter(previewCenter);
    let fitDistance = 0;
    let clearance = 0;
    for (const { bounds: { center, radius } } of garageModels) {
      scratch.subVectors(center, previewCenter);
      const depth = scratch.dot(direction);
      const horizontal = (Math.abs(scratch.dot(previewRight)) + radius * Math.hypot(1, tangentX)) / tangentX;
      const vertical = (Math.abs(scratch.dot(previewCamera.up)) + radius * Math.hypot(1, tangentY)) / tangentY;
      fitDistance = Math.max(fitDistance, depth + Math.max(horizontal, vertical));
      clearance = Math.max(clearance, depth + 1.2 * radius);
    }
    previewCamera.position.copy(previewCenter).addScaledVector(direction, Math.max(fitDistance / zoom, clearance));
    previewCamera.lookAt(previewCenter);
    previewCamera.updateMatrixWorld();

    renderer.setViewport(viewport.left, height - viewport.bottom, viewport.width, viewport.height);
    renderer.setScissor(left, height - bottom, right - left, bottom - top);
    renderer.render(scene, previewCamera);
  }

  function addGarageModel(group, modelBounds, index) {
    group.visible = true;
    const bounds = modelBounds.clone();
    // Hull bounds already include the ship's model scale.
    bounds.center.applyQuaternion(group.quaternion).add(group.position);
    garageModels.push({ group, bounds, index });
  }

  function showGarageFleet(fleet, selected) {
    for (const [index, target] of fleet.entries()) {
      if (selected === null ? target.status : index !== selected) continue;
      if (target.team) {
        const green = target.team === 'green';
        const views = green ? greenInterceptorViews : interceptorViews;
        ensureInterceptorViews(views, target.slot + 1, green);
        const view = views[target.slot];
        if (selected === null) interceptorPreview.position.fromArray(target.offset);
        else interceptorPreview.position.set(0, 0, 0);
        interceptorPreview.previousPosition.copy(interceptorPreview.position);
        interceptorPreview.direction.set(0, 0, green ? -1 : 1);
        interceptorPreview.previousDirection.copy(interceptorPreview.direction);
        view.show(interceptorPreview, 1, true);
        addGarageModel(view.group, interceptorPreviewBounds, index);
        continue;
      }
      const { ship, warship } = target;
      const view = warshipView(index, ship);
      const { group } = view;
      if (selected !== null) {
        group.position.set(0, 0, 0);
        group.quaternion.identity();
      } else if (warship) {
        group.position.copy(warship.scout.position);
        group.quaternion.copy(warship.scout.orientation);
      } else {
        group.position.fromArray(target.offset);
        group.quaternion.identity();
      }
      view.weaponDetails.visible = selected !== null || fleet.length === 1;
      view.showDrive(null);
      view.showDefense(warship, false);
      view.showShield(selected === null ? null : warship?.shield, 0);
      view.showBay(warship?.bayShutter);
      view.showDamage(warship?.scoutDamage ?? 0);
      view.showModuleDamage(warship);
      showLatch(view, warship?.latch, false);
      view.previewBounds ??= view.bounds.getBoundingSphere(new THREE.Sphere());
      addGarageModel(group, view.previewBounds, index);
    }
  }

  function pickGarageShip(clientX, clientY) {
    if (viewMode !== 'garage' || !overviewViewport) return null;
    const { left, top, width, height } = overviewViewport;
    pickPosition.set((clientX - left) / width * 2 - 1, 1 - (clientY - top) / height * 2);
    if (Math.abs(pickPosition.x) > 1 || Math.abs(pickPosition.y) > 1) return null;
    pickRay.setFromCamera(pickPosition, previewCamera);
    let best = Infinity;
    let selected = null;
    for (const { group, bounds, index } of garageModels) {
      if (!pickRay.ray.intersectsSphere(bounds)) continue;
      const hit = pickRay.intersectObject(group, true).find(({ object }) => {
        for (let part = object; part !== group; part = part.parent) if (!part.visible) return false;
        return true;
      });
      if (hit && hit.distance < best) {
        best = hit.distance;
        selected = index;
      }
    }
    return selected;
  }

  function renderGarage(profile, preview, fleet, mode, selected) {
    schoolGuide.visible = schoolHeading.visible = false;
    resize();
    const { viewport, orbit } = preview;
    const frame = [profile, fleet, mode, selected, width, height, pixelRatio,
      viewport.left, viewport.top, viewport.width, viewport.height, orbit.yaw, orbit.pitch, orbit.zoom];
    if (viewMode === 'garage' && garageFrame && frame.every((value, index) => value === garageFrame[index])) return;
    garageFrame = frame;
    viewMode = 'garage';
    overviewViewport = null;
    garageModels.length = 0;
    hideWarships();
    torpedo.group.visible = false;
    if (playerBattleship) playerBattleship.group.visible = false;
    if (playerInterceptor) {
      playerInterceptor.group.visible = false;
      playerInterceptor.beam.show(null);
    }
    torpedo.group.position.set(0, 0, 0);
    torpedo.group.quaternion.identity();
    torpedo.updateRcs(null);
    showCraft(profile);
    beamView.show(null);
    showShipBeams();
    combat.show();
    debrisView.show();
    smokeView.show();
    mineView.show();
    breakupView.show();
    showInterceptors();
    exhaustTrails.mesh.visible = false;
    impact.group.visible = false;
    impact.breach.visible = false;
    sky.dust.visible = false;

    renderer.setViewport(0, 0, width, height);
    previewCamera.aspect = width / height;
    previewCamera.updateProjectionMatrix();
    previewCamera.position.set(0, 0, 0);
    previewCamera.up.copy(UP);
    previewCamera.lookAt(FORWARD);
    sky.group.position.set(0, 0, 0);
    renderer.render(scene, previewCamera);
    renderer.clearDepth();
    if (viewport.width <= 0 || viewport.height <= 0 || viewport.bottom <= 0 || viewport.top >= height) return;

    renderer.autoClear = false;
    renderer.setScissorTest(true);
    sky.group.visible = false;
    if (mode === 'fleet') showGarageFleet(fleet, selected);
    else if (profile.ship) {
      const own = ownBattleshipView();
      own.group.position.set(0, 0, 0);
      own.group.quaternion.identity();
      own.weaponDetails.visible = true;
      own.showDamage(0);
      own.showModuleDamage();
      own.showShield(null);
      own.showDefense(null);
      own.showDrive(null);
      addGarageModel(own.group, own.previewBounds, null);
    } else if (profile.interceptor) {
      const own = ownInterceptorView();
      own.group.position.set(0, 0, 0);
      own.group.quaternion.identity();
      own.showDrive(null);
      addGarageModel(own.group, own.previewBounds, null);
    } else addGarageModel(torpedo.group, torpedoBounds, null);
    if (garageModels.length) {
      renderPreview(preview);
      if (mode === 'fleet' && selected === null) overviewViewport = viewport;
    }
    sky.group.visible = true;
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, width, height);
    renderer.autoClear = true;
  }

  function showCraft(profile, boostLevel = 0) {
    const isScatter = profile.id === 'scatter';
    torpedo.gunKit.visible = Boolean(profile.weapon);
    torpedo.singleMuzzle.visible = !isScatter;
    torpedo.scatterMuzzle.visible = isScatter;
    torpedo.trim.color.setHex(profile.id === 'beam' ? PULSE : isScatter ? 0xc0a2ff :
      profile.id === 'emi' ? 0xaeb4ff : profile.id === 'flak' ? 0xff9267 : profile.id === 'nuclear' ? CORAL :
        profile.id === 'smoke' ? 0xc2c7cb : profile.id === 'mine' ? 0xd9ef83 :
          profile.id === 'latch' ? LATCH_GLOW : profile.id === 'cannon' ? AMBER : CYAN);
    torpedo.exhaust.color.setHex(profile.id === 'nuclear' ? 0xffa166 : 0x63ddff);
    torpedo.plume.visible = boostLevel > 0;
    torpedo.plume.scale.z = boostLevel === 2 ? 3.6 : 2.2;
  }

  function orbitWideChase(yaw, pitch) {
    wideChaseAngles.theta += yaw;
    wideChaseAngles.phi = THREE.MathUtils.clamp(wideChaseAngles.phi + pitch, .12, Math.PI - .12);
    wideChaseOffset.setFromSpherical(wideChaseAngles);
  }

  function zoomWideChase(scale, arenaRadius) {
    const verticalHalfAngle = THREE.MathUtils.degToRad(camera.fov / 2);
    const horizontalHalfAngle = Math.atan(Math.tan(verticalHalfAngle) * camera.aspect);
    const maxDistance = (2 * arenaRadius + WIDE_CHASE_FRAME_MARGIN) / Math.sin(Math.min(verticalHalfAngle, horizontalHalfAngle));
    wideChaseAngles.radius = THREE.MathUtils.clamp(wideChaseAngles.radius * scale, WIDE_CHASE_MIN_DISTANCE, maxDistance);
    wideChaseOffset.setFromSpherical(wideChaseAngles);
  }

  function renderFlight(state, view, dt, alpha, reducedMotion, zoomed) {
    resize();
    const noseView = view === 'nose';
    const bridgeView = view === 'bridge';
    const wideChase = view === 'wide-chase';
    const fov = noseView || bridgeView ? 66 : wideChase ? 64 : 57;
    const zoomFov = 2 * Math.atan(Math.tan(fov * Math.PI / 360) / 2) * 180 / Math.PI;
    const near = wideChase ? Math.max(FLIGHT_CAMERA_NEAR, wideChaseAngles.radius / 1000) : FLIGHT_CAMERA_NEAR;
    const far = wideChase ? Math.max(FLIGHT_CAMERA_FAR,
      wideChaseAngles.radius + 2 * state.mission.boundaryRadius + WIDE_CHASE_FRAME_MARGIN) : FLIGHT_CAMERA_FAR;
    clearOffset(zoomed ? zoomFov : fov, near, far);
    impact.group.visible = false;
    impact.breach.visible = false;
    const fighter = state.profile.interceptor ? ownInterceptorView() : null;
    const subject = state.dogfight?.followed ?? state;
    if (subject !== cameraSubject) {
      lastForward.set(0, 0, 0);
      viewMode = '';
      cameraSubject = subject;
    }
    torpedo.group.visible = !state.capital && !fighter && !noseView;
    sky.dust.visible = !reducedMotion;
    const blend = THREE.MathUtils.clamp(alpha, 0, 1);
    const school = state.school;
    schoolGuide.visible = Boolean(school?.guide);
    schoolHeading.visible = Boolean(school?.headingGuide);
    if (schoolHeading.visible) {
      schoolHeading.position.copy(school.headingGuide);
      schoolHeading.quaternion.copy(school.guideOrientation);
      schoolBankReference.position.set(.78 * Math.sin(school.bankError), .78 * Math.cos(school.bankError), .05);
      schoolBankReference.rotation.z = -school.bankError;
      guideStripeMaterial.color.setHex(school.bankAligned ? 0xc7ffb3 : 0xffe4b8);
    }
    if (schoolGuide.visible) {
      schoolGuide.position.copy(school.guide);
      schoolGuide.quaternion.copy(school.guideOrientation);
      schoolGuide.scale.setScalar(school.radius);
      const guideReady = school.bankAligned || (school.index === 0 && school.heldFor > 0);
      guideMaterial.color.setHex(guideReady ? PULSE : schoolHeading.visible ? AMBER : CYAN);
      guideStripe.visible = schoolHeading.visible;
    }
    const elapsed = Math.min(.05, dt);
    exhaustTrails.begin(state.time);
    showWarships(state, blend, reducedMotion, null, zoomed, exhaustTrails);
    pose.lerpVectors(subject.previousPosition, subject.position, blend);
    orientation.slerpQuaternions(subject.previousOrientation, subject.orientation, blend);
    const own = state.capital ? ownBattleshipView() : null;
    if (own) {
      battleshipSight(pose, orientation, state.capital.sight, bridgePosition, bridgeForward, bridgeUp);
      own.group.visible = true;
      own.group.position.copy(pose);
      own.group.quaternion.copy(orientation);
      own.weaponDetails.visible = true;
      own.showDamage(100 * (1 - state.integrity / state.maxIntegrity));
      own.showModuleDamage(state.capital);
      own.showDefense(state.capital);
      own.showDrive(state.capital.scout, reducedMotion, exhaustTrails);
    }
    forward.copy(FORWARD).applyQuaternion(orientation);
    localUp.copy(UP).applyQuaternion(orientation);
    desiredUp.copy(localUp);
    if (reducedMotion) {
      desiredUp.copy(UP).addScaledVector(forward, -forward.y);
      if (desiredUp.lengthSq() < .12) {
        desiredUp.copy(lastForward.lengthSq() > 0 ? cameraUp : localUp);
        desiredUp.addScaledVector(forward, -desiredUp.dot(forward));
      }
      desiredUp.normalize();
    }

    if (lastForward.lengthSq() === 0) {
      cameraUp.copy(desiredUp);
    } else {
      cameraUp.applyQuaternion(transport.setFromUnitVectors(lastForward, forward));
      const cross = scratch.crossVectors(cameraUp, desiredUp);
      const turn = Math.atan2(forward.dot(cross), cameraUp.dot(desiredUp));
      cameraUp.applyAxisAngle(forward, turn * (1 - Math.exp(-elapsed * (noseView ? 11 : 6))));
    }
    lastForward.copy(forward);

    camera.up.copy(cameraUp);
    if (bridgeView) {
      camera.position.copy(bridgePosition);
      camera.up.copy(bridgeUp);
      aim.copy(bridgePosition).add(bridgeForward);
    } else if (noseView) {
      camera.position.copy(pose).addScaledVector(forward, fighter ? 9 : 2.3);
      aim.copy(camera.position).add(forward);
    } else if (wideChase) {
      camera.up.copy(UP);
      camera.position.copy(pose).add(wideChaseOffset);
      aim.copy(pose);
    } else {
      if (state.capital?.sight.lower) camera.up.negate();
      desiredOffset.copy(camera.up).multiplyScalar(state.capital ? 420 : fighter ? 11 : 8.2)
        .addScaledVector(forward, state.capital ? -1810 : fighter ? -44 : -30);
      if (viewMode !== 'chase') chaseOffset.copy(desiredOffset);
      chaseOffset.lerp(desiredOffset, 1 - Math.exp(-elapsed * 11));
      camera.position.copy(pose).add(chaseOffset);
      let hull = null;
      for (const [index, warship] of state.warships.entries()) {
        const { group } = warshipView(index, warship.ship);
        if (!group.visible) continue;
        const blocked = traceHull(pose, camera.position, .65, group.position, group.quaternion, warship.ship, warship.bayShutter?.closed);
        if (blocked !== null && (hull === null || blocked < hull)) hull = blocked;
      }
      const cover = traceDebris(state.debris, pose, camera.position, .65);
      const contact = cover && (hull === null || cover.fraction < hull) ? cover.fraction : hull;
      if (contact !== null) camera.position.copy(pose).addScaledVector(chaseOffset, Math.max(.025, contact - .045));
      if (state.capital) aim.copy(bridgePosition).addScaledVector(bridgeForward, state.capital.sight.distance);
      else aim.copy(pose).addScaledVector(forward, 44);
    }
    viewMode = view;
    camera.lookAt(aim);
    if (own) {
      const { shield } = state.capital;
      own.showShield(shield, reducedMotion ? 0 : state.time, shieldContains(camera.position, shield, pose, orientation));
    }

    if (fighter) {
      const ownInFight = !state.dogfight || state.dogfight.green.includes(state);
      const ownNose = subject === state && noseView;
      fighter.group.visible = ownInFight && !ownNose;
      fighter.group.position.lerpVectors(state.previousPosition, state.position, blend);
      fighter.group.quaternion.slerpQuaternions(state.previousOrientation, state.orientation, blend);
      fighter.showDrive(ownInFight ? state : null, reducedMotion, exhaustTrails);
      fighter.beam.show(ownInFight ? state.weapon.beam : null, ownNose, camera.up, 7);
    } else {
      torpedo.group.position.copy(pose);
      torpedo.group.quaternion.copy(orientation);
      showCraft(state.profile, state.boostLevel);
      beamView.show(state.weapon?.beam, noseView, camera.up);
      if (!own) {
        torpedo.updateRcs(state.rcsLevels, state.weapon?.recoil, reducedMotion, exhaustTrails, state);
        exhaustTrails.sample(state, torpedo.plume, EXHAUST_TRAIL.torpedoDrive);
      }
    }
    showShipBeams(state);
    combat.show(state, camera, blend, undefined, reducedMotion);
    debrisView.show(state.debris, blend);
    smokeView.show(state.smoke, camera, blend);
    mineView.show(state.mines, state.time, blend, reducedMotion);
    breakupView.show(state.breakups, state.time, camera, reducedMotion);
    const hiddenOwner = noseView ? subject : bridgeView ? state.capital?.scout : null;
    showInterceptors(state.interceptors, blend, reducedMotion, undefined, exhaustTrails,
      state.dogfight?.green.filter((member) => member !== state), noseView ? subject : null);
    exhaustTrails.end(reducedMotion, hiddenOwner);
    render();
  }

  function renderDebrief(state, timeSince, reducedMotion) {
    resize();
    schoolGuide.visible = schoolHeading.visible = false;
    const result = state.result;
    if (!result) return;
    if (state.dogfight) {
      renderDogfightDebrief(state, timeSince, reducedMotion);
      return;
    }
    if (playerBattleship) playerBattleship.group.visible = false;
    if (playerInterceptor) {
      playerInterceptor.group.visible = false;
      playerInterceptor.beam.show(null);
    }
    debrisView.show(state.debris);
    beamView.show(null);
    showShipBeams();
    if (result.kind === 'bow-beam' && timeSince < .8) bowBeamView.show(result.warship.bowDefense?.beam);
    const focus = result.warship;
    showWarships(state, 1, reducedMotion, focus);
    const scout = warshipView(state.warships.indexOf(focus), focus.ship);
    const emi = result.kind.startsWith('emi-');
    const mineDeployment = result.kind === 'mine-deployed';
    const shieldHit = result.kind === 'shield' || result.kind === 'shield-overload' || result.kind === 'emi-shield' || result.kind === 'emi-blocked';
    scout.showShield(focus.shield, shieldHit ? Math.max(0, .24 - timeSince * .55) : 0);
    const interceptor = result.interceptor;
    const intercepted = Boolean(interceptor);
    const hullDamage = result.hullDamage ?? 0;
    const destroyed = focus.defeated;
    const scoutHit = result.kind === 'hull' || result.kind === 'target' || result.kind === 'latch';
    const impactDamage = scoutHit ? result.launchDamage : 0;
    const contact = intercepted || scoutHit || emi ||
      ['crash', 'debris', 'debris-strike', 'detonation', 'rapid-cannon', 'heavy-cannon', 'ship-flak', 'scatter', 'ship-beam', 'bow-beam', 'point-defense', 'shield', 'shield-overload'].includes(result.kind);
    const fuelExhausted = result.kind === 'fuel';
    if (contact || fuelExhausted || mineDeployment) {
      camera.fov = 52;
      const narrow = width <= 575;
      camera.setViewOffset(width, height, narrow ? 0 : -Math.min(190, width * .26), narrow ? height * .13 : 0, width, height);
    } else {
      clearOffset(52);
    }
    torpedo.group.visible = fuelExhausted && !state.capital;
    if (torpedo.group.visible) {
      torpedo.group.position.copy(state.position);
      torpedo.group.quaternion.copy(state.orientation);
      showCraft(state.profile);
      torpedo.updateRcs(state.rcsLevels);
    }
    const beamShooter = result.kind === 'interceptor-beam' && timeSince < .45 ? interceptor : null;
    showInterceptors(intercepted ? state.interceptors : result.suppressedInterceptors, 1, reducedMotion, beamShooter);
    exhaustTrails.mesh.visible = false;
    sky.dust.visible = !reducedMotion;
    impact.group.visible = !fuelExhausted && !destroyed && result.kind !== 'escaped' && !result.smokeCloud && !mineDeployment;
    pose.copy(result.point);
    const hitTarget = scout.targets.get(result.targetId);
    if (hitTarget) worldTargetNormal.copy(hitTarget.normal).applyQuaternion(scout.group.quaternion);
    surfaceNormal.copy(state.position).sub(pose);
    if (surfaceNormal.lengthSq() < .01) {
      if (hitTarget) surfaceNormal.copy(worldTargetNormal);
      else surfaceNormal.copy(PLATE_NORMAL).applyQuaternion(scout.group.quaternion);
    }
    surfaceNormal.normalize();

    if (activeResult !== result) {
      activeResult = result;
      scout.showDamage(hullDamage);
      scout.showModuleDamage(focus);
    }

    direction.copy(camera.position).sub(pose);
    if (viewMode === 'debrief') {
      direction.copy(cameraRelative);
    } else if (mineDeployment) {
      direction.set(.18, 1, .55).applyQuaternion(state.orientation);
    } else if (hitTarget) {
      direction.copy(worldTargetNormal);
      if (direction.dot(surfaceNormal) < -.1) direction.copy(surfaceNormal);
      const sideFace = Math.abs(hitTarget.normal.x) > .65;
      scratch.set(sideFace ? 0 : result.targetId === 'belly' ? -.63 : .60, hitTarget.face.y < -35 ? -.36 : .47, sideFace ? .58 : 0);
      direction.add(scratch.applyQuaternion(scout.group.quaternion));
    } else if (intercepted) {
      scratch.copy(direction);
      direction.crossVectors(UP, interceptor.direction);
      if (direction.lengthSq() < .05) direction.set(1, 0, 0);
      if (direction.dot(scratch) < 0) direction.negate();
      direction.addScaledVector(interceptor.direction, .60).addScaledVector(UP, .48);
    } else if ((result.kind === 'hull' || result.kind === 'latch') && hullDamage > 0) {
      direction.normalize().multiplyScalar(.35).add(surfaceNormal);
      direction.addScaledVector(UP, surfaceNormal.y < -.4 ? -.26 : .31);
    } else if (direction.lengthSq() < 2) {
      direction.set(.36, .25, 1);
    }
    cameraRelative.copy(direction).normalize();
    viewMode = 'debrief';
    aim.copy(pose);
    if (mineDeployment) aim.add(scratch.set(0, 0, 320).applyQuaternion(state.orientation));
    if (intercepted) aim.lerp(interceptor.position, .32);
    if (destroyed) {
      scratch.copy(garageAnchor).applyQuaternion(scout.group.quaternion).add(scout.group.position);
      aim.lerp(scratch, .52);
    }
    let distance = 208;
    if (mineDeployment) distance = 1775;
    else if (result.smokeCloud) distance = result.smokeCloud.radius * 2.45;
    else if (result.blastRadius) distance = Math.max(265, result.blastRadius * 2.75);
    else if (destroyed) distance = (width < 1010 ? 410 : 370) *
      (focus.ship === BATTLESHIP ? 3 : focus.ship === CARRIER || focus.ship === CRUISER ? 2.2 : focus.ship === SCOUT ? 1 : 1.35);
    else if (intercepted) distance = 81;
    else if (fuelExhausted) distance = 64;
    else if (result.kind === 'boundary') distance = 145;
    camera.position.copy(aim).addScaledVector(cameraRelative, distance);
    camera.up.copy(UP);
    if (Math.abs(cameraRelative.y) > .95) camera.up.set(0, 0, 1);
    camera.lookAt(aim);
    const breachOffset = result.kind === 'target' ? .57 : 2.20;
    impact.breach.position.copy(pose).addScaledVector(surfaceNormal, breachOffset);
    impact.breach.quaternion.setFromUnitVectors(PLATE_NORMAL, surfaceNormal);
    impact.group.position.copy(impactDamage > 0 ? impact.breach.position : pose).addScaledVector(cameraRelative, .66);
    impact.group.quaternion.copy(camera.quaternion);
    impact.group.scale.setScalar(intercepted ? .56 : 1);
    const color = emi ? 0xaeb4ff : result.success || shieldHit ? CYAN : intercepted ? CORAL : AMBER;
    impact.update(Math.max(0, timeSince), color, reducedMotion, contact, destroyed ? 0 : impactDamage);
    breakupView.show(state.breakups, state.time + timeSince, camera, reducedMotion);
    combat.show(state, camera, 1, timeSince, reducedMotion);
    combat.showBlast(result.point, result.blastRadius, camera.quaternion, timeSince, reducedMotion, emi ? color : undefined);
    smokeView.show(state.smoke, camera);
    mineView.show(state.mines, state.time, 1, reducedMotion);
    render();
  }

  function renderDogfightDebrief(state, timeSince, reducedMotion) {
    const { result, dogfight } = state;
    hideWarships();
    debrisView.show(state.debris);
    clearOffset(52);
    viewMode = 'debrief';
    const own = ownInterceptorView();
    own.group.visible = dogfight.green.includes(state);
    own.group.position.copy(state.position);
    own.group.quaternion.copy(state.orientation);
    own.showDrive(null);
    own.beam.show(null);
    showInterceptors(state.interceptors, 1, reducedMotion, timeSince < .24 ? undefined : null, undefined,
      dogfight.green.filter((member) => member !== state));
    exhaustTrails.mesh.visible = false;
    sky.dust.visible = !reducedMotion;
    aim.copy(result.point);
    forward.copy(FORWARD).applyQuaternion(result.impactOrientation);
    cameraRelative.crossVectors(UP, forward);
    if (cameraRelative.lengthSq() < .05) cameraRelative.set(1, 0, 0);
    cameraRelative.addScaledVector(forward, .7).addScaledVector(UP, .36).normalize();
    camera.position.copy(aim).addScaledVector(cameraRelative, 64);
    camera.up.copy(UP);
    if (Math.abs(cameraRelative.y) > .95) camera.up.set(0, 0, 1);
    camera.lookAt(aim);
    impact.group.visible = true;
    impact.breach.visible = false;
    impact.group.position.copy(result.point).addScaledVector(cameraRelative, .66);
    impact.group.quaternion.copy(camera.quaternion);
    impact.group.scale.setScalar(.56);
    impact.update(timeSince, result.success ? CORAL : 0x75ffa9, reducedMotion, true, 0);
    combat.show(state, camera, 1, timeSince, reducedMotion);
    render();
  }

  function project(point) {
    if (point.isVector3) projected.copy(point);
    else projected.fromArray(point);
    const behind = scratch.copy(projected).applyMatrix4(camera.matrixWorldInverse).z >= 0;
    projected.project(camera);
    return { x: projected.x, y: projected.y, behind };
  }

  resize();
  return { resize, renderGarage, pickGarageShip, renderFlight, renderDebrief, project, cameraPosition: camera.position,
    resetFlight, orbitWideChase, zoomWideChase };
}
