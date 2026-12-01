export function batteryTargetId(battery, index) {
  return `${battery}-${index + 1}`;
}

export function isActiveWarship(warship) {
  return !warship.defeated && !warship.escaped;
}

export function moduleOnline(warship, id) {
  return warship.targetDurability[id] !== 0 && !(warship.moduleSuppression[id] > 0);
}

export function isEmiModule(ship, target) {
  return Boolean(target.system || target.id === 'stern-drive' || ship.sensorTargets?.includes(target.id) ||
    target.id === ship.bayShutter?.targetId || target.id === ship.interceptorLaunch?.targetId);
}

function withWeaponModules(ship) {
  for (const [battery, mounts, names] of [
    ['cannon', ship.cannons, ship.cannonLabels],
    ['flak', ship.flak, ship.flakLabels],
    ['scatter', ship.scatter, ship.scatterLabels],
    ['beam', ship.beams, ship.beamLabels],
    ['point-defense', ship.pointDefense, ship.pointDefenseLabels],
  ]) {
    if (!mounts) continue;
    const main = battery === 'cannon';
    const close = battery === 'point-defense';
    const flak = battery === 'flak';
    const deckCannon = main && ship.deckMountedCannons;
    for (const [index, center] of mounts.entries()) {
      ship.targets.push({
        id: batteryTargetId(battery, index), label: names[index], center,
        size: deckCannon ? [32, 26, 42] : flak ? [28, 22, 28] : close ? [21, 20, 25] : [25, 24, 29],
        normal: main && !deckCannon ? [Math.sign(center[0]), 0, 0] : [0, Math.sign(center[1]), 0],
        accent: battery === 'beam' ? 0xff7898 : flak ? 0xffc86c : close ? 0xffd485 : 0xffa783, system: battery, mountIndex: index,
        hp: close ? 2 : flak ? 3 : (ship.cannonMountHp ?? 2), coreRadius: close ? 6 : 8, links: [],
      });
    }
  }
  return ship;
}

export const SCOUT = withWeaponModules({
  id: 'scout', name: 'Scout', damageScale: .86, scale: .72, agile: true,
  sensorTargets: ['dorsal', 'belly', 'backup'],
  cannons: [[-117, 13, 132], [117, 13, 132]],
  cannonLabels: ['Port rapid cannon', 'Starboard rapid cannon'],
  pointDefense: [[-29, 36, -88], [30, -53, 44]],
  pointDefenseLabels: ['Dorsal point defense', 'Ventral point defense'],
  hull: [
    { id: 'spine', center: [0, 0, -36], size: [114, 54, 354] },
    { id: 'prow', center: [0, 1, -211], size: [74, 42, 74] },
    { id: 'keel', center: [0, -28, -25], size: [74, 28, 240] },
    { id: 'port-wing', center: [-77, -3, -38], size: [64, 26, 196] },
    { id: 'starboard-wing', center: [77, -3, -38], size: [64, 26, 196] },
    { id: 'port-engine', center: [-88, 2, 77], size: [40, 36, 114] },
    { id: 'starboard-engine', center: [88, 2, 77], size: [40, 36, 114] },
    { id: 'fin', center: [3, 60, 77], size: [27, 104, 124] },
    { id: 'dorsal-mount', center: [0, 88, 35], size: [64, 52, 40] },
    { id: 'belly-mount', center: [9, -38, 75], size: [126, 24, 44] },
  ],
  targets: [
    {
      id: 'dorsal', label: 'Dorsal sensor', center: [0, 119, 54],
      size: [55, 44, 14], normal: [0, 0, 1], accent: 0x76dcff,
      primary: true, hp: 3, coreRadius: 12, links: [],
    },
    {
      id: 'belly', label: 'Belly sensor', center: [0, -54, 104],
      size: [59, 32, 12], normal: [0, 0, 1], accent: 0xffbd73,
      primary: true, hp: 3, coreRadius: 11, links: ['backup'],
    },
    {
      id: 'backup', label: 'Backup sensor', center: [58, -48, 96],
      size: [20, 22, 10], normal: [0, 0, 1], accent: 0xffbd73,
      primary: false, hp: 1, coreRadius: 5, links: ['belly'],
    },
    {
      id: 'port-core', label: 'Port core', center: [-113, -2, -64],
      size: [12, 30, 52], normal: [-1, 0, 0], accent: 0x83e8ad,
      primary: true, hp: 3, coreRadius: 10, links: [],
    },
    {
      id: 'starboard-core', label: 'Starboard core', center: [113, -2, -64],
      size: [12, 30, 52], normal: [1, 0, 0], accent: 0xb6a6ff,
      primary: true, hp: 3, coreRadius: 10, links: [],
    },
    {
      id: 'prow-core', label: 'Prow core', center: [0, 1, -251],
      size: [45, 31, 12], normal: [0, 0, -1], accent: 0xff9179,
      primary: true, hp: 3, coreRadius: 10, links: [],
    },
  ],
  boundaryRadius: 14000,
  parTime: 20,
});

export const FRIGATE = withWeaponModules({
  id: 'frigate', name: 'Frigate', damageScale: .72, closeRange: 1300, cannonMountHp: 3,
  pointDefenseSalvo: 3, scatterSalvo: 3,
  sensors: { projectileCorridor: 360 },
  shield: { axes: [260, 165, 390], offsetZ: -25, capacity: 70, rechargeRate: 8 },
  cannons: [],
  scatter: [
    [0, 39, -255], [-109, 33, -164], [109, 33, -164], [-135, 43, 98], [135, 43, 98],
    [0, -44, 190], [-111, -32, -150], [111, -32, -150], [-145, -35, 151], [145, -35, 151],
  ],
  scatterLabels: [
    'Dorsal bow Scatter turret', 'Dorsal port fore Scatter turret', 'Dorsal starboard fore Scatter turret',
    'Dorsal port aft Scatter turret', 'Dorsal starboard aft Scatter turret',
    'Ventral stern Scatter turret', 'Ventral port fore Scatter turret', 'Ventral starboard fore Scatter turret',
    'Ventral port aft Scatter turret', 'Ventral starboard aft Scatter turret',
  ],
  flak: [
    [-65, 44, -204], [65, 44, -204], [-117, 43, 32], [117, 43, 32], [0, 44, 151],
    [0, -42, -265], [-120, -35, -75], [120, -35, -75], [-113, -35, 51], [113, -35, 51],
  ],
  flakLabels: [
    'Dorsal port fore flak', 'Dorsal starboard fore flak', 'Dorsal port waist flak', 'Dorsal starboard waist flak', 'Dorsal stern flak',
    'Ventral bow flak', 'Ventral port fore flak', 'Ventral starboard fore flak', 'Ventral port aft flak', 'Ventral starboard aft flak',
  ],
  beams: [[123, 31, -116], [-123, 31, -116]],
  beamLabels: ['Starboard laser turret', 'Port laser turret'],
  pointDefense: [
    [-175, 30, -63], [175, 30, -63], [-145, -35, 105], [145, -35, 105],
    [-72, 42, -232], [38, -33, -295], [-100, 43, 201], [106, -35, 201],
  ],
  pointDefenseLabels: [
    'Port fore point defense', 'Starboard fore point defense', 'Port aft point defense', 'Starboard aft point defense',
    'Dorsal bow point defense', 'Ventral bow point defense', 'Dorsal stern point defense', 'Ventral stern point defense',
  ],
  hull: [
    { id: 'spine', center: [0, 0, -41], size: [158, 73, 482] },
    { id: 'prow', center: [0, 2, -283], size: [98, 54, 94] },
    { id: 'keel', center: [0, -39, -20], size: [99, 40, 316] },
    { id: 'port-wing', center: [-122, 0, -92], size: [88, 48, 240] },
    { id: 'starboard-wing', center: [122, 0, -92], size: [88, 48, 240] },
    { id: 'port-engine', center: [-139, 4, 92], size: [84, 64, 248] },
    { id: 'starboard-engine', center: [139, 4, 92], size: [84, 64, 248] },
    { id: 'fin', center: [0, 63, 42], size: [38, 84, 145] },
    { id: 'dorsal-mount', center: [0, 64, -35], size: [116, 62, 146] },
    { id: 'belly-mount', center: [0, -42, 88], size: [137, 27, 94] },
  ],
  targets: [
    { id: 'dorsal', label: 'Shield tower', center: [0, 101, -57],
      size: [64, 12, 58], normal: [0, 1, 0], accent: 0x76dcff, primary: true, hp: 4, coreRadius: 17, links: [] },
    { id: 'belly', label: 'Vent manifold', center: [0, -61, 117],
      size: [68, 11, 38], normal: [0, -1, 0], accent: 0xffbd73, primary: true, hp: 3, coreRadius: 14, links: [] },
    { id: 'port-core', label: 'Port capacitor', center: [-171, 4, -86],
      size: [12, 39, 70], normal: [-1, 0, 0], accent: 0x83e8ad, primary: true, hp: 4, coreRadius: 15, links: [] },
    { id: 'starboard-core', label: 'Starboard capacitor', center: [171, 4, -86],
      size: [12, 39, 70], normal: [1, 0, 0], accent: 0xb6a6ff, primary: true, hp: 4, coreRadius: 15, links: [] },
    { id: 'prow-core', label: 'Prow junction', center: [0, 2, -333],
      size: [58, 35, 12], normal: [0, 0, -1], accent: 0xff9179, primary: true, hp: 4, coreRadius: 14, links: [] },
    { id: 'shield-generator', label: 'Shield generator', center: [0, 117, 38],
      size: [53, 24, 53], normal: [0, 1, 0], accent: 0x8fbcff,
      system: 'shield', hp: 3, coreRadius: 16, links: [] },
  ],
});

export const CARRIER = withWeaponModules({
  id: 'carrier', name: 'Carrier', damageScale: .56, maneuverability: .36, closeRange: 1650,
  blueGuards: 18,
  sensors: { acquire: 8000, release: 9000, projectileRange: 3200, projectileCorridor: 575 },
  pointDefenseSalvo: 4, projectileDefenseRange: 720,
  shield: { axes: [425, 240, 660], offsetZ: 0, capacity: 85, rechargeRate: 9 },
  bayShutter: {
    targetId: 'upper-bay', center: [0, 59.5, 407], size: [224, 57, 20], closedTime: 7, openTime: 4,
  },
  interceptorLaunch: {
    targetId: 'lower-bay', origin: [0, -22, 350], delay: 2.2, interval: 1.35,
    lanes: [-76, 76, -45, 45, -92, 92, -20, 20],
  },
  cannons: [],
  cannonLabels: [],
  pointDefense: [
    [-182, 68, 431], [182, 68, 431], [-190, -69, 150], [190, -69, 150], [-185, 65, -205], [185, 65, -205],
    [-120, 119, -425], [120, 119, -425], [-100, -86, -425], [100, -86, -425], [-204, -66, 438], [204, -66, 438],
  ],
  pointDefenseLabels: [
    'Port aft point defense', 'Starboard aft point defense', 'Port ventral point defense',
    'Starboard ventral point defense', 'Port fore point defense', 'Starboard fore point defense',
    'Port dorsal bow point defense', 'Starboard dorsal bow point defense', 'Port ventral bow point defense',
    'Starboard ventral bow point defense', 'Port ventral stern point defense', 'Starboard ventral stern point defense',
  ],
  hull: [
    { id: 'flight-deck', center: [0, 100, -23], size: [322, 24, 918] },
    { id: 'hangar-deck', center: [0, 20, -12], size: [322, 22, 874] },
    { id: 'keel', center: [0, -67, -20], size: [286, 24, 829] },
    { id: 'spine', center: [0, 9, -219], size: [270, 157, 495] },
    { id: 'prow', center: [0, 10, -467], size: [206, 121, 112] },
    { id: 'port-hangar-wall', center: [-137, 18, 245], size: [52, 166, 359] },
    { id: 'starboard-hangar-wall', center: [137, 18, 245], size: [52, 166, 359] },
    { id: 'hangar-bulkhead', center: [0, 18, 255], size: [222, 142, 36] },
    { id: 'port-wing', center: [-210, -1, -54], size: [105, 112, 650] },
    { id: 'starboard-wing', center: [210, -1, -54], size: [105, 112, 650] },
    { id: 'port-engine', center: [-222, -4, 279], size: [92, 110, 370] },
    { id: 'starboard-engine', center: [222, -4, 279], size: [92, 110, 370] },
    { id: 'bridge-mount', center: [-111, 130, -173], size: [73, 53, 158] },
  ],
  targets: [
    { id: 'upper-bay', label: 'Upper launch bay', center: [0, 59, 317], size: [112, 44, 20],
      normal: [0, 0, 1], accent: 0xffc678, primary: true, hp: 2, coreRadius: 18, links: [] },
    { id: 'lower-bay', label: 'Lower launch bay', center: [0, -22, 289], size: [112, 45, 20],
      normal: [0, 0, 1], accent: 0x83e8ad, primary: true, hp: 2, coreRadius: 18, links: [] },
    { id: 'shield-generator', label: 'Shield generator', center: [42, 124, 176], size: [58, 24, 64],
      normal: [0, 1, 0], accent: 0x8fbcff, system: 'shield', hp: 3, coreRadius: 17, links: [] },
  ],
});

export const CRUISER = withWeaponModules({
  id: 'cruiser', name: 'Cruiser', damageScale: .42, blastDamageScale: .8, maneuverability: .32,
  rangedHullDamageScale: { cannon: .25, scatter: .12, flak: .12 },
  sensors: { acquire: 6500, release: 7200, projectileRange: 2800, projectileCorridor: 600 },
  deckMountedCannons: true, cannonMountHp: 4, cannonSalvo: 6,
  shield: { axes: [310, 225, 655], offsetZ: -38, capacity: 135, rechargeRate: 12, tint: [.39, .51, 1] },
  closeRange: 1750, pointDefenseSalvo: 3,
  cannons: [
    [-73, 65, -398], [73, 65, -398], [-98, 65, 335], [98, 65, 335],
    [-54, -109, -326], [54, -109, -326], [-98, -64, 375], [98, -64, 375],
    [-153, 61, -128], [153, 61, -128], [-126, -73, 22], [126, -73, 22],
    [-132, 65, 142], [132, 65, 142], [-137, -75, 117], [137, -75, 117],
  ],
  cannonLabels: [
    'Upper port bow rapid cannon', 'Upper starboard bow rapid cannon', 'Upper port stern rapid cannon', 'Upper starboard stern rapid cannon',
    'Lower port bow rapid cannon', 'Lower starboard bow rapid cannon', 'Lower port stern rapid cannon', 'Lower starboard stern rapid cannon',
    'Upper port waist rapid cannon', 'Upper starboard waist rapid cannon', 'Lower port waist rapid cannon', 'Lower starboard waist rapid cannon',
    'Upper port aft-deck rapid cannon', 'Upper starboard aft-deck rapid cannon', 'Lower port aft-deck rapid cannon', 'Lower starboard aft-deck rapid cannon',
  ],
  flak: [
    [-139, 61, -274], [139, 61, -274], [-150, 61, 34], [150, 61, 34], [-116, 62, 220], [116, 62, 220],
    [-97, -68, -424], [97, -68, -424], [-112, -68, -190], [112, -68, -190], [-100, -69, 224], [100, -69, 224],
  ],
  flakLabels: [
    'Upper port fore flak', 'Upper starboard fore flak', 'Upper port waist flak', 'Upper starboard waist flak',
    'Upper port aft flak', 'Upper starboard aft flak', 'Lower port fore flak', 'Lower starboard fore flak',
    'Lower port waist flak', 'Lower starboard waist flak', 'Lower port aft flak', 'Lower starboard aft flak',
  ],
  beams: [[-55, 65, 397], [55, -65, 397], [55, 65, 397], [-55, -65, 397]],
  beamLabels: ['Upper port stern laser', 'Lower starboard stern laser', 'Upper starboard stern laser', 'Lower port stern laser'],
  pointDefense: [
    [-77, 64, -364], [77, 64, -364], [-66, -107, -308], [66, -107, -308],
    [-152, 51, 386], [152, 51, 386], [-103, -63, 434], [103, -63, 434], [-178, 59, 72], [178, 59, 72],
  ],
  pointDefenseLabels: [
    'Port dorsal bow point defense', 'Starboard dorsal bow point defense',
    'Port ventral bow point defense', 'Starboard ventral bow point defense',
    'Port dorsal stern point defense', 'Starboard dorsal stern point defense',
    'Port ventral stern point defense', 'Starboard ventral stern point defense',
    'Port waist point defense', 'Starboard waist point defense',
  ],
  hull: [
    { id: 'spine', center: [0, 0, -44], size: [240, 116, 915] },
    { id: 'prow', center: [0, 3, -490], size: [178, 89, 170] },
    { id: 'keel', center: [0, -71, -28], size: [156, 60, 690] },
    { id: 'port-armor', center: [-157, -7, -55], size: [100, 118, 672] },
    { id: 'starboard-armor', center: [157, -7, -55], size: [100, 118, 672] },
    { id: 'port-engine', center: [-117, -6, 288], size: [103, 100, 352] },
    { id: 'starboard-engine', center: [117, -6, 288], size: [103, 100, 352] },
    { id: 'dorsal-mount', center: [0, 79, -143], size: [166, 97, 240] },
    { id: 'bridge-mount', center: [0, 132, -155], size: [84, 53, 150] },
    { id: 'generator-mount', center: [0, 61, 103], size: [76, 12, 72] },
    { id: 'stern-mount', center: [0, 2, 390], size: [146, 88, 123] },
  ],
  targets: [
    { id: 'stern-drive', label: 'Stern drive manifold', center: [0, 4, 456], size: [86, 51, 14],
      normal: [0, 0, 1], accent: 0x83e8ad, primary: true, hp: 4, coreRadius: 18, links: [] },
    { id: 'dorsal', label: 'Command tower', center: [0, 164, -175], size: [72, 16, 56],
      normal: [0, 1, 0], accent: 0x76dcff, primary: true, hp: 4, coreRadius: 17, links: [] },
    { id: 'belly', label: 'Ventral coolant trunk', center: [0, -107, 125], size: [80, 14, 68],
      normal: [0, -1, 0], accent: 0xffbd73, primary: true, hp: 4, coreRadius: 17, links: [] },
    { id: 'port-core', label: 'Port reactor vent', center: [-211, 5, -53], size: [14, 46, 76],
      normal: [-1, 0, 0], accent: 0xffac77, primary: true, hp: 5, coreRadius: 18, links: [] },
    { id: 'starboard-core', label: 'Starboard reactor vent', center: [211, 5, -53], size: [14, 46, 76],
      normal: [1, 0, 0], accent: 0xb6a6ff, primary: true, hp: 5, coreRadius: 18, links: [] },
    { id: 'prow-core', label: 'Bow fire control', center: [0, 13, -580], size: [58, 35, 12],
      normal: [0, 0, -1], accent: 0xff9179, primary: true, hp: 5, coreRadius: 13, links: [] },
    { id: 'shield-generator', label: 'Shield generator', center: [0, 73, 103], size: [64, 24, 62],
      normal: [0, 1, 0], accent: 0xb6a6ff, system: 'shield', hp: 4, coreRadius: 20, links: [] },
  ],
});

function deckBattery(rows, weapon) {
  const mounts = [];
  const labels = [];
  for (const [deck, height] of [['Upper', 1], ['Lower', -1]]) {
    for (const [station, x, y, z] of rows) {
      mounts.push([-x, height * y, z], [x, height * y, z]);
      labels.push(`${deck} port ${station} ${weapon}`, `${deck} starboard ${station} ${weapon}`);
    }
  }
  return { mounts, labels };
}

const battleshipCannons = deckBattery([
  ['bow', 86, 82, -665], ['fore', 129, 84, -465], ['waist', 182, 89, -228],
  ['aft', 172, 88, 65], ['stern', 157, 87, 359],
], 'cannon');
const battleshipFlak = deckBattery([
  ['fore', 112, 82, -560], ['forward waist', 218, 85, -310],
  ['aft waist', 214, 85, -29], ['aft', 200, 85, 260],
], 'flak');
const battleshipLasers = deckBattery([['stern', 143, 86, 482], ['bow', 112, 77, -615]], 'laser');
const battleshipPointDefense = deckBattery([
  ['bow', 98, 74, -738], ['fore', 172, 83, -390],
  ['waist', 244, 85, 138], ['stern', 200, 86, 553],
], 'point defense');

export const BATTLESHIP = withWeaponModules({
  id: 'battleship', name: 'Battleship', damageScale: .35, blastDamageScale: .77,
  rangedHullDamageScale: { cannon: .17, scatter: .12, flak: .12 },
  sensors: { acquire: 7200, release: 8000, projectileRange: 3200, projectileCorridor: 750 },
  deckMountedCannons: true, heavyCannons: true, cannonMountHp: 5, cannonSalvo: 8,
  shield: { axes: [395, 270, 935], offsetZ: -50, capacity: 210, rechargeRate: 14, tint: [.34, .68, 1] },
  closeRange: 1900, pointDefenseSalvo: 4,
  flakRange: 3000, flakSalvo: 3, beamSalvo: 2,
  bowBeam: {
    targetId: 'bow-emitter', muzzle: [0, 0, -835], turnRate: 8 * Math.PI / 180,
    facingDot: Math.cos(5 * Math.PI / 180), range: 6500, radius: 18, damage: 3,
    trackingTime: .8, lockTime: 1.6, firingTime: .8, cooldown: 10,
  },
  cannons: battleshipCannons.mounts, cannonLabels: battleshipCannons.labels,
  flak: battleshipFlak.mounts, flakLabels: battleshipFlak.labels,
  beams: battleshipLasers.mounts, beamLabels: battleshipLasers.labels,
  pointDefense: battleshipPointDefense.mounts, pointDefenseLabels: battleshipPointDefense.labels,
  hull: [
    { id: 'spine', center: [0, 0, -88], size: [330, 142, 1230] },
    { id: 'prow', center: [0, 0, -645], size: [256, 120, 326] },
    { id: 'keel', center: [0, -86, -21], size: [180, 66, 896] },
    { id: 'port-armor', center: [-199, 0, -93], size: [108, 148, 908] },
    { id: 'starboard-armor', center: [199, 0, -93], size: [108, 148, 908] },
    { id: 'port-engine', center: [-158, 0, 386], size: [146, 152, 470] },
    { id: 'starboard-engine', center: [158, 0, 386], size: [146, 152, 470] },
    { id: 'dorsal-mount', center: [0, 96, -145], size: [174, 80, 340] },
    { id: 'bridge-mount', center: [0, 145, -180], size: [110, 66, 164] },
    { id: 'generator-mount', center: [0, 74, 198], size: [92, 20, 92] },
    { id: 'stern-mount', center: [0, 0, 504], size: [170, 122, 190] },
  ],
  targets: [
    { id: 'stern-drive', label: 'Stern drive manifold', center: [0, 0, 606], size: [106, 62, 20],
      normal: [0, 0, 1], accent: 0x83e8ad, primary: true, hp: 6, coreRadius: 21, links: [] },
    { id: 'dorsal', label: 'Command tower', center: [0, 182, -182], size: [84, 22, 65],
      normal: [0, 1, 0], accent: 0x76dcff, primary: true, hp: 6, coreRadius: 20, links: [] },
    { id: 'belly', label: 'Ventral reactor', center: [0, -124, 94], size: [92, 21, 80],
      normal: [0, -1, 0], accent: 0xffbd73, primary: true, hp: 6, coreRadius: 23, links: [] },
    { id: 'port-core', label: 'Port reactor vent', center: [-258, 8, -67], size: [20, 56, 86],
      normal: [-1, 0, 0], accent: 0xffac77, primary: true, hp: 6, coreRadius: 20, links: [] },
    { id: 'starboard-core', label: 'Starboard reactor vent', center: [258, 8, -67], size: [20, 56, 86],
      normal: [1, 0, 0], accent: 0xb6a6ff, primary: true, hp: 6, coreRadius: 20, links: [] },
    { id: 'prow-core', label: 'Bow fire control', center: [0, 54, -801], size: [68, 23, 28],
      normal: [0, 0, -1], accent: 0xff9179, primary: true, hp: 6, coreRadius: 9, links: [] },
    { id: 'shield-generator', label: 'Shield generator', center: [0, 93, 198], size: [78, 28, 78],
      normal: [0, 1, 0], accent: 0xb6a6ff, system: 'shield', hp: 6, coreRadius: 25, links: [] },
    { id: 'bow-emitter', label: 'Bow beam emitter', center: [0, 0, -818], size: [108, 80, 24],
      normal: [0, 0, -1], accent: 0xff8bd2, system: 'bow-beam', hp: 6, coreRadius: 28, links: [] },
  ],
});

