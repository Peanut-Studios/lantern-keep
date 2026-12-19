// The 3D play scene for Dice Siege: a midnight monster casino. A green felt dice table under a warm lamp in a
// dark purple room, chunky dice built in code, and Kenney Graveyard Kit monsters (CC0) waddling round the rim.
// Pure view: it reads the game state (logic.js) and the events of each rules step, and never changes them.
// Board (x, y) maps to three (x, 0, y). The felt top is y = 0. Kenney characters face -z.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TRACK, FACES, ENEMIES } from './data.js';
import { SLOTS } from './logic.js';

const MODEL_DIR = new URL('../assets/models/', import.meta.url).href;
const FONT_URL = new URL('../assets/fonts/Fredoka.ttf', import.meta.url).href;

// ---------------------------------------------------------------- sizes and looks
const DIE = 0.82; // die edge
const HALF = DIE / 2;
const FELT = { x0: -5.1, x1: 5.1, z0: -3.6, z1: 4.45 };
const RAIL = 0.62; // rail width
const RAIL_H = 0.3;
const LANE = 1.0; // monster lane width
const GATE = { x: TRACK[0][0], z: TRACK[0][1] + 0.5 };
const VAULT = { x: TRACK[TRACK.length - 1][0], z: TRACK[TRACK.length - 1][1] + 0.5 };
const ROLL_FROM_Z = 6.6; // dice are thrown in from the player's side

// A board angle a (atan2(dy, dx)) points along (cos a, 0, sin a); Kenney models face -z.
const yawOf = (a) => -a - Math.PI / 2;
const wrapPi = (a) => { a = (a + Math.PI) % (Math.PI * 2); if (a < 0) a += Math.PI * 2; return a - Math.PI; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const easeOut = (t) => 1 - (1 - t) ** 3;
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const rnd = (a = 1, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a));

// Tier = die body material.
const TIERS = [null,
  { name: 'ivory', color: '#fbf3df', rough: 0.34, metal: 0, emis: '#2a1d10', ei: 0, halo: null },
  { name: 'jade', color: '#2fcf8a', rough: 0.22, metal: 0.05, emis: '#06573a', ei: 0.35, halo: null },
  { name: 'sapphire', color: '#3d74ff', rough: 0.2, metal: 0.08, emis: '#0b2a8a', ei: 0.4, halo: null },
  { name: 'ruby', color: '#ff2f5e', rough: 0.2, metal: 0.08, emis: '#6d0820', ei: 0.42, halo: '#ff4a6e' },
  { name: 'amethyst', color: '#a45cff', rough: 0.2, metal: 0.08, emis: '#3a0f86', ei: 0.5, halo: '#b87aff' },
  { name: 'gold', color: '#ffcc3a', rough: 0.28, metal: 0.7, emis: '#b87400', ei: 0.55, halo: '#ffd23f' },
];
// Pips on coloured (gem) dice glow in a light version of the face colour.
const GEM_PIP = { 1: '#ffffff', 2: '#ffb35a', 3: '#bff0ff', 4: '#ffe45c', 5: '#aef584', 6: '#ff9cf0' };
// Which local axis carries which number (opposite faces sum to 7).
const FACE_DIR = {
  1: new THREE.Vector3(0, 1, 0), 6: new THREE.Vector3(0, -1, 0), 2: new THREE.Vector3(0, 0, 1),
  5: new THREE.Vector3(0, 0, -1), 3: new THREE.Vector3(1, 0, 0), 4: new THREE.Vector3(-1, 0, 0),
};
const PIP_LAYOUT = {
  1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]], 4: [[-1, -1], [1, -1], [-1, 1], [1, 1]],
  5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]], 6: [[-1, -1], [-1, 0], [-1, 1], [1, -1], [1, 0], [1, 1]],
};
const KIND_COLOR = { move: '#ffffff', swap: '#5cc8ff', merge: '#ffd23f', bad: '#ff4a5a' };
const HAND_COLOR = { pair: '#7fe3ff', twopair: '#7fe3ff', three: '#b98cff', full: '#ff7ad9', straight: '#5cffb0', four: '#ffb03a', five: '#ffd23f' };

// Monsters: model scale and look.
const MON = {
  skeleton: { s: 1.3 }, ghost: { s: 1.25, float: true }, zombie: { s: 1.32 }, vampire: { s: 1.3 },
  pumpkin: { s: 2.3, roll: true }, pumpkinling: { s: 1.45, roll: true },
  gravelord: { s: 1.3 * 2.2, aura: '#b46bff', crown: true }, count: { s: 1.3 * 2.2, aura: '#ff3050', crown: false, cape: true },
  lich: { s: 2.3 * 2.4, aura: '#ff8a1f', crown: true, roll: true, fire: true },
};
// Our own colours for the kit's named materials (sRGB): moonlit, slightly richer than the pastel originals.
const KIT = {
  wax: '#ddd4be', woodDark: '#4a2e25', metal: '#3a4a5a', stone: '#b9c4d6', wood: '#a8673f', light: '#ffd34d',
  skin: '#f6dcc0', brick: '#8f2a3c', _defaultMat: '#ffffff', pumpkin: '#ff8a1f', gold: '#ffcf4a', foliage: '#2f6b55',
};
const KIND_KIT = {
  zombie: { skin: '#8fd07a', metal: '#5f7f9a', stone: '#9fb3c8', wood: '#7a4a30' },
  vampire: { _defaultMat: '#2a1830', brick: '#8f1f36', stone: '#3a2a48' },
  count: { _defaultMat: '#1d0f24', brick: '#c0183a', stone: '#2c1d3a' },
  ghost: { wax: '#dfe6fa' },
  gravelord: { wax: '#d2c8ea', woodDark: '#2a0f45' },
  lich: { pumpkin: '#ff7a12', light: '#ffe066' },
};
const GIBS = {
  skeleton: ['#f4eedc', '#ded3bb', '#fffaf0'], ghost: ['#e9f1ff', '#bcd0ff', '#ffffff'], zombie: ['#7ee05a', '#4fae3a', '#a8f07a'],
  pumpkin: ['#ff8a1f', '#ffb347', '#ffd23f', '#3f8a3a'], pumpkinling: ['#ff8a1f', '#ffb347', '#ffd23f'],
  vampire: ['#c0183a', '#2a1830', '#ff4a6e'], gravelord: ['#f4eedc', '#b46bff', '#ffd23f'], count: ['#c0183a', '#2a1830', '#ffd23f'],
  lich: ['#ff8a1f', '#ffd23f', '#ff4a1f', '#3f8a3a'],
};
const DRAIN_TINT = new THREE.Color('#300010');
const CHIP_COLORS = ['#ffd23f', '#ffd23f', '#ff4a6e', '#3d9bff', '#f7f1e3', '#2fcf8a', '#a45cff'];

const MODELS = ['skeleton', 'ghost', 'zombie', 'vampire', 'pumpkin', 'pumpkinCarved', 'pumpkinTallCarved',
  'lanternGlass', 'lanternCandle', 'fireBasket', 'gravestoneRound', 'gravestoneCross', 'urn', 'detailChalice', 'ironFence', 'rocks'];

// ---------------------------------------------------------------- small builders
function canvasTex(w, h, draw, srgb = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function radialTex(stops) {
  return canvasTex(128, 128, (x) => {
    const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    for (const [k, c] of stops) g.addColorStop(k, c);
    x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  });
}
function roundRect(x, X, Y, w, h, r) {
  x.beginPath(); x.moveTo(X + r, Y); x.arcTo(X + w, Y, X + w, Y + h, r); x.arcTo(X + w, Y + h, X, Y + h, r);
  x.arcTo(X, Y + h, X, Y, r); x.arcTo(X, Y, X + w, Y, r); x.closePath();
}
function rrShape(x0, z0, x1, z1, r, hole = false) {
  // A rounded rectangle in the XY plane with y = -z (for extrusion upward after rotating -90 degrees about x).
  const s = hole ? new THREE.Path() : new THREE.Shape();
  const a = -z1; const b = -z0; // y range
  s.moveTo(x0 + r, a); s.lineTo(x1 - r, a); s.quadraticCurveTo(x1, a, x1, a + r); s.lineTo(x1, b - r);
  s.quadraticCurveTo(x1, b, x1 - r, b); s.lineTo(x0 + r, b); s.quadraticCurveTo(x0, b, x0, b - r);
  s.lineTo(x0, a + r); s.quadraticCurveTo(x0, a, x0 + r, a);
  return s;
}
// A rounded cube with exact normals: a subdivided box whose vertices are pushed onto the rounded surface.
function roundedBox(size, r, seg = 4) {
  const N = seg * 2 + 1;
  const g = new THREE.BoxGeometry(1, 1, 1, N, N, N);
  const h = size / 2; const inner = h - r;
  const pos = g.attributes.position; const nor = g.attributes.normal;
  const map = (c) => {
    const k = Math.round((c + 0.5) * N);
    if (k <= seg) return -h + r * (1 - Math.cos((k / seg) * Math.PI / 2)) * 1.0;
    if (k >= N - seg) return h - r * (1 - Math.cos(((N - k) / seg) * Math.PI / 2));
    return 0;
  };
  const v = new THREE.Vector3(); const p = new THREE.Vector3(); const n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.set(map(pos.getX(i)), map(pos.getY(i)), map(pos.getZ(i)));
    // Points on the flat middle band keep the face plane.
    const fx = Math.abs(pos.getX(i)) > 0.4999; const fy = Math.abs(pos.getY(i)) > 0.4999; const fz = Math.abs(pos.getZ(i)) > 0.4999;
    if (fx) v.x = Math.sign(pos.getX(i)) * h; if (fy) v.y = Math.sign(pos.getY(i)) * h; if (fz) v.z = Math.sign(pos.getZ(i)) * h;
    p.set(clamp(v.x, -inner, inner), clamp(v.y, -inner, inner), clamp(v.z, -inner, inner));
    n.subVectors(v, p);
    if (n.lengthSq() < 1e-10) n.set(nor.getX(i), nor.getY(i), nor.getZ(i));
    n.normalize();
    v.copy(p).addScaledVector(n, r);
    pos.setXYZ(i, v.x, v.y, v.z); nor.setXYZ(i, n.x, n.y, n.z);
  }
  g.deleteAttribute('uv');
  return g;
}
// All 21 pips as one geometry, one group per face number (so each number gets its own pip colour).
function pipGeometry() {
  const per = [];
  const sp = 0.215; const r = 0.078;
  const base = new THREE.SphereGeometry(r, 14, 7); base.scale(1, 0.34, 1);
  const up = new THREE.Vector3(0, 1, 0);
  for (let f = 1; f <= 6; f++) {
    const n = FACE_DIR[f];
    const u = Math.abs(n.y) > 0.5 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const w = new THREE.Vector3().crossVectors(n, u);
    const q = new THREE.Quaternion().setFromUnitVectors(up, n);
    const parts = PIP_LAYOUT[f].map(([a, b]) => {
      const g = base.clone();
      const m = new THREE.Matrix4().compose(n.clone().multiplyScalar(HALF - 0.004).addScaledVector(u, a * sp).addScaledVector(w, b * sp), q, new THREE.Vector3(1, 1, 1));
      g.applyMatrix4(m); return g;
    });
    per.push(mergeGeometries(parts));
  }
  return mergeGeometries(per, true);
}
function faceQuat(face, yaw = 0) {
  const q = new THREE.Quaternion().setFromUnitVectors(FACE_DIR[face], new THREE.Vector3(0, 1, 0));
  if (face === 6) q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
  return new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw).multiply(q);
}
// Face emblems drawn on a 2D canvas: arrow, flame, snowflake, bolt, drop, clover.
function drawIcon(x, face, cx, cy, s, color = '#ffffff') {
  x.save(); x.translate(cx, cy); x.scale(s / 100, s / 100);
  x.fillStyle = color; x.strokeStyle = color; x.lineJoin = 'round'; x.lineCap = 'round';
  if (face === 1) {
    x.lineWidth = 13; x.beginPath(); x.moveTo(-30, 30); x.lineTo(22, -22); x.stroke();
    x.beginPath(); x.moveTo(36, -36); x.lineTo(2, -30); x.lineTo(30, -2); x.closePath(); x.fill(); x.lineWidth = 6; x.stroke();
    x.lineWidth = 8; x.beginPath(); x.moveTo(-30, 30); x.lineTo(-40, 14); x.moveTo(-30, 30); x.lineTo(-14, 40); x.stroke();
  } else if (face === 2) {
    x.beginPath(); x.moveTo(0, -44); x.bezierCurveTo(14, -20, 36, -8, 30, 16); x.bezierCurveTo(26, 38, 8, 44, 0, 44);
    x.bezierCurveTo(-8, 44, -30, 38, -30, 14); x.bezierCurveTo(-30, -2, -18, -6, -14, -22); x.bezierCurveTo(-6, -12, -4, -6, 0, -44); x.fill();
  } else if (face === 3) {
    x.lineWidth = 9;
    for (let k = 0; k < 3; k++) {
      x.save(); x.rotate((k * Math.PI) / 3);
      x.beginPath(); x.moveTo(0, -40); x.lineTo(0, 40); x.stroke();
      for (const sgn of [-1, 1]) { x.beginPath(); x.moveTo(0, sgn * 24); x.lineTo(-12, sgn * 36); x.moveTo(0, sgn * 24); x.lineTo(12, sgn * 36); x.stroke(); }
      x.restore();
    }
  } else if (face === 4) {
    x.beginPath(); x.moveTo(10, -46); x.lineTo(-26, 6); x.lineTo(-2, 6); x.lineTo(-12, 46); x.lineTo(28, -8); x.lineTo(4, -8); x.closePath(); x.fill();
  } else if (face === 5) {
    x.beginPath(); x.moveTo(0, -44); x.bezierCurveTo(18, -16, 30, 0, 30, 16); x.arc(0, 16, 30, 0, Math.PI); x.bezierCurveTo(-30, 0, -18, -16, 0, -44); x.fill();
  } else if (face === 6) {
    for (const [a, b] of [[0, -18], [18, 0], [0, 18], [-18, 0]]) { x.beginPath(); x.arc(a, b, 17, 0, Math.PI * 2); x.fill(); }
    x.lineWidth = 8; x.beginPath(); x.moveTo(0, 0); x.quadraticCurveTo(10, 30, 26, 42); x.stroke();
  }
  x.restore();
}
function starPath(x, cx, cy, r1, r2) {
  x.beginPath();
  for (let i = 0; i < 10; i++) { const r = i % 2 ? r2 : r1; const a = -Math.PI / 2 + (i * Math.PI) / 5; x[i ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * r, cy + Math.sin(a) * r); }
  x.closePath();
}

// ================================================================= the scene
export class Scene3D {
  // opts.lite: true | false | undefined (auto: lite on software GL such as SwiftShader, for headless tests).
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.lite = opts.lite ?? softwareGL();
    this.hover = -1; this.selected = -1; this.drag = null;
    this.ready = false;
    this.w = canvas.clientWidth || 960; this.h = canvas.clientHeight || 540;
    this.time = 0; this.rtime = 0; this.trauma = 0;
    this.thumbs = new Map();
    this.mats = new Map();
    this.lastReal = performance.now();

    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !this.lite, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: true });
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.NeutralToneMapping;
    r.toneMappingExposure = 1.05;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(32, 16 / 9, 1, 160);
    this.baseCam = this.camera.clone();
    this.root = new THREE.Group(); this.scene.add(this.root);
    this.raycaster = new THREE.Raycaster();
    this.v3 = new THREE.Vector3(); this.v3b = new THREE.Vector3(); this.q = new THREE.Quaternion();
  }

  // ---------------------------------------------------------------- loading
  async load() {
    try {
      const ff = new FontFace('DiceSiegeFredoka', `url(${FONT_URL})`, { weight: '300 700' });
      await ff.load(); document.fonts.add(ff); this.font = 'DiceSiegeFredoka';
    } catch (e) { this.font = 'sans-serif'; }
    const loader = new GLTFLoader();
    this.models = {};
    await Promise.all(MODELS.map(async (name) => {
      const g = await loader.loadAsync(`${MODEL_DIR}${name}.glb`);
      const root = g.scene;
      root.traverse((o) => { if (o.isMesh) { o.userData.m = o.material.name || '_defaultMat'; o.castShadow = true; o.receiveShadow = true; } });
      // Centre on x/z (the kit's models sit off-centre).
      const box = new THREE.Box3().setFromObject(root); const c = box.getCenter(new THREE.Vector3());
      const holder = new THREE.Group(); root.position.set(-c.x, 0, -c.z); holder.add(root);
      holder.userData.size = box.getSize(new THREE.Vector3());
      this.models[name] = holder;
    }));
    this.initShared();
    this.buildRoom();
    this.buildTable();
    this.buildGate();
    this.buildVault();
    this.buildProps();
    this.buildSlots();
    this.buildFx();
    this.dice = new Map(); this.dying = []; this.intro = new Map();
    this.monViews = new Map(); this.shotViews = new Map(); this.shotPool = {};
    this.occ = SLOTS.map(() => false);
    this.ready = true;
    this.resize(this.w, this.h);
  }

  mat(key, make) { let m = this.mats.get(key); if (!m) { m = make(); this.mats.set(key, m); } return m; }
  std(color, o = {}) { return new THREE.MeshStandardMaterial({ color, roughness: 0.7, metalness: 0, ...o }); }

  initShared() {
    const s = this.scene;
    // Environment for reflections (gold, gems, polished wood): a little purple room with a warm lamp and neon strips.
    const env = new THREE.Scene();
    const bm = (c, k = 1) => new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k), side: THREE.BackSide });
    env.add(new THREE.Mesh(new THREE.BoxGeometry(30, 16, 30), bm('#1a0d2e')));
    const lamp = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff1d6').multiplyScalar(6) }));
    lamp.rotation.x = Math.PI / 2; lamp.position.y = 7.5; env.add(lamp);
    const strip = (c, x, z, ry) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(16, 0.8), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(3), side: THREE.DoubleSide })); m.position.set(x, 2, z); m.rotation.y = ry; env.add(m); };
    strip('#ff3fb4', 0, -14.5, 0); strip('#30e0d0', -14.5, 0, Math.PI / 2); strip('#a64bff', 14.5, 0, Math.PI / 2); strip('#ff9a3d', 0, 14.5, 0);
    const pm = new THREE.PMREMGenerator(this.renderer);
    this.envTex = pm.fromScene(env, 0.03).texture; pm.dispose();
    s.environment = this.envTex; s.environmentIntensity = 0.55;
    s.background = canvasTex(4, 256, (x) => {
      const g = x.createLinearGradient(0, 0, 0, 256);
      g.addColorStop(0, '#1b0b30'); g.addColorStop(0.5, '#2a1145'); g.addColorStop(1, '#12071f');
      x.fillStyle = g; x.fillRect(0, 0, 4, 256);
    });
    s.fog = new THREE.Fog('#1a0a2c', 18, 40);

    // Lights: one warm lamp over the table (soft shadows), purple and teal rims, a dusky fill.
    s.add(new THREE.HemisphereLight('#8f7bd6', '#2a1238', 0.85));
    const lamp1 = this.lamp = new THREE.SpotLight('#ffe2b0', 3.4, 0, 0.62, 0.55, 0);
    lamp1.position.set(0, 14, 2.2); lamp1.target.position.set(0, 0, 0.3);
    lamp1.castShadow = true; lamp1.shadow.mapSize.setScalar(this.lite ? 1024 : 2048);
    lamp1.shadow.camera.near = 8; lamp1.shadow.camera.far = 19; lamp1.shadow.bias = -0.0004; lamp1.shadow.normalBias = 0.02;
    lamp1.shadow.radius = 3;
    s.add(lamp1, lamp1.target);
    const rimA = new THREE.DirectionalLight('#c06bff', 1.3); rimA.position.set(-9, 5, -8); s.add(rimA);
    const rimB = new THREE.DirectionalLight('#38e6d2', 0.9); rimB.position.set(9, 4, -7); s.add(rimB);
    const front = new THREE.DirectionalLight('#ffb6e0', 0.35); front.position.set(0, 3, 10); s.add(front);

    this.tex = {
      glow: radialTex([[0, 'rgba(255,255,255,1)'], [0.18, 'rgba(255,255,255,0.75)'], [0.45, 'rgba(255,255,255,0.22)'], [1, 'rgba(255,255,255,0)']]),
      soft: radialTex([[0, 'rgba(255,255,255,0.9)'], [0.5, 'rgba(255,255,255,0.35)'], [1, 'rgba(255,255,255,0)']]),
      ring: canvasTex(128, 128, (x) => {
        const g = x.createRadialGradient(64, 64, 34, 64, 64, 64);
        g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.55, 'rgba(255,255,255,1)'); g.addColorStop(0.7, 'rgba(255,255,255,0.6)'); g.addColorStop(1, 'rgba(255,255,255,0)');
        x.fillStyle = g; x.fillRect(0, 0, 128, 128);
      }),
      slot: canvasTex(128, 128, (x) => {
        // A soft rounded-square ring with a faint fill: the slot highlight.
        x.shadowColor = '#fff'; x.shadowBlur = 14; x.strokeStyle = '#fff'; x.lineWidth = 9;
        roundRect(x, 14, 14, 100, 100, 20); x.stroke();
        x.shadowBlur = 0; x.fillStyle = 'rgba(255,255,255,0.16)'; roundRect(x, 14, 14, 100, 100, 20); x.fill();
      }),
      sweep: canvasTex(128, 128, (x) => {
        const g = x.createLinearGradient(0, 0, 128, 0);
        g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
        x.fillStyle = g; x.fillRect(0, 0, 128, 128);
        const v = x.createLinearGradient(0, 0, 0, 128);
        v.addColorStop(0, 'rgba(0,0,0,1)'); v.addColorStop(0.55, 'rgba(0,0,0,0.3)'); v.addColorStop(1, 'rgba(0,0,0,0)');
        x.globalCompositeOperation = 'destination-out'; x.fillStyle = v; x.fillRect(0, 0, 128, 128);
      }),
    };
    this.geo = {
      die: roundedBox(DIE, 0.14, 4),
      pips: pipGeometry(),
      plane: new THREE.PlaneGeometry(1, 1),
      flat: new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      box: new THREE.BoxGeometry(1, 1, 1),
      shard: new THREE.TetrahedronGeometry(0.7, 0),
      chip: new THREE.CylinderGeometry(0.5, 0.5, 0.3, 18),
      ball: new THREE.IcosahedronGeometry(1, 1),
      beam: new THREE.CylinderGeometry(1, 1, 1, 6, 1, true),
      ring: new THREE.RingGeometry(0.72, 1, 48).rotateX(-Math.PI / 2),
    };
    const pipMat = (f, gem) => this.std(gem ? GEM_PIP[f] : FACES[f].pip, gem
      ? { roughness: 0.25, emissive: GEM_PIP[f], emissiveIntensity: 0.55 }
      : { roughness: 0.3 });
    this.pipMats = [null, [1, 2, 3, 4, 5, 6].map((f) => pipMat(f, false)), [1, 2, 3, 4, 5, 6].map((f) => pipMat(f, true))];
    this.tierMats = TIERS.map((t) => t && this.std(t.color, { roughness: t.rough, metalness: t.metal, emissive: t.emis, emissiveIntensity: t.ei }));
    this.hpMats = {
      bg: new THREE.MeshBasicMaterial({ color: '#1b0f2a', depthTest: false, transparent: true, opacity: 0.85 }),
      g: new THREE.MeshBasicMaterial({ color: '#5be06a', depthTest: false, transparent: true }),
      y: new THREE.MeshBasicMaterial({ color: '#ffd23f', depthTest: false, transparent: true }),
      r: new THREE.MeshBasicMaterial({ color: '#ff4a5a', depthTest: false, transparent: true }),
    };
    this.hpGeo = new THREE.PlaneGeometry(1, 1).translate(0.5, 0, 0);
  }

  kitMat(name, kind) {
    const tint = (KIND_KIT[kind] && KIND_KIT[kind][name]) || KIT[name] || '#ffffff';
    return this.mat(`kit|${kind}|${name}`, () => {
      const o = { roughness: 0.72 };
      if (name === 'light') Object.assign(o, { emissive: tint, emissiveIntensity: 1.4 });
      if (name === 'metal') Object.assign(o, { roughness: 0.4, metalness: 0.6 });
      if (name === 'gold') Object.assign(o, { roughness: 0.25, metalness: 1 });
      if (kind === 'ghost') Object.assign(o, { emissive: '#8fa8ff', emissiveIntensity: 0.25, transparent: true, opacity: 0.88 });
      if (kind === 'gravelord' && name === 'woodDark') Object.assign(o, { emissive: '#b46bff', emissiveIntensity: 2 });
      if (kind === 'count' && name === 'light') Object.assign(o, { emissive: '#ff2040', emissiveIntensity: 2 });
      return this.std(tint, o);
    });
  }
  prop(name, kind = 'prop') {
    const o = this.models[name].clone();
    o.traverse((m) => { if (m.isMesh) m.material = this.kitMat(m.userData.m, kind); });
    return o;
  }

  // ---------------------------------------------------------------- the room
  buildRoom() {
    // Casino carpet far below, swallowed by the dark.
    const carpet = canvasTex(256, 256, (x) => {
      x.fillStyle = '#2a0f3d'; x.fillRect(0, 0, 256, 256);
      x.strokeStyle = 'rgba(255,190,80,0.32)'; x.lineWidth = 3;
      for (const [cx, cy] of [[64, 64], [192, 192], [192, 64], [64, 192]]) { x.beginPath(); x.arc(cx, cy, 34, 0, Math.PI * 2); x.stroke(); }
      x.fillStyle = 'rgba(255,90,190,0.28)';
      for (const [cx, cy] of [[64, 64], [192, 192]]) { starPath(x, cx, cy, 20, 8); x.fill(); }
      x.fillStyle = 'rgba(60,230,210,0.22)';
      for (const [cx, cy] of [[192, 64], [64, 192]]) { x.beginPath(); x.moveTo(cx, cy - 20); x.lineTo(cx + 14, cy); x.lineTo(cx, cy + 20); x.lineTo(cx - 14, cy); x.fill(); }
      x.fillStyle = 'rgba(255,190,80,0.25)'; for (const [cx, cy] of [[0, 0], [128, 128], [256, 0], [0, 256], [256, 256], [128, 0], [0, 128]]) { x.beginPath(); x.arc(cx, cy, 6, 0, Math.PI * 2); x.fill(); }
    });
    carpet.wrapS = carpet.wrapT = THREE.RepeatWrapping; carpet.repeat.set(16, 16);
    carpet.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(90, 90), this.std('#7a5a90', { map: carpet, roughness: 0.95 }));
    floor.rotation.x = -Math.PI / 2; floor.position.y = -2.4; floor.receiveShadow = true;
    this.root.add(floor);
    // Neon under-glow and dust in the lamp light.
    const glow = new THREE.Mesh(this.geo.flat, new THREE.MeshBasicMaterial({ map: this.tex.soft, color: '#ff3fb4', transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
    glow.scale.set(22, 1, 17); glow.position.set(0, -2.38, 0.6); this.root.add(glow);
    const glow2 = new THREE.Mesh(this.geo.flat, new THREE.MeshBasicMaterial({ map: this.tex.soft, color: '#7a3cff', transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
    glow2.scale.set(34, 1, 28); glow2.position.set(0, -2.37, 0.6); this.root.add(glow2);
    const n = 140; const pos = new Float32Array(n * 3);
    this.dust = [];
    for (let i = 0; i < n; i++) this.dust.push({ x: rnd(-7, 7), y: rnd(0.3, 6), z: rnd(-5, 6), p: rnd(6.28), s: rnd(0.1, 0.3) });
    const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.dustPts = new THREE.Points(dg, new THREE.PointsMaterial({ map: this.tex.soft, color: '#ffd9a0', size: 0.09, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.dustPts.frustumCulled = false;
    this.root.add(this.dustPts);
  }

  // ---------------------------------------------------------------- the table
  feltTexture() {
    const PX = 200; const W = Math.round((FELT.x1 - FELT.x0) * PX); const H = Math.round((FELT.z1 - FELT.z0) * PX);
    const X = (x) => (x - FELT.x0) * PX; const Y = (z) => (z - FELT.z0) * PX;
    const font = this.font;
    const t = canvasTex(W, H, (x) => {
      // Rich green felt, brighter under the lamp.
      const g = x.createRadialGradient(X(0), Y(0.3), 0, X(0), Y(0.3), W * 0.62);
      g.addColorStop(0, '#22a35a'); g.addColorStop(0.55, '#178548'); g.addColorStop(1, '#0c5a31');
      x.fillStyle = g; x.fillRect(0, 0, W, H);
      // Fibres.
      for (let i = 0; i < 70000; i++) {
        x.fillStyle = Math.random() < 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,30,10,0.08)';
        x.fillRect(Math.random() * W, Math.random() * H, 1 + Math.random() * 2, 1);
      }
      // A faint printed lattice of diamonds and suits.
      x.fillStyle = 'rgba(180,255,200,0.05)';
      for (let gy = 0; gy < H; gy += 50) for (let gx = (gy / 50) % 2 ? 25 : 0; gx < W; gx += 50) {
        x.beginPath(); x.moveTo(gx, gy - 7); x.lineTo(gx + 5, gy); x.lineTo(gx, gy + 7); x.lineTo(gx - 5, gy); x.fill();
      }
      // Gold border.
      x.strokeStyle = '#e8b64a'; x.lineWidth = 6; roundRect(x, 18, 18, W - 36, H - 36, 30); x.stroke();
      x.strokeStyle = 'rgba(232,182,74,0.55)'; x.lineWidth = 2; roundRect(x, 32, 32, W - 64, H - 64, 22); x.stroke();
      // The monster lane: darker felt with gold dashed edges and direction chevrons.
      const lane = (off) => {
        const xo = TRACK[0][0] - off; const xi = -xo; const zt = TRACK[1][1] - off; const zb = FELT.z1 + 1;
        x.beginPath(); x.moveTo(X(xo), Y(zb)); x.arcTo(X(xo), Y(zt), X(0), Y(zt), Math.abs(off * 2 + 0.6) * PX * 0.5 + 20);
        x.arcTo(X(xi), Y(zt), X(xi), Y(zb), Math.abs(off * 2 + 0.6) * PX * 0.5 + 20); x.lineTo(X(xi), Y(zb));
      };
      x.save(); x.lineCap = 'butt';
      lane(0); x.strokeStyle = '#0a3d22'; x.lineWidth = LANE * PX; x.stroke();
      x.shadowColor = 'rgba(0,0,0,0.6)'; x.shadowBlur = 24;
      lane(0); x.strokeStyle = '#0d4527'; x.lineWidth = LANE * PX * 0.82; x.stroke();
      x.shadowBlur = 0;
      x.setLineDash([0.2 * PX, 0.13 * PX]); x.strokeStyle = '#f0c35a'; x.lineWidth = 0.04 * PX;
      lane(LANE / 2); x.stroke(); lane(-LANE / 2); x.stroke();
      x.setLineDash([]); x.restore();
      // Chevrons along the track.
      x.fillStyle = 'rgba(160,255,190,0.13)';
      const legs = [];
      for (let i = 0; i < TRACK.length - 1; i++) legs.push([TRACK[i], TRACK[i + 1]]);
      for (const [[ax, az], [bx, bz]] of legs) {
        const len = Math.hypot(bx - ax, bz - az); const a = Math.atan2(bz - az, bx - ax);
        for (let d = 0.7; d < len - 0.4; d += 0.95) {
          const cx = ax + Math.cos(a) * d; const cz = az + Math.sin(a) * d;
          x.save(); x.translate(X(cx), Y(cz)); x.rotate(a);
          x.beginPath(); x.moveTo(18, 0); x.lineTo(-6, -22); x.lineTo(-18, -22); x.lineTo(6, 0); x.lineTo(-18, 22); x.lineTo(-6, 22); x.closePath(); x.fill();
          x.restore();
        }
      }
      // Slots: inset squares with cream-gold outlines.
      for (const s of SLOTS) {
        const S = 1.06 * PX; const x0 = X(s.x) - S / 2; const y0 = Y(s.y) - S / 2;
        x.fillStyle = '#0f5f33'; roundRect(x, x0, y0, S, S, 24); x.fill();
        x.save(); roundRect(x, x0, y0, S, S, 24); x.clip();
        x.shadowColor = 'rgba(0,0,0,0.75)'; x.shadowBlur = 26; x.shadowOffsetY = 8; x.lineWidth = 22; x.strokeStyle = 'rgba(0,0,0,0.6)';
        roundRect(x, x0 - 10, y0 - 10, S + 20, S + 20, 30); x.stroke(); x.restore();
        x.strokeStyle = 'rgba(244,214,140,0.8)'; x.lineWidth = 4; roundRect(x, x0, y0, S, S, 24); x.stroke();
        x.fillStyle = 'rgba(244,214,140,0.85)';
        for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { x.beginPath(); x.arc(x0 + 14 + a * (S - 28), y0 + 14 + b * (S - 28), 4, 0, Math.PI * 2); x.fill(); }
      }
      // Row lamps' sockets (left of each row).
      for (let r = 0; r < 3; r++) {
        x.strokeStyle = 'rgba(244,214,140,0.7)'; x.lineWidth = 4; x.beginPath(); x.arc(X(-3.38), Y((r - 1) * 1.25), 0.16 * PX, 0, Math.PI * 2); x.stroke();
        x.beginPath(); x.arc(X(3.38), Y((r - 1) * 1.25), 0.16 * PX, 0, Math.PI * 2); x.stroke();
      }
      // The table's printing: the game's name in a gold arc and the paytable of hands.
      x.save(); x.textAlign = 'center'; x.textBaseline = 'middle';
      const title = 'DICE SIEGE'; const R = 9.5 * PX; const cy = Y(2.42) + R; const fs = 0.66 * PX;
      x.font = `700 ${fs}px ${font}`;
      const widths = [...title].map((ch) => x.measureText(ch).width + 0.05 * PX);
      const total = widths.reduce((a, b) => a + b, 0); let ang = -total / R / 2;
      [...title].forEach((ch, i) => {
        const a = ang + widths[i] / R / 2; ang += widths[i] / R;
        x.save(); x.translate(X(0) + Math.sin(a) * R, cy - Math.cos(a) * R); x.rotate(a);
        x.lineWidth = 0.09 * PX; x.strokeStyle = '#3a2408'; x.strokeText(ch, 0, 0);
        const gg = x.createLinearGradient(0, -fs / 2, 0, fs / 2); gg.addColorStop(0, '#fff0a8'); gg.addColorStop(0.5, '#f5c242'); gg.addColorStop(1, '#c98a1c');
        x.fillStyle = gg; x.fillText(ch, 0, 0); x.restore();
      });
      x.font = `600 ${0.18 * PX}px ${font}`; x.fillStyle = 'rgba(250,236,190,0.85)';
      x.fillText('PAIR  ·  TWO PAIR  ·  THREE  ·  FULL HOUSE  ·  STRAIGHT  ·  FOUR  ·  JACKPOT', X(0), Y(3.18));
      x.font = `600 ${0.17 * PX}px ${font}`; x.fillStyle = 'rgba(250,236,190,0.55)';
      x.fillText('MONSTERS PAY IN CHIPS  ·  THE HOUSE ALWAYS DEFENDS', X(0), Y(3.5));
      x.restore();
      // A soft lamp vignette.
      const v = x.createRadialGradient(X(0), Y(0.2), W * 0.3, X(0), Y(0.2), W * 0.7);
      v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,10,5,0.35)');
      x.fillStyle = v; x.fillRect(0, 0, W, H);
    });
    t.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    return t;
  }

  woodTexture() {
    const t = canvasTex(256, 256, (x) => {
      x.fillStyle = '#6b2a17'; x.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 90; i++) {
        const y = Math.random() * 256; x.strokeStyle = Math.random() < 0.5 ? 'rgba(30,8,2,0.25)' : 'rgba(190,90,45,0.18)';
        x.lineWidth = 1 + Math.random() * 3; x.beginPath(); x.moveTo(0, y);
        for (let k = 0; k <= 8; k++) x.lineTo(k * 32, y + Math.sin(k * 0.9 + i) * 4);
        x.stroke();
      }
    });
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(0.5, 0.5);
    return t;
  }

  buildTable() {
    const felt = new THREE.Mesh(new THREE.PlaneGeometry(FELT.x1 - FELT.x0, FELT.z1 - FELT.z0), this.std('#ffffff', { map: this.feltTexture(), roughness: 0.92 }));
    felt.rotation.x = -Math.PI / 2; felt.position.set((FELT.x0 + FELT.x1) / 2, 0, (FELT.z0 + FELT.z1) / 2);
    felt.receiveShadow = true; this.root.add(felt);
    const wood = this.std('#ffffff', { map: this.woodTexture(), roughness: 0.32, metalness: 0.05 });
    const darkWood = this.std('#5a2214', { map: wood.map, roughness: 0.45 });
    const gold = this.gold = this.std('#ffc94a', { roughness: 0.22, metalness: 1, emissive: '#5a3500', emissiveIntensity: 0.25 });
    const up = (geo) => { geo.rotateX(-Math.PI / 2); return geo; };
    const R = 0.55;
    // Padded wood rail with a rounded top.
    const outer = rrShape(FELT.x0 - RAIL, FELT.z0 - RAIL, FELT.x1 + RAIL, FELT.z1 + RAIL, R + RAIL * 0.6);
    outer.holes.push(rrShape(FELT.x0, FELT.z0, FELT.x1, FELT.z1, 0.25, true));
    const railGeo = up(new THREE.ExtrudeGeometry(outer, { depth: RAIL_H - 0.1, bevelEnabled: true, bevelThickness: 0.1, bevelSize: 0.1, bevelSegments: 4, curveSegments: 10 }));
    const rail = new THREE.Mesh(railGeo, wood); rail.position.y = 0.0; rail.castShadow = true; rail.receiveShadow = true;
    this.root.add(rail);
    // Gold trim where rail meets felt, and a gold band round the outside.
    const trim = rrShape(FELT.x0 - 0.2, FELT.z0 - 0.2, FELT.x1 + 0.2, FELT.z1 + 0.2, 0.4);
    trim.holes.push(rrShape(FELT.x0 + 0.02, FELT.z0 + 0.02, FELT.x1 - 0.02, FELT.z1 - 0.02, 0.24, true));
    const trimM = new THREE.Mesh(up(new THREE.ExtrudeGeometry(trim, { depth: 0.04, bevelEnabled: false, curveSegments: 10 })), gold);
    trimM.position.y = 0.005; trimM.receiveShadow = true; this.root.add(trimM);
    const band = rrShape(FELT.x0 - RAIL - 0.08, FELT.z0 - RAIL - 0.08, FELT.x1 + RAIL + 0.08, FELT.z1 + RAIL + 0.08, R + RAIL * 0.6 + 0.08);
    band.holes.push(rrShape(FELT.x0 - RAIL + 0.2, FELT.z0 - RAIL + 0.2, FELT.x1 + RAIL - 0.2, FELT.z1 + RAIL - 0.2, R, true));
    const bandM = new THREE.Mesh(up(new THREE.ExtrudeGeometry(band, { depth: 0.07, bevelEnabled: false, curveSegments: 10 })), gold);
    bandM.position.y = -0.14; this.root.add(bandM);
    // The table body below.
    const body = rrShape(FELT.x0 - RAIL + 0.1, FELT.z0 - RAIL + 0.1, FELT.x1 + RAIL - 0.1, FELT.z1 + RAIL - 0.1, R);
    const bodyM = new THREE.Mesh(up(new THREE.ExtrudeGeometry(body, { depth: 0.95, bevelEnabled: false, curveSegments: 10 })), darkWood);
    bodyM.position.y = -1.1; bodyM.receiveShadow = true; this.root.add(bodyM);
    // Neon strip under the lip.
    const neon = rrShape(FELT.x0 - RAIL + 0.06, FELT.z0 - RAIL + 0.06, FELT.x1 + RAIL - 0.06, FELT.z1 + RAIL - 0.06, R);
    neon.holes.push(rrShape(FELT.x0 - RAIL + 0.14, FELT.z0 - RAIL + 0.14, FELT.x1 + RAIL - 0.14, FELT.z1 + RAIL - 0.14, R, true));
    const neonM = new THREE.Mesh(up(new THREE.ExtrudeGeometry(neon, { depth: 0.06, bevelEnabled: false, curveSegments: 10 })), new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff4fc8').multiplyScalar(1.6) }));
    neonM.position.y = -1.14; this.root.add(neonM);
    // Pedestal.
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 3, 1.3, 24), darkWood); ped.position.y = -1.75; this.root.add(ped);
    // Row lamps: light up in the hand's colour when a row makes a hand.
    this.rowLamps = [];
    for (let r = 0; r < 3; r++) {
      for (const sx of [-1, 1]) {
        const m = new THREE.Mesh(new THREE.SphereGeometry(0.1, 16, 8), new THREE.MeshStandardMaterial({ color: '#3a2a10', roughness: 0.3, emissive: '#000000' }));
        m.scale.y = 0.6; m.position.set(sx * 3.38, 0.04, (r - 1) * 1.25); this.root.add(m);
        this.rowLamps.push({ r, m, c: new THREE.Color(), on: 0 });
      }
    }
  }

  buildGate() {
    // The graveyard gate where monsters come in: stone pillars with fire baskets, an iron arch and a purple portal.
    const g = new THREE.Group(); g.position.set(GATE.x, 0, GATE.z);
    const stone = this.std('#6f6488', { roughness: 0.85 }); const stoneTop = this.std('#8c82a8', { roughness: 0.8 });
    const iron = this.std('#2a2238', { roughness: 0.4, metalness: 0.7 });
    for (const sx of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.95, 0.26), stone); p.position.set(sx * 0.62, 0.475, 0); p.castShadow = true; p.receiveShadow = true;
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.08, 0.34), stoneTop); cap.position.set(sx * 0.62, 0.99, 0); cap.castShadow = true;
      const fb = this.prop('fireBasket'); fb.scale.setScalar(1.1); fb.position.set(sx * 0.62, 1.03, 0);
      g.add(p, cap, fb);
      this.fires = this.fires || []; this.fires.push(new THREE.Vector3(GATE.x + sx * 0.62, 1.2, GATE.z));
    }
    const arch = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.04, 6, 24, Math.PI), iron); arch.position.y = 0.92; g.add(arch);
    // Iron spikes along the arch.
    for (let i = 1; i < 8; i++) {
      const ang = (i / 8) * Math.PI;
      const sp = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.16, 4), iron);
      sp.position.set(Math.cos(ang) * 0.7, 0.92 + Math.sin(ang) * 0.7, 0); sp.rotation.z = ang - Math.PI / 2; g.add(sp);
    }
    // A little sign: where the monsters come in.
    const signTex = canvasTex(256, 80, (x) => {
      x.fillStyle = '#2a1a2e'; roundRect(x, 4, 4, 248, 72, 16); x.fill();
      x.strokeStyle = '#e8b64a'; x.lineWidth = 5; roundRect(x, 6, 6, 244, 68, 14); x.stroke();
      x.font = `700 44px ${this.font}`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#ffd23f'; x.fillText('GRAVE GATE', 128, 42);
    });
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(0.75, 0.235), new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.6, emissive: '#ffffff', emissiveMap: signTex, emissiveIntensity: 0.25 }));
    sign.position.set(0, 1.47, 0.03); g.add(sign);
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.2, 0.03), iron); post.position.set(0, 1.3, 0); g.add(post);
    const portalTex = canvasTex(128, 128, (x) => {
      const gr = x.createRadialGradient(64, 70, 4, 64, 70, 64);
      gr.addColorStop(0, 'rgba(255,220,255,1)'); gr.addColorStop(0.3, 'rgba(190,90,255,0.9)'); gr.addColorStop(0.7, 'rgba(90,20,180,0.5)'); gr.addColorStop(1, 'rgba(40,0,80,0)');
      x.fillStyle = gr; x.fillRect(0, 0, 128, 128);
    });
    this.portal = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 1.25), new THREE.MeshBasicMaterial({ map: portalTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    this.portal.position.set(0, 0.6, 0.05); g.add(this.portal);
    const gc = this.prop('gravestoneCross'); gc.scale.setScalar(0.7); gc.position.set(1.0, 0, -1.0); gc.rotation.y = -0.4; g.add(gc);
    const gs = this.prop('gravestoneRound'); gs.scale.setScalar(0.62); gs.position.set(0.98, 0, -1.55); gs.rotation.y = 0.25; g.add(gs);
    this.root.add(g);
  }

  buildVault() {
    // The cashier's vault where monsters leak out: a steel safe with gold trim and a red alarm lamp.
    const g = new THREE.Group(); g.position.set(VAULT.x, 0, VAULT.z);
    const steel = this.std('#3b3552', { roughness: 0.35, metalness: 0.75 });
    const box = new THREE.Mesh(roundedBox(1, 0.08, 2), steel); box.scale.set(1.2, 0.85, 0.8); box.position.y = 0.425; box.castShadow = true; box.receiveShadow = true; g.add(box);
    const mouth = new THREE.Mesh(new THREE.PlaneGeometry(0.78, 0.62), new THREE.MeshBasicMaterial({ color: '#12020a' }));
    mouth.position.set(0, 0.36, -0.405); mouth.rotation.y = Math.PI; g.add(mouth);
    this.vaultGlow = new THREE.Mesh(new THREE.PlaneGeometry(0.78, 0.62), new THREE.MeshBasicMaterial({ map: this.tex.soft, color: '#ff2a40', transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.vaultGlow.position.set(0, 0.36, -0.41); this.vaultGlow.rotation.y = Math.PI; g.add(this.vaultGlow);
    // Round gold door swung open to the side.
    const door = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.07, 28), this.gold);
    door.rotation.set(Math.PI / 2, 0, 0); door.position.set(0.0, 0, 0); const hinge = new THREE.Group(); hinge.position.set(-0.6, 0.4, -0.42);
    const dpiv = new THREE.Group(); door.position.set(0.34, 0, -0.04); dpiv.add(door); dpiv.rotation.y = 1.9; hinge.add(dpiv); g.add(hinge);
    for (let i = 0; i < 6; i++) {
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.28), steel); spoke.rotation.z = 0; spoke.position.set(0.34, 0, -0.09);
      spoke.rotation.set(0, 0, (i * Math.PI) / 3); spoke.geometry = new THREE.BoxGeometry(0.28, 0.03, 0.03); dpiv.add(spoke);
    }
    // Top: a chip slot sign and an alarm lamp.
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.04, 0.5), this.gold); plate.position.set(0, 0.86, 0.02); g.add(plate);
    const frontTex = canvasTex(256, 96, (x) => {
      x.fillStyle = '#1d1530'; roundRect(x, 4, 4, 248, 88, 14); x.fill();
      x.strokeStyle = '#e8b64a'; x.lineWidth = 6; roundRect(x, 7, 7, 242, 82, 12); x.stroke();
      x.font = `700 46px ${this.font}`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#ffd23f'; x.fillText('CASHIER', 128, 50);
    });
    const front = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 0.345), new THREE.MeshStandardMaterial({ map: frontTex, roughness: 0.5, emissive: '#ffffff', emissiveMap: frontTex, emissiveIntensity: 0.3 }));
    front.position.set(0, 0.45, 0.405); g.add(front);
    const lampMat = this.vaultLampMat = new THREE.MeshStandardMaterial({ color: '#ff3040', emissive: '#ff1030', emissiveIntensity: 0.6, roughness: 0.3 });
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.11, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), lampMat); lamp.position.set(0, 0.88, 0.02); g.add(lamp);
    const stack = this.chipStack(5, '#ffd23f'); stack.position.set(-0.32, 0.88, 0.1); g.add(stack);
    const stack2 = this.chipStack(3, '#ff4a6e'); stack2.position.set(0.32, 0.88, 0.12); g.add(stack2);
    this.root.add(g);
  }

  chipStack(n, color, lean = 0.012) {
    const g = new THREE.Group();
    const m = this.mat(`chip|${color}`, () => this.std(color, { roughness: 0.35, metalness: 0.15 }));
    const edge = this.mat('chipEdge', () => this.std('#fbf3df', { roughness: 0.4 }));
    for (let i = 0; i < n; i++) {
      const c = new THREE.Mesh(this.geo.chip, i % 2 ? m : m); c.scale.set(0.26, 0.2, 0.26); c.position.set(rnd(-lean, lean), 0.03 + i * 0.06, rnd(-lean, lean)); c.rotation.y = rnd(6);
      c.castShadow = true; c.receiveShadow = true; g.add(c);
      const s = new THREE.Mesh(this.geo.chip, edge); s.scale.set(0.265, 0.07, 0.265); s.position.copy(c.position); g.add(s);
    }
    return g;
  }

  buildProps() {
    // Lanterns on the far rail corners, chip stacks and a chalice on the felt, candles by the gate.
    this.lanterns = [];
    const lantern = (x, z, s = 1.6) => {
      const l = this.prop('lanternGlass'); l.scale.setScalar(s); l.position.set(x, RAIL_H, z); this.root.add(l);
      this.lanterns.push(new THREE.Vector3(x, RAIL_H + 0.25 * s, z));
    };
    lantern(FELT.x0 - RAIL * 0.45, FELT.z0 - RAIL * 0.45); lantern(FELT.x1 + RAIL * 0.45, FELT.z0 - RAIL * 0.45);
    lantern(0, FELT.z0 - RAIL * 0.5, 1.3);
    const st = [[-2.95, 4.0, 6, '#ffd23f'], [-2.62, 4.14, 4, '#ff4a6e'], [-3.05, 3.7, 3, '#3d9bff'], [2.95, 3.98, 5, '#3d9bff'], [2.66, 4.16, 7, '#ffd23f'], [3.08, 3.68, 2, '#a45cff']];
    for (const [x, z, n, c] of st) { const s = this.chipStack(n, c); s.position.set(x, 0, z); this.root.add(s); }
    const ch = this.prop('detailChalice'); ch.scale.setScalar(1.6); ch.position.set(-2.3, 0, 4.15); this.root.add(ch);
    const urn = this.prop('urn'); urn.scale.setScalar(1.1); urn.position.set(FELT.x0 + 0.28, 0, FELT.z0 + 0.3); this.root.add(urn);
    const urn2 = this.prop('urn'); urn2.scale.setScalar(1.1); urn2.position.set(FELT.x1 - 0.28, 0, FELT.z0 + 0.3); this.root.add(urn2);
    const c1 = this.prop('lanternCandle'); c1.scale.setScalar(1.2); c1.position.set(GATE.x + 0.78, 0, GATE.z + 0.2); this.root.add(c1);
    this.lanterns.push(new THREE.Vector3(GATE.x + 0.78, 0.25, GATE.z + 0.2));
  }

  // ---------------------------------------------------------------- slot highlights
  buildSlots() {
    this.slotFx = SLOTS.map((s) => {
      const m = new THREE.Mesh(this.geo.flat, new THREE.MeshBasicMaterial({ map: this.tex.slot, color: '#ffffff', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
      m.scale.set(1.24, 1, 1.24); m.position.set(s.x, 0.012, s.y); m.renderOrder = 2; this.root.add(m);
      return { m, c: new THREE.Color(), o: 0 };
    });
    // A light sweep for new hands, and a preview ring for merges.
    this.sweeps = [];
  }

  // ---------------------------------------------------------------- effects
  buildFx() {
    const inst = (geo, mat, n) => {
      const m = new THREE.InstancedMesh(geo, mat, n); m.frustumCulled = false; m.count = 0;
      const c = new THREE.Color('#ffffff'); for (let i = 0; i < n; i++) m.setColorAt(i, c);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.root.add(m); return m;
    };
    this.glowMesh = inst(this.geo.plane, new THREE.MeshBasicMaterial({ map: this.tex.glow, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }), 1400);
    this.glowMesh.renderOrder = 6;
    this.solidMesh = inst(this.geo.box, this.std('#ffffff', { roughness: 0.55 }), 500);
    this.solidMesh.castShadow = true;
    this.shardMesh = inst(this.geo.shard, this.std('#ffffff', { roughness: 0.25, metalness: 0.1 }), 300);
    this.chipMesh = inst(this.geo.chip, this.std('#ffffff', { roughness: 0.35, metalness: 0.2 }), 260);
    this.chipMesh.castShadow = true;
    this.beamMesh = inst(this.geo.beam, new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }), 500);
    this.beamMesh.renderOrder = 7;
    this.glows = []; this.imm = []; this.solids = []; this.beams = []; this.rings = []; this.ringPool = [];
    this.dummy = new THREE.Object3D(); this.tmpC = new THREE.Color();
  }

  // A soft additive glow quad (camera-facing).
  glow(x, y, z, o = {}) {
    if (this.glows.length >= 1300) return;
    this.glows.push({ x, y, z, vx: o.vx || 0, vy: o.vy || 0, vz: o.vz || 0, g: o.g || 0, drag: o.drag ?? 0, s0: o.size || 0.3, s1: o.size1 ?? (o.size || 0.3), c: new THREE.Color(o.color || '#ffffff'), k: o.k ?? 1, life: 0, max: o.life || 0.4, delay: o.delay || 0 });
  }
  // One frame only (shot halos, lantern flames).
  glowNow(x, y, z, size, color, k = 1) { if (this.imm.length < 300) this.imm.push({ x, y, z, size, c: color, k }); }
  sparks(x, y, z, n, colors, o = {}) {
    for (let i = 0; i < n; i++) {
      const a = rnd(6.283); const sp = (o.speed ?? 2.5) * rnd(0.4, 1.2);
      this.glow(x, y, z, { vx: Math.cos(a) * sp, vz: Math.sin(a) * sp, vy: (o.up ?? 2) * rnd(0.4, 1.3), g: o.g ?? 6, drag: o.drag ?? 2, size: (o.size || 0.12) * rnd(0.7, 1.3), size1: 0, color: colors[i % colors.length], life: (o.life || 0.5) * rnd(0.7, 1.3), k: o.k ?? 1.2 });
    }
  }
  // Lit bits that tumble and bounce: kind 'box' | 'shard' | 'chip'.
  bits(x, y, z, n, colors, o = {}) {
    for (let i = 0; i < n; i++) {
      if (this.solids.length >= 900) return;
      const a = rnd(6.283); const sp = (o.speed ?? 2.4) * rnd(0.4, 1.1);
      const s = (o.size || 0.08) * rnd(0.7, 1.3);
      this.solids.push({
        kind: o.kind || 'box', x: x + rnd(-0.1, 0.1), y, z: z + rnd(-0.1, 0.1), vx: Math.cos(a) * sp + (o.vx || 0), vy: (o.up ?? 3) * rnd(0.6, 1.2), vz: Math.sin(a) * sp + (o.vz || 0),
        g: o.g ?? 12, rx: rnd(6), ry: rnd(6), rz: rnd(6), wr: rnd(-14, 14), sx: s * (o.sx || 1), sy: s * (o.sy || 1), sz: s * (o.sz || 1),
        c: new THREE.Color(colors[Math.floor(Math.random() * colors.length)]), life: 0, max: (o.life || 1.1) * rnd(0.8, 1.2), floor: o.floor ?? 0.02, fly: o.fly || null,
      });
    }
  }
  // Chips that pop out and fly up toward the top of the screen.
  chipsFly(x, y, z, n, big = false) {
    for (let i = 0; i < n; i++) {
      if (this.solids.length >= 900) return;
      this.solids.push({
        kind: 'chip', x: x + rnd(-0.15, 0.15), y, z: z + rnd(-0.15, 0.15), vx: rnd(-1.5, 1.5) * (big ? 2.5 : 1), vy: rnd(3.5, 5.5) * (big ? 1.3 : 1), vz: rnd(-1.2, 0.6) * (big ? 2 : 1),
        g: 7, rx: rnd(6), ry: 0, rz: rnd(6), wr: rnd(-12, 12), sx: 0.26, sy: 0.2, sz: 0.26,
        c: new THREE.Color(CHIP_COLORS[Math.floor(Math.random() * (big ? CHIP_COLORS.length : 3))]), life: 0, max: rnd(1.0, 1.3) * (big ? 1.5 : 1), floor: -99, fly: { t: rnd(0.25, 0.4) },
      });
    }
  }
  beam(a, b, color, w = 0.05, life = 0.2, jag = 0) {
    const pts = [a.clone()];
    if (jag > 0) {
      const d = b.clone().sub(a); const len = d.length(); const n = Math.max(2, Math.ceil(len / 0.32));
      for (let i = 1; i < n; i++) pts.push(a.clone().addScaledVector(d, i / n).add(new THREE.Vector3(rnd(-jag, jag), rnd(-jag, jag), rnd(-jag, jag))));
    }
    pts.push(b.clone());
    for (let i = 0; i < pts.length - 1; i++) if (this.beams.length < 480) this.beams.push({ a: pts[i], b: pts[i + 1], w, c: new THREE.Color(color), life: 0, max: life });
    return pts;
  }
  ring(x, y, z, r0, r1, color, life = 0.45, k = 1) {
    let mesh = this.ringPool.pop();
    if (!mesh) { mesh = new THREE.Mesh(this.geo.ring, new THREE.MeshBasicMaterial({ map: this.tex.ring, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })); mesh.renderOrder = 5; }
    mesh.material.color.set(color); mesh.position.set(x, y, z); this.root.add(mesh);
    this.rings.push({ mesh, r0, r1, life: 0, max: life, k });
  }
  puff(x, y, z, n, color, size = 0.4, spread = 0.4) {
    for (let i = 0; i < n; i++) this.glow(x + rnd(-spread, spread), y + rnd(0, 0.2), z + rnd(-spread, spread), { vy: rnd(0.2, 0.6), vx: rnd(-0.3, 0.3), vz: rnd(-0.3, 0.3), size: size * 0.6, size1: size * 1.4, color, life: rnd(0.6, 1.1), k: 0.5 });
  }

  animFx(dt) {
    // Glows.
    let n = 0; const G = this.glows;
    for (let i = 0; i < G.length; i++) {
      const p = G[i];
      if (p.delay > 0) { p.delay -= dt; G[n++] = p; continue; }
      p.life += dt; if (p.life >= p.max) continue;
      const k = p.drag ? Math.exp(-p.drag * dt) : 1;
      p.vx *= k; p.vz *= k; p.vy = p.vy * k - p.g * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      G[n++] = p;
    }
    G.length = n;
    // Solid bits.
    n = 0; const S = this.solids;
    for (let i = 0; i < S.length; i++) {
      const p = S[i]; p.life += dt; if (p.life >= p.max) continue;
      if (p.fly && p.life > p.fly.t) { // chips: swoop up toward the top of the screen
        p.vx *= Math.exp(-2 * dt); p.vy += (9 - p.vy) * Math.min(1, dt * 3); p.vz += (-7 - p.vz) * Math.min(1, dt * 2.5);
      } else p.vy -= p.g * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.y < p.floor) { p.y = p.floor; p.vy *= -0.35; p.vx *= 0.6; p.vz *= 0.6; p.wr *= 0.6; }
      p.rx += p.wr * dt; p.rz += p.wr * 0.6 * dt;
      S[n++] = p;
    }
    S.length = n;
    // Beams.
    this.beams = this.beams.filter((b) => (b.life += dt) < b.max);
    // Rings.
    this.rings = this.rings.filter((r) => {
      r.life += dt; const t = r.life / r.max;
      if (t >= 1) { this.root.remove(r.mesh); this.ringPool.push(r.mesh); return false; }
      r.mesh.scale.setScalar(r.r0 + (r.r1 - r.r0) * easeOut(t));
      r.mesh.material.opacity = r.k * (1 - t) ** 1.5;
      return true;
    });
    // Sweeps.
    this.sweeps = this.sweeps.filter((s) => {
      s.life += dt; const t = s.life / s.max;
      if (t >= 1) { this.root.remove(s.m); s.m.material.dispose(); return false; }
      s.m.position.x = -3.4 + 6.8 * easeInOut(t);
      s.m.material.opacity = Math.sin(Math.PI * t) * 0.95;
      return true;
    });
  }

  // Build instance buffers (camera-facing glows need the camera), once per render.
  drawFx() {
    const d = this.dummy; const cq = this.camera.quaternion;
    const gm = this.glowMesh; let n = 0; const c = this.tmpC;
    const put = (x, y, z, s, col, k) => {
      if (n >= 1400) return;
      d.position.set(x, y, z); d.quaternion.copy(cq); d.scale.set(s, s, s); d.updateMatrix();
      gm.setMatrixAt(n, d.matrix); c.copy(col).multiplyScalar(k); gm.setColorAt(n, c); n++;
    };
    for (const p of this.glows) {
      if (p.delay > 0) continue;
      const t = p.life / p.max; const s = p.s0 + (p.s1 - p.s0) * t;
      const fade = t < 0.15 ? t / 0.15 : 1 - (t - 0.15) / 0.85;
      put(p.x, p.y, p.z, Math.max(0.001, s), p.c, p.k * fade);
    }
    for (const p of this.imm) { c.set(p.c); put(p.x, p.y, p.z, p.size, c.clone(), p.k); }
    this.imm.length = 0;
    gm.count = n; gm.instanceMatrix.needsUpdate = true; gm.instanceColor.needsUpdate = true;
    // Solids by kind.
    const fill = (mesh, kind) => {
      let k = 0;
      for (const p of this.solids) {
        if (p.kind !== kind) continue;
        const f = Math.min(1, (p.max - p.life) / 0.3);
        d.position.set(p.x, p.y, p.z); d.rotation.set(p.rx, p.ry, p.rz); d.scale.set(p.sx * f, p.sy * f, p.sz * f); d.updateMatrix();
        mesh.setMatrixAt(k, d.matrix); mesh.setColorAt(k, p.c); k++;
        if (k >= mesh.instanceMatrix.count) break;
      }
      mesh.count = k; mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor.needsUpdate = true;
    };
    fill(this.solidMesh, 'box'); fill(this.shardMesh, 'shard'); fill(this.chipMesh, 'chip');
    // Beams.
    const bm = this.beamMesh; let k = 0; const up = this.v3b.set(0, 1, 0);
    for (const b of this.beams) {
      const t = b.life / b.max; const dir = this.v3.subVectors(b.b, b.a); const len = dir.length();
      if (len < 1e-4) continue;
      d.position.copy(b.a).addScaledVector(dir, 0.5);
      d.quaternion.setFromUnitVectors(up, dir.divideScalar(len));
      const w = b.w * (1 - t * 0.5) * (0.8 + 0.4 * Math.random());
      d.scale.set(w, len, w); d.updateMatrix();
      bm.setMatrixAt(k, d.matrix); c.copy(b.c).multiplyScalar(1.6 * (1 - t)); bm.setColorAt(k, c); k++;
    }
    bm.count = k; bm.instanceMatrix.needsUpdate = true; bm.instanceColor.needsUpdate = true;
  }

  // ---------------------------------------------------------------- dice
  emblemTex(face, tier) {
    return this.mat(`emblem|${face}|${tier}`, () => {
      const f = FACES[face];
      const t = canvasTex(128, 160, (x) => {
        x.shadowColor = 'rgba(0,0,0,0.5)'; x.shadowBlur = 8; x.shadowOffsetY = 4;
        x.fillStyle = '#24324a'; x.beginPath(); x.arc(64, 60, 54, 0, Math.PI * 2); x.fill();
        x.shadowBlur = 0; x.shadowOffsetY = 0;
        const g = x.createLinearGradient(0, 10, 0, 110); g.addColorStop(0, f.color); g.addColorStop(1, f.pip);
        x.fillStyle = g; x.beginPath(); x.arc(64, 60, 46, 0, Math.PI * 2); x.fill();
        x.strokeStyle = 'rgba(255,255,255,0.55)'; x.lineWidth = 3; x.beginPath(); x.arc(64, 60, 40, Math.PI * 1.1, Math.PI * 1.9); x.stroke();
        drawIcon(x, face, 64, 60, 56, '#24324a'); drawIcon(x, face, 64, 57, 56, '#ffffff');
        // Tier stars.
        const n = tier; const w = 20; const x0 = 64 - ((n - 1) * w) / 2;
        for (let i = 0; i < n; i++) {
          starPath(x, x0 + i * w, 138, 14, 6.2); x.fillStyle = '#24324a'; x.fill();
          starPath(x, x0 + i * w, 136, 11, 4.8); x.fillStyle = '#ffd23f'; x.fill();
        }
      });
      return new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false });
    });
  }

  makeDie(d, slot) {
    const g = new THREE.Group(); const spin = new THREE.Group(); g.add(spin);
    const mat = this.tierMats[d.tier].clone();
    const body = new THREE.Mesh(this.geo.die, mat); body.castShadow = true; body.receiveShadow = true;
    const pips = new THREE.Mesh(this.geo.pips, this.pipMats[d.tier === 1 ? 1 : 2]); pips.castShadow = false;
    spin.add(body, pips);
    const emblem = new THREE.Sprite(this.emblemTex(d.face, d.tier)); emblem.scale.set(0.36, 0.45, 1); emblem.renderOrder = 8;
    this.root.add(g, emblem);
    const s = SLOTS[slot];
    const yaw = rnd(-0.16, 0.16);
    const v = {
      id: d.id, slot, face: d.face, tier: d.tier, g, spin, body, pips, mat, emblem, yaw,
      pos: new THREE.Vector3(s.x, HALF, s.y), q: faceQuat(d.face, yaw), anim: null, kick: 0, kickDir: 0,
      pulse: 0, pulseC: new THREE.Color('#ffffff'), flash: 0, phase: rnd(6.28), lift: 0, dark: 0, hidden: false, glowK: 0,
    };
    g.position.copy(v.pos); spin.quaternion.copy(v.q);
    return v;
  }
  setDieTier(v, tier) {
    v.tier = tier;
    const m = this.tierMats[tier];
    v.mat.color.copy(m.color); v.mat.roughness = m.roughness; v.mat.metalness = m.metalness; v.mat.emissive.copy(m.emissive); v.mat.emissiveIntensity = m.emissiveIntensity;
    v.baseEmis = null;
    v.pips.material = this.pipMats[tier === 1 ? 1 : 2];
    v.emblem.material = this.emblemTex(v.face, tier);
  }
  removeDie(v) { this.root.remove(v.g, v.emblem); v.mat.dispose(); }
  slotPos(slot, out = new THREE.Vector3()) { const s = SLOTS[slot]; return out.set(s.x, HALF, s.y); }

  syncDice(dt, game) {
    const seen = new Set();
    game.slots.forEach((d, i) => {
      this.occ[i] = !!d;
      if (!d) return;
      seen.add(d.id);
      let v = this.dice.get(d.id);
      if (!v) {
        v = this.makeDie(d, i); this.dice.set(d.id, v);
        const intro = this.intro.get(d.id); this.intro.delete(d.id);
        if (intro && intro.type === 'roll') this.startRoll(v);
        else if (intro && intro.type === 'merge') { v.anim = { type: 'mergeIn', t: -intro.delay, T: 0.75, spins: 2 }; v.hidden = true; }
        else { v.anim = { type: 'pop', t: 0, T: 0.35 }; }
      }
      if (v.slot !== i) { v.slot = i; this.startHop(v); }
      if (v.face !== d.face) { v.face = d.face; v.q = faceQuat(d.face, v.yaw); v.emblem.material = this.emblemTex(d.face, v.tier); if (!v.anim || v.anim.type !== 'roll') v.anim = { type: 'flip', t: 0, T: 0.6, from: v.pos.clone() }; }
      if (v.tier !== d.tier) { const down = d.tier < v.tier; this.setDieTier(v, d.tier); if (down) { v.dark = 1; v.anim = v.anim || { type: 'shrink', t: 0, T: 0.5 }; } }
    });
    for (const [id, v] of this.dice) if (!seen.has(id)) { this.removeDie(v); this.dice.delete(id); }
    const ut = this.rtime;
    for (const v of this.dice.values()) this.animDie(v, dt, ut, game);
    // Dice on their way out (merging).
    this.dying = this.dying.filter((x) => {
      x.t += dt; const v = x.v; const k = clamp(x.t / x.T, 0, 1);
      if (x.type === 'slam') {
        const e = k * k; v.g.position.lerpVectors(x.from, x.to, e); v.g.position.y += Math.sin(Math.PI * k) * 0.5;
        v.spin.rotation.set(0, 0, 0); v.spin.quaternion.copy(v.q);
        v.emblem.visible = false;
      } else { const s = 1 - k; v.g.scale.setScalar(Math.max(0.001, s * (1 + 0.3 * k))); v.emblem.visible = false; }
      if (x.t >= x.T) { this.removeDie(v); return false; }
      return true;
    });
  }

  startRoll(v) {
    const home = this.slotPos(v.slot);
    const from = new THREE.Vector3(home.x * 0.6 + rnd(-1.2, 1.2), 1.6, ROLL_FROM_Z);
    const dir = home.clone().sub(from).setY(0).normalize();
    v.anim = { type: 'roll', t: 0, T: 0.95, from, home, axis: new THREE.Vector3(dir.z, 0, -dir.x), A: Math.PI * (4 + Math.floor(rnd(0, 3))) + rnd(-0.3, 0.3), hits: 0 };
    v.pos.copy(from); v.g.position.copy(from);
  }
  startHop(v) {
    const home = this.slotPos(v.slot);
    const from = v.g.position.clone();
    const dist = Math.hypot(home.x - from.x, home.z - from.z);
    v.anim = { type: 'hop', t: 0, T: clamp(0.18 + dist * 0.06, 0.18, 0.4), from, home, h: 0.25 + dist * 0.12 + (from.y - HALF) * 0.3 };
  }

  animDie(v, dt, ut, game) {
    const home = this.slotPos(v.slot, this.v3);
    const g = v.g; const sp = v.spin;
    const dragging = this.drag && this.drag.from === v.slot && this.drag.clientX !== undefined;
    let squash = 0; const pos = g.position; let q = v.q; let scale = 1;
    v.hidden = false;
    const a = v.anim;
    if (dragging) {
      v.anim = null;
      const p = this.pointerOnPlane(this.drag.clientX, this.drag.clientY, HALF + 0.55);
      if (p) {
        const k = Math.min(1, dt * 22 + 0.25);
        const vx = p.x - pos.x; const vz = p.z - pos.z;
        pos.x += vx * k; pos.z += vz * k; pos.y += (HALF + 0.55 - pos.y) * Math.min(1, dt * 14 + 0.15);
        v.tiltX = clamp(vz * 0.6, -0.4, 0.4); v.tiltZ = clamp(-vx * 0.6, -0.4, 0.4);
      }
      this.q.setFromEuler(new THREE.Euler(v.tiltX || 0, 0, v.tiltZ || 0)); q = this.q.clone().multiply(v.q);
      v.dragged = true;
    } else if (a) {
      a.t += dt; const k = clamp(a.t / a.T, 0, 1);
      if (a.type === 'roll') {
        // Thrown in from the player's side: a fall, three bounces and a settle, tumbling all the way.
        const e = 1 - (1 - k) ** 2.2;
        pos.x = a.from.x + (a.home.x - a.from.x) * e; pos.z = a.from.z + (a.home.z - a.from.z) * e;
        const B = [0, 0.32, 0.6, 0.8, 0.93]; const H = [a.from.y - HALF, 0.55, 0.22, 0.07];
        let y = 0; let hit = 0;
        if (k < B[1]) { const s = k / B[1]; y = H[0] * (1 - s * s); } else {
          for (let i = 1; i < B.length - 1; i++) if (k >= B[i] && k < B[i + 1]) { const s = (k - B[i]) / (B[i + 1] - B[i]); y = 4 * H[i] * s * (1 - s); hit = i; }
          if (k >= B[B.length - 1]) hit = 4;
        }
        pos.y = HALF + y;
        if (hit > a.hits) {
          a.hits = hit;
          if (hit <= 3) { this.puff(pos.x, 0.05, pos.z, 3, '#cfe8d8', 0.32, 0.3); a.sq = 1; }
        }
        a.sq = Math.max(0, (a.sq || 0) - dt * 7); squash = a.sq * 0.18;
        const ang = -a.A * (1 - easeOut(Math.min(1, k * 1.08)));
        q = this.q.setFromAxisAngle(a.axis, ang).clone().multiply(v.q);
      } else if (a.type === 'hop') {
        const e = easeInOut(k);
        pos.lerpVectors(a.from, a.home, e); pos.y = a.from.y + (HALF - a.from.y) * e + 4 * a.h * k * (1 - k);
        if (k >= 1) { squash = 0.12; this.puff(pos.x, 0.05, pos.z, 2, '#cfe8d8', 0.28, 0.25); }
      } else if (a.type === 'mergeIn') {
        if (a.t < 0) { v.hidden = true; } else {
          const kk = clamp(a.t / a.T, 0, 1); const e = easeOut(kk);
          pos.set(home.x, HALF + Math.sin(Math.PI * Math.min(1, kk * 1.2)) * 0.9, home.z);
          scale = kk < 0.25 ? 0.4 + (kk / 0.25) * 0.9 : 1.3 - 0.3 * easeOut((kk - 0.25) / 0.75);
          q = this.q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI * 2 * a.spins * (1 - e)).clone()
            .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0.4).normalize(), Math.PI * 2 * (1 - e))).multiply(v.q);
          if (kk >= 1) squash = 0.15;
        }
      } else if (a.type === 'flip') {
        // Scrambled by a boss: jump, spin, land on the new face.
        const e = easeOut(k);
        pos.set(home.x, HALF + 4 * 0.75 * k * (1 - k), home.z);
        q = this.q.setFromAxisAngle(new THREE.Vector3(1, 0, 0.5).normalize(), -Math.PI * 3 * (1 - e)).clone().multiply(v.q);
        if (k >= 1) squash = 0.15;
      } else if (a.type === 'pop') {
        scale = easeOut(k) * (1 + 0.2 * Math.sin(Math.PI * k)); pos.copy(home);
      } else if (a.type === 'shrink') {
        scale = 1 - 0.3 * Math.sin(Math.PI * k); pos.copy(home);
      }
      if (a.t >= a.T) { v.anim = null; if (squash) v.land = 1; }
    } else {
      // At rest (maybe selected): breathe; glide home after a cancelled drag.
      const sel = this.selected === v.slot;
      v.lift += ((sel ? 0.28 : 0) - v.lift) * Math.min(1, dt * 12 + 0.02);
      if (v.dragged || pos.distanceTo(home) > 0.4 + v.lift) { v.dragged = false; this.startHop(v); return this.animDie(v, 0, ut, game); }
      const bob = Math.sin(ut * 2.2 + v.phase) * 0.012;
      pos.set(home.x, HALF + v.lift + bob + (sel ? Math.sin(ut * 4) * 0.03 : 0), home.z);
      if (sel) q = this.q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.sin(ut * 2.5) * 0.12).clone().multiply(v.q);
    }
    if (v.land) { v.land = Math.max(0, v.land - dt * 6); squash = Math.max(squash, v.land * 0.15); }
    // Firing kick: squash and a little recoil away from the target.
    if (v.kick > 0) {
      v.kick = Math.max(0, v.kick - dt * 6);
      squash = Math.max(squash, v.kick * 0.16);
      pos.x -= Math.cos(v.kickDir) * v.kick * 0.07; pos.z -= Math.sin(v.kickDir) * v.kick * 0.07;
    }
    g.visible = !v.hidden; v.emblem.visible = !v.hidden;
    sp.quaternion.copy(q);
    const breath = 1 + Math.sin(ut * 2.2 + v.phase + 1) * 0.008;
    g.scale.set(scale * (1 + squash * 0.6), scale * (1 - squash) * breath, scale * (1 + squash * 0.6));
    // Glow: hover, merge preview, power-ups, hands, gold shine.
    const tier = TIERS[v.tier];
    let ek = 0; const ec = this.tmpC.set(tier.emis);
    let ei = tier.ei;
    v.pulse = Math.max(0, v.pulse - dt * 1.6); v.flash = Math.max(0, v.flash - dt * 4); v.dark = Math.max(0, v.dark - dt * 1.5);
    if (this.hover === v.slot && !dragging) { ek = 0.18; ec.set('#ffffff'); }
    const tgt = this.drag && this.drag.target === v.slot && this.drag.from !== v.slot ? this.drag.kind : null;
    if (tgt) { ec.set(KIND_COLOR[tgt] || '#ffffff'); ek = tgt === 'merge' ? 0.35 + 0.3 * Math.sin(this.rtime * 10) : 0.25; }
    if (v.pulse > 0) { ec.copy(v.pulseC); ek = Math.max(ek, v.pulse * 0.5); }
    if (v.flash > 0) { ec.set('#ffffff'); ek = Math.max(ek, v.flash); }
    if (ek > 0) { v.mat.emissive.copy(ec); v.mat.emissiveIntensity = ek * 1.6 + ei * 0.3; } else { v.mat.emissive.set(tier.emis); v.mat.emissiveIntensity = ei; }
    if (v.dark > 0) { v.mat.color.set(tier.color).lerp(DRAIN_TINT, v.dark * 0.7); v.mat.emissive.set('#ff1030'); v.mat.emissiveIntensity = v.dark * 0.8; } else if (v.wasDark) v.mat.color.set(tier.color);
    v.wasDark = v.dark > 0;
    // Emblem floats above, a little toward the camera.
    v.emblem.position.set(pos.x, pos.y + HALF * g.scale.y + 0.3 + Math.sin(ut * 2.4 + v.phase) * 0.025, pos.z + 0.02);
    // Gem halo for high tiers; gold sparkles.
    if (!v.hidden && tier.halo) this.glowNow(pos.x, pos.y, pos.z, DIE * (v.tier === 6 ? 1.75 : 1.55), tier.halo, v.tier === 6 ? 0.2 + 0.05 * Math.sin(ut * 3 + v.phase) : 0.1);
    if (!v.hidden && v.tier === 6 && Math.random() < dt * 3) this.glow(pos.x + rnd(-0.45, 0.45), pos.y + rnd(-0.2, 0.5), pos.z + rnd(-0.45, 0.45), { size: 0.16, size1: 0, vy: 0.4, color: '#fff3b0', life: 0.6, k: 1.4 });
    if (ek > 0 || v.pulse > 0) this.glowNow(pos.x, pos.y, pos.z, DIE * 1.8, '#' + ec.getHexString(), Math.min(0.5, Math.max(ek, v.pulse) * 0.4));
  }

  // ---------------------------------------------------------------- monsters
  makeMonster(m) {
    const def = ENEMIES[m.kind]; const look = MON[m.kind] || { s: 1.3 };
    const g = new THREE.Group(); const body = new THREE.Group(); g.add(body);
    const model = this.models[def.model].clone();
    const mats = [];
    const limbs = {};
    model.traverse((o) => {
      if (['armLeft', 'armRight', 'legLeft', 'legRight', 'head', 'cape'].includes(o.name)) limbs[o.name] = o;
      if (!o.isMesh) return;
      const base = this.kitMat(o.userData.m, KIND_KIT[m.kind] ? m.kind : def.model === 'ghost' ? 'ghost' : 'mon');
      o.material = base.clone(); o.material.userData.base = base.color.clone(); o.material.userData.e = base.emissive.clone(); o.material.userData.ei = base.emissiveIntensity;
      mats.push(o.material); o.castShadow = true; o.receiveShadow = false;
    });
    model.scale.setScalar(look.s);
    body.add(model);
    const size = this.models[def.model].userData.size.clone().multiplyScalar(look.s);
    const v = { id: m.id, kind: m.kind, g, body, model, mats, limbs, look, boss: !!def.boss, size, yaw: yawOf(m.ang), tint: '', hp: null, aura: null, crown: null, lastD: m.d };
    if (look.crown) {
      const crown = this.makeCrown(); crown.scale.setScalar(look.s * (look.roll ? 0.1 : 0.2));
      crown.position.y = size.y + (look.roll ? 0.02 : -0.02); body.add(crown); v.crown = crown;
    }
    if (def.boss) {
      const aura = new THREE.Mesh(this.geo.flat, new THREE.MeshBasicMaterial({ map: this.tex.soft, color: look.aura, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }));
      aura.scale.set(2.6, 1, 2.6); aura.position.y = 0.02; aura.renderOrder = 3; g.add(aura); v.aura = aura;
      const ring = new THREE.Mesh(this.geo.ring, new THREE.MeshBasicMaterial({ map: this.tex.ring, color: look.aura, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }));
      ring.scale.setScalar(1.0); ring.position.y = 0.03; g.add(ring); v.auraRing = ring;
    } else {
      const hp = new THREE.Group();
      const bg = new THREE.Mesh(this.geo.plane, this.hpMats.bg); bg.scale.set(0.56, 0.1, 1); bg.renderOrder = 20;
      const fill = new THREE.Mesh(this.hpGeo, this.hpMats.g); fill.position.set(-0.25, 0, 0.001); fill.scale.set(0.5, 0.055, 1); fill.renderOrder = 21;
      hp.add(bg, fill); hp.visible = false; this.root.add(hp);
      v.hp = { g: hp, fill };
    }
    this.root.add(g);
    g.position.set(m.x, 0, m.y); g.rotation.y = v.yaw;
    return v;
  }
  makeCrown() {
    const g = new THREE.Group();
    const gold = this.mat('crownGold', () => this.std('#ffd23f', { roughness: 0.2, metalness: 1, emissive: '#8a5a00', emissiveIntensity: 0.6 }));
    const gem = this.mat('crownGem', () => this.std('#ff3f8a', { roughness: 0.15, emissive: '#ff1060', emissiveIntensity: 0.9 }));
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.46, 0.32, 10, 1, true), gold); band.material.side = THREE.DoubleSide; band.position.y = 0.16; g.add(band);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const sp = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.36, 4), gold); sp.position.set(Math.cos(a) * 0.46, 0.48, Math.sin(a) * 0.46); g.add(sp);
      const ball = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), gold); ball.position.set(Math.cos(a) * 0.46, 0.68, Math.sin(a) * 0.46); g.add(ball);
      const gm = new THREE.Mesh(new THREE.OctahedronGeometry(0.085, 0), gem); gm.position.set(Math.cos(a + 0.63) * 0.5, 0.16, Math.sin(a + 0.63) * 0.5); g.add(gm);
    }
    g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    return g;
  }

  syncMonsters(dt, game) {
    const seen = new Set(); const T = this.time;
    for (const m of game.monsters) {
      if (m.hp <= 0) continue;
      seen.add(m.id);
      let v = this.monViews.get(m.id);
      if (!v) { v = this.makeMonster(m); this.monViews.set(m.id, v); }
      const look = v.look;
      // Face the direction of travel (smoothly round corners).
      const want = yawOf(m.ang);
      v.yaw += wrapPi(want - v.yaw) * Math.min(1, dt * 12 + (dt > 0 ? 0 : 0));
      if (Math.abs(wrapPi(want - v.yaw)) > 1.7) v.yaw = want; // never walk backwards
      v.g.rotation.y = v.yaw;
      const ph = m.d * (v.boss ? 4.2 : 8) + (m.wob || 0);
      const s = look.s;
      let y = 0; let sway = 0; let tilt = 0;
      if (look.float) { y = 0.22 + Math.sin(T * 3 + (m.wob || 0)) * 0.07; sway = Math.sin(T * 2 + (m.wob || 0)) * 0.12; tilt = 0.18; }
      else if (look.roll) { y = Math.abs(Math.sin(ph)) * 0.08 * (v.boss ? 2 : 1); sway = Math.sin(ph) * 0.14; tilt = 0.05; }
      else { y = Math.abs(Math.sin(ph)) * 0.05 * (v.boss ? 2 : 1); sway = Math.sin(ph) * 0.1; tilt = 0.08; }
      v.g.position.set(m.x, y, m.y);
      v.body.rotation.set(-tilt, 0, sway);
      const L = v.limbs; const sw = Math.sin(ph);
      if (L.legLeft) { L.legLeft.rotation.x = sw * 0.7; L.legRight.rotation.x = -sw * 0.7; }
      if (L.armLeft) {
        if (m.kind === 'zombie') { L.armLeft.rotation.x = 1.35 + sw * 0.15; L.armRight.rotation.x = 1.35 - sw * 0.15; }
        else if (look.float) { L.armLeft.rotation.z = -0.3 + Math.sin(T * 5) * 0.25; L.armRight.rotation.z = 0.3 - Math.sin(T * 5) * 0.25; }
        else { L.armLeft.rotation.x = -sw * 0.6; L.armRight.rotation.x = sw * 0.6; }
      }
      if (L.head) L.head.rotation.z = Math.sin(ph * 0.5) * 0.08;
      if (L.cape) L.cape.rotation.x = -(0.15 + Math.abs(sw) * 0.25);
      // Tints: hit flash white, frost blue, venom green.
      const tint = m.hitT > 0 ? 'hit' : m.poisonT > 0 && m.slow > 0 ? 'both' : m.poisonT > 0 ? 'poison' : m.slow > 0 ? 'slow' : '';
      if (tint !== v.tint) {
        v.tint = tint;
        for (const mt of v.mats) {
          const b = mt.userData.base;
          mt.color.copy(b);
          if (tint === 'slow' || tint === 'both') mt.color.lerp(new THREE.Color('#7fc8ff'), 0.55);
          if (tint === 'poison' || tint === 'both') mt.color.lerp(new THREE.Color('#7ee05a'), 0.45);
          if (tint === 'hit') { mt.emissive.set('#ffffff'); mt.emissiveIntensity = 0.7; } else { mt.emissive.copy(mt.userData.e); mt.emissiveIntensity = mt.userData.ei; }
        }
      }
      const hitK = m.hitT > 0 ? 1 + m.hitT * 1.2 : 1;
      v.body.scale.set(hitK, 1 / hitK, hitK);
      const top = v.size.y + y;
      if (m.poisonT > 0 && Math.random() < dt * 9) this.glow(m.x + rnd(-0.2, 0.2), top * rnd(0.3, 0.9), m.y + rnd(-0.2, 0.2), { vy: 0.7, size: 0.1, size1: 0.18, color: '#7ee05a', life: 0.6, k: 1 });
      if (m.slow > 0 && Math.random() < dt * 6) this.glow(m.x + rnd(-0.25, 0.25), top * rnd(0.2, 0.9), m.y + rnd(-0.25, 0.25), { vy: -0.3, size: 0.09, size1: 0, color: '#bff0ff', life: 0.5, k: 1.2 });
      if (v.boss) {
        const pulse = 0.7 + 0.3 * Math.sin(T * 4);
        v.aura.material.opacity = 0.65 * pulse; v.aura.scale.set(2.4 + 0.3 * pulse, 1, 2.4 + 0.3 * pulse);
        v.auraRing.scale.setScalar(1.0 + ((T * 0.8) % 1) * 0.8); v.auraRing.material.opacity = 1 - ((T * 0.8) % 1);
        if (Math.random() < dt * (look.fire ? 30 : 14)) {
          const a = rnd(6.28); const r = rnd(0.3, 0.9);
          this.glow(m.x + Math.cos(a) * r, rnd(0.05, 0.5), m.y + Math.sin(a) * r, { vy: rnd(0.8, 1.6), size: look.fire ? 0.28 : 0.18, size1: 0.02, color: look.fire ? (Math.random() < 0.5 ? '#ff8a1f' : '#ffd23f') : look.aura, life: rnd(0.6, 1.0), k: 1.1 });
        }
        if (v.crown) v.crown.rotation.y = Math.sin(T * 1.5) * 0.2;
      }
      if (v.hp) {
        const frac = m.hp / m.maxHp;
        v.hp.g.visible = frac < 0.995;
        if (v.hp.g.visible) {
          v.hp.g.position.set(m.x, top + 0.22, m.y);
          v.hp.fill.scale.x = 0.5 * clamp(frac, 0, 1);
          v.hp.fill.material = frac > 0.5 ? this.hpMats.g : frac > 0.25 ? this.hpMats.y : this.hpMats.r;
        }
      }
      v.m = m;
    }
    for (const [id, v] of this.monViews) {
      if (seen.has(id)) continue;
      this.root.remove(v.g); if (v.hp) this.root.remove(v.hp.g);
      for (const mt of v.mats) mt.dispose();
      this.monViews.delete(id);
    }
  }

  // ---------------------------------------------------------------- shots
  shotMesh(face) {
    const pool = this.shotPool[face] || (this.shotPool[face] = []);
    let m = pool.pop();
    if (m) return m;
    const f = FACES[face];
    if (face === 1) {
      const shaft = new THREE.CylinderGeometry(0.022, 0.022, 0.36, 6).rotateX(Math.PI / 2);
      const tip = new THREE.ConeGeometry(0.06, 0.14, 6).rotateX(Math.PI / 2).translate(0, 0, 0.24);
      const fin = new THREE.BoxGeometry(0.12, 0.012, 0.08).translate(0, 0, -0.15);
      const fin2 = new THREE.BoxGeometry(0.012, 0.12, 0.08).translate(0, 0, -0.15);
      const geo = this.geo.arrow || (this.geo.arrow = mergeGeometries([shaft, tip, fin, fin2]));
      m = new THREE.Mesh(geo, this.mat('shot1', () => new THREE.MeshBasicMaterial({ color: '#ffe2da' }))); m.scale.setScalar(1.45);
    } else if (face === 2) {
      m = new THREE.Mesh(this.geo.ball, this.mat('shot2', () => new THREE.MeshBasicMaterial({ color: '#ffd27a' }))); m.scale.setScalar(0.12);
    } else if (face === 3) {
      const geo = this.geo.ice || (this.geo.ice = new THREE.OctahedronGeometry(0.1, 0).scale(0.8, 0.8, 2.2));
      m = new THREE.Mesh(geo, this.mat('shot3', () => this.std('#dff8ff', { roughness: 0.1, emissive: '#7fd6ff', emissiveIntensity: 0.9 })));
    } else {
      m = new THREE.Mesh(this.geo.ball, this.mat('shot5', () => this.std(f.color, { roughness: 0.15, emissive: '#3fae2a', emissiveIntensity: 0.8 }))); m.scale.setScalar(0.1);
    }
    m.userData.face = face; m.userData.base = m.scale.x;
    return m;
  }
  syncShots(dt, game) {
    const seen = new Set();
    for (const s of game.shots) {
      seen.add(s.id);
      let v = this.shotViews.get(s.id);
      if (!v) {
        const m = this.shotMesh(s.face); this.root.add(m);
        v = { m, face: s.face, prev: new THREE.Vector3(s.x, s.h, s.y), k: 1 + 0.22 * (s.tier - 1) };
        m.scale.setScalar(m.userData.base * v.k);
        this.shotViews.set(s.id, v);
      }
      const p = this.v3.set(s.x, s.h, s.y);
      const dir = this.v3b.subVectors(p, v.prev);
      if (dir.lengthSq() < 1e-8) dir.set(Math.cos(s.ang), 0, Math.sin(s.ang));
      v.m.position.copy(p);
      v.m.lookAt(p.x + dir.x, p.y + dir.y, p.z + dir.z);
      if (s.face === 2 || s.face === 5) v.m.rotation.x += this.time * 8;
      v.prev.copy(p);
      const k = v.k;
      const col = s.face === 1 ? '#ff4a3a' : s.face === 2 ? '#ff8a1f' : s.face === 3 ? '#7fd6ff' : '#7ee05a';
      this.glowNow(p.x, p.y, p.z, (s.face === 2 ? 0.75 : 0.5) * k, col, s.face === 2 ? 1.1 : 0.9);
      if (dt > 0) {
        if (s.face === 2 && Math.random() < 0.9) this.glow(p.x + rnd(-0.05, 0.05), p.y, p.z + rnd(-0.05, 0.05), { size: 0.28 * k, size1: 0.05, vy: 0.4, color: Math.random() < 0.5 ? '#ff6a1f' : '#ffc23a', life: 0.35, k: 1 });
        else if (s.face === 1 && Math.random() < 0.8) this.glow(p.x, p.y, p.z, { size: 0.16 * k, size1: 0.02, color: '#ff5a4a', life: 0.18, k: 1 });
        else if (s.face === 3 && Math.random() < 0.6) this.glow(p.x, p.y, p.z, { size: 0.1 * k, size1: 0, vy: -0.4, color: '#e6fbff', life: 0.35, k: 1.2 });
        else if (s.face === 5 && Math.random() < 0.5) this.glow(p.x, p.y, p.z, { size: 0.1 * k, size1: 0.04, vy: -1.2, color: '#7ee05a', life: 0.4, k: 0.9 });
      }
    }
    for (const [id, v] of this.shotViews) {
      if (seen.has(id)) continue;
      this.root.remove(v.m); this.shotPool[v.face].push(v.m); this.shotViews.delete(id);
    }
  }

  // ---------------------------------------------------------------- events -> juice
  dieTop(slot) {
    const v = [...this.dice.values()].find((d) => d.slot === slot);
    const p = v ? v.g.position : this.slotPos(slot);
    return new THREE.Vector3(p.x, p.y + HALF + 0.05, p.z);
  }
  dieAt(slot) { for (const v of this.dice.values()) if (v.slot === slot) return v; return null; }

  handle(events) {
    if (!this.ready || !events) return;
    for (const e of events) {
      switch (e.type) {
        case 'roll': this.intro.set(e.id, { type: 'roll' }); break;
        case 'merge': {
          const [ia, ib] = e.gone || [];
          const va = this.dice.get(ia); const vb = this.dice.get(ib);
          const to = this.slotPos(e.to);
          if (va) { this.dice.delete(ia); this.dying.push({ type: 'slam', v: va, t: 0, T: 0.16, from: va.g.position.clone(), to: to.clone().setY(HALF + 0.1) }); }
          if (vb) { this.dice.delete(ib); this.dying.push({ type: 'fade', v: vb, t: -0.12, T: 0.08 + 0.12 }); }
          this.intro.set(e.id, { type: 'merge', delay: 0.16 });
          const at = { x: to.x, z: to.z };
          setTimeoutFx(this, 0.15, () => {
            this.glow(at.x, HALF + 0.2, at.z, { size: 1.2, size1: 2.6, color: '#fff4c0', life: 0.35, k: 1.6 });
            this.ring(at.x, 0.04, at.z, 0.3, 1.5, '#ffd23f', 0.55, 1);
            this.ring(at.x, 0.05, at.z, 0.2, 1.0, '#ffffff', 0.35, 0.9);
            this.sparks(at.x, HALF + 0.3, at.z, 22, ['#ffd23f', '#fff3b0', '#ffffff', TIERS[e.tier].color], { speed: 3.2, up: 3.5, size: 0.14, life: 0.7 });
            this.shake(0.22);
          });
          break;
        }
        case 'hand': {
          const col = HAND_COLOR[e.kind] || '#ffd23f';
          for (const s of e.slots) { const v = this.dieAt(s); if (v) { v.pulse = 1; v.pulseC.set(col); } }
          const m = new THREE.Mesh(this.geo.plane, new THREE.MeshBasicMaterial({ map: this.tex.sweep, color: col, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
          m.scale.set(0.9, 1.9, 1); m.position.set(-3.4, 0.9, (e.row - 1) * 1.25 + 0.05); m.renderOrder = 9; this.root.add(m);
          this.sweeps.push({ m, life: 0, max: 0.55 });
          for (const s of e.slots) { const p = SLOTS[s]; this.ring(p.x, 0.03, p.y, 0.4, 0.9, col, 0.6, 0.9); }
          break;
        }
        case 'powerUp': {
          const col = FACES[e.face].color;
          for (const v of this.dice.values()) if (v.face === e.face) {
            v.pulse = 1.2; v.pulseC.set(col);
            const p = v.g.position; this.sparks(p.x, p.y + 0.3, p.z, 10, [col, '#ffffff'], { speed: 1.2, up: 2.5, g: 1, size: 0.12, life: 0.8 });
            this.ring(p.x, 0.04, p.z, 0.3, 1.1, col, 0.6);
          }
          break;
        }
        case 'shoot': {
          const v = this.dieAt(e.slot);
          if (v) { v.kick = 1; const d = this.lastGame && this.lastGame.slots[e.slot]; v.kickDir = d ? d.aim : -Math.PI / 2; }
          const p = this.dieTop(e.slot); const col = FACES[e.face].color; const k = 1 + 0.15 * (e.tier - 1);
          this.glow(p.x, p.y + 0.05, p.z, { size: 0.5 * k, size1: 0.9 * k, color: col, life: 0.14, k: 1.3 });
          if (e.face !== 4) this.sparks(p.x, p.y + 0.05, p.z, 3, [col, '#ffffff'], { speed: 1.2, up: 2, size: 0.07, life: 0.25 });
          break;
        }
        case 'bolt': {
          const a = this.dieTop(e.slot); a.y += 0.1;
          const k = 1 + 0.15 * ((e.tier || 1) - 1);
          let prev = a;
          for (const c of e.chain || []) {
            const b = new THREE.Vector3(c.x, 0.55, c.y);
            const pts = this.beam(prev, b, '#ffe45c', 0.05 * k, 0.16, 0.16);
            this.beam(prev, b, '#ffffff', 0.018 * k, 0.12, 0);
            for (const q of pts) this.glow(q.x, q.y, q.z, { size: 0.3 * k, size1: 0.1, color: '#ffe45c', life: 0.15, k: 0.8 });
            this.sparks(b.x, b.y, b.z, 5, ['#ffe45c', '#ffffff'], { speed: 2, up: 1.5, size: 0.08, life: 0.3 });
            prev = b;
          }
          break;
        }
        case 'hit': {
          const col = FACES[e.face].color;
          this.glow(e.x, 0.5, e.y, { size: 0.35, size1: 0.6, color: col, life: 0.15, k: 1.1 });
          this.sparks(e.x, 0.5, e.y, 4, [col, '#ffffff'], { speed: 1.8, up: 1.5, size: 0.07, life: 0.3 });
          if (e.face === 3) this.bits(e.x, 0.5, e.y, 3, ['#dff8ff', '#9fe0ff'], { kind: 'shard', size: 0.06, speed: 1.5, up: 2, life: 0.6 });
          if (e.face === 5) this.bits(e.x, 0.45, e.y, 3, ['#7ee05a', '#4fae3a'], { size: 0.05, speed: 1.2, up: 1.5, life: 0.6 });
          break;
        }
        case 'burst': {
          const k = 1 + 0.12 * ((e.tier || 1) - 1);
          this.ring(e.x, 0.05, e.y, 0.2, (e.r || 0.95) * 1.05, '#ff8a1f', 0.4, 1.2);
          this.ring(e.x, 0.06, e.y, 0.1, (e.r || 0.95) * 0.7, '#ffd23f', 0.3, 1);
          this.glow(e.x, 0.4, e.y, { size: 0.8 * k, size1: 1.6 * k, color: '#ff8a1f', life: 0.3, k: 1.3 });
          this.sparks(e.x, 0.3, e.y, 12, ['#ff8a1f', '#ffd23f', '#ff4a1f'], { speed: 2.8, up: 2.6, size: 0.13, life: 0.6 });
          break;
        }
        case 'chips': {
          const p = this.dieTop(e.slot);
          this.chipsFly(p.x, p.y, p.z, clamp(Math.round(e.amount / 4), 1, 4));
          this.sparks(p.x, p.y, p.z, 6, ['#ffd23f', '#ff9cf0', '#ffffff'], { speed: 1.2, up: 2.4, size: 0.1, life: 0.5 });
          const v = this.dieAt(e.slot); if (v) { v.kick = 0.7; v.kickDir = Math.PI / 2; }
          break;
        }
        case 'kill': {
          const look = MON[e.kind] || {}; const cols = GIBS[e.kind] || ['#ffffff'];
          const h = e.boss ? 1.0 : 0.4;
          this.glow(e.x, h, e.y, { size: e.boss ? 2 : 0.7, size1: e.boss ? 4.5 : 1.3, color: e.boss ? '#fff0c0' : cols[0], life: e.boss ? 0.5 : 0.25, k: 1.3 });
          this.bits(e.x, h, e.y, e.boss ? 40 : 10, cols, { size: e.boss ? 0.16 : 0.075, speed: e.boss ? 4 : 2.4, up: e.boss ? 5 : 3.2, sy: e.kind === 'skeleton' || e.kind === 'gravelord' ? 0.4 : 1, sz: e.kind === 'skeleton' || e.kind === 'gravelord' ? 2.4 : 1 });
          if (look.float) this.puff(e.x, 0.4, e.y, 6, '#cfd8ff', 0.5, 0.25);
          this.chipsFly(e.x, h, e.y, e.boss ? 28 : 2 + Math.floor(Math.random() * 3), e.boss);
          if (e.boss) {
            this.ring(e.x, 0.05, e.y, 0.5, 4, '#ffd23f', 0.8, 1.2); this.ring(e.x, 0.06, e.y, 0.3, 2.6, look.aura || '#ffffff', 0.6, 1);
            this.sparks(e.x, 1, e.y, 50, ['#ffd23f', '#ffffff', look.aura || '#ff8a1f'], { speed: 5, up: 5, size: 0.2, life: 1.0 });
            this.shake(0.9);
          }
          break;
        }
        case 'leak': {
          this.leakT = 1;
          this.glow(VAULT.x, 0.5, VAULT.z - 0.4, { size: 1.6, size1: 3, color: '#ff2a40', life: 0.5, k: 1.4 });
          this.ring(VAULT.x, 0.05, VAULT.z - 0.4, 0.3, 1.8, '#ff2a40', 0.6, 1.2);
          this.sparks(VAULT.x, 0.6, VAULT.z - 0.4, 10, ['#ff2a40', '#ffd23f'], { speed: 2, up: 3, size: 0.12 });
          this.shake(e.boss ? 1 : 0.45);
          break;
        }
        case 'spawn': {
          this.puff(e.x, 0.2, e.y - 0.1, e.boss ? 12 : 5, '#9a6bff', e.boss ? 0.8 : 0.45, e.boss ? 0.5 : 0.3);
          this.portalT = 1;
          if (e.boss) { this.ring(e.x, 0.05, e.y, 0.3, 2, '#b46bff', 0.7, 1.2); this.shake(0.5); }
          break;
        }
        case 'summon': {
          this.ring(e.x, 0.05, e.y, 0.3, 1.8, '#ff8a1f', 0.6, 1.2);
          this.puff(e.x, 0.3, e.y, 8, '#ff8a1f', 0.5, 0.5);
          break;
        }
        case 'scramble': case 'drain': {
          const drain = e.type === 'drain';
          const v = this.dice.get(e.id) || this.dieAt(e.slot);
          const top = v ? v.g.position.clone().setY(v.g.position.y + 0.1) : this.dieTop(e.slot);
          const bossV = [...this.monViews.values()].find((b) => b.boss && Math.hypot(b.m.x - e.x, b.m.y - e.y) < 0.6);
          const from = new THREE.Vector3(e.x, bossV ? bossV.size.y * 0.8 : 1.4, e.y);
          const col = drain ? '#ff2040' : '#b46bff';
          this.beam(from, top, col, 0.12, 0.5, 0.1); this.beam(from, top, '#ffffff', 0.035, 0.4, 0);
          this.glow(from.x, from.y, from.z, { size: 0.8, size1: 1.4, color: col, life: 0.4, k: 1.2 });
          this.glow(top.x, top.y, top.z, { size: 0.7, size1: 1.3, color: col, life: 0.4, k: 0.9 });
          this.sparks(top.x, top.y, top.z, 14, [col, '#ffffff'], { speed: 2.5, up: 2.5, size: 0.12, life: 0.6 });
          if (drain && e.tier === 0 && v) {
            // The die shatters.
            const p = v.g.position; const c = TIERS[v.tier].color;
            this.bits(p.x, p.y, p.z, 24, [c, '#ffffff', FACES[v.face].pip], { kind: 'shard', size: 0.14, speed: 3, up: 4, life: 1.2 });
            this.dice.delete(v.id); this.removeDie(v);
            this.shake(0.4);
          } else if (v) { v.flash = 0.6; v.pulse = 0.8; v.pulseC.set(col); if (drain) { v.dark = 1; } }
          break;
        }
        case 'waveStart': if (e.boss) this.shake(0.35); this.portalT = 1; break;
        case 'win': {
          for (let i = 0; i < 6; i++) this.chipsFly(rnd(-3, 3), 0.5, rnd(-1.5, 1.5), 6, true);
          break;
        }
        case 'lose': this.shake(0.8); this.leakT = 2; break;
        default: break;
      }
    }
  }

  shake(amount = 0.4) { this.trauma = Math.min(1.2, this.trauma + amount); }

  // ---------------------------------------------------------------- per frame
  update(dt, game) {
    if (!this.ready) return;
    const now = performance.now(); let real = (now - this.lastReal) / 1000; this.lastReal = now;
    real = clamp(real, 0, 0.1);
    const ut = dt > 0 ? dt : real; // UI-ish animation still runs while paused
    this.time += dt; this.rtime += ut;
    this.imm.length = 0; // immediate glows: only the latest update's are drawn
    if (game && game !== this.lastGame) this.reset();
    this.lastGame = game || this.lastGame;
    this.trauma = Math.max(0, this.trauma - ut * 1.6);
    this.timers = (this.timers || []).filter((t) => { t.t -= ut; if (t.t <= 0) { t.fn(); return false; } return true; });
    if (game) {
      this.syncDice(ut, game);
      this.syncMonsters(dt, game);
      this.syncShots(dt, game);
      this.syncSlots(game);
    }
    this.animFx(ut);
    this.animRoom(ut);
  }

  reset() {
    for (const v of this.dice.values()) this.removeDie(v);
    this.dice.clear(); this.intro.clear();
    for (const x of this.dying) this.removeDie(x.v);
    this.dying = [];
    for (const v of this.monViews.values()) { this.root.remove(v.g); if (v.hp) this.root.remove(v.hp.g); v.mats.forEach((m) => m.dispose()); }
    this.monViews.clear();
    for (const [, v] of this.shotViews) { this.root.remove(v.m); this.shotPool[v.face].push(v.m); }
    this.shotViews.clear();
    this.glows.length = 0; this.solids.length = 0; this.beams.length = 0;
  }

  syncSlots(game) {
    const T = this.rtime;
    const inHand = new Map();
    (game.hands || []).forEach((h) => { if (h) for (const s of h.slots) inHand.set(s, HAND_COLOR[h.kind] || '#ffd23f'); });
    this.slotFx.forEach((f, i) => {
      let c = null; let o = 0;
      if (inHand.has(i)) { c = inHand.get(i); o = 0.3 + 0.06 * Math.sin(T * 3 + i); }
      if (this.hover === i) { c = '#ffffff'; o = 0.55; }
      if (this.selected === i) { c = '#ffd23f'; o = 0.85 + 0.15 * Math.sin(T * 6); }
      if (this.drag) {
        if (this.drag.from === i) { c = '#ffffff'; o = 0.35; }
        if (this.drag.target === i && this.drag.from !== i) { c = KIND_COLOR[this.drag.kind] || '#ffffff'; o = this.drag.kind === 'merge' ? 0.75 + 0.25 * Math.sin(T * 10) : 0.9; }
      }
      if (c) f.m.material.color.set(c);
      f.o += (o - f.o) * 0.35;
      f.m.material.opacity = f.o;
      f.m.visible = f.o > 0.01;
      const pulse = this.drag && this.drag.target === i && this.drag.kind === 'merge' ? 1 + 0.06 * Math.sin(T * 10) : 1;
      f.m.scale.set(1.24 * pulse, 1, 1.24 * pulse);
    });
    // Merge preview: a gold ring and motes rising from the target.
    if (this.drag && this.drag.kind === 'merge' && this.drag.target >= 0 && Math.random() < 0.5) {
      const s = SLOTS[this.drag.target];
      this.glow(s.x + rnd(-0.4, 0.4), 0.1, s.y + rnd(-0.4, 0.4), { vy: 1.4, size: 0.14, size1: 0, color: '#ffd23f', life: 0.7, k: 1.2 });
    }
    // Row lamps.
    for (const L of this.rowLamps) {
      const h = game.hands && game.hands[L.r];
      const on = h ? 1 : 0; L.on += (on - L.on) * 0.15;
      if (h) L.c.set(HAND_COLOR[h.kind] || '#ffd23f');
      L.m.material.emissive.copy(L.c).multiplyScalar(L.on * 1.4);
      if (L.on > 0.05) this.glowNow(L.m.position.x, 0.08, L.m.position.z, 0.42, '#' + L.c.getHexString(), L.on * (0.35 + 0.1 * Math.sin(T * 4)));
    }
  }

  animRoom(dt) {
    const T = this.rtime;
    // Fire baskets on the gate, lantern flames, the portal.
    for (const f of this.fires) {
      this.glowNow(f.x, f.y + 0.05, f.z, 0.75 + 0.08 * Math.sin(T * 13 + f.x), '#ff8a1f', 0.9);
      if (Math.random() < dt * 14) this.glow(f.x + rnd(-0.06, 0.06), f.y, f.z + rnd(-0.06, 0.06), { vy: rnd(0.7, 1.2), size: rnd(0.12, 0.2), size1: 0, color: Math.random() < 0.5 ? '#ffb43a' : '#ff6a1f', life: 0.5, k: 1.2 });
    }
    for (const l of this.lanterns) this.glowNow(l.x, l.y, l.z, 0.9 + 0.06 * Math.sin(T * 9 + l.x), '#ffc46a', 0.6);
    this.portalT = Math.max(0, (this.portalT || 0) - dt * 1.5);
    this.portal.material.opacity = 0.75 + 0.15 * Math.sin(T * 3) + this.portalT * 0.5;
    this.portal.scale.set(1 + 0.04 * Math.sin(T * 2.3), 1 + 0.04 * Math.cos(T * 2.1), 1);
    if (Math.random() < dt * 3) this.glow(GATE.x + rnd(-0.4, 0.4), rnd(0.1, 0.9), GATE.z + rnd(-0.1, 0.1), { vy: 0.3, size: 0.12, size1: 0, color: '#d29bff', life: 0.8, k: 1 });
    this.leakT = Math.max(0, (this.leakT || 0) - dt * 1.2);
    this.vaultLampMat.emissiveIntensity = 0.6 + this.leakT * 4 * (0.5 + 0.5 * Math.sin(T * 30));
    this.vaultGlow.material.opacity = 0.3 + this.leakT * 0.8;
    if (this.leakT > 0) this.glowNow(VAULT.x, 0.98, VAULT.z + 0.02, 0.9, '#ff2a40', this.leakT);
    // Dust.
    const pos = this.dustPts.geometry.attributes.position;
    this.dust.forEach((d, i) => {
      d.y += d.s * dt * 0.25; if (d.y > 6) d.y = 0.3;
      pos.setXYZ(i, d.x + Math.sin(T * 0.3 + d.p) * 0.4, d.y, d.z + Math.cos(T * 0.25 + d.p) * 0.4);
    });
    pos.needsUpdate = true;
  }

  render(game) {
    if (!this.ready) { this.renderer.render(this.scene, this.camera); return; }
    const cam = this.camera;
    cam.position.copy(this.baseCam.position); cam.quaternion.copy(this.baseCam.quaternion);
    const t = this.trauma * this.trauma;
    if (t > 0) {
      const T = this.rtime;
      cam.position.x += (Math.sin(T * 47) + Math.sin(T * 31)) * 0.06 * t;
      cam.position.y += (Math.sin(T * 53) + Math.sin(T * 23)) * 0.05 * t;
      cam.rotation.z += Math.sin(T * 37) * 0.006 * t;
    }
    cam.updateMatrixWorld();
    for (const v of this.monViews.values()) if (v.hp && v.hp.g.visible) v.hp.g.quaternion.copy(cam.quaternion);
    this.drawFx();
    this.renderer.render(this.scene, cam);
  }

  // ---------------------------------------------------------------- camera and sizing
  resize(w, h) {
    this.w = Math.max(1, w); this.h = Math.max(1, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(this.w, this.h, false);
    this.fitCamera();
  }

  fitCamera() {
    const cam = this.camera;
    cam.aspect = this.w / this.h; cam.fov = 32; cam.updateProjectionMatrix();
    const el = THREE.MathUtils.degToRad(this.elevation || 58);
    const dir = new THREE.Vector3(0, Math.sin(el), Math.cos(el));
    const pts = [];
    const ox0 = FELT.x0 - RAIL * 0.6; const ox1 = FELT.x1 + RAIL * 0.6;
    for (const x of [ox0, ox1]) { pts.push(new THREE.Vector3(x, RAIL_H, FELT.z0 - RAIL * 0.6), new THREE.Vector3(x, RAIL_H, FELT.z1 + RAIL * 0.45)); }
    pts.push(new THREE.Vector3(FELT.x0 - RAIL * 0.45, RAIL_H + 0.65, FELT.z0 - RAIL * 0.45)); // lantern tops
    for (const x of [-4.3, 0, 4.3]) pts.push(new THREE.Vector3(x, 2.95, TRACK[1][1])); // a crowned boss on the top lane
    pts.push(new THREE.Vector3(GATE.x, 1.6, GATE.z));
    const target = new THREE.Vector3(0, 0, 0.3);
    let D = 22;
    const right = new THREE.Vector3(); const up = new THREE.Vector3();
    for (let it = 0; it < 10; it++) {
      cam.position.copy(target).addScaledVector(dir, D); cam.lookAt(target); cam.updateMatrixWorld();
      let a = Infinity; let b = -Infinity; let c = Infinity; let d = -Infinity;
      for (const p of pts) { const v = p.clone().project(cam); a = Math.min(a, v.x); b = Math.max(b, v.x); c = Math.min(c, v.y); d = Math.max(d, v.y); }
      const halfH = D * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)); const halfW = halfH * cam.aspect;
      right.set(1, 0, 0).applyQuaternion(cam.quaternion); up.set(0, 1, 0).applyQuaternion(cam.quaternion);
      target.addScaledVector(right, ((a + b) / 2) * halfW).addScaledVector(up, ((c + d) / 2) * halfH);
      D *= Math.max((b - a) / 2 / 0.975, (d - c) / 2 / 0.96);
    }
    cam.position.copy(target).addScaledVector(dir, D); cam.lookAt(target); cam.updateMatrixWorld();
    this.baseCam.copy(cam); this.baseCam.updateMatrixWorld();
    this.camTarget = target.clone();
    // Shadow frustum of the lamp hugs the table.
    this.lamp.shadow.camera.updateProjectionMatrix();
  }

  // ---------------------------------------------------------------- picking and screen positions
  ray(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    const nx = ((clientX - r.left) / (r.width || this.w)) * 2 - 1; const ny = -((clientY - r.top) / (r.height || this.h)) * 2 + 1;
    this.raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.baseCam);
    return this.raycaster.ray;
  }
  pointerOnPlane(clientX, clientY, y = 0) {
    const ray = this.ray(clientX, clientY);
    if (Math.abs(ray.direction.y) < 1e-6) return null;
    const t = (y - ray.origin.y) / ray.direction.y; if (t < 0) return null;
    return ray.origin.clone().addScaledVector(ray.direction, t);
  }
  slotBox(i, box = new THREE.Box3()) {
    const s = SLOTS[i]; const from = this.drag ? this.drag.from : -1;
    const occ = this.occ && this.occ[i] && i !== from;
    const v = occ ? this.dieAt(i) : null;
    const top = occ ? DIE + 0.08 + (v ? Math.max(0, v.lift) : 0) : 0.3;
    return box.set(this.v3.set(s.x - 0.56, 0, s.y - 0.56), this.v3b.set(s.x + 0.56, top, s.y + 0.56));
  }
  pickSlot(clientX, clientY) {
    if (!this.ready) return -1;
    const ray = this.ray(clientX, clientY);
    let best = -1; let bd = Infinity; const box = new THREE.Box3(); const hit = new THREE.Vector3();
    for (let i = 0; i < SLOTS.length; i++) {
      this.slotBox(i, box);
      if (ray.intersectBox(box, hit)) { const d = hit.distanceTo(ray.origin); if (d < bd) { bd = d; best = i; } }
    }
    if (best >= 0) return best;
    const p = this.pointerOnPlane(clientX, clientY, 0);
    if (!p) return -1;
    const s = SLOTS.find((q) => Math.abs(q.x - p.x) <= 0.625 && Math.abs(q.y - p.z) <= 0.625);
    return s ? s.i : -1;
  }
  worldScreen(x, y, h = 0) {
    const v = new THREE.Vector3(x, h, y).project(this.baseCam);
    return { x: ((v.x + 1) / 2) * this.w, y: ((1 - v.y) / 2) * this.h };
  }
  slotScreen(slot) {
    const s = SLOTS[slot]; if (!s) return { x: 0, y: 0 };
    const occ = this.occ && this.occ[slot];
    return this.worldScreen(s.x, s.y, occ ? DIE : 0.25);
  }

  // ---------------------------------------------------------------- thumbnails for the page
  snap(obj, key, dir, pad = 0.04) {
    const S = 320; const fill = 0.9; const OUT = 128;
    if (!this.thumbScene) {
      const ts = this.thumbScene = new THREE.Scene();
      ts.environment = this.envTex; ts.environmentIntensity = 0.7;
      ts.add(new THREE.HemisphereLight('#fff2e0', '#5a3a7a', 1.3));
      const dl = new THREE.DirectionalLight('#fff0d8', 2.6); dl.position.set(-2, 5, 4); ts.add(dl);
      const rim = new THREE.DirectionalLight('#c06bff', 1.4); rim.position.set(3, 2, -4); ts.add(rim);
      this.thumbCam = new THREE.PerspectiveCamera(24, 1, 0.1, 50);
      this.thumbRT = new THREE.WebGLRenderTarget(S, S, { samples: 4 });
      this.thumbBuf = new Uint8Array(S * S * 4);
      this.thumbLut = new Uint8Array(256);
      for (let i = 0; i < 256; i++) { const c = i / 255; this.thumbLut[i] = Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)); }
    }
    const ts = this.thumbScene; ts.add(obj); obj.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(obj); const c = box.getCenter(new THREE.Vector3()); const sph = box.getBoundingSphere(new THREE.Sphere());
    const cam = this.thumbCam; const dist = sph.radius / Math.sin(THREE.MathUtils.degToRad(12)) / fill;
    cam.position.copy(c).addScaledVector(dir.clone().normalize(), dist); cam.lookAt(c); cam.updateMatrixWorld();
    const r = this.renderer;
    const prevClear = r.getClearColor(new THREE.Color()); const prevAlpha = r.getClearAlpha();
    r.setRenderTarget(this.thumbRT); r.setClearColor(0x000000, 0); r.clear();
    r.render(ts, cam);
    r.readRenderTargetPixels(this.thumbRT, 0, 0, S, S, this.thumbBuf);
    r.setRenderTarget(null); r.setClearColor(prevClear, prevAlpha);
    ts.remove(obj);
    const big = document.createElement('canvas'); big.width = big.height = S;
    const bx = big.getContext('2d'); const img = bx.createImageData(S, S);
    const B = this.thumbBuf; const L = this.thumbLut;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const si = ((S - 1 - y) * S + x) * 4; const di = (y * S + x) * 4; const a = B[si + 3];
      // Un-premultiply soft edges before the sRGB curve.
      const k = a > 0 && a < 255 ? 255 / a : 1;
      img.data[di] = L[Math.min(255, Math.round(B[si] * k))]; img.data[di + 1] = L[Math.min(255, Math.round(B[si + 1] * k))]; img.data[di + 2] = L[Math.min(255, Math.round(B[si + 2] * k))]; img.data[di + 3] = a;
    }
    bx.putImageData(img, 0, 0);
    // Crop to the drawn pixels (a square, centred, with a little air) so every thumb fills its frame.
    let x0 = S; let y0 = S; let x1 = -1; let y1 = -1;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (img.data[(y * S + x) * 4 + 3] > 10) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < 0) { x0 = 0; y0 = 0; x1 = S - 1; y1 = S - 1; }
    const side = Math.max(x1 - x0, y1 - y0) * (1 + 2 * pad); const cx = (x0 + x1) / 2; const cy = (y0 + y1) / 2;
    const out = document.createElement('canvas'); out.width = out.height = OUT;
    const ox = out.getContext('2d'); ox.imageSmoothingQuality = 'high'; ox.drawImage(big, cx - side / 2, cy - side / 2, side, side, 0, 0, OUT, OUT);
    const url = out.toDataURL('image/png');
    this.thumbs.set(key, url);
    return url;
  }
  thumbnail(face, tier = 1) {
    const key = `die|${face}|${tier}`;
    if (this.thumbs.has(key)) return this.thumbs.get(key);
    if (!this.ready) return '';
    const g = new THREE.Group();
    const mat = this.tierMats[tier];
    const body = new THREE.Mesh(this.geo.die, mat); const pips = new THREE.Mesh(this.geo.pips, this.pipMats[tier === 1 ? 1 : 2]);
    g.add(body, pips);
    // The face toward the camera (+z), turned a little to show the top and a side.
    const q = new THREE.Quaternion().setFromUnitVectors(FACE_DIR[face], new THREE.Vector3(0, 0, 1));
    if (face === 5) q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
    g.quaternion.copy(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -0.55, 0)).multiply(q));
    if (TIERS[tier].halo) {
      const h = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex.glow, color: TIERS[tier].halo, transparent: true, opacity: tier === 6 ? 0.5 : 0.3, blending: THREE.AdditiveBlending, depthWrite: false }));
      h.scale.setScalar(DIE * 1.5); g.add(h);
    }
    const url = this.snap(g, key, new THREE.Vector3(0, 0.5, 1), 0.03);
    return url;
  }
  monsterThumb(kind) {
    const key = `mon|${kind}`;
    if (this.thumbs.has(key)) return this.thumbs.get(key);
    if (!this.ready) return '';
    const def = ENEMIES[kind]; const look = MON[kind] || { s: 1 };
    const g = new THREE.Group();
    const model = this.models[def.model].clone();
    model.traverse((o) => { if (o.isMesh) o.material = this.kitMat(o.userData.m, KIND_KIT[kind] ? kind : def.model === 'ghost' ? 'ghost' : 'mon'); });
    if (kind === 'zombie') model.traverse((o) => { if (o.name === 'armLeft' || o.name === 'armRight') o.rotation.x = 1.35; });
    g.add(model);
    if (look.crown) {
      const crown = this.makeCrown(); const sz = this.models[def.model].userData.size;
      crown.scale.setScalar(look.roll ? 0.1 : 0.2); crown.position.y = sz.y + (look.roll ? 0.02 / look.s : -0.02 / look.s); g.add(crown);
    }
    g.rotation.y = Math.PI + 0.45; // face the camera (models face -z), a little 3/4
    return this.snap(g, key, new THREE.Vector3(0, 0.35, 1), 0.04);
  }
}

// Software rasterisers (headless test browsers) get a lighter setup.
function softwareGL() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /swiftshader|llvmpipe|software/i.test(name);
  } catch (e) { return false; }
}

// A tiny timer for delayed juice (in UI time; runs while paused).
function setTimeoutFx(scene, t, fn) { (scene.timers || (scene.timers = [])).push({ t, fn }); }
