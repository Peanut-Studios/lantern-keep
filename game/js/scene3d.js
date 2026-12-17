// The 3D play scene for Stack Up: a sunny low-poly diorama built from Kenney's Tower Defense Kit (CC0).
// Pure view: it reads the game state (logic.js) and the events of each rules step, and never changes them.
// Board (x, y) maps to three (x, 0, y), 1 unit per tile, tile centers at integers, ground top at y = 0.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BOARD, ROAD, SITES, FLOORS, ENEMIES } from './data.js';
import { ROAD_TILES, KEEP, floorRange } from './logic.js';

const MODEL_DIR = new URL('../assets/models/', import.meta.url).href;
const FLOOR0 = 0.35; // the first floor sits on the plinth at this height
const FLOOR_H = 0.5; // every floor is this tall (logic.js shoots from 0.35 + i * 0.5 + 0.3)
const floorY = (i) => FLOOR0 + i * FLOOR_H;
// Kenney weapons and saucers face -z. A board angle a (atan2(dy, dx)) points along (cos a, 0, sin a).
const yawOf = (a) => -a - Math.PI / 2;
const wrapPi = (a) => { a = (a + Math.PI) % (Math.PI * 2); if (a < 0) a += Math.PI * 2; return a - Math.PI; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ATTACK = (k) => !!FLOORS[k] && !!FLOORS[k].dmg;

// Our own palette for the kit's named materials (sRGB). Bright, sunny, toy-like.
const PAL = {
  foliage: '#72cf62', dirt: '#f4c983', dirtDark: '#dfa765', stone: '#dfe6ea', stoneDark: '#a9b8c4', wood: '#d08a55',
  red: '#e4574c', purple: '#7d70d6', crystal: '#d07cff', glass: '#e4fbff', snowRoad: '#d6e8f0', snowRoadDark: '#9fc5d6',
  water: '#5fd0ff', _defaultMat: '#ffffff',
};
// Level looks: L1 plain stone, L2 cool silver-blue, L3 gold.
const LVL = [null,
  { stone: '#dfe6ea', dark: '#a9b8c4', trim: null, emis: null },
  { stone: '#c3d2e6', dark: '#7d95bf', trim: '#6fb8f2', emis: '#0d1d3a', star: '#eef8ff' },
  { stone: '#ffd65a', dark: '#e2a52b', trim: '#fff09a', emis: '#5c3c00', star: '#fff3a6' },
];
// Per-kind segment, accent color and weapon.
const KIND = {
  ballista: { body: 'towerSquare_middleB', square: true, weapon: 'weapon_ballista' },
  cannon: { body: 'towerRound_middleA', square: false, weapon: 'weapon_cannon' },
  catapult: { body: 'towerSquare_middleC', square: true, weapon: 'weapon_catapult' },
  crystal: { body: 'towerRound_middleC', square: false },
  roof: { body: 'towerRound_roofB', square: false },
};
const ROUND_S = 0.74; // xz scale of round segments (0.87 wide -> 0.64)
const SQUARE_S = 0.66; // square segments (0.87 -> 0.57, corners at 0.40)
const ORBIT = 0.45; // weapon balcony distance from the stack axis
const WEAPON_S = [0, 0.6, 0.68, 0.76];
const UFO_S = 0.56; // saucer scale (1 unit wide model)
const BOSS_S = 1.3;
const KEEP_ACCENT = '#ff8a3d';
const KEEP_TRIM = '#3f95e0';
// Saucer body tints by kind (the kit's light rim and its darker band).
const SAUCER = {
  scout: ['#a8ea8f', '#5fbf55'], runner: ['#ffe27a', '#efb43a'], tank: ['#b9adf7', '#7f6fd6'],
  zapper: ['#ffa093', '#e0574c'], mothership: ['#cdbdff', '#8d76e8'],
};

const MODELS = [
  'tile', 'tile_straight', 'tile_cornerRound', 'tile_end', 'tile_spawn', 'tile_tree', 'tile_treeDouble', 'tile_treeQuad',
  'tile_rock', 'tile_crystal', 'tile_hill', 'detail_tree', 'detail_treeLarge', 'detail_rocks', 'detail_rocksLarge',
  'detail_crystal', 'detail_crystalLarge', 'detail_dirt', 'towerRound_base', 'towerSquare_middleA', 'towerRound_middleA',
  'towerSquare_middleB', 'towerRound_middleC', 'towerRound_crystals', 'towerRound_roofB', 'towerSquare_roofA',
  'towerSquare_bottomB', 'towerSquare_middleC', 'towerSquare_roofB', 'towerRound_bottomA', 'towerRound_roofA', 'woodStructure',
  'weapon_ballista', 'weapon_cannon', 'weapon_catapult',
  ...new Set(Object.values(ENEMIES).map((e) => `enemy_${e.model}`)),
];

function makeRng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function radialTexture(inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)') {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d'); const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, inner); g.addColorStop(0.35, 'rgba(255,255,255,0.55)'); g.addColorStop(1, outer);
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function starShape(r1, r2) {
  const s = new THREE.Shape();
  for (let i = 0; i < 10; i++) { const r = i % 2 ? r2 : r1; const a = Math.PI / 2 + (i * Math.PI) / 5; const p = [Math.cos(a) * r, Math.sin(a) * r]; if (i) s.lineTo(...p); else s.moveTo(...p); }
  s.closePath(); return s;
}

// The road as an ordered list of tiles (with the off-board entry tile first), for straight/corner pieces.
function roadTiles() {
  const out = [];
  for (let i = 0; i < ROAD.length - 1; i++) {
    const [ax, ay] = ROAD[i].map(Math.round); const [bx, by] = ROAD[i + 1].map(Math.round);
    const n = Math.max(Math.abs(bx - ax), Math.abs(by - ay));
    for (let k = 0; k <= n; k++) {
      const x = ax + Math.sign(bx - ax) * k; const y = ay + Math.sign(by - ay) * k;
      const last = out[out.length - 1];
      if (!last || last[0] !== x || last[1] !== y) out.push([x, y]);
    }
  }
  return out;
}

export class Scene3D {
  constructor(canvas) {
    this.canvas = canvas;
    this.hover = -1;
    this.ghost = null;
    this.selected = -1;
    this.ready = false;
    this.w = canvas.clientWidth || 960; this.h = canvas.clientHeight || 540;
    this.time = 0;
    this.trauma = 0;
    this.thumbs = new Map();
    this.mats = new Map();

    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.NoToneMapping;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    const s = this.scene = new THREE.Scene();
    s.background = this.skyTexture();
    this.camera = new THREE.PerspectiveCamera(30, 16 / 9, 1, 120);
    this.camBase = new THREE.Vector3(); this.camTarget = new THREE.Vector3(6, 0, 4);

    const hemi = new THREE.HemisphereLight('#f2f9ff', '#8a9a6a', 1.35);
    s.add(hemi);
    const sun = this.sun = new THREE.DirectionalLight('#fff3dc', 2.1);
    sun.position.set(6 - 5.5, 11, 4 + 6.5);
    sun.target.position.set(6, 0, 4);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera; sc.left = -9.5; sc.right = 9.5; sc.top = 8; sc.bottom = -8; sc.near = 2; sc.far = 30;
    sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.025;
    s.add(sun, sun.target);

    this.root = new THREE.Group(); s.add(this.root);
    this.raycaster = new THREE.Raycaster();
    this.tmpV = new THREE.Vector3();
  }

  // ---------------------------------------------------------------- loading
  async load() {
    const loader = new GLTFLoader();
    this.models = {};
    await Promise.all(MODELS.map(async (name) => {
      const g = await loader.loadAsync(`${MODEL_DIR}${name}.glb`);
      const root = g.scene;
      root.traverse((o) => {
        if (!o.isMesh) return;
        const n = o.material.name || '_defaultMat';
        o.userData.m = n;
        o.material = this.baseMat(n);
        o.castShadow = true; o.receiveShadow = true;
      });
      root.updateMatrixWorld(true);
      this.models[name] = root;
    }));
    this.initShared();
    this.buildBoard();
    this.buildSites();
    this.buildKeep();
    this.buildPortal();
    this.buildFx();
    this.towerViews = SITES.map((_, i) => this.makeTowerView(i));
    this.monViews = new Map();
    this.shotViews = new Map();
    this.debris = [];
    this.pending = new Map();
    this.ready = true;
    this.resize(this.w, this.h);
  }

  skyTexture() {
    const c = document.createElement('canvas'); c.width = 4; c.height = 256;
    const x = c.getContext('2d'); const g = x.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, '#6ec3f5'); g.addColorStop(0.55, '#a6dcff'); g.addColorStop(1, '#dcf3ff');
    x.fillStyle = g; x.fillRect(0, 0, 4, 256);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  }

  mat(key, make) { let m = this.mats.get(key); if (!m) { m = make(); this.mats.set(key, m); } return m; }
  lam(color, o = {}) { return new THREE.MeshLambertMaterial({ color, ...o }); }
  baseMat(name) {
    return this.mat(`base|${name}`, () => {
      if (name === 'glass') return this.lam(PAL.glass, { emissive: '#7fdcff', emissiveIntensity: 0.25 });
      if (name === 'crystal') return this.lam(PAL.crystal, { emissive: '#b04cff', emissiveIntensity: 0.5 });
      return this.lam(PAL[name] || '#ffffff');
    });
  }
  // Material for a floor piece of kind/lvl, by the kit's original material name.
  floorMat(orig, kind, lvl, part = 'body') {
    return this.mat(`floor|${orig}|${kind}|${lvl}|${part}`, () => {
      const L = LVL[lvl];
      const emis = L.emis ? { emissive: L.emis, emissiveIntensity: lvl === 3 ? 0.55 : 0.4 } : {};
      if (orig === 'stone') return this.lam(L.stone, emis);
      if (orig === 'stoneDark') return this.lam(kind === 'crystal' ? '#9c6fd8' : L.dark, emis);
      if (orig === 'red' || orig === 'purple') {
        const c = new THREE.Color(FLOORS[kind].color);
        if (part === 'body' && kind !== 'roof') c.offsetHSL(0, 0.05, 0.06);
        return this.lam(c, lvl === 3 ? { emissive: '#5c3c00', emissiveIntensity: 0.3 } : {});
      }
      if (orig === 'wood') return this.lam(lvl === 3 ? '#e8a24f' : lvl === 2 ? '#c99a7a' : PAL.wood, lvl === 3 ? { emissive: '#5c3c00', emissiveIntensity: 0.3 } : {});
      if (orig === 'crystal') { const m = this.lam(PAL.crystal, { emissive: '#b04cff', emissiveIntensity: 0.6 }); this.pulseMats.push(m); return m; }
      return this.baseMat(orig);
    });
  }
  skin(obj, fn) { obj.traverse((o) => { if (o.isMesh) o.material = fn(o.userData.m, o.material); }); return obj; }
  clone(name) { return this.models[name].clone(); }

  initShared() {
    this.pulseMats = [];
    this.geo = {
      box: new THREE.BoxGeometry(1, 1, 1),
      cyl: new THREE.CylinderGeometry(1, 1, 1, 16),
      beam: new THREE.CylinderGeometry(1, 1, 1, 8, 1, true),
      ring: new THREE.RingGeometry(0.86, 1, 56),
      disc: new THREE.CircleGeometry(1, 64),
      outline: new THREE.RingGeometry(0.965, 1, 96),
      plane: new THREE.PlaneGeometry(1, 1),
      ball: new THREE.IcosahedronGeometry(1, 1),
      rock: new THREE.DodecahedronGeometry(1, 0),
      star: new THREE.ExtrudeGeometry(starShape(0.06, 0.028), { depth: 0.02, bevelEnabled: false }),
      balcony: new THREE.CylinderGeometry(0.17, 0.12, 0.06, 14),
      trimRound: new THREE.TorusGeometry(0.335, 0.032, 6, 32).rotateX(Math.PI / 2),
      trimSquare: mergeGeometries([[0, -0.3, 0.64, 0.06], [0, 0.3, 0.64, 0.06], [-0.3, 0, 0.06, 0.54], [0.3, 0, 0.06, 0.54]].map(([x, z, w, d]) => new THREE.BoxGeometry(w, 0.06, d).translate(x, 0, z))),
      pole: new THREE.CylinderGeometry(0.018, 0.018, 1, 6),
      bolt: new THREE.CylinderGeometry(0.016, 0.016, 0.34, 6).rotateX(Math.PI / 2),
      boltTip: new THREE.ConeGeometry(0.035, 0.09, 6).rotateX(Math.PI / 2).translate(0, 0, 0.2),
      boltFin: new THREE.BoxGeometry(0.07, 0.008, 0.06).translate(0, 0, -0.15),
      flash: new THREE.CylinderGeometry(0.46, 0.46, 0.56, 18, 1, true),
    };
    this.geo.star.center();
    const flag = this.flagGeo = new THREE.PlaneGeometry(0.34, 0.2, 8, 1).translate(0.17, 0, 0);
    this.flagBase = Float32Array.from(flag.attributes.position.array);
    this.glowTex = radialTexture();
    this.shared = {
      trim: (lvl) => this.mat(`trim|${lvl}`, () => this.lam(LVL[lvl].trim, { emissive: LVL[lvl].trim, emissiveIntensity: lvl === 3 ? 0.5 : 0.3 })),
      star: (lvl) => this.mat(`star|${lvl}`, () => new THREE.MeshBasicMaterial({ color: LVL[lvl].star })),
      wood: this.lam(PAL.wood), stone: this.lam(PAL.stone), dark: this.lam('#4a5568'),
      flag: (c) => this.mat(`flag|${c}`, () => this.lam(c, { side: THREE.DoubleSide, emissive: c, emissiveIntensity: 0.15 })),
      glow: (c) => this.mat(`glow|${c}`, () => new THREE.SpriteMaterial({ map: this.glowTex, color: c, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending })),
    };
  }

  // ---------------------------------------------------------------- the static board (merged by material)
  buildBoard() {
    const buckets = new Map();
    const tmpM = new THREE.Matrix4();
    const add = (obj, cast) => {
      obj.updateMatrixWorld(true);
      obj.traverse((o) => {
        if (!o.isMesh || !o.visible) return;
        let g = o.geometry.clone().applyMatrix4(o.matrixWorld);
        if (g.index) g = g.toNonIndexed();
        for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
        const key = `${o.material.uuid}|${cast}`;
        let b = buckets.get(key);
        if (!b) { b = { mat: o.material, cast, geos: [] }; buckets.set(key, b); }
        b.geos.push(g);
      });
    };
    const put = (name, x, z, rot = 0, s = 1, y = -0.2, cast = false) => {
      const o = this.clone(name);
      o.position.set(x, y, z); o.rotation.y = rot; o.scale.setScalar(s);
      add(o, cast);
      return o;
    };
    void tmpM;

    // Road pieces.
    const path = roadTiles();
    const dirOf = (a, b) => (b[0] > a[0] ? 'E' : b[0] < a[0] ? 'W' : b[1] > a[1] ? 'S' : 'N');
    const road = new Map();
    for (let i = 0; i < path.length; i++) {
      const [x, y] = path[i];
      if (x < 0 || x >= BOARD.cols || y < 0 || y >= BOARD.rows) continue;
      const d = new Set();
      if (path[i - 1]) d.add(dirOf(path[i], path[i - 1]));
      if (path[i + 1]) d.add(dirOf(path[i], path[i + 1]));
      road.set(`${x},${y}`, d);
    }
    for (const k of ROAD_TILES) if (!road.has(k)) road.set(k, new Set(['E', 'W']));
    const first = path.find(([x, y]) => x >= 0 && y >= 0);
    for (const [k, d] of road) {
      const [x, y] = k.split(',').map(Number);
      const has = (a) => d.has(a);
      if (x === first[0] && y === first[1]) { put('tile_spawn', x, y, has('E') && has('W') ? Math.PI / 2 : 0); continue; }
      if (x === KEEP.x && y === KEEP.y) { const one = [...d][0]; put('tile_end', x, y, { N: 0, W: Math.PI / 2, S: Math.PI, E: -Math.PI / 2 }[one]); continue; }
      if ((has('N') && has('S')) || (has('E') && has('W'))) { put('tile_straight', x, y, has('N') ? 0 : Math.PI / 2); continue; }
      const rot = has('N') && has('W') ? 0 : has('W') && has('S') ? Math.PI / 2 : has('S') && has('E') ? Math.PI : -Math.PI / 2;
      put('tile_cornerRound', x, y, rot);
    }

    // Grass, scenery (seeded), never on the road, sites or the keep's spot.
    const rnd = makeRng(1337);
    const siteSet = new Set(SITES.map(([x, y]) => `${x},${y}`));
    const blocked = (x, y) => road.has(`${x},${y}`) || siteSet.has(`${x},${y}`);
    const keepZone = (x, y) => Math.abs(x - KEEP.x) <= 1 && Math.abs(y - KEEP.y) <= 1;
    for (let y = 0; y < BOARD.rows; y++) {
      for (let x = 0; x < BOARD.cols; x++) {
        if (blocked(x, y)) continue;
        // Tall things must not hide the road, a site or the keep behind them (the camera looks from +z).
        const behind = (blocked(x, y - 1) || blocked(x, y - 2) || keepZone(x, y)) || (keepZone(x, y - 1));
        const nearSite = SITES.some(([sx, sy]) => Math.abs(sx - x) + Math.abs(sy - y) === 1);
        const r = rnd();
        const rot = Math.floor(rnd() * 4) * (Math.PI / 2);
        if (!behind && !nearSite && !keepZone(x, y) && r < 0.2) {
          const pick = ['tile_tree', 'tile_treeDouble', 'tile_treeQuad', 'tile_tree', 'tile_rock', 'tile_hill', 'tile_crystal'][Math.floor(rnd() * 7)];
          put(pick, x, y, rot, 1, -0.2, true);
          continue;
        }
        put('tile', x, y, rot);
        if (keepZone(x, y)) continue;
        if (r < 0.55) {
          const small = behind || nearSite;
          const list = small ? ['detail_rocks', 'detail_tree', 'detail_tree', 'detail_dirt', 'detail_tree'] : ['detail_tree', 'detail_treeLarge', 'detail_tree', 'detail_treeLarge', 'detail_rocks', 'detail_tree', 'detail_crystal', 'detail_rocksLarge'];
          const n = small ? 1 : 1 + Math.floor(rnd() * 2);
          for (let k = 0; k < n; k++) {
            const pick = list[Math.floor(rnd() * list.length)];
            const big = pick.endsWith('Large');
            const s = (big ? 0.55 : 0.8) + rnd() * 0.35;
            put(pick, x + (rnd() - 0.5) * 0.5, y + (rnd() - 0.5) * 0.5, rnd() * 6.28, s, 0, true);
          }
        }
      }
    }
    // Off-board approach: a short road stub and the portal pad beyond the left edge.
    put('tile_straight', -1, first[1], Math.PI / 2, 1, -0.2);

    for (const b of buckets.values()) {
      const m = new THREE.Mesh(mergeGeometries(b.geos), b.mat);
      m.castShadow = b.cast; m.receiveShadow = true;
      this.root.add(m);
      for (const g of b.geos) g.dispose();
    }

    // The diorama slab: a grass lip over a chunky dirt block.
    const W = BOARD.cols + 0.5; const D = BOARD.rows + 0.5; const cx = (BOARD.cols - 1) / 2; const cz = (BOARD.rows - 1) / 2;
    const grass = new THREE.Mesh(new THREE.BoxGeometry(W, 0.16, D), this.lam(PAL.foliage));
    grass.position.set(cx - 0.12, -0.275, cz); grass.scale.x = (W + 0.25) / W; grass.receiveShadow = true;
    const dirt = new THREE.Mesh(new THREE.BoxGeometry(W - 0.08, 0.62, D - 0.08), this.lam('#b9774a'));
    dirt.position.set(cx - 0.12, -0.66, cz); dirt.scale.x = (W + 0.17) / (W - 0.08);
    const rockB = new THREE.Mesh(new THREE.BoxGeometry(W - 0.22, 0.26, D - 0.22), this.lam('#8a6a58'));
    rockB.position.set(cx - 0.12, -1.09, cz); rockB.scale.x = (W + 0.03) / (W - 0.22);
    this.root.add(grass, dirt, rockB);
    // Dirt strata stripes on the front face for a chunky cut-earth look.
    const stripeM = this.lam('#a9663d');
    for (const [yy, hh] of [[-0.53, 0.05], [-0.77, 0.07]]) {
      const st = new THREE.Mesh(new THREE.BoxGeometry(W + 0.19, hh, D - 0.06), stripeM);
      st.position.set(cx - 0.12, yy, cz); this.root.add(st);
    }
  }

  // ---------------------------------------------------------------- sites (plinths + tile markers + pick boxes)
  buildSites() {
    this.sites = SITES.map(([x, y], i) => {
      const plinth = this.clone('towerRound_base');
      const mats = [];
      this.skin(plinth, (n) => { const m = this.lam(n === 'red' ? '#d7b48a' : n === 'stoneDark' ? '#9aa9b6' : PAL[n] || '#fff'); mats.push(m); return m; });
      plinth.scale.set(0.92, 1.65, 0.92);
      plinth.position.set(x, 0, y);
      this.root.add(plinth);
      const mark = new THREE.Mesh(new THREE.RingGeometry(0.6, 0.68, 4, 1, Math.PI / 4), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.0, depthWrite: false }));
      mark.rotation.x = -Math.PI / 2; mark.position.set(x, 0.025, y); mark.renderOrder = 2;
      this.root.add(mark);
      const pickBox = new THREE.Mesh(this.geo.box);
      pickBox.position.set(x, 0.5, y);
      pickBox.updateMatrixWorld();
      return { i, x, y, plinth, mats, mark, pickBox, lift: 0, glow: 0, bad: 0, flashT: 0 };
    });
  }

  // ---------------------------------------------------------------- the keep (home base) and the spawn portal
  buildKeep() {
    const g = this.keep = new THREE.Group();
    g.position.set(KEEP.x, 0, KEEP.y);
    g.scale.setScalar(1.2); this.keepScale = 1.2;
    const trim = (n) => (n === 'red' || n === 'purple' ? this.mat('keepTrim', () => this.lam(KEEP_TRIM)) : this.baseMat(n));
    const accent = (n) => (n === 'red' || n === 'purple' ? this.mat('keepAccent', () => this.lam(KEEP_ACCENT)) : this.baseMat(n));
    const stack = (name, y, s, sy = s, fn = trim) => { const o = this.skin(this.clone(name), fn); o.position.y = y; o.scale.set(s, sy, s); g.add(o); return o; };
    stack('towerSquare_bottomB', 0, 1.0);
    stack('towerSquare_middleC', 0.5, 0.95);
    stack('towerSquare_roofB', 1.0, 0.92, 0.85, accent);
    // Two small round turrets at the back corners.
    for (const [dx, dz] of [[-0.42, -0.42], [0.42, -0.42]]) {
      const t = new THREE.Group(); t.position.set(dx, 0, dz); g.add(t);
      const a = this.skin(this.clone('towerRound_bottomA'), trim); a.scale.set(0.36, 1.5, 0.36); t.add(a);
      const b = this.skin(this.clone('towerRound_roofA'), accent); b.scale.set(0.42, 0.6, 0.42); b.position.y = 0.75; t.add(b);
    }
    // Gate on the road side (west).
    const gate = new THREE.Mesh(this.geo.box, this.lam('#6b4a35')); gate.scale.set(0.04, 0.32, 0.3); gate.position.set(-0.51, 0.16, 0); g.add(gate);
    const arch = new THREE.Mesh(this.geo.box, this.baseMat('stoneDark')); arch.scale.set(0.05, 0.06, 0.4); arch.position.set(-0.51, 0.35, 0); g.add(arch);
    const top = 1.0 + 1.18 * 0.85;
    this.addFlag(g, 0, top - 0.02, 0, KEEP_ACCENT, 0.55, 1.4);
    g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    this.root.add(g);
    this.keepTop = top + 0.5;
  }

  addFlag(parent, x, y, z, color, h = 0.35, s = 1) {
    const pole = new THREE.Mesh(this.geo.pole, this.shared.dark); pole.scale.set(s, h, s); pole.position.set(x, y + h / 2, z); parent.add(pole);
    const f = new THREE.Mesh(this.flagGeo, this.shared.flag(color)); f.position.set(x + 0.01, y + h - 0.11 * s, z); f.scale.setScalar(s); parent.add(f);
    f.castShadow = true;
    return f;
  }

  buildPortal() {
    const [sx, sy] = ROAD[0];
    const g = this.portal = new THREE.Group();
    g.position.set(Math.max(-0.55, sx), 0, sy);
    const ringM = this.lam('#8b5cf6', { emissive: '#a974ff', emissiveIntensity: 0.6 });
    const torus = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.075, 10, 28), ringM);
    torus.rotation.y = Math.PI / 2; torus.position.y = 0.5; torus.castShadow = true; g.add(torus);
    const inner = new THREE.Mesh(this.geo.disc, new THREE.MeshBasicMaterial({ color: '#c9a2ff', transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
    inner.rotation.y = Math.PI / 2; inner.position.y = 0.5; inner.scale.setScalar(0.37); g.add(inner);
    for (const dz of [-0.47, 0.47]) {
      const p = new THREE.Mesh(this.geo.box, this.baseMat('stoneDark')); p.scale.set(0.16, 0.14, 0.16); p.position.set(0, 0.07, dz); p.castShadow = true; g.add(p);
    }
    const glow = new THREE.Sprite(this.shared.glow('#b57bff')); glow.position.y = 0.5; glow.scale.setScalar(1.4); g.add(glow);
    this.portalParts = { torus, inner, glow, ringM, pulse: 0 };
    this.root.add(g);
  }

  // ---------------------------------------------------------------- floors and stacks
  makeTowerView(site) {
    const [x, y] = SITES[site];
    const g = new THREE.Group(); g.position.set(x, 0, y);
    const sway = new THREE.Group(); g.add(sway);
    this.root.add(g);
    return { site, x, y, g, sway, floors: [], phase: site * 1.7 };
  }

  // Build one floor: a group with its origin at the floor's base center.
  buildFloor(kind, lvl, below = null, opt = {}) {
    const K = KIND[kind];
    const g = new THREE.Group();
    const sq = new THREE.Group(); g.add(sq); // squash / pop pivot
    const v = { kind, lvl, g, sq, pivot: null, weapon: null, nodes: {}, recoil: 0, glow: null };
    const mat = (n) => this.floorMat(n, kind, lvl);

    if (kind === 'roof') {
      const square = below && KIND[below] && KIND[below].square;
      const body = this.skin(this.clone(square ? 'towerSquare_roofA' : 'towerRound_roofB'), mat);
      const s = square ? SQUARE_S + 0.04 : ROUND_S;
      body.scale.set(s, square ? 0.9 : 0.8, s);
      sq.add(body);
      const top = square ? 0.93 * 0.9 : 1.02 * 0.8;
      v.flag = this.addFlag(sq, 0, top - 0.04, 0, '#ffd23f', 0.38);
      v.height = top + 0.38;
    } else if (kind === 'crystal') {
      const body = this.skin(this.clone(K.body), mat);
      body.scale.set(ROUND_S, 0.56, ROUND_S); sq.add(body);
      const cr = this.skin(this.clone('towerRound_crystals'), (n) => this.floorMat(n, kind, lvl));
      cr.traverse((o) => { if (o.isMesh && o.userData.m !== 'crystal') o.visible = false; });
      const cs = [0, 0.62, 0.72, 0.82][lvl];
      cr.scale.set(cs, cs * 0.95, cs); cr.position.y = 0.5 - 0.817 * cs * 0.95; sq.add(cr);
      v.crystals = cr;
      if (!opt.noGlow) { const gl = new THREE.Sprite(this.shared.glow('#c77dff')); gl.position.y = 0.32; gl.scale.setScalar(0.9 + lvl * 0.25); sq.add(gl); v.glow = gl; }
      v.height = 0.5;
    } else {
      const body = this.skin(this.clone(K.body), mat);
      const s = K.square ? SQUARE_S : ROUND_S;
      body.scale.set(s, 1, s); sq.add(body);
      // The weapon on a balcony that orbits the stack's axis to face the target.
      const pivot = new THREE.Group(); pivot.position.y = 0; sq.add(pivot);
      const ws = WEAPON_S[lvl];
      const bal = new THREE.Mesh(this.geo.balcony, mat('stoneDark'));
      bal.position.set(0, 0.17, -ORBIT); bal.scale.setScalar(ws / 0.5); bal.castShadow = true; pivot.add(bal);
      const arm = new THREE.Mesh(this.geo.box, mat('stoneDark'));
      arm.scale.set(0.1, 0.05, 0.22); arm.position.set(0, 0.15, -ORBIT + 0.15); arm.castShadow = true; pivot.add(arm);
      const wpn = this.skin(this.clone(K.weapon), (n) => this.floorMat(n, kind, lvl, 'weapon'));
      wpn.scale.setScalar(ws); wpn.position.set(0, 0.2, -ORBIT);
      pivot.add(wpn);
      wpn.traverse((o) => { if (o.name === 'arrow') v.nodes.arrow = o; if (o.name === 'cannon') v.nodes.barrel = o; if (o.name === 'catapult') v.nodes.arm = o; });
      if (v.nodes.arm) v.nodes.armRot = v.nodes.arm.rotation.x;
      if (v.nodes.barrel) v.nodes.barrelZ = v.nodes.barrel.position.z;
      v.pivot = pivot; v.weapon = wpn; v.wz = -ORBIT;
      v.height = 0.5;
      if (kind !== 'catapult') v.cap = this.buildCap(K.square, lvl, kind);
      if (v.cap) { v.cap.position.y = 0.5; sq.add(v.cap); }
    }
    // Level trim, stars and glow.
    if (lvl >= 2 && kind !== 'roof') {
      const trim = new THREE.Mesh(K.square ? this.geo.trimSquare : this.geo.trimRound, this.shared.trim(lvl));
      trim.position.y = kind === 'crystal' ? 0.27 : 0.46;
      sq.add(trim);
      const n = lvl;
      for (let k = 0; k < n; k++) {
        const st = new THREE.Mesh(this.geo.star, this.shared.star(lvl));
        const off = (k - (n - 1) / 2) * 0.13;
        st.position.set(off, kind === 'crystal' ? 0.15 : 0.3, (K.square ? 0.31 : 0.33) + 0.012);
        if (!K.square) { const a = off / 0.33; st.position.x = Math.sin(a) * 0.335; st.position.z = Math.cos(a) * 0.335; st.rotation.y = a; }
        sq.add(st);
      }
      if (lvl === 3 && !opt.noGlow && kind !== 'crystal') { const gl = new THREE.Sprite(this.shared.glow('#ffcf4a')); gl.position.y = 0.28; gl.scale.setScalar(1.35); sq.add(gl); v.glow = gl; }
    }
    g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    return v;
  }

  // Battlements on the top floor of a stack, so a stack always ends like a tower.
  buildCap(square, lvl, kind) {
    const g = new THREE.Group();
    const m = this.floorMat('stone', kind, lvl); const d = this.floorMat('stoneDark', kind, lvl);
    const plate = new THREE.Mesh(square ? this.geo.box : this.geo.cyl, d);
    if (square) plate.scale.set(0.6, 0.05, 0.6); else plate.scale.set(0.335, 0.05, 0.335);
    plate.position.y = 0.025; g.add(plate);
    const n = square ? 8 : 8;
    for (let i = 0; i < n; i++) {
      const mer = new THREE.Mesh(this.geo.box, m);
      let x; let z; let ry = 0;
      if (square) { const c = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]][i]; x = c[0] * 0.24; z = c[1] * 0.24; }
      else { const a = (i / n) * Math.PI * 2; x = Math.cos(a) * 0.29; z = Math.sin(a) * 0.29; ry = -a; }
      mer.scale.set(0.11, 0.11, 0.11); mer.position.set(x, 0.1, z); mer.rotation.y = ry; g.add(mer);
    }
    return g;
  }

  syncTowers(game) {
    if (!game) return;
    for (const t of game.towers) {
      const tv = this.towerViews[t.site];
      const n = Math.max(t.floors.length, tv.floors.length);
      for (let i = 0; i < n; i++) {
        const f = t.floors[i]; let v = tv.floors[i];
        if (!f) { if (v) tv.sway.remove(v.g); continue; }
        if (!v || v.id !== f.id || v.kind !== f.kind || v.lvl !== f.lvl) {
          if (v) tv.sway.remove(v.g);
          v = this.buildFloor(f.kind, f.lvl, t.floors[i - 1] && t.floors[i - 1].kind);
          v.id = f.id;
          v.g.position.y = floorY(i);
          if (v.pivot) { v.aimY = yawOf(f.aim); v.pivot.rotation.y = v.aimY; }
          tv.sway.add(v.g);
          tv.floors[i] = v;
          const p = this.pending.get(t.site);
          if (p && p.index === i) { if (p.type === 'fuse') { v.fuseT = 0; v.dropT = 0.25; } else v.dropT = 0; this.pending.delete(t.site); }
        }
      }
      tv.floors.length = t.floors.length;
      tv.floors.forEach((v, i) => { if (v.cap) v.cap.visible = i === tv.floors.length - 1; });
      const site = this.sites[t.site];
      const hgt = t.floors.length ? floorY(t.floors.length) + (t.floors[t.floors.length - 1].kind === 'roof' ? 0.5 : 0) : 0.45;
      site.pickBox.scale.set(1.05, hgt + 0.1, 1.05); site.pickBox.position.y = hgt / 2; site.pickBox.updateMatrixWorld();
      site.top = hgt;
    }
  }

  animTowers(dt, game) {
    const T = this.time;
    for (const tv of this.towerViews) {
      const t = game && game.towers[tv.site];
      const n = tv.floors.length;
      tv.sway.rotation.z = Math.sin(T * 1.3 + tv.phase) * 0.006 * Math.min(n, 7) / 4;
      tv.sway.rotation.x = Math.cos(T * 1.1 + tv.phase) * 0.005 * Math.min(n, 7) / 4;
      tv.floors.forEach((v, i) => {
        const f = t && t.floors[i];
        let y = floorY(i);
        // Drop in: fall from above, then squash.
        if (v.dropT !== undefined) {
          v.dropT += dt;
          const H0 = 2.2; const fall = H0 - 0.5 * 26 * v.dropT * v.dropT;
          if (fall > 0) y += fall;
          else { delete v.dropT; v.sqT = 0; this.landPuff(tv.x, floorY(i), tv.y); }
        }
        if (v.sqT !== undefined) {
          v.sqT += dt;
          const a = 0.3 * Math.exp(-7 * v.sqT) * Math.cos(19 * v.sqT);
          v.sq.scale.set(1 + a * 0.55, 1 - a, 1 + a * 0.55);
          if (v.sqT > 0.9) { delete v.sqT; v.sq.scale.set(1, 1, 1); }
        }
        if (v.fuseT !== undefined) {
          v.fuseT += dt;
          const k = v.fuseT;
          const s = 1 + 0.35 * Math.exp(-5 * k) * Math.cos(15 * k);
          if (v.sqT === undefined) v.sq.scale.set(s, s, s);
          if (k > 1.0) { delete v.fuseT; if (v.sqT === undefined) v.sq.scale.set(1, 1, 1); }
        }
        v.g.position.y = y;
        // Weapons turn toward their target; recoil after a shot.
        if (v.pivot && f) {
          const want = yawOf(f.aim);
          v.aimY += wrapPi(want - v.aimY) * Math.min(1, dt * 16);
          v.pivot.rotation.y = v.aimY;
          v.recoil = Math.max(0, v.recoil - dt * 3.2);
          const r = v.recoil;
          v.weapon.position.z = v.wz + r * r * 0.08;
          if (v.nodes.arrow) v.nodes.arrow.visible = r < 0.55;
          if (v.nodes.arm) v.nodes.arm.rotation.x = v.nodes.armRot - (r > 0.7 ? (1 - r) / 0.3 : r / 0.7) * 1.5;
        }
        if (v.flag) v.flag.rotation.y = 0;
        if (v.glow) { const p = 0.5 + 0.5 * Math.sin(T * 3 + i); v.glow.material.opacity = 0.35 + 0.25 * p; }
      });
    }
  }

  // ---------------------------------------------------------------- saucers
  makeMonster(m) {
    const def = ENEMIES[m.kind];
    const g = new THREE.Group(); const bank = new THREE.Group(); const spin = new THREE.Group();
    g.add(bank); bank.add(spin);
    const model = this.clone(`enemy_${def.model}`);
    const mats = [];
    const tint = SAUCER[m.kind] || SAUCER.scout;
    model.traverse((o) => {
      if (!o.isMesh) return;
      o.material = o.material.clone();
      if (o.userData.m === 'snowRoad') o.material.color.set(tint[0]);
      if (o.userData.m === 'snowRoadDark') o.material.color.set(tint[1]);
      mats.push(o.material); o.castShadow = true; o.receiveShadow = false;
    });
    const s = def.boss ? BOSS_S : UFO_S * (m.kind === 'tank' ? 1.12 : m.kind === 'runner' ? 0.92 : 1);
    model.scale.setScalar(s);
    const box = new THREE.Box3().setFromObject(model);
    model.position.y = -(box.max.y + box.min.y) / 2;
    spin.add(model);
    let cannon = null;
    model.traverse((o) => { if (o.name === 'cannon') cannon = o; });
    const v = { id: m.id, kind: m.kind, g, bank, spin, model, mats, s, boss: !!def.boss, armed: def.model.includes('Weapon'), cannon, cannonQ: cannon ? cannon.quaternion.clone() : null, yaw: yawOf(m.ang), bankA: 0, zapFlash: 0, hp: null, half: (box.max.y - box.min.y) / 2 };
    g.position.set(m.x, 0.45, m.y);
    if (!v.boss) {
      const hp = new THREE.Group();
      const bg = new THREE.Mesh(this.geo.plane, this.mat('hpbg', () => new THREE.MeshBasicMaterial({ color: '#24324a', depthTest: false, transparent: true })));
      bg.scale.set(0.5, 0.085, 1); bg.renderOrder = 10;
      const fill = new THREE.Mesh(this.hpGeo || (this.hpGeo = new THREE.PlaneGeometry(1, 1).translate(0.5, 0, 0)), this.mat('hpG', () => new THREE.MeshBasicMaterial({ color: '#5be06a', depthTest: false, transparent: true })));
      fill.position.set(-0.23, 0, 0.001); fill.scale.set(0.46, 0.05, 1); fill.renderOrder = 11;
      hp.add(bg, fill); hp.visible = false; this.root.add(hp);
      v.hp = { g: hp, fill };
    }
    this.root.add(g);
    return v;
  }

  syncMonsters(dt, game) {
    const seen = new Set();
    const T = this.time;
    for (const m of game.monsters) {
      seen.add(m.id);
      let v = this.monViews.get(m.id);
      if (!v) { v = this.makeMonster(m); this.monViews.set(m.id, v); }
      const def = ENEMIES[m.kind];
      // Face the travel direction; armed saucers turn to their zap target while charging.
      let want = yawOf(m.ang);
      const charging = def.zap && (m.zapT < 0.9 || v.zapFlash > 0);
      if (charging && !v.cannon) want = yawOf(m.aim);
      const dy = wrapPi(want - v.yaw);
      const step = dy * Math.min(1, dt * 7);
      v.yaw += step;
      const rate = dt > 0 ? step / dt : 0;
      v.bankA += (clamp(-rate * 0.09, -0.4, 0.4) - v.bankA) * Math.min(1, dt * 6);
      v.g.rotation.y = v.yaw;
      v.bank.rotation.z = v.bankA;
      if (!v.armed) v.spin.rotation.y += dt * 2.2;
      if (v.cannon) {
        const rel = charging ? wrapPi(yawOf(m.aim) - v.yaw) : 0;
        v.cannonYaw = (v.cannonYaw || 0) + wrapPi(rel - (v.cannonYaw || 0)) * Math.min(1, dt * 8);
        v.cannon.quaternion.copy(v.cannonQ).premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), v.cannonYaw));
      }
      const bob = Math.sin(T * 3.2 + (m.wob || 0)) * 0.05;
      const baseH = v.boss ? 0.95 : 0.45;
      v.g.position.set(m.x, baseH + bob, m.y);
      v.bank.rotation.x = Math.sin(T * 2.1 + (m.wob || 0)) * 0.05;
      v.zapFlash = Math.max(0, v.zapFlash - dt);
      const hit = m.hitT > 0;
      if (hit !== v.lit) { v.lit = hit; for (const mt of v.mats) { mt.emissive.set(hit ? '#ffffff' : '#000000'); mt.emissiveIntensity = hit ? 0.32 : 0; } }
      if (hit) { const k = 1 + m.hitT * 0.8; v.spin.scale.set(k, 1 / k, k); } else v.spin.scale.set(1, 1, 1);
      if (v.hp) {
        const frac = m.hp / m.maxHp;
        v.hp.g.visible = frac < 0.999 && m.hp > 0;
        if (v.hp.g.visible) {
          v.hp.g.position.set(m.x, baseH + bob + v.half + 0.2, m.y);
          v.hp.fill.scale.x = 0.46 * clamp(frac, 0, 1);
          v.hp.fill.material = frac > 0.5 ? this.mat('hpG', () => null) : frac > 0.25 ? this.mat('hpY', () => new THREE.MeshBasicMaterial({ color: '#ffd23f', depthTest: false, transparent: true })) : this.mat('hpR', () => new THREE.MeshBasicMaterial({ color: '#ff5a4f', depthTest: false, transparent: true }));
        }
      }
    }
    for (const [id, v] of this.monViews) {
      if (seen.has(id)) continue;
      this.root.remove(v.g); if (v.hp) this.root.remove(v.hp.g);
      for (const mt of v.mats) mt.dispose();
      this.monViews.delete(id);
    }
  }

  // ---------------------------------------------------------------- shots
  shotMat(kind, lvl) {
    return this.mat(`shot|${kind}|${lvl}`, () => {
      const glow = lvl === 3 ? '#ffb300' : lvl === 2 ? '#3fa2ff' : null;
      const base = kind === 'cannon' ? '#2d3340' : kind === 'catapult' ? '#8d7a6a' : '#7a4a2a';
      return this.lam(base, glow ? { emissive: glow, emissiveIntensity: kind === 'ballista' ? 0.5 : 0.45 } : {});
    });
  }
  makeShot(s) {
    const g = new THREE.Group();
    const k = [0, 1, 1.25, 1.5][s.lvl];
    if (s.kind === 'ballista') {
      const shaft = new THREE.Mesh(this.geo.bolt, this.shotMat('ballista', s.lvl));
      const tip = new THREE.Mesh(this.geo.boltTip, this.mat(`tip|${s.lvl}`, () => this.lam(s.lvl === 3 ? '#ffd23f' : s.lvl === 2 ? '#bfe3ff' : '#c9d3dc', { emissive: s.lvl > 1 ? '#ffffff' : '#000000', emissiveIntensity: 0.3 })));
      const fin = new THREE.Mesh(this.geo.boltFin, this.mat('fin', () => this.lam('#f4f1e8')));
      g.add(shaft, tip, fin);
      g.scale.setScalar(k);
    } else {
      const m = new THREE.Mesh(s.kind === 'cannon' ? this.geo.ball : this.geo.rock, this.shotMat(s.kind, s.lvl));
      m.scale.setScalar((s.kind === 'cannon' ? 0.07 : 0.1) * k);
      g.add(m); g.userData.spin = s.kind === 'catapult';
    }
    if (s.lvl >= 2) { const gl = new THREE.Sprite(this.shared.glow(s.lvl === 3 ? '#ffcf4a' : '#7cc4ff')); gl.scale.setScalar(0.35 * k); g.add(gl); }
    g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    this.root.add(g);
    return { g, prev: null, kind: s.kind, trail: 0 };
  }
  syncShots(dt, game) {
    const seen = new Set();
    for (const s of game.shots) {
      seen.add(s.id);
      let v = this.shotViews.get(s.id);
      if (!v) { v = this.makeShot(s); this.shotViews.set(s.id, v); }
      const p = this.tmpV.set(s.x, s.h, s.y);
      if (v.kind === 'ballista') {
        const dir = v.prev ? p.clone().sub(v.prev) : new THREE.Vector3(Math.cos(s.ang), 0, Math.sin(s.ang));
        if (dir.lengthSq() > 1e-8) { v.g.position.copy(p); v.g.lookAt(p.clone().add(dir)); }
      } else {
        v.g.position.copy(p);
        if (v.g.userData.spin) { v.g.rotation.x += dt * 9; v.g.rotation.z += dt * 6; }
        v.trail -= dt;
        if (v.trail <= 0 && dt > 0) { v.trail = 0.09; this.puff(s.x, s.h, s.y, 0.028 + 0.01 * s.lvl, '#f4f1ea', 0.3, 0.15); }
      }
      v.prev = p.clone();
    }
    for (const [id, v] of this.shotViews) if (!seen.has(id)) { this.root.remove(v.g); this.shotViews.delete(id); }
  }

  // ---------------------------------------------------------------- effects: particles, puffs, rings, beams, flashes, debris
  buildFx() {
    const N = this.PN = 500;
    const pm = new THREE.InstancedMesh(this.geo.box, new THREE.MeshBasicMaterial({ color: '#ffffff' }), N);
    pm.frustumCulled = false; pm.count = 0;
    const white = new THREE.Color('#ffffff');
    for (let i = 0; i < N; i++) pm.setColorAt(i, white);
    this.root.add(pm);
    this.parts = []; this.partMesh = pm;
    const M = this.QN = 160;
    const qm = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), this.lam('#ffffff', { emissive: '#ffffff', emissiveIntensity: 0.35 }), M);
    qm.frustumCulled = false; qm.count = 0;
    for (let i = 0; i < M; i++) qm.setColorAt(i, white);
    this.root.add(qm);
    this.puffs = []; this.puffMesh = qm;
    this.rings = []; this.ringPool = [];
    this.beams = []; this.flashes = [];
    this.dummy = new THREE.Object3D();
    // Range rings.
    const mkRange = (fill, line) => {
      const g = new THREE.Group();
      const d = new THREE.Mesh(this.geo.disc, new THREE.MeshBasicMaterial({ color: fill, transparent: true, opacity: 0.16, depthWrite: false }));
      const o = new THREE.Mesh(this.geo.outline, new THREE.MeshBasicMaterial({ color: line, transparent: true, opacity: 0.9, depthWrite: false }));
      d.rotation.x = o.rotation.x = -Math.PI / 2; d.renderOrder = o.renderOrder = 3;
      g.add(d, o); g.position.y = 0.04; g.visible = false; this.root.add(g);
      return { g, d, o };
    };
    this.rangeSel = mkRange('#ffd23f', '#fff3b0');
    this.rangeGhost = mkRange('#7fd3ff', '#ffffff');
    this.ghostGroup = new THREE.Group(); this.root.add(this.ghostGroup);
    this.ghostKey = '';
    this.ghostHot = [];
  }

  spark(x, y, z, n, colors, o = {}) {
    for (let i = 0; i < n && this.parts.length < this.PN; i++) {
      const a = Math.random() * Math.PI * 2; const sp = (o.speed || 2.5) * (0.4 + Math.random() * 0.8);
      const up = (o.up ?? 2) * (0.5 + Math.random());
      const sz = (o.size || 0.05) * (0.6 + Math.random() * 0.8);
      this.parts.push({
        x, y, z, vx: Math.cos(a) * sp, vy: up, vz: Math.sin(a) * sp, g: o.g ?? 9, drag: o.drag ?? 1.5,
        rx: Math.random() * 6, ry: Math.random() * 6, rz: 0, vr: (Math.random() - 0.5) * 16,
        sx: sz * (o.flat ? 1.4 : 1), sy: sz * (o.flat ? 0.25 : 1), sz: sz, life: 0, max: (o.life || 0.6) * (0.7 + Math.random() * 0.6),
        c: new THREE.Color(colors[Math.floor(Math.random() * colors.length)]), floor: o.floor ?? 0.02,
      });
    }
  }
  puff(x, y, z, size, color, life = 0.6, rise = 0.6, vx = 0, vz = 0) {
    if (this.puffs.length >= this.QN) return;
    this.puffs.push({ x, y, z, vx, vz, size, c: new THREE.Color(color), life: 0, max: life, rise });
  }
  ring(x, y, z, r0, r1, color, life = 0.45, opacity = 0.85) {
    let mesh = this.ringPool.pop();
    if (!mesh) { mesh = new THREE.Mesh(this.geo.ring, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide })); mesh.rotation.x = -Math.PI / 2; mesh.renderOrder = 4; }
    mesh.material.color.set(color); mesh.position.set(x, y, z); this.root.add(mesh);
    this.rings.push({ mesh, r0, r1, life: 0, max: life, op: opacity });
  }
  beam(a, b, color, width = 0.06, life = 0.4) {
    const g = new THREE.Group();
    const outer = new THREE.Mesh(this.geo.beam, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }));
    const inner = new THREE.Mesh(this.geo.beam, new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.95, depthWrite: false }));
    inner.scale.set(0.35, 1, 0.35);
    g.add(outer, inner);
    const d = b.clone().sub(a); const len = d.length();
    g.position.copy(a).addScaledVector(d, 0.5);
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    g.scale.set(width, len, width);
    this.root.add(g);
    this.beams.push({ g, mats: [outer.material, inner.material], life: 0, max: life, w: width });
  }
  flash(x, y, z, color, life = 0.45, s = 1) {
    const m = new THREE.Mesh(this.geo.flash, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    m.position.set(x, y, z); m.scale.setScalar(s); this.root.add(m);
    this.flashes.push({ m, life: 0, max: life, s });
  }
  landPuff(x, y, z) {
    for (let i = 0; i < 7; i++) { const a = (i / 7) * Math.PI * 2; this.puff(x + Math.cos(a) * 0.38, y + 0.03, z + Math.sin(a) * 0.38, 0.09, '#f6efe2', 0.5, 0.25, Math.cos(a) * 0.9, Math.sin(a) * 0.9); }
  }
  addDebris(kind, lvl, x, y, z, fromX, fromZ, aimHint) {
    const v = this.buildFloor(kind, lvl, null, { noGlow: true });
    if (v.pivot) v.pivot.rotation.y = aimHint;
    v.g.position.set(x, y, z);
    this.root.add(v.g);
    let dx = x - fromX; let dz = z - fromZ; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    this.debris.push({ g: v.g, vx: dx * 2.4 + (Math.random() - 0.5), vy: 3.6, vz: dz * 2.4 + (Math.random() - 0.5), ax: (Math.random() - 0.5) * 9, az: (Math.random() - 0.5) * 9, life: 0, max: 1.5, bounced: false });
  }

  animFx(dt) {
    const d = this.dummy;
    // Particles
    const P = this.parts; let n = 0;
    for (let i = 0; i < P.length; i++) {
      const p = P[i]; p.life += dt;
      if (p.life >= p.max) continue;
      const k = Math.exp(-p.drag * dt);
      p.vx *= k; p.vz *= k; p.vy -= p.g * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.y < p.floor) { p.y = p.floor; p.vy *= -0.3; p.vx *= 0.6; p.vz *= 0.6; }
      p.rx += p.vr * dt; p.ry += p.vr * 0.7 * dt;
      const fade = Math.min(1, (p.max - p.life) / 0.25);
      d.position.set(p.x, p.y, p.z); d.rotation.set(p.rx, p.ry, p.rz); d.scale.set(p.sx * fade, p.sy * fade, p.sz * fade); d.updateMatrix();
      this.partMesh.setMatrixAt(n, d.matrix); this.partMesh.setColorAt(n, p.c);
      P[n++] = p;
    }
    P.length = n; this.partMesh.count = n;
    this.partMesh.instanceMatrix.needsUpdate = true; if (this.partMesh.instanceColor) this.partMesh.instanceColor.needsUpdate = true;
    // Puffs
    const Q = this.puffs; n = 0;
    for (let i = 0; i < Q.length; i++) {
      const p = Q[i]; p.life += dt;
      if (p.life >= p.max) continue;
      const t = p.life / p.max;
      p.x += p.vx * dt; p.z += p.vz * dt; p.vx *= Math.exp(-4 * dt); p.vz *= Math.exp(-4 * dt); p.y += p.rise * dt;
      const s = p.size * (t < 0.25 ? 0.5 + 2 * t : 1 - (t - 0.25) / 0.75 * 0.9) * 1.6;
      d.position.set(p.x, p.y, p.z); d.rotation.set(t * 2, t * 3, 0); d.scale.setScalar(Math.max(0.001, s)); d.updateMatrix();
      this.puffMesh.setMatrixAt(n, d.matrix); this.puffMesh.setColorAt(n, p.c);
      Q[n++] = p;
    }
    Q.length = n; this.puffMesh.count = n;
    this.puffMesh.instanceMatrix.needsUpdate = true; if (this.puffMesh.instanceColor) this.puffMesh.instanceColor.needsUpdate = true;
    // Rings
    this.rings = this.rings.filter((r) => {
      r.life += dt; const t = r.life / r.max;
      if (t >= 1) { this.root.remove(r.mesh); this.ringPool.push(r.mesh); return false; }
      const e = 1 - (1 - t) ** 3;
      r.mesh.scale.setScalar(r.r0 + (r.r1 - r.r0) * e);
      r.mesh.material.opacity = r.op * (1 - t);
      return true;
    });
    this.beams = this.beams.filter((b) => {
      b.life += dt; const t = b.life / b.max;
      if (t >= 1) { this.root.remove(b.g); b.mats.forEach((m) => m.dispose()); return false; }
      const w = b.w * (1 - t * 0.7) * (1 + 0.3 * Math.sin(b.life * 60));
      b.g.scale.x = b.g.scale.z = w;
      b.mats[0].opacity = 0.8 * (1 - t); b.mats[1].opacity = 0.95 * (1 - t);
      return true;
    });
    this.flashes = this.flashes.filter((f) => {
      f.life += dt; const t = f.life / f.max;
      if (t >= 1) { this.root.remove(f.m); f.m.material.dispose(); return false; }
      f.m.material.opacity = 0.6 * (1 - t) ** 2; f.m.scale.setScalar(f.s * (1 + t * 0.35));
      return true;
    });
    this.debris = this.debris.filter((b) => {
      b.life += dt;
      if (b.life >= b.max) { this.root.remove(b.g); return false; }
      b.vy -= 11 * dt;
      b.g.position.x += b.vx * dt; b.g.position.y += b.vy * dt; b.g.position.z += b.vz * dt;
      b.g.rotation.x += b.ax * dt; b.g.rotation.z += b.az * dt;
      if (b.g.position.y < 0.05 && b.vy < 0) {
        b.g.position.y = 0.05;
        if (!b.bounced) { b.bounced = true; b.vy = 2; b.vx *= 0.5; b.vz *= 0.5; b.ax *= 0.5; this.puff(b.g.position.x, 0.1, b.g.position.z, 0.15, '#efe6d6', 0.6, 0.3); } else { b.vy = 0; b.vx *= 0.9; b.vz *= 0.9; }
      }
      const s = b.life > b.max - 0.45 ? Math.max(0.001, (b.max - b.life) / 0.45) : 1;
      b.g.scale.setScalar(s);
      return true;
    });
  }

  // ---------------------------------------------------------------- events -> juice
  handle(events) {
    if (!this.ready || !events) return;
    for (const e of events) {
      switch (e.type) {
        case 'place': {
          this.pending.set(e.site, { type: e.fused ? 'fuse' : 'drop', index: e.height - 1 });
          break;
        }
        case 'fuse': {
          const y = floorY(e.height - 1) + 0.25;
          const gold = e.lvl === 3;
          this.flash(e.x, y, e.y, gold ? '#ffe27a' : '#ffffff', 0.5, 1);
          this.spark(e.x, y, e.y, gold ? 40 : 28, gold ? ['#ffd23f', '#fff6c2', '#ffb300', '#ffffff'] : ['#ffffff', '#bfe3ff', '#8fd0ff', '#ffd23f'], { speed: 3.2, up: 2.6, size: 0.06, life: 0.8, g: 5 });
          this.ring(e.x, y - 0.2, e.y, 0.3, 1.25, gold ? '#ffd23f' : '#bfe3ff', 0.55);
          break;
        }
        case 'blocked': {
          if (e.site !== undefined && this.sites[e.site]) this.sites[e.site].flashT = 0.5;
          break;
        }
        case 'zap': {
          const tv = this.towerViews[e.site];
          const i = e.height - 1;
          const top = floorY(i);
          const old = tv && tv.floors[i];
          const mv = this.monViews && this.monViews.get(e.id);
          if (mv) mv.zapFlash = 0.5;
          const from = new THREE.Vector3(e.x, mv ? mv.g.position.y + 0.05 : 0.5, e.y);
          const to = new THREE.Vector3(e.tx, top + 0.25, e.ty);
          this.beam(from, to, ENEMIES[mv ? mv.kind : 'zapper'].boss ? '#d16bff' : '#ff3b3b', 0.07, 0.45);
          this.addDebris(e.kind, e.lvl, e.tx, top, e.ty, e.x, e.y, old && old.pivot ? old.aimY : 0);
          this.spark(e.tx, top + 0.25, e.ty, 22, ['#ff5a4f', '#ffb36b', '#ffffff'], { speed: 3, up: 2.5, size: 0.06, life: 0.6 });
          this.flash(e.tx, top + 0.25, e.ty, '#ff6a5a', 0.35, 1.05);
          this.shake(0.28);
          break;
        }
        case 'shoot': {
          const tv = this.towerViews[e.site];
          const v = tv && tv.floors[e.floor];
          if (v && v.pivot) {
            v.recoil = 1;
            const a = -v.aimY - Math.PI / 2; // back to board angle
            const r = ORBIT + 0.18;
            const px = tv.x + Math.cos(a) * r; const pz = tv.y + Math.sin(a) * r;
            if (e.kind !== 'ballista') this.puff(px, e.h, pz, 0.05 + 0.01 * e.lvl, e.kind === 'cannon' ? '#ffffff' : '#efe3cf', 0.35, 0.35, Math.cos(a) * 0.8, Math.sin(a) * 0.8);
            if (e.kind === 'cannon') this.spark(px, e.h, pz, 3, ['#ffd23f', '#ff8a3d'], { speed: 1.5, up: 0.5, size: 0.04, life: 0.2, g: 0 });
          }
          break;
        }
        case 'hit': {
          this.spark(e.x, 0.45, e.y, 6, ['#ffffff', '#ffe27a', '#ffb347'], { speed: 2.4, up: 1.5, size: 0.04, life: 0.3, g: 6 });
          break;
        }
        case 'armor': {
          this.spark(e.x, 0.5, e.y, 4, ['#cfd8e3', '#9aa9b6'], { speed: 2, up: 1.6, size: 0.05, life: 0.3 });
          break;
        }
        case 'burst': {
          const big = e.kind === 'catapult';
          this.ring(e.x, 0.06, e.y, 0.2, e.r, '#fff1cf', big ? 0.55 : 0.4, 0.9);
          this.spark(e.x, 0.3, e.y, big ? 16 : 10, ['#b98a5a', '#8d7a6a', '#d9c2a0', '#ffcf7a'], { speed: big ? 3.2 : 2.6, up: 2.8, size: big ? 0.08 : 0.06, life: 0.7 });
          for (let i = 0; i < (big ? 6 : 4); i++) { const a = Math.random() * 6.28; this.puff(e.x + Math.cos(a) * 0.2, 0.2, e.y + Math.sin(a) * 0.2, big ? 0.1 : 0.075, '#f6eddc', 0.45, 0.4, Math.cos(a) * 1.6, Math.sin(a) * 1.6); }
          break;
        }
        case 'kill': {
          const conf = ['#ff8a3d', '#2fa6ea', '#ffd23f', '#ff6fae', '#5be06a', '#ffffff', '#b57bff'];
          if (e.boss) {
            for (let k = 0; k < 3; k++) this.ring(e.x, 0.1 + k * 0.3, e.y, 0.3, 2.5 + k, k ? '#ffd23f' : '#ffffff', 0.9 + k * 0.2);
            this.spark(e.x, 1, e.y, 140, conf, { speed: 6, up: 6, size: 0.1, life: 1.6, flat: true, g: 7, drag: 1 });
            for (let i = 0; i < 18; i++) { const a = Math.random() * 6.28; this.puff(e.x + Math.cos(a) * 0.5, 0.8 + Math.random(), e.y + Math.sin(a) * 0.5, 0.35, i % 3 ? '#ffffff' : '#ffd9a0', 1.1, 0.8, Math.cos(a) * 2, Math.sin(a) * 2); }
            this.flash(e.x, 1, e.y, '#fff3b0', 0.7, 3);
            this.shake(0.8);
          } else {
            this.spark(e.x, 0.5, e.y, 26, conf, { speed: 3.2, up: 3.4, size: 0.07, life: 1.0, flat: true, g: 7 });
            for (let i = 0; i < 4; i++) { const a = Math.random() * 6.28; this.puff(e.x + Math.cos(a) * 0.12, 0.45, e.y + Math.sin(a) * 0.12, 0.12, '#ffffff', 0.5, 0.6, Math.cos(a), Math.sin(a)); }
            this.ring(e.x, 0.45, e.y, 0.1, 0.6, '#ffffff', 0.3, 0.8);
          }
          break;
        }
        case 'leak': {
          this.ring(KEEP.x, 0.08, KEEP.y, 0.3, 1.8, '#ff3b3b', 0.6, 0.95);
          this.flash(KEEP.x, 0.6, KEEP.y, '#ff4a4a', 0.5, 1.8);
          this.spark(KEEP.x, 0.8, KEEP.y, 18, ['#ff5a4f', '#ffd0c8', '#ffffff'], { speed: 2.5, up: 3, size: 0.06, life: 0.7 });
          this.keepHit = 0.5;
          this.shake(e.hearts > 1 ? 0.9 : 0.45);
          break;
        }
        case 'spawn': {
          this.portalParts.pulse = e.boss ? 2 : 1;
          this.spark(this.portal.position.x, 0.5, this.portal.position.z, e.boss ? 30 : 8, ['#c9a2ff', '#ffffff', '#8b5cf6'], { speed: 1.6, up: 1.2, size: 0.04, life: 0.5, g: 1 });
          break;
        }
        case 'waveStart': {
          this.portalParts.pulse = 2;
          this.ring(this.portal.position.x, 0.06, this.portal.position.z, 0.2, 1.4, '#c9a2ff', 0.7);
          break;
        }
        case 'win': {
          for (let k = 0; k < 4; k++) this.spark(KEEP.x, 2, KEEP.y, 50, ['#ff8a3d', '#2fa6ea', '#ffd23f', '#ff6fae', '#5be06a', '#ffffff'], { speed: 4, up: 6, size: 0.08, life: 2, flat: true, g: 6, drag: 1 });
          break;
        }
        case 'lose': {
          for (let i = 0; i < 14; i++) { const a = Math.random() * 6.28; this.puff(KEEP.x + Math.cos(a) * 0.4, 0.5 + Math.random(), KEEP.y + Math.sin(a) * 0.4, 0.3, '#8a8f99', 1.4, 0.8, Math.cos(a), Math.sin(a)); }
          this.shake(1);
          break;
        }
        default: break;
      }
    }
  }

  shake(amount = 0.4) { this.trauma = Math.min(1.2, this.trauma + amount); }

  // ---------------------------------------------------------------- per frame
  update(dt, game) {
    if (!this.ready) return;
    dt = Math.min(dt || 0, 0.1);
    this.time += dt;
    if (game) {
      this.syncTowers(game);
      this.syncMonsters(dt, game);
      this.syncShots(dt, game);
    }
    this.animTowers(dt, game);
    this.animFx(dt);
    const T = this.time;
    // Portal, crystals, flags, keep.
    const pp = this.portalParts;
    pp.pulse = Math.max(0, pp.pulse - dt * 2.5);
    pp.torus.rotation.x += dt * 0.8;
    pp.inner.material.opacity = 0.4 + 0.15 * Math.sin(T * 4) + pp.pulse * 0.25;
    pp.glow.scale.setScalar(1.3 + pp.pulse * 0.5);
    pp.ringM.emissiveIntensity = 0.5 + pp.pulse * 0.5;
    for (const m of this.pulseMats) m.emissiveIntensity = 0.45 + 0.3 * Math.sin(T * 3.2);
    const pos = this.flagGeo.attributes.position; const b = this.flagBase;
    for (let i = 0; i < pos.count; i++) { const x = b[i * 3]; pos.array[i * 3 + 2] = Math.sin(T * 7 - x * 16) * 0.05 * (x / 0.34); }
    pos.needsUpdate = true;
    this.keepHit = Math.max(0, (this.keepHit || 0) - dt);
    const kh = this.keepHit;
    this.keep.position.x = KEEP.x + (kh > 0 ? Math.sin(T * 70) * 0.04 * kh * 2 : 0);
    this.keep.scale.set(this.keepScale * (1 + kh * 0.08), this.keepScale * (1 - kh * 0.1), this.keepScale * (1 + kh * 0.08));
    this.trauma = Math.max(0, this.trauma - dt * 1.6);
    for (const s of this.sites) s.flashT = Math.max(0, s.flashT - dt);
  }

  // Plinth highlight, ghost preview and range rings (also while paused).
  syncUi(game) {
    const now = performance.now() / 1000;
    const gh = this.ghost && Number.isInteger(this.ghost.site) && this.sites[this.ghost.site] ? this.ghost : null;
    for (const s of this.sites) {
      const hov = this.hover === s.i; const bad = (gh && gh.site === s.i && (gh.bad || !gh.floors)) || s.flashT > 0;
      const ghostOn = gh && gh.site === s.i && !bad;
      const sel = this.selected === s.i && !!game && game.towers[s.i].floors.length > 0;
      const wantLift = hov || ghostOn ? 0.06 : 0;
      s.lift += (wantLift - s.lift) * 0.3;
      s.plinth.position.y = s.lift;
      const glow = bad ? '#ff2d2d' : hov || ghostOn ? '#ffd23f' : sel ? '#ffe9a0' : null;
      const inten = glow ? (bad ? 0.55 : 0.35) + 0.15 * Math.sin(now * 8) : 0;
      if (s.glowKey !== `${glow}|${inten.toFixed(2)}`) {
        s.glowKey = `${glow}|${inten.toFixed(2)}`;
        for (const m of s.mats) { m.emissive.set(glow || '#000000'); m.emissiveIntensity = inten; }
      }
      const empty = !game || !game.towers[s.i].floors.length;
      s.mark.material.color.set(bad ? '#ff3b3b' : hov || ghostOn || sel ? '#fff3b0' : '#ffffff');
      s.mark.material.opacity = bad ? 0.95 : hov || ghostOn || sel ? 0.9 : empty ? 0.35 + 0.15 * Math.sin(now * 2.5 + s.i) : 0;
    }
    // Ghost preview stack.
    const key = gh && gh.floors ? `${gh.site}|${gh.floors.map((f) => `${f.kind}${f.lvl}`).join(',')}|${game ? game.towers[gh.site].floors.map((f) => f.id + f.kind + f.lvl).join(',') : ''}` : '';
    if (key !== this.ghostKey) { this.ghostKey = key; this.buildGhost(gh, game); }
    if (this.ghostInfo) {
      const tv = this.towerViews[this.ghostInfo.site];
      tv.floors.forEach((v, i) => { v.g.visible = i < this.ghostInfo.k; });
      this.ghostGroup.position.y = 0.06 + 0.04 * Math.sin(now * 5);
      for (const m of this.ghostHot) m.emissiveIntensity = 0.5 + 0.35 * Math.sin(now * 9);
    }
    // Range rings.
    const showRange = (rr, site, floors, t) => {
      let best = 0;
      if (floors) floors.forEach((f, i) => { if (ATTACK(f.kind)) best = Math.max(best, floorRange(floors, i)); });
      if (!best) { rr.g.visible = false; return; }
      const [x, y] = SITES[site];
      rr.g.visible = true; rr.g.position.x = x; rr.g.position.z = y;
      rr.g.scale.setScalar(best * (1 + 0.01 * Math.sin(t * 4)));
    };
    if (gh && gh.floors) showRange(this.rangeGhost, gh.site, gh.floors, now); else this.rangeGhost.g.visible = false;
    if (Number.isInteger(this.selected) && this.sites[this.selected] && game && !(gh && gh.site === this.selected)) showRange(this.rangeSel, this.selected, game.towers[this.selected].floors, now);
    else this.rangeSel.g.visible = false;
  }

  ghostMat(m, hot) {
    return this.mat(`ghost|${m.uuid}|${hot}`, () => {
      const g = new THREE.MeshLambertMaterial({ color: m.color, transparent: true, opacity: hot ? 0.78 : 0.5, depthWrite: false, emissive: hot ? '#ffd23f' : '#bfe8ff', emissiveIntensity: hot ? 0.6 : 0.25 });
      if (hot) this.ghostHot.push(g);
      return g;
    });
  }
  buildGhost(gh, game) {
    if (this.ghostInfo) { const tv = this.towerViews[this.ghostInfo.site]; tv.floors.forEach((v) => { v.g.visible = true; }); }
    this.ghostInfo = null;
    this.ghostGroup.clear();
    if (!gh || !gh.floors || !game) return;
    const cur = game.towers[gh.site].floors; const res = gh.floors;
    let k = 0;
    while (k < res.length && cur[k] && cur[k].kind === res[k].kind && cur[k].lvl === res[k].lvl) k++;
    const [x, y] = SITES[gh.site];
    this.ghostGroup.position.set(0, 0, 0);
    const holder = new THREE.Group(); holder.position.set(x, 0, y); this.ghostGroup.add(holder);
    for (let i = k; i < res.length; i++) {
      const f = res[i];
      const fused = i === res.length - 1 && f.lvl > 1 && res.length <= cur.length;
      const v = this.buildFloor(f.kind, f.lvl, res[i - 1] && res[i - 1].kind, { noGlow: true });
      if (v.pivot) v.pivot.rotation.y = cur[i] && cur[i].aim !== undefined ? yawOf(cur[i].aim) : yawOf(Math.PI * 0.6);
      v.g.position.y = floorY(i);
      v.g.traverse((o) => { if (o.isMesh) { o.material = this.ghostMat(o.material, fused); o.castShadow = false; } });
      holder.add(v.g);
    }
    this.ghostInfo = { site: gh.site, k };
  }

  render(game) {
    if (!this.ready) { this.renderer.render(this.scene, this.camera); return; }
    if (game) this.syncTowers(game);
    this.syncUi(game);
    // HP bars face the camera.
    for (const v of this.monViews.values()) if (v.hp && v.hp.g.visible) v.hp.g.quaternion.copy(this.camera.quaternion);
    // Camera shake.
    const t = this.trauma * this.trauma;
    const cam = this.camera;
    cam.position.copy(this.camBase);
    if (t > 0) {
      const T = performance.now() / 1000;
      cam.position.x += (Math.sin(T * 47) + Math.sin(T * 31)) * 0.09 * t;
      cam.position.y += (Math.sin(T * 53) + Math.sin(T * 23)) * 0.07 * t;
    }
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
    cam.aspect = this.w / this.h; cam.updateProjectionMatrix();
    const el = THREE.MathUtils.degToRad(this.elevation || 48);
    const dir = new THREE.Vector3(0, Math.sin(el), Math.cos(el));
    const pts = [];
    const x0 = -1.05; const x1 = BOARD.cols - 0.3; const z0 = -0.6; const z1 = BOARD.rows - 0.35;
    for (const x of [x0, x1]) for (const z of [z0, z1]) { pts.push(new THREE.Vector3(x, 0, z)); }
    for (const x of [x0, x1]) pts.push(new THREE.Vector3(x, -1.22, z1));
    for (const [sx, sy] of SITES) pts.push(new THREE.Vector3(sx, floorY(6) + 1.35, sy));
    pts.push(new THREE.Vector3(KEEP.x, 2.6, KEEP.y));
    const target = new THREE.Vector3((BOARD.cols - 1) / 2, 0, (BOARD.rows - 1) / 2);
    let D = 22;
    const right = new THREE.Vector3(); const up = new THREE.Vector3();
    for (let it = 0; it < 8; it++) {
      cam.position.copy(target).addScaledVector(dir, D); cam.lookAt(target); cam.updateMatrixWorld();
      let a = Infinity; let b = -Infinity; let c = Infinity; let d = -Infinity;
      for (const p of pts) { const v = p.clone().project(cam); a = Math.min(a, v.x); b = Math.max(b, v.x); c = Math.min(c, v.y); d = Math.max(d, v.y); }
      const halfH = D * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)); const halfW = halfH * cam.aspect;
      right.set(1, 0, 0).applyQuaternion(cam.quaternion); up.set(0, 1, 0).applyQuaternion(cam.quaternion);
      target.addScaledVector(right, ((a + b) / 2) * halfW).addScaledVector(up, ((c + d) / 2) * halfH);
      D *= Math.max((b - a) / 2 / 0.985, (d - c) / 2 / 0.975);
    }
    cam.position.copy(target).addScaledVector(dir, D); cam.lookAt(target); cam.updateMatrixWorld();
    this.camBase.copy(cam.position); this.camTarget.copy(target);
  }

  // ---------------------------------------------------------------- picking and screen positions
  pick(clientX, clientY) {
    if (!this.ready) return -1;
    const r = this.canvas.getBoundingClientRect();
    const nx = ((clientX - r.left) / r.width) * 2 - 1; const ny = -((clientY - r.top) / r.height) * 2 + 1;
    this.camera.position.copy(this.camBase); this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.camera);
    const hits = this.raycaster.intersectObjects(this.sites.map((s) => s.pickBox), false);
    if (hits.length) return this.sites.find((s) => s.pickBox === hits[0].object).i;
    // Fall back to the ground tile under the pointer.
    const ray = this.raycaster.ray; if (Math.abs(ray.direction.y) < 1e-6) return -1;
    const t = -ray.origin.y / ray.direction.y; const gx = ray.origin.x + ray.direction.x * t; const gz = ray.origin.z + ray.direction.z * t;
    const s = this.sites.find((q) => Math.abs(q.x - gx) <= 0.55 && Math.abs(q.y - gz) <= 0.55);
    return s ? s.i : -1;
  }
  worldScreen(x, y, h = 0) {
    const v = new THREE.Vector3(x, h, y);
    const cam = this.camera; const keep = cam.position.clone();
    cam.position.copy(this.camBase); cam.updateMatrixWorld();
    v.project(cam);
    cam.position.copy(keep); cam.updateMatrixWorld();
    return { x: ((v.x + 1) / 2) * this.w, y: ((1 - v.y) / 2) * this.h };
  }
  siteScreen(site) {
    const s = this.sites && this.sites[site];
    if (!s) return { x: 0, y: 0 };
    return this.worldScreen(s.x, s.y, (s.top || 0.45) + 0.15);
  }

  // ---------------------------------------------------------------- belt card thumbnails
  thumbnail(kind, lvl = 1) {
    const key = `${kind}|${lvl}`;
    if (this.thumbs.has(key)) return this.thumbs.get(key);
    if (!this.ready) return '';
    const S = 320; const OUT = 160;
    if (!this.thumbScene) {
      const ts = this.thumbScene = new THREE.Scene();
      ts.add(new THREE.HemisphereLight('#f2f9ff', '#8a9a6a', 1.5));
      const dl = new THREE.DirectionalLight('#fff3dc', 2.2); dl.position.set(-2, 4, 3); ts.add(dl);
      this.thumbCam = new THREE.PerspectiveCamera(26, 1, 0.1, 50);
      this.thumbRT = new THREE.WebGLRenderTarget(S, S);
      this.thumbBuf = new Uint8Array(S * S * 4);
      this.thumbLut = new Uint8Array(256);
      for (let i = 0; i < 256; i++) { const c = i / 255; this.thumbLut[i] = Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)); }
    }
    const ts = this.thumbScene;
    const v = this.buildFloor(kind, lvl, kind === 'roof' ? 'cannon' : null, { noGlow: true });
    if (v.pivot) v.pivot.rotation.y = yawOf(Math.PI * 0.72);
    ts.add(v.g); v.g.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(v.g); const c = box.getCenter(new THREE.Vector3()); const sph = box.getBoundingSphere(new THREE.Sphere());
    const cam = this.thumbCam; const dist = sph.radius / Math.sin(THREE.MathUtils.degToRad(13)) * 0.98;
    const dir = new THREE.Vector3(0.45, 0.62, 1).normalize();
    cam.position.copy(c).addScaledVector(dir, dist); cam.lookAt(c); cam.updateMatrixWorld();
    const r = this.renderer;
    const prevClear = r.getClearColor(new THREE.Color()); const prevAlpha = r.getClearAlpha();
    const prevShadow = r.shadowMap.enabled;
    r.setRenderTarget(this.thumbRT); r.setClearColor(0x000000, 0); r.clear();
    r.render(ts, cam);
    r.readRenderTargetPixels(this.thumbRT, 0, 0, S, S, this.thumbBuf);
    r.setRenderTarget(null); r.setClearColor(prevClear, prevAlpha); r.shadowMap.enabled = prevShadow;
    ts.remove(v.g);
    const big = document.createElement('canvas'); big.width = big.height = S;
    const bx = big.getContext('2d'); const img = bx.createImageData(S, S);
    const B = this.thumbBuf; const L = this.thumbLut;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const si = ((S - 1 - y) * S + x) * 4; const di = (y * S + x) * 4;
        img.data[di] = L[B[si]]; img.data[di + 1] = L[B[si + 1]]; img.data[di + 2] = L[B[si + 2]]; img.data[di + 3] = B[si + 3];
      }
    }
    bx.putImageData(img, 0, 0);
    const out = document.createElement('canvas'); out.width = out.height = OUT;
    const ox = out.getContext('2d'); ox.imageSmoothingQuality = 'high'; ox.drawImage(big, 0, 0, OUT, OUT);
    const url = out.toDataURL('image/png');
    this.thumbs.set(key, url);
    return url;
  }
}
