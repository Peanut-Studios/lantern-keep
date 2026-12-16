// The play area: a hand-painted storybook night, drawn in vector shapes on a full-resolution canvas.
// It only draws. The game hands it its state and events.
// World units are 960x540; the canvas backing store matches the screen (device pixels, this.k per unit).
//
// Speed: the meadow, road, decor and keep are painted once per resize into one cached canvas.
// Monsters are painted once per animation frame into small cached sprites (12 frames, plus a white
// hit-flash copy) and blitted. Every glow is one pre-rendered radial sprite drawn with 'lighter'.
// The night is a low-resolution layer (tint, with holes cut by light sprites) laid over the map.
import { WORLD, THEME, PIECES, MONSTERS, BLOCKED, KEEP, ROAD } from './data.js';
import * as logic from './logic.js';
import { makeRng } from './rng.js';

const { PATH, GATE, tileX, tileY } = logic;
export const W = WORLD.w;
export const H = WORLD.h;
const T = WORLD.tile;
const INK = THEME.ink || '#2a1d1a';
const TAU = Math.PI * 2;
const N = 12; // animation frames per monster cycle
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const tkey = (c, r) => `${c},${r}`;
const BLOCKED_SET = new Set(BLOCKED.map(([c, r]) => tkey(c, r)));
const roadTiles = () => logic.ROAD_TILES || new Set();

// Sprite boxes for monsters: [x0, y0, x1, y1] in world units around the feet, facing right.
const MBOX = {
  goblin: [-24, -46, 24, 4], wolf: [-34, -40, 34, 4], skeleton: [-24, -50, 28, 4], shade: [-30, -48, 26, 2],
  moth: [-28, -66, 30, -10], brute: [-36, -70, 40, 6], queen: [-78, -158, 78, -14], king: [-62, -136, 64, 8],
};
// Animation cycles per second.
const MRATE = { goblin: 2.1, wolf: 2.7, skeleton: 1.5, shade: 1.0, moth: 3.6, brute: 1.0, queen: 1.5, king: 0.9 };
// Glowing eyes for monsters in the dark: points (facing right, before the bob), color, radius.
const EYES = {
  goblin: [[[2.5, -29.5], [7, -29]], '255,190,70', 6],
  wolf: [[[17, -24.5]], '255,210,90', 6.5],
  skeleton: [[[0, -33], [5, -33]], '255,96,60', 6],
  shade: [[[3, -30], [8, -30]], '140,232,255', 7],
  moth: [[[10, -38]], '255,214,140', 6],
  brute: [[[7, -49], [12, -49]], '255,80,50', 6.5],
  queen: [[[27, -103]], '255,150,240', 11],
  king: [[[0, -63], [9.5, -63]], '120,255,170', 10],
};
const DEATH_COL = { goblin: '#8cc152', wolf: '#a3a7b5', skeleton: '#efe6d2', shade: '#9a7be0', moth: '#e6d8f5', brute: '#b9c0cc', queen: '#ff9de8', king: '#9dffc4' };

// ---------------------------------------------------------------- glow sprites (shared)
const GLOWS = new Map();
function glowSprite(rgb, profile = 'soft') {
  const key = `${rgb}|${profile}`;
  let cv = GLOWS.get(key);
  if (cv) return cv;
  const S = profile === 'hole' ? 256 : 128;
  cv = mk(S, S);
  const c = cv.getContext('2d');
  const g = c.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  const stops = {
    soft: [[0, 1], [0.2, 0.62], [0.5, 0.2], [0.78, 0.05], [1, 0]],
    core: [[0, 1], [0.1, 0.9], [0.26, 0.38], [0.55, 0.09], [1, 0]],
    pool: [[0, 0.95], [0.45, 0.62], [0.75, 0.24], [0.9, 0.06], [1, 0]],
    // A light's hole in the night: clear inside, a short soft edge centered on the light radius
    // (the radius sits at 1/1.12 = 0.893 of the sprite), so the line between lit and dark reads.
    hole: [[0, 1], [0.7, 1], [0.8, 0.93], [0.893, 0.5], [0.95, 0.15], [1, 0]],
  }[profile];
  for (const [o, a] of stops) g.addColorStop(o, `rgba(${rgb},${a})`);
  c.fillStyle = g;
  c.fillRect(0, 0, S, S);
  GLOWS.set(key, cv);
  return cv;
}
const HOLE_R = 1.12;
function glowAt(c, rgb, x, y, r, a, profile = 'soft') {
  if (a <= 0.003 || r <= 0) return;
  c.globalAlpha = Math.min(1, a);
  c.drawImage(glowSprite(rgb, profile), x - r, y - r, r * 2, r * 2);
}

// Light colors by source.
const LIGHT_RGB = { lantern: '255,190,100', keep: '255,180,90', brazier: '255,140,60', mage: '200,160,255', bell: '170,215,255', archer: '255,205,140' };

export class Scene {
  constructor(canvas, floatersEl) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.floatersEl = floatersEl;
    this.k = 1; // device pixels per world unit
    this.css = 1; // css pixels per world unit
    this.sk = 1; // sprite pixels per world unit
    this.t = 0;
    this.parts = [];
    this.trauma = 0;
    this.flash = 0;
    this.gateHit = 0;
    this.night = 0; // 0 dusk .. 1 deep night (smoothed)
    this.darkness = THEME.dusk;
    this.pfx = new Map(); // piece id -> effect state
    this.mst = new Map(); // monster id -> {face, ph, age}
    this.trails = new WeakMap(); // shot -> recent points
    this.cache = new Map(); // sprite cache (cleared on resize)
    this.hover = null; // {c, r, kind, ok}
    this.selected = 0;
    this.windows = [];
    this.flags = [];
    this.pond = null;
    this.gateFire = { x: GATE.x + 22, y: GATE.y - 46 };
    this.bless = 0;
    this.offerT = 0;
    this.dawnT = 0;
    this.boss = null; // {kind, t}
    this.frameNo = 0;
    const rng = makeRng(77);
    this.flies = Array.from({ length: 38 }, () => ({ hx: 20 + rng.next() * (W - 40), hy: 20 + rng.next() * (H - 40), p: rng.next() * 50, sp: 0.5 + rng.next() * 0.8, ax: 18 + rng.next() * 40, ay: 10 + rng.next() * 26 }));
    this.dark = mk(W, H);
    this.darkCtx = this.dark.getContext('2d');
    this.mist = paintMist();
    this.resize(W, H);
  }

  resize(cssW, cssH) {
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    const cw = Math.max(1, Math.round(cssW * dpr));
    const ch = Math.max(1, Math.round(cssH * dpr));
    this.css = cssW / W;
    if (this.bg && this.canvas.width === cw && this.canvas.height === ch) return;
    this.canvas.width = cw;
    this.canvas.height = ch;
    this.k = cw / W;
    this.sk = Math.min(this.k, 2.5);
    this.dk = Math.min(1, this.k); // the night layer is soft, so it lives at (at most) one pixel per unit
    this.dark.width = Math.max(1, Math.round(W * this.dk));
    this.dark.height = Math.max(1, Math.round(H * this.dk));
    this.cache = new Map();
    this.windows = [];
    this.flags = [];
    this.bg = this.paintBackdrop();
    this.tints = this.paintTints();
  }

  // ---------------------------------------------------------------- events from the rules
  handle(events) {
    for (const e of events || []) {
      const x = num(e.x); const y = num(e.y);
      switch (e.type) {
        case 'build': case 'upgrade': {
          const f = this.fxOf(e.id); f.pop = 1;
          const up = e.type === 'upgrade';
          for (let i = 0; i < 12; i++) this.add({ type: 'dust', x: x + rnd(-14, 14), y: y + 12, vx: rnd(-70, 70), vy: rnd(-50, -10), g: 120, drag: 3, life: rnd(0.4, 0.7), size: rnd(2.5, 5), color: '#e9d6ae' });
          for (let i = 0; i < (up ? 22 : 10); i++) this.add({ type: 'star', glow: true, x: x + rnd(-16, 16), y: y + rnd(-34, 6), vx: rnd(-20, 20), vy: rnd(-70, -20), drag: 1.5, life: rnd(0.5, 1), size: rnd(2.5, 5), rgb: up ? '255,214,100' : '255,240,190', rot: rnd(0, 3), vr: rnd(-4, 4) });
          this.add({ type: 'ring', glow: true, x, y: y + 13, r0: 6, R: up ? 40 : 30, life: 0.5, max: 0.5, rgb: up ? '255,214,100' : '255,236,190', w: 3, flat: 0.38 });
          break;
        }
        case 'sell':
          this.float(x, y - 30, `+${e.gold}`, 'gold');
          for (let i = 0; i < 6; i++) this.add({ type: 'puff', x: x + rnd(-12, 12), y: y + rnd(-14, 8), vx: rnd(-20, 20), vy: rnd(-30, -5), drag: 2, life: rnd(0.45, 0.7), size: rnd(6, 10), color: '#efe2c8' });
          break;
        case 'shoot': {
          const f = this.fxOf(e.id); f.recoil = 1;
          if (e.kind === 'mage' && f.tip) for (let i = 0; i < 5; i++) this.add({ type: 'spark', glow: true, x: f.tip.x, y: f.tip.y, vx: rnd(-50, 50), vy: rnd(-50, 30), drag: 3, life: rnd(0.2, 0.4), size: rnd(1.5, 2.5), rgb: '220,190,255' });
          break;
        }
        case 'hit':
          for (let i = 0; i < 5; i++) this.add({ type: 'spark', glow: true, x, y: y - 14, vx: rnd(-90, 90), vy: rnd(-110, 20), g: 260, drag: 2, life: rnd(0.15, 0.35), size: rnd(1.2, 2.2), rgb: '255,240,200' });
          break;
        case 'burst': {
          const R = num(e.r) || 40;
          this.add({ type: 'ring', glow: true, x, y: y - 4, r0: 6, R, life: 0.42, max: 0.42, rgb: '200,150,255', w: 5, flat: 0.55 });
          this.add({ type: 'ring', glow: true, x, y: y - 4, r0: 2, R: R * 0.6, life: 0.3, max: 0.3, rgb: '255,255,255', w: 2, flat: 0.55 });
          for (let i = 0; i < 18; i++) { const a = rnd(0, TAU); const sp = rnd(60, 170); this.add({ type: i % 3 ? 'spark' : 'star', glow: true, x, y: y - 10, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp * 0.6 - 30, drag: 3, g: 60, life: rnd(0.3, 0.6), size: rnd(1.6, 3.4), rgb: i % 2 ? '200,150,255' : '255,255,255', rot: rnd(0, 3), vr: rnd(-6, 6) }); }
          break;
        }
        case 'kill': this.death(e.kind, x, y, !!e.boss); this.float(x, y - 34, `+${e.gold}`, e.boss ? 'crit' : 'gold'); break;
        case 'leak':
          this.float(GATE.x - 10, GATE.y - 40, `-${e.hearts} ♥`, 'hurt');
          this.trauma = Math.min(1, this.trauma + (num(e.hearts) > 1 ? 0.85 : 0.45));
          this.gateHit = 1;
          for (let i = 0; i < 10; i++) this.add({ type: 'puff', x: GATE.x + rnd(-6, 14), y: GATE.y + rnd(-14, 10), vx: rnd(-50, 20), vy: rnd(-40, 0), drag: 2.5, life: rnd(0.4, 0.7), size: rnd(5, 9), color: '#d9cfc4' });
          break;
        case 'lose': this.trauma = 1; break;
        case 'win':
          for (let i = 0; i < 70; i++) { const a = rnd(0, TAU); const sp = rnd(40, 200); this.add({ type: 'star', glow: true, x: GATE.x + 50, y: GATE.y - 90, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 40, g: 50, drag: 1.2, life: rnd(1, 2), size: rnd(2.5, 5), rgb: i % 3 ? '255,214,100' : '255,255,230', rot: rnd(0, 3), vr: rnd(-4, 4) }); }
          this.bless = 2.4; this.flash = 0.6;
          break;
        case 'dawn': this.dawnT = 1.6; break;
        case 'nightStart': this.gust = 1; break;
        case 'ring': this.ring(e); break;
        case 'burn':
          for (let i = 0; i < 3; i++) this.add({ type: 'ember', glow: true, x: x + rnd(-8, 8), y: y - rnd(4, 20), vx: rnd(-15, 15), vy: rnd(-60, -25), drag: 1, life: rnd(0.4, 0.8), size: rnd(1.4, 2.6), rgb: '255,160,70', wig: rnd(0, 6) });
          break;
        case 'snuff': {
          const f = this.fxOf(e.id); f.snuff = 1;
          for (let i = 0; i < 4; i++) this.add({ type: 'smoke', x: x + 11 + rnd(-4, 4), y: y - 34 + rnd(-4, 4), vx: rnd(-8, 8), vy: rnd(-30, -14), drag: 0.5, life: rnd(0.9, 1.4), size: rnd(4, 7), color: '#8c8a9c' });
          break;
        }
        case 'summon':
          this.add({ type: 'sigil', glow: true, x, y, R: 34, life: 1.1, max: 1.1, rgb: '255,150,240' });
          for (let i = 0; i < 16; i++) { const a = rnd(0, TAU); this.add({ type: 'star', glow: true, x: x + Math.cos(a) * 20, y: y - 30 + Math.sin(a) * 12, vx: Math.cos(a) * 50, vy: Math.sin(a) * 30 - 20, drag: 2, life: rnd(0.5, 0.9), size: rnd(2, 3.5), rgb: i % 2 ? '255,170,240' : '200,220,255', rot: rnd(0, 3), vr: rnd(-5, 5) }); }
          break;
        case 'armor':
          for (let i = 0; i < 7; i++) { const a = rnd(-2.6, -0.5); const sp = rnd(110, 230); this.add({ type: 'streak', glow: true, x: x + rnd(-4, 4), y: y - 26 + rnd(-6, 6), vx: Math.cos(a) * sp * (Math.random() < 0.5 ? -1 : 1), vy: Math.sin(a) * sp, g: 420, drag: 1.5, life: rnd(0.18, 0.36), size: rnd(1.2, 2), rgb: i % 2 ? '255,236,170' : '255,255,255' }); }
          this.add({ type: 'ring', glow: true, x, y: y - 26, r0: 3, R: 13, life: 0.18, max: 0.18, rgb: '255,250,220', w: 2.5, flat: 1 });
          break;
        case 'offer': this.offerT = 1.4; break;
        case 'bless':
          this.bless = 2.6;
          for (let i = 0; i < 40; i++) this.add({ type: 'star', glow: true, x: GATE.x + rnd(10, 96), y: GATE.y + rnd(-110, 110), vx: rnd(-10, 10), vy: rnd(-80, -30), drag: 0.6, life: rnd(1, 2), size: rnd(2, 4.5), rgb: i % 3 ? '255,214,100' : '255,255,230', rot: rnd(0, 3), vr: rnd(-3, 3), delay: rnd(0, 0.8) });
          break;
        default: break;
      }
    }
  }

  ring(e) {
    const f = this.fxOf(e.id);
    f.ring = 1;
    f.ringDir = Math.cos(num(f.aim)) < 0 ? -1 : 1;
    const R = num(e.r) || 2.4 * T;
    const x = num(e.x); const y = num(e.y);
    for (let i = 0; i < 3; i++) this.add({ type: 'wave', glow: true, x, y: y - 6, R, life: 0.85, max: 0.85, delay: i * 0.14, rgb: i === 1 ? '255,230,160' : '180,225,255' });
    for (let i = 0; i < 6; i++) this.add({ type: 'note', x: x + rnd(-10, 10), y: y - 50, vx: rnd(-26, 26), vy: rnd(-34, -16), drag: 0.6, life: rnd(0.8, 1.2), size: rnd(4, 5.5), color: i % 2 ? '#bfe3ff' : '#ffe7a8', rot: rnd(-0.4, 0.4), delay: rnd(0, 0.2) });
  }

  death(kind, x, y, boss) {
    const col = DEATH_COL[kind] || '#ffffff';
    const big = boss ? 2.2 : kind === 'brute' ? 1.4 : 1;
    // a soft puff of storybook smoke and a ring of sparkles
    for (let i = 0; i < (boss ? 16 : 7); i++) this.add({ type: 'puff', x: x + rnd(-10, 10) * big, y: y - rnd(4, 26) * big, vx: rnd(-40, 40) * big, vy: rnd(-40, 0), drag: 3, life: rnd(0.45, 0.75), size: rnd(6, 10) * big, color: kind === 'shade' ? '#6a58a8' : '#f3ecdf' });
    for (let i = 0; i < (boss ? 50 : 12); i++) { const a = rnd(0, TAU); const sp = rnd(50, 150) * big; this.add({ type: i % 3 ? 'spark' : 'star', glow: true, x, y: y - 16 * big, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 40, g: 120, drag: 2, life: rnd(0.4, 0.9), size: rnd(1.6, 3.2), rgb: i % 2 ? hexRgb(col) : '255,240,190', rot: rnd(0, 3), vr: rnd(-6, 6) }); }
    if (kind === 'skeleton' || kind === 'king') {
      const n = kind === 'king' ? 12 : 6;
      for (let i = 0; i < n; i++) this.add({ type: i === 0 ? 'skull' : 'bone', x: x + rnd(-6, 6), y: y - rnd(10, 30) * big, vx: rnd(-110, 110), vy: rnd(-200, -90), g: 620, life: rnd(1.3, 1.9), rot: rnd(0, 6), vr: rnd(-14, 14), floor: y + rnd(-4, 8), size: big });
      if (kind === 'king') this.add({ type: 'crown', x, y: y - 100, vx: rnd(-40, 40), vy: -260, g: 620, life: 2.6, rot: 0, vr: rnd(-6, 6), floor: y + 4, size: 2 });
    } else if (kind === 'brute') {
      this.add({ type: 'helmet', x, y: y - 50, vx: rnd(-60, 60), vy: -240, g: 620, life: 1.8, rot: 0, vr: rnd(-12, 12), floor: y + 2, size: 1.3 });
      for (let i = 0; i < 4; i++) this.add({ type: 'streak', glow: true, x, y: y - 30, vx: rnd(-160, 160), vy: rnd(-200, -60), g: 500, life: rnd(0.2, 0.4), size: 1.6, rgb: '255,240,200' });
    } else if (kind === 'moth' || kind === 'queen') {
      for (let i = 0; i < (boss ? 40 : 12); i++) this.add({ type: 'ember', glow: true, x: x + rnd(-14, 14) * big, y: y - rnd(24, 44) * big, vx: rnd(-30, 30), vy: rnd(-30, 10), drag: 1, g: -10, life: rnd(0.7, 1.4), size: rnd(1.2, 2.4), rgb: kind === 'queen' ? '255,160,240' : '235,220,255', wig: rnd(0, 6) });
    } else if (kind === 'shade') {
      for (let i = 0; i < 8; i++) this.add({ type: 'smoke', x: x + rnd(-8, 8), y: y - rnd(8, 24), vx: rnd(-20, 20), vy: rnd(-50, -20), drag: 0.8, life: rnd(0.8, 1.2), size: rnd(5, 8), color: '#5b4694' });
    } else if (kind === 'wolf') {
      for (let i = 0; i < 6; i++) this.add({ type: 'dust', x: x + rnd(-10, 10), y: y - rnd(6, 18), vx: rnd(-60, 60), vy: rnd(-80, -20), g: 160, drag: 2, life: rnd(0.5, 0.9), size: rnd(2, 3.5), color: '#9a9eb0' });
    } else {
      for (let i = 0; i < 5; i++) this.add({ type: 'dust', x: x + rnd(-8, 8), y: y - rnd(6, 18), vx: rnd(-60, 60), vy: rnd(-90, -30), g: 240, drag: 2, life: rnd(0.5, 0.8), size: rnd(2, 3.2), color: '#7fb446' });
    }
    if (boss) { this.trauma = Math.min(1, this.trauma + 0.8); this.flash = 0.8; this.add({ type: 'ring', glow: true, x, y: y - 20, r0: 10, R: 170, life: 0.8, max: 0.8, rgb: hexRgb(col), w: 8, flat: 0.6 }); }
  }

  add(p) {
    if (this.parts.length > 900) this.parts.splice(0, 100);
    p.max = p.max || p.life;
    p.rot = p.rot || 0;
    this.parts.push(p);
  }

  fxOf(id) {
    let f = this.pfx.get(id);
    if (!f) { f = { pop: 0, recoil: 0, ring: 0, ringDir: 1, snuff: 0, aim: Math.PI, tip: null }; this.pfx.set(id, f); }
    return f;
  }

  float(x, y, text, kind) {
    if (!this.floatersEl) return;
    const el = document.createElement('div');
    el.className = `floater ${kind}`;
    el.textContent = text;
    el.style.left = `${x * this.css}px`;
    el.style.top = `${y * this.css}px`;
    this.floatersEl.appendChild(el);
    setTimeout(() => el.remove(), 950);
  }

  // ---------------------------------------------------------------- the clock (visual only)
  update(dt, game) {
    dt = Math.min(0.1, Math.max(0, dt || 0));
    this.t += dt;
    this.frameNo++;
    const ph = game.phase;
    const want = ph === 'night' || ph === 'lost' ? 1 : ph === 'won' ? 0.1 : 0;
    this.night += (want - this.night) * Math.min(1, dt * 1.1);
    this.darkness = THEME.dusk + (THEME.dark - THEME.dusk) * this.night;
    this.trauma = Math.max(0, this.trauma - dt * 1.5);
    this.flash = Math.max(0, this.flash - dt * 1.6);
    this.gateHit = Math.max(0, this.gateHit - dt * 2.5);
    this.bless = Math.max(0, this.bless - dt);
    this.offerT = Math.max(0, this.offerT - dt);
    this.dawnT = Math.max(0, this.dawnT - dt);
    this.gust = Math.max(0, (this.gust || 0) - dt * 0.4);
    if (this.boss) { this.boss.t += dt; if (this.boss.t > 4) this.boss = null; }

    for (const p of game.pieces) {
      const f = this.fxOf(p.id);
      f.pop = Math.max(0, f.pop - dt * 2.2);
      f.recoil = Math.max(0, f.recoil - dt * 5);
      f.ring = Math.max(0, f.ring - dt * 0.9);
      f.snuff = Math.max(0, f.snuff - dt * 2);
      if (p.target) f.aim = num(p.aim);
      if (p.kind === 'brazier' && Math.random() < dt * (5 + p.lvl * 2)) {
        this.add({ type: 'ember', glow: true, x: p.x + rnd(-8, 8), y: p.y - 20 - rnd(0, 8), vx: rnd(-12, 12) + Math.cos(f.aim) * (p.target ? 18 : 0), vy: rnd(-55, -30), drag: 0.6, life: rnd(0.6, 1.2), size: rnd(1, 2), rgb: '255,170,80', wig: rnd(0, 6) });
      }
      if (p.kind === 'lantern' && num(p.dimT) > 0 && Math.random() < dt * 1.5) {
        const lp = this.lanternPos(p);
        this.add({ type: 'smoke', x: lp.x, y: lp.y - 8, vx: rnd(-5, 5), vy: rnd(-24, -12), drag: 0.4, life: 1.2, size: rnd(3, 5), color: '#7e7a90' });
      }
    }

    for (const m of game.monsters) {
      const s = this.monOf(m);
      const def = MONSTERS[m.kind] || {};
      if (s.age === 0 && def.boss) this.bossEnter(m);
      s.age += dt;
      const slow = num(m.slowT) > 0 ? 0.5 : 1;
      s.ph = (s.ph + dt * (MRATE[m.kind] || 2) * slow) % 1;
      const cx = Math.cos(num(m.ang));
      if (Math.abs(cx) > 0.3) s.face = cx > 0 ? 1 : -1;
      if (m.hp < s.hp) s.hit = 0.12;
      s.hp = m.hp;
      s.hit = Math.max(0, (s.hit || 0) - dt);
      if (num(m.burnT) > 0 && Math.random() < dt * 8) this.add({ type: 'ember', glow: true, x: m.x + rnd(-7, 7), y: m.y - rnd(10, 26), vx: rnd(-10, 10), vy: rnd(-50, -25), drag: 1, life: rnd(0.4, 0.7), size: rnd(1, 2), rgb: '255,150,60', wig: rnd(0, 6) });
    }

    for (const s of game.shots) {
      let tr = this.trails.get(s);
      if (!tr) { tr = []; this.trails.set(s, tr); }
      tr.push(s.x, s.y);
      if (tr.length > 16) tr.splice(0, 2);
    }

    for (const p of this.parts) {
      if (p.delay > 0) { p.delay -= dt; continue; }
      p.life -= dt;
      if (p.vx !== undefined) {
        const dr = Math.max(0, 1 - num(p.drag) * dt);
        p.vx *= dr;
        p.vy = p.vy * dr + num(p.g) * dt;
        p.x += p.vx * dt; p.y += p.vy * dt;
        if (p.wig !== undefined) p.x += Math.sin(this.t * 7 + p.wig) * 14 * dt;
      }
      if (p.vr) p.rot += p.vr * dt;
      if (p.floor !== undefined && p.y > p.floor && p.vy > 0) {
        p.y = p.floor; p.vy *= -0.38; p.vx *= 0.55; p.vr *= 0.5;
        if (Math.abs(p.vy) < 30) { p.vy = 0; p.g = 0; p.vx *= 0.5; p.vr = 0; }
      }
    }
    this.parts = this.parts.filter((p) => p.life > 0);

    if (this.frameNo % 120 === 0) { // forget monsters and pieces that are gone
      const ids = new Set(game.monsters.map((m) => m.id));
      for (const id of this.mst.keys()) if (!ids.has(id)) this.mst.delete(id);
      const pids = new Set(game.pieces.map((p) => p.id));
      for (const id of this.pfx.keys()) if (!pids.has(id)) this.pfx.delete(id);
    }
  }

  monOf(m) {
    let s = this.mst.get(m.id);
    if (!s) { s = { face: Math.cos(num(m.ang)) < -0.3 ? -1 : 1, ph: (num(m.wob) / TAU) % 1, age: 0, hp: m.hp, hit: 0 }; this.mst.set(m.id, s); }
    return s;
  }

  bossEnter(m) {
    this.boss = { kind: m.kind, t: 0 };
    this.trauma = Math.min(1, this.trauma + 0.6);
    const s = PATH.samples[Math.min(PATH.samples.length - 1, 30)];
    const rgb = m.kind === 'queen' ? '255,140,240' : '120,255,170';
    for (let i = 0; i < 3; i++) this.add({ type: 'ring', glow: true, x: s.x, y: s.y, r0: 10, R: 220, life: 1.2, max: 1.2, delay: i * 0.25, rgb, w: 6, flat: 0.6 });
    for (let i = 0; i < 40; i++) { const a = rnd(0, TAU); const sp = rnd(60, 220); this.add({ type: 'star', glow: true, x: s.x, y: s.y - 20, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp * 0.6, drag: 1.6, life: rnd(0.8, 1.6), size: rnd(2, 4), rgb, rot: rnd(0, 3), vr: rnd(-4, 4) }); }
  }

  // ---------------------------------------------------------------- the frame
  draw(game) {
    const c = this.ctx;
    const k = this.k;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
    c.fillStyle = '#10142a';
    c.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const tr = this.trauma * this.trauma;
    const sx = tr * 13 * Math.sin(this.t * 53.1) + tr * 5 * Math.sin(this.t * 97.3);
    const sy = tr * 10 * Math.sin(this.t * 41.7 + 1.3) + tr * 4 * Math.sin(this.t * 83.9);
    c.setTransform(k, 0, 0, k, sx * k, sy * k);
    c.drawImage(this.bg, 0, 0, W, H);

    this.drawKeepLive(c);
    if (this.hover && this.hover.c >= 0 && this.hover.kind) this.drawHoverTile(c);
    if (this.selected) { const p = game.piece ? game.piece(this.selected) : null; if (p) this.drawSelectBase(c, p); }

    // Everything that stands on the map, back to front.
    const things = [];
    for (const p of game.pieces) things.push(p);
    for (const m of game.monsters) things.push(m);
    things.sort((a, b) => a.y - b.y);
    for (const th of things) {
      if (th.maxHp !== undefined) this.drawMonster(c, th);
      else this.drawPiece(c, th);
    }

    for (const s of game.shots) this.drawShot(c, s);
    this.drawParts(c, false);

    // The night: a tint with holes cut by every light.
    this.drawDarkness(c, game);

    // Above the night: light pools, flames, eyes in the dark, magic, fireflies, mist.
    c.globalCompositeOperation = 'lighter';
    this.drawGlows(c, game);
    this.drawParts(c, true);
    c.globalCompositeOperation = 'source-over';
    c.globalAlpha = 1;
    this.drawMist(c);
    this.drawOverlays(c);

    for (const m of game.monsters) this.drawHp(c, m);
    if (this.selected) { const p = game.piece ? game.piece(this.selected) : null; if (p) this.drawRange(c, p, p.lvl, true); }
    if (this.hover && this.hover.c >= 0 && this.hover.kind) this.drawGhost(c);
  }

  // ---------------------------------------------------------------- night and light
  lights(game) {
    const out = [];
    const byId = new Map();
    for (const p of game.pieces) byId.set(p.id, p);
    const bossFl = this.boss && this.boss.t < 1.6 ? 1 - Math.sin(this.boss.t * 20) * 0.04 * (1.6 - this.boss.t) : 1;
    for (const l of game.lightList || []) {
      const p = l.id ? byId.get(l.id) : null;
      const dim = p && num(p.dimT) > 0;
      let fl = 1 + Math.sin(this.t * 6.3 + l.x * 0.7) * 0.008 + Math.sin(this.t * 11.7 + l.y) * 0.006;
      let a = 1;
      if (dim) { fl += Math.sin(this.t * 31 + l.x) * 0.02; a = 0.8 + Math.sin(this.t * 17 + l.x) * 0.08 + Math.sin(this.t * 43) * 0.06; }
      if (p && this.fxOf(p.id).snuff) a *= 1 - this.fxOf(p.id).snuff * 0.3;
      out.push({ x: l.x, y: l.y, r: num(l.r), src: l.src || (p && p.kind) || 'keep', fl: fl * bossFl, a, dim, p });
    }
    const hv = this.hover;
    if (hv && hv.ok && hv.kind && PIECES[hv.kind] && PIECES[hv.kind].light && hv.c >= 0) {
      out.push({ x: tileX(hv.c), y: tileY(hv.r), r: PIECES[hv.kind].light[0] * T, src: hv.kind, fl: 1, a: 0.7, preview: true });
    }
    return out;
  }

  drawDarkness(c, game) {
    const d = this.darkCtx;
    const n = this.night;
    d.setTransform(1, 0, 0, 1, 0, 0);
    d.globalCompositeOperation = 'copy';
    d.globalAlpha = 1 - n;
    d.drawImage(this.tints.dusk, 0, 0);
    d.globalCompositeOperation = 'source-over';
    if (n > 0.005) { d.globalAlpha = n; d.drawImage(this.tints.night, 0, 0); }
    d.globalCompositeOperation = 'destination-out';
    d.setTransform(this.dk, 0, 0, this.dk, 0, 0);
    const hole = glowSprite('255,255,255', 'hole');
    this.lightCache = this.lights(game);
    for (const l of this.lightCache) {
      const R = l.r * HOLE_R * l.fl;
      d.globalAlpha = l.a;
      d.drawImage(hole, l.x - R, l.y - R, R * 2, R * 2);
    }
    d.globalAlpha = 1;
    d.globalCompositeOperation = 'source-over';
    c.drawImage(this.dark, 0, 0, W, H);
  }

  drawGlows(c, game) {
    const n = this.night;
    const t = this.t;
    // moonbeams and the moon in the pond
    if (n > 0.02) {
      c.globalAlpha = n * 0.55;
      c.drawImage(this.tints.beams, 0, 0, W, H);
      if (this.pond) {
        const { x, y, rx } = this.pond;
        glowAt(c, '190,215,255', x - 4, y - 1, rx * 1.3, n * 0.35);
        c.globalAlpha = n * 0.8;
        c.fillStyle = '#dfe9ff';
        ell(c, x - 4, y - 1, 6.5, 3.2); c.fill();
        c.strokeStyle = '#cfe0ff'; c.lineWidth = 1;
        for (let i = 0; i < 3; i++) {
          const yy = y + 4 + i * 3; const w = 8 - i * 2 + Math.sin(t * 2 + i) * 2;
          c.globalAlpha = n * (0.5 - i * 0.12);
          c.beginPath(); c.moveTo(x - 4 - w, yy); c.lineTo(x - 4 + w, yy); c.stroke();
        }
      }
    }
    // light pools: warm color bleeding into the night
    for (const l of this.lightCache || []) {
      const rgb = LIGHT_RGB[l.src] || LIGHT_RGB.lantern;
      const lamp = l.src === 'lantern' || l.src === 'keep' || l.src === 'brazier';
      const a = (lamp ? 0.13 + 0.2 * n : 0.06 + 0.1 * n) * l.a * (l.preview ? 0.6 : 1);
      glowAt(c, rgb, l.x, l.y - 4, l.r * 1.05 * l.fl, a, 'pool');
    }
    // the keep: windows and the gate fire
    const win = 0.25 + 0.6 * n;
    for (const [wx, wy] of this.windows) glowAt(c, '255,200,110', wx, wy, 16, win * (0.85 + Math.sin(t * 3 + wx) * 0.08));
    const gf = this.gateFire;
    glowAt(c, '255,160,70', gf.x, gf.y - 8, 46, 0.5 + 0.35 * n + Math.sin(t * 9) * 0.05, 'core');
    // arch interior
    glowAt(c, '255,190,100', GATE.x + 22, GATE.y + 2, 30, 0.25 + 0.3 * n);
    // pieces' own lights
    for (const p of game.pieces) {
      const f = this.fxOf(p.id);
      if (p.kind === 'lantern') {
        const lp = this.lanternPos(p);
        const dim = num(p.dimT) > 0;
        const fl = dim ? 0.45 + Math.abs(Math.sin(t * 13 + p.id)) * 0.35 + Math.sin(t * 37) * 0.1 : 0.92 + Math.sin(t * 9 + p.id) * 0.06;
        glowAt(c, '255,214,140', lp.x, lp.y + 1, (20 + p.lvl * 4) * (dim ? 0.8 : 1), fl * (0.7 + 0.3 * n), 'core');
      } else if (p.kind === 'brazier') {
        glowAt(c, '255,150,60', p.x, p.y - 22, 34 + p.lvl * 5, 0.7 + Math.sin(t * 11 + p.id) * 0.08, 'core');
      } else if (p.kind === 'mage') {
        if (f.tip) glowAt(c, '210,170,255', f.tip.x, f.tip.y, 12 + f.recoil * 12, 0.7 + f.recoil * 0.3, 'core');
        glowAt(c, '200,150,255', p.x, p.y - 2, 10, 0.4 + 0.3 * n);
        if (p.lvl >= 3) this.drawRunes(c, p);
      } else if (p.kind === 'bell') {
        if (f.ring > 0) glowAt(c, '190,225,255', p.x, p.y - 34, 30, f.ring * 0.6);
      } else if (p.kind === 'archer') {
        glowAt(c, '255,200,130', p.x, p.y - 4, 8, 0.25 + 0.3 * n);
      }
    }
    // monsters: eyes in the dark, statuses, boss auras
    for (const m of game.monsters) this.drawMonsterGlow(c, m, n);
    // magic orbs
    for (const s of game.shots) {
      if (s.kind === 'archer') continue;
      glowAt(c, '200,160,255', s.x, s.y, 26, 0.75, 'core');
    }
    // fireflies
    const vis = 0.3 + 0.7 * n;
    for (const f of this.flies) {
      const tt = t * f.sp + f.p;
      const x = f.hx + Math.sin(tt * 0.5) * f.ax + Math.sin(tt * 1.3) * 8;
      const y = f.hy + Math.cos(tt * 0.37) * f.ay + Math.sin(tt * 2.1) * 4;
      const a = Math.max(0, Math.sin(tt * 1.7)) ** 2 * vis;
      if (a < 0.02) continue;
      glowAt(c, '210,255,140', x, y, 10, a * 0.55);
      glowAt(c, '250,255,210', x, y, 2.6, a, 'core');
    }
    c.globalAlpha = 1;
  }

  drawRunes(c, p) {
    const t = this.t;
    c.globalAlpha = 0.7;
    c.strokeStyle = '#d6b8ff';
    c.lineWidth = 1.3;
    const cy = p.y - 12;
    ell(c, p.x, cy, 22, 7.5); c.stroke();
    for (let i = 0; i < 6; i++) {
      const a = t * 0.9 + (i * TAU) / 6;
      const x = p.x + Math.cos(a) * 22; const y = cy + Math.sin(a) * 7.5;
      glowAt(c, '210,170,255', x, y, 6, 0.8, 'core');
    }
    c.globalAlpha = 1;
  }

  drawMonsterGlow(c, m, n) {
    const def = MONSTERS[m.kind] || {};
    const s = this.monOf(m);
    const t = this.t;
    const kind = MBOX[m.kind] ? m.kind : 'goblin';
    const b = bobOf(kind, s.ph);
    const scale = this.monScale(m, s);
    if (!m.lit && n > 0.25) {
      const [pts, rgb, r] = EYES[kind];
      const blink = Math.sin(t * 0.9 + m.id * 1.7) > 0.97 ? 0.1 : 1;
      for (const [ex, ey] of pts) {
        const x = m.x + ex * s.face * scale; const y = m.y + (ey + b) * scale;
        glowAt(c, rgb, x, y, r * 1.2, (n - 0.2) * 0.9 * blink, 'core');
      }
    }
    if (num(m.burnT) > 0) glowAt(c, '255,140,50', m.x, m.y - 14 * scale, 22 * scale, 0.55 + Math.sin(t * 17 + m.id) * 0.1);
    if (num(m.slowT) > 0) {
      for (let i = 0; i < 2; i++) {
        const k = (t * 1.4 + i * 0.5 + m.id * 0.13) % 1;
        c.globalAlpha = (1 - k) * 0.85;
        c.strokeStyle = 'rgb(150,215,255)';
        c.lineWidth = 2 * (1 - k) + 0.6;
        ell(c, m.x, m.y + (def.flying ? 0 : -1), (7 + k * 16) * scale, (3 + k * 6) * scale); c.stroke();
      }
      for (let i = 0; i < 3; i++) {
        const a = t * 3 + i * 2.1 + m.id;
        glowAt(c, '170,225,255', m.x + Math.cos(a) * 12 * scale, m.y - (16 + Math.sin(a) * 5) * scale, 5, 0.75, 'core');
      }
    }
    if (kind === 'queen') {
      const pulse = 0.5 + Math.sin(t * 3) * 0.15;
      glowAt(c, '255,130,230', m.x, m.y - 96, 90, 0.28 + 0.2 * n);
      const flap = Math.sin(s.ph * TAU);
      for (const [wx, wy] of [[-34, -128], [-22, -104], [-42, -90]]) {
        const x = m.x + wx * s.face; const y = m.y - 90 + (wy + 90) * (0.4 + 0.6 * Math.max(0.2, flap));
        glowAt(c, '140,240,255', x, y, 14, pulse, 'core');
      }
    } else if (kind === 'king') {
      glowAt(c, '110,255,170', m.x, m.y - 56, 80, 0.22 + 0.18 * n + Math.sin(t * 2.3) * 0.05);
      glowAt(c, '140,255,190', m.x + 30 * s.face, m.y - 100 + bobOf('king', s.ph) * 1.9, 16, 0.85, 'core');
      if (m.lit || n <= 0.25) for (const [ex, ey] of EYES.king[0]) glowAt(c, '120,255,170', m.x + ex * s.face, m.y + ey + b * 1.9, 8, 0.8, 'core');
    }
  }

  drawMist(c) {
    const n = this.night;
    const a = 0.05 + 0.12 * n + num(this.gust) * 0.08;
    const ox = (this.t * 7) % W;
    const ox2 = (this.t * 4 + W * 0.37) % W;
    c.globalAlpha = a;
    c.drawImage(this.mist, ox, 0, W, H);
    c.drawImage(this.mist, ox - W, 0, W, H);
    c.globalAlpha = a * 0.7;
    c.save();
    c.scale(-1, 1);
    c.drawImage(this.mist, -W + ox2 - W, 30, W, H);
    c.drawImage(this.mist, -W + ox2, 30, W, H);
    c.restore();
    c.globalAlpha = 1;
  }

  drawOverlays(c) {
    if (this.boss && this.boss.t < 4) {
      const bt = this.boss.t;
      const a = Math.min(1, bt * 3) * Math.max(0, 1 - Math.max(0, bt - 2.2) / 1.8);
      const rgb = this.boss.kind === 'queen' ? '120,30,120' : '20,80,60';
      const g = c.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, W * 0.65);
      g.addColorStop(0, `rgba(${rgb},0)`);
      g.addColorStop(1, `rgba(${rgb},${0.65 * a})`);
      c.fillStyle = g;
      c.fillRect(-20, -20, W + 40, H + 40);
    }
    if (this.bless > 0) {
      const a = Math.min(1, this.bless) * (0.7 + Math.sin(this.t * 6) * 0.15);
      c.globalCompositeOperation = 'lighter';
      const x = GATE.x + 48;
      const g = c.createLinearGradient(x - 60, 0, x + 60, 0);
      g.addColorStop(0, 'rgba(255,210,110,0)'); g.addColorStop(0.5, `rgba(255,220,130,${0.35 * a})`); g.addColorStop(1, 'rgba(255,210,110,0)');
      c.fillStyle = g;
      c.fillRect(x - 60, 0, 120, H);
      glowAt(c, '255,214,120', x, GATE.y - 20, 150, 0.45 * a);
      c.globalCompositeOperation = 'source-over';
    }
    if (this.offerT > 0) {
      c.globalCompositeOperation = 'lighter';
      glowAt(c, '255,230,150', GATE.x + 48, GATE.y - 30, 120, this.offerT * 0.25);
      c.globalCompositeOperation = 'source-over';
    }
    if (this.dawnT > 0) {
      c.globalAlpha = Math.min(1, this.dawnT) * 0.22;
      c.fillStyle = '#ffd890';
      c.fillRect(-20, -20, W + 40, H + 40);
    }
    if (this.flash > 0) {
      c.globalAlpha = this.flash * 0.4;
      c.fillStyle = '#fff6dc';
      c.fillRect(-20, -20, W + 40, H + 40);
    }
    if (this.gateHit > 0) {
      c.globalCompositeOperation = 'lighter';
      glowAt(c, '255,80,60', GATE.x + 20, GATE.y, 70, this.gateHit * 0.6);
      c.globalCompositeOperation = 'source-over';
    }
    c.globalAlpha = 1;
  }

  // ---------------------------------------------------------------- the keep (moving parts)
  drawKeepLive(c) {
    const t = this.t;
    for (const [fx, fy, sz] of this.flags) {
      const L = 22 * sz;
      c.beginPath(); c.moveTo(fx, fy); c.lineTo(fx, fy - 22 * sz); inked(c, 2.2);
      c.beginPath(); c.moveTo(fx, fy - 21 * sz);
      for (let i = 0; i <= 6; i++) c.lineTo(fx + (i * L) / 6, fy - 21 * sz + Math.sin(t * 5 - i * 0.8) * 2 * (i / 6) + i * 0.4);
      for (let i = 6; i >= 0; i--) c.lineTo(fx + (i * L) / 6 - (i === 6 ? 4 : 0), fy - 12 * sz + Math.sin(t * 5 - i * 0.8) * 2 * (i / 6) - i * 0.4);
      c.closePath();
      fillInk(c, '#ffcf5a', 1.5);
    }
    const gf = this.gateFire;
    flame(c, gf.x, gf.y, 6.5, 19, Math.sin(t * 1.3) * 0.2, t, 1.3);
  }

  // ---------------------------------------------------------------- pieces
  lanternPos(p) {
    const lvl = clamp(p.lvl || 1, 1, 3);
    const top = -34 - (lvl - 1) * 5;
    const dim = num(p.dimT) > 0;
    const sway = Math.sin(this.t * 1.8 + p.id) * 0.12 + (dim ? Math.sin(this.t * 7 + p.id) * 0.1 : 0);
    const L = 8 + lvl;
    return { x: p.x + 13 + Math.sin(sway) * L, y: p.y + top + 2 + Math.cos(sway) * L, sway, lvl, top };
  }

  drawPiece(c, p) {
    const f = this.fxOf(p.id);
    const lvl = clamp(p.lvl || 1, 1, 3);
    const pop = f.pop;
    const sy = 1 + pop * 0.28 * Math.cos((1 - pop) * 13);
    const sx = 1 / Math.sqrt(sy);
    c.save();
    c.translate(p.x, p.y);
    shadow(c, 3, 14, p.kind === 'lantern' ? 13 : 22, p.kind === 'lantern' ? 4.5 : 7.5);
    c.translate(0, 14);
    c.scale(sx, sy);
    c.translate(0, -14);
    const kind = p.kind;
    if (kind === 'lantern') this.drawLantern(c, p, lvl, f);
    else if (kind === 'archer') this.drawArcher(c, p, lvl, f);
    else if (kind === 'mage') this.drawMage(c, p, lvl, f);
    else if (kind === 'bell') this.drawBell(c, p, lvl, f);
    else if (kind === 'brazier') this.drawBrazier(c, p, lvl, f);
    else this.blit(c, `pb:archer:${lvl}`, [-26, -50, 26, 18], (cc) => paintTowerBack(cc, lvl, 'archer'));
    c.restore();
    this.drawLevel(c, p, lvl);
  }

  drawLevel(c, p, lvl) {
    for (let i = 0; i < lvl; i++) {
      const x = p.x - (lvl - 1) * 5 + i * 10; const y = p.y + 20;
      star(c, x, y, 4.4, 2);
      c.fillStyle = '#ffd45e'; c.fill();
      inked(c, 1.4);
    }
  }

  drawLantern(c, p, lvl, f) {
    this.blit(c, `pl:${lvl}`, [-14, -58, 22, 20], (cc) => paintLanternPost(cc, lvl));
    const lp = this.lanternPos(p);
    const hx = 13; const hy = lp.top + 2;
    const lx = lp.x - p.x; const ly = lp.y - p.y;
    c.beginPath(); c.moveTo(hx, hy); c.lineTo(lx, ly - 7); inked(c, 1.3);
    c.save();
    c.translate(lx, ly);
    c.rotate(-lp.sway);
    const s = 0.9 + lvl * 0.1;
    c.scale(s, s);
    this.blit(c, `lb:${lvl}`, [-10, -12, 10, 13], (cc) => paintLanternBody(cc, lvl));
    const dim = num(p.dimT) > 0;
    if (dim || f.snuff) {
      const a = dim ? 0.45 + Math.sin(this.t * 23 + p.id) * 0.15 : f.snuff * 0.5;
      c.globalAlpha *= clamp(a, 0, 1);
      rr(c, -5.5, -4, 11, 12, 3.5); c.fillStyle = '#2a2140'; c.fill();
      c.globalAlpha = 1;
    } else {
      // the flame inside
      const fh = 6 + Math.sin(this.t * 14 + p.id) * 0.8;
      c.beginPath(); c.moveTo(-2, 5); c.quadraticCurveTo(-2.2, 1, 0 + Math.sin(this.t * 9 + p.id) * 0.6, 5 - fh); c.quadraticCurveTo(2.2, 1, 2, 5); c.closePath();
      c.fillStyle = '#fffbe0'; c.fill();
    }
    c.restore();
    if (dim) this.drawDimMoths(c, p, lp);
  }

  drawDimMoths(c, p, lp) {
    const t = this.t;
    for (let i = 0; i < 3; i++) {
      const a = t * (2.4 + i * 0.4) + i * 2.1 + p.id;
      const x = lp.x - p.x + Math.cos(a) * (13 + i * 2); const y = lp.y - p.y + Math.sin(a) * 7 - 2 + Math.sin(t * 5 + i) * 2;
      const fl = Math.abs(Math.sin(t * 34 + i * 1.3));
      c.save();
      c.translate(x, y);
      c.scale(Math.cos(a) > 0 ? -1 : 1, 1);
      for (const side of [-1, 1]) {
        c.beginPath(); c.ellipse(-1, -1, 3.6, 2.6 * (0.3 + fl * 0.7), side * 0.5 - 0.6, 0, TAU);
        c.fillStyle = side > 0 ? '#efe4fb' : '#cbbbe6'; c.fill(); inked(c, 0.8);
      }
      ell(c, 0.5, 0, 2.2, 1.3); fillInk(c, '#b39a78', 0.8);
      c.restore();
    }
  }

  drawArcher(c, p, lvl, f) {
    const ty = towerTop(lvl);
    this.blit(c, `pb:archer:${lvl}`, [-26, -50, 26, 18], (cc) => paintTowerBack(cc, lvl, 'archer'));
    const aim = num(f.aim);
    const face = Math.cos(aim) >= 0 ? 1 : -1;
    let a = face > 0 ? aim : Math.PI - aim;
    a = Math.atan2(Math.sin(a), Math.cos(a));
    a = clamp(a, -1.25, 1.25);
    c.save();
    c.translate(0, ty + 3);
    c.scale(face, 1);
    // quiver
    c.save(); c.translate(-6, -12); c.rotate(-0.35);
    rr(c, -2.5, -7, 5, 13, 2); fillInk(c, '#7a4a2a', 1.3);
    for (const [ax, col] of [[-1.2, '#ff8a5a'], [1.2, '#f4f1ea']]) { c.beginPath(); c.moveTo(ax, -7); c.lineTo(ax - 1, -11); c.lineTo(ax + 1, -11); c.closePath(); c.fillStyle = col; c.fill(); }
    c.restore();
    // cloak
    c.beginPath(); c.moveTo(-8, 1); c.quadraticCurveTo(-9.5, -12, -1, -15.5); c.quadraticCurveTo(8, -13, 8, 1); c.closePath();
    fillInk(c, '#4f8a3c', 1.8);
    c.beginPath(); c.moveTo(-1, -15); c.quadraticCurveTo(2, -7, 1, 1); inked(c, 1, 'rgba(42,29,26,.45)');
    // hood and face
    c.beginPath(); c.moveTo(-7.5, -18); c.quadraticCurveTo(-8, -27, 0, -27.5); c.quadraticCurveTo(7, -27, 7, -20); c.quadraticCurveTo(6, -14, -1, -14); c.quadraticCurveTo(-6, -14, -7.5, -18); c.closePath();
    fillInk(c, '#3d6b2c', 1.8);
    c.beginPath(); c.moveTo(-6, -24); c.quadraticCurveTo(-12, -24, -13, -18); inked(c, 2.8); c.beginPath(); c.moveTo(-6, -24); c.quadraticCurveTo(-12, -24, -13, -18); inked(c, 1.4, '#3d6b2c');
    ell(c, 2.6, -20, 4, 4.4); c.fillStyle = '#f5cfa4'; c.fill();
    circ(c, 4.4, -20.6, 0.95); c.fillStyle = INK; c.fill();
    circ(c, 3.4, -18, 1.1); c.fillStyle = 'rgba(240,120,100,.45)'; c.fill();
    // bow arm
    c.save();
    c.translate(3, -10);
    c.rotate(a);
    const draw = f.recoil > 0.55 ? 0 : (1 - f.recoil) * 4;
    c.beginPath(); c.moveTo(0, 0); c.lineTo(8, 0); inked(c, 4); c.beginPath(); c.moveTo(0, 0); c.lineTo(8, 0); inked(c, 2.2, '#f5cfa4');
    c.beginPath(); c.arc(4, 0, 11, -1.2, 1.2); inked(c, 4.2); c.beginPath(); c.arc(4, 0, 11, -1.2, 1.2); inked(c, 2.2, '#a8683a');
    const ex = 4 + Math.cos(1.2) * 11; const ey = Math.sin(1.2) * 11;
    c.beginPath(); c.moveTo(ex, -ey); c.lineTo(ex - draw, 0); c.lineTo(ex, ey); c.lineWidth = 0.9; c.strokeStyle = '#f3ead8'; c.stroke();
    if (f.recoil < 0.35) {
      c.beginPath(); c.moveTo(ex - draw, 0); c.lineTo(17, 0); inked(c, 2.6); c.beginPath(); c.moveTo(ex - draw, 0); c.lineTo(17, 0); inked(c, 1.2, '#c99a62');
      c.beginPath(); c.moveTo(19, 0); c.lineTo(15.5, -2.2); c.lineTo(15.5, 2.2); c.closePath(); fillInk(c, '#e8ecf4', 0.9);
    }
    c.restore();
    c.restore();
    this.blit(c, `pf:archer:${lvl}`, [-26, -50, 26, 18], (cc) => paintTowerFront(cc, lvl, 'archer'));
  }

  drawMage(c, p, lvl, f) {
    const ty = towerTop(lvl);
    this.blit(c, `pb:mage:${lvl}`, [-26, -50, 26, 18], (cc) => paintTowerBack(cc, lvl, 'mage'));
    const aim = num(f.aim);
    const face = Math.cos(aim) >= 0 ? 1 : -1;
    let a = face > 0 ? aim : Math.PI - aim;
    a = Math.atan2(Math.sin(a), Math.cos(a));
    a = clamp(a, -1.3, 1.3);
    const t = this.t;
    c.save();
    c.translate(0, ty + 3);
    c.scale(face, 1);
    // robe
    c.beginPath(); c.moveTo(-9, 1); c.quadraticCurveTo(-6, -13, 0, -16); c.quadraticCurveTo(6, -13, 9, 1); c.closePath();
    fillInk(c, '#7a4fc6', 1.8);
    c.beginPath(); c.moveTo(-9, 1); c.quadraticCurveTo(0, 4, 9, 1); inked(c, 2, '#ffd45e');
    star(c, -3, -5, 2, 0.9); c.fillStyle = '#ffe9a0'; c.fill();
    star(c, 3, -9, 1.6, 0.7); c.fillStyle = '#ffe9a0'; c.fill();
    // face, beard, hat
    circ(c, 1.5, -19, 4.6); fillInk(c, '#f5cfa4', 1.4);
    c.beginPath(); c.moveTo(-2.5, -17.5); c.quadraticCurveTo(1, -6, 6.5, -17.5); c.quadraticCurveTo(2, -15.5, -2.5, -17.5); c.closePath(); fillInk(c, '#f6f2ea', 1.2);
    circ(c, 3.6, -20.2, 0.95); c.fillStyle = INK; c.fill();
    const tip = Math.sin(t * 2 + p.id) * 1.5;
    c.beginPath(); c.moveTo(-9, -21); c.quadraticCurveTo(0, -25, 10, -21); c.quadraticCurveTo(3, -27, 1 + tip, -32); c.quadraticCurveTo(-4 + tip, -40, -9 + tip * 1.5, -38); c.quadraticCurveTo(-3, -32, -9, -21); c.closePath();
    fillInk(c, '#5a3796', 1.6);
    c.beginPath(); c.moveTo(-9, -21); c.quadraticCurveTo(0, -25, 10, -21); inked(c, 2.2, '#ffd45e');
    star(c, 0, -27, 2.2, 1); c.fillStyle = '#ffd45e'; c.fill();
    // staff toward the target
    c.save();
    c.translate(5, -9);
    c.rotate(a - 0.25 - f.recoil * 0.25);
    c.beginPath(); c.moveTo(-8, 0); c.lineTo(15, 0); inked(c, 3.8); c.beginPath(); c.moveTo(-8, 0); c.lineTo(15, 0); inked(c, 2, '#8a5a34');
    c.beginPath(); c.moveTo(15, 0); c.lineTo(18.5, -3.2); c.lineTo(22, 0); c.lineTo(18.5, 3.2); c.closePath(); fillInk(c, '#e6d2ff', 1.2);
    c.restore();
    c.restore();
    // where the crystal is, for the glow and the shot sparkle
    const ca = a - 0.25 - f.recoil * 0.25;
    const lx = 5 + Math.cos(ca) * 18.5; const ly = -9 + Math.sin(ca) * 18.5;
    f.tip = { x: p.x + face * lx, y: p.y + ty + 3 + ly };
    this.blit(c, `pf:mage:${lvl}`, [-26, -50, 26, 18], (cc) => paintTowerFront(cc, lvl, 'mage'));
  }

  drawBell(c, p, lvl, f) {
    this.blit(c, `pb:bell:${lvl}`, [-26, -72, 26, 18], (cc) => paintBellFrame(cc, lvl));
    const t = this.t;
    const swing = f.ring > 0 ? f.ringDir * 0.6 * f.ring * Math.sin((1 - f.ring) * 16) : Math.sin(t * 1.3 + p.id) * 0.03;
    const top = -44 - (lvl - 1) * 2;
    c.save();
    c.translate(0, top + 3);
    c.rotate(swing);
    const s = 0.9 + lvl * 0.1;
    c.scale(s, s);
    // clapper lags behind the bell
    c.save(); c.rotate(-swing * 0.8);
    c.beginPath(); c.moveTo(0, 4); c.lineTo(0, 18); inked(c, 1.6);
    circ(c, 0, 19, 2.4); fillInk(c, '#6e5a3a', 1.2);
    c.restore();
    this.blit(c, `bb:${lvl}`, [-13, -2, 13, 22], (cc) => paintBell(cc, lvl));
    c.restore();
  }

  drawBrazier(c, p, lvl, f) {
    this.blit(c, `pb:brazier:${lvl}`, [-26, -24, 26, 18], (cc) => paintBrazier(cc, lvl));
    const t = this.t;
    const lean = p.target ? Math.cos(num(f.aim)) * 0.55 : Math.sin(t * 1.1 + p.id) * 0.15;
    const w = 7 + lvl; const h = 20 + lvl * 4;
    const by = -11 - (lvl - 1);
    flame(c, -w * 0.7, by, w * 0.7, h * 0.65, lean, t, p.id + 2);
    flame(c, w * 0.7, by, w * 0.7, h * 0.7, lean, t, p.id + 5);
    flame(c, 0, by, w, h, lean, t, p.id);
  }

  // ---------------------------------------------------------------- monsters
  monScale(m, s) {
    const def = MONSTERS[m.kind] || {};
    if (def.boss && s.age < 0.6) return 1 + (0.6 - s.age) * 0.6;
    return 1;
  }

  drawMonster(c, m) {
    const s = this.monOf(m);
    const kind = MBOX[m.kind] ? m.kind : 'goblin';
    const def = MONSTERS[m.kind] || {};
    const fly = kind === 'moth' || kind === 'queen' || !!def.flying;
    const scale = this.monScale(m, s);
    const big = kind === 'queen' ? 2.2 : kind === 'king' ? 2.1 : kind === 'brute' ? 1.45 : 1;
    // shadow (a flyer's shadow is small and soft)
    if (fly) shadow(c, m.x, m.y + 2, 9 * big, 3 * big, 0.2);
    else shadow(c, m.x, m.y + 1, (kind === 'wolf' ? 16 : 11) * big, (kind === 'wolf' ? 4.5 : 4) * big);
    const frame = Math.floor(s.ph * N) % N;
    const flash = (num(m.hitT) > 0 || s.hit > 0) && !this.noCache;
    c.save();
    c.translate(m.x, m.y);
    if (scale !== 1) c.scale(scale, scale);
    c.scale(s.face, 1);
    const box = MBOX[kind];
    this.blit(c, `m:${kind}:${frame}:${flash ? 1 : 0}`, box, (cc) => {
      paintMonster(cc, kind, frame / N);
      if (flash) { cc.setTransform(1, 0, 0, 1, 0, 0); cc.globalCompositeOperation = 'source-atop'; cc.fillStyle = 'rgba(255,255,255,.82)'; cc.fillRect(0, 0, cc.canvas.width, cc.canvas.height); }
    });
    c.restore();
    if (num(m.burnT) > 0) {
      const t = this.t;
      const hgt = (fly ? 34 : 18) * big;
      for (let i = -1; i <= 1; i++) flame(c, m.x + i * 5 * big, m.y - hgt + Math.abs(i) * 4 * big, 3 * big, (9 - Math.abs(i) * 3) * big, -s.face * 0.4, t, m.id + i * 3, true);
    }
  }

  drawHp(c, m) {
    if (!(m.hp < m.maxHp) || m.hp <= 0) return;
    const def = MONSTERS[m.kind] || {};
    const kind = MBOX[m.kind] ? m.kind : 'goblin';
    const w = def.boss ? 70 : kind === 'brute' ? 34 : 26;
    const top = { goblin: 50, wolf: 40, skeleton: 52, shade: 50, moth: 62, brute: 74, queen: 160, king: 142 }[kind] || 50;
    const y = m.y - top;
    const f = clamp(m.hp / m.maxHp, 0, 1);
    rr(c, m.x - w / 2 - 2, y - 2, w + 4, def.boss ? 10 : 8, 5); c.fillStyle = 'rgba(42,29,26,.9)'; c.fill();
    rr(c, m.x - w / 2, y, Math.max(3, w * f), def.boss ? 6 : 4, 3);
    c.fillStyle = f > 0.5 ? '#8fdc5a' : f > 0.25 ? '#ffc94a' : '#ff6a5a'; c.fill();
    if (def.boss) { rr(c, m.x - w / 2, y, Math.max(3, w * f), 2, 1); c.fillStyle = 'rgba(255,255,255,.4)'; c.fill(); }
  }

  // ---------------------------------------------------------------- shots and particles
  drawShot(c, s) {
    const tr = this.trails.get(s);
    const ang = num(s.ang);
    if (s.kind === 'archer') {
      if (tr && tr.length >= 4) {
        c.lineCap = 'round';
        for (let i = 2; i < tr.length; i += 2) {
          const a = i / tr.length;
          c.beginPath(); c.moveTo(tr[i - 2], tr[i - 1]); c.lineTo(tr[i], tr[i + 1]);
          c.lineWidth = 2.4 * a; c.strokeStyle = `rgba(255,248,225,${a * 0.55})`; c.stroke();
        }
      }
      c.save();
      c.translate(s.x, s.y);
      c.rotate(ang);
      c.beginPath(); c.moveTo(-11, 0); c.lineTo(6, 0); inked(c, 3);
      c.beginPath(); c.moveTo(-11, 0); c.lineTo(6, 0); inked(c, 1.5, '#c99a62');
      c.beginPath(); c.moveTo(10, 0); c.lineTo(4.5, -3.2); c.lineTo(4.5, 3.2); c.closePath(); fillInk(c, '#e8ecf4', 1);
      c.beginPath(); c.moveTo(-8, 0); c.lineTo(-13, -3.5); c.lineTo(-11, 0); c.lineTo(-13, 3.5); c.closePath(); fillInk(c, '#ff8a5a', 0.9);
      c.restore();
    } else {
      if (tr && tr.length >= 4) {
        for (let i = 0; i < tr.length; i += 2) {
          const a = (i + 2) / tr.length;
          circ(c, tr[i] + Math.sin(this.t * 20 + i) * 1.5, tr[i + 1], 1 + a * 3.5);
          c.fillStyle = `rgba(200,160,255,${a * 0.5})`; c.fill();
        }
      }
      const r = 5.5 + Math.sin(this.t * 20) * 0.6;
      circ(c, s.x, s.y, r);
      c.fillStyle = '#c9a6ff'; c.fill(); inked(c, 1.4);
      circ(c, s.x - 1.5, s.y - 1.5, r * 0.5); c.fillStyle = '#ffffff'; c.fill();
    }
  }

  drawParts(c, glowing) {
    for (const p of this.parts) {
      if (p.delay > 0 || !!p.glow !== glowing) continue;
      const life = clamp(p.life / p.max, 0, 1);
      const k = 1 - life;
      switch (p.type) {
        case 'spark':
          glowAt(c, p.rgb, p.x, p.y, p.size * 4, life, 'core');
          break;
        case 'ember':
          glowAt(c, p.rgb, p.x, p.y, p.size * 4.5, life * 0.9, 'core');
          break;
        case 'streak': {
          c.globalAlpha = Math.min(1, life * 1.5);
          c.strokeStyle = `rgb(${p.rgb})`;
          c.lineWidth = p.size;
          c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(p.x - p.vx * 0.04, p.y - p.vy * 0.04); c.stroke();
          break;
        }
        case 'star': {
          const a = Math.min(1, life * 2);
          const sz = p.size * (0.6 + Math.sin(this.t * 14 + p.x) * 0.25 + 0.4 * life);
          glowAt(c, p.rgb, p.x, p.y, sz * 3, a * 0.5, 'core');
          c.globalAlpha = a;
          c.fillStyle = `rgb(${p.rgb})`;
          c.save(); c.translate(p.x, p.y); c.rotate(p.rot);
          c.beginPath(); c.moveTo(0, -sz); c.quadraticCurveTo(0, 0, sz, 0); c.quadraticCurveTo(0, 0, 0, sz); c.quadraticCurveTo(0, 0, -sz, 0); c.quadraticCurveTo(0, 0, 0, -sz); c.fill();
          c.restore();
          break;
        }
        case 'ring': {
          const e = 1 - (1 - k) ** 3;
          const r = p.r0 + (p.R - p.r0) * e;
          c.globalAlpha = life * 0.9;
          c.strokeStyle = `rgb(${p.rgb})`;
          c.lineWidth = p.w * life + 0.5;
          ell(c, p.x, p.y, r, r * (p.flat || 0.6)); c.stroke();
          break;
        }
        case 'wave': {
          const e = 1 - (1 - k) ** 2;
          const r = 8 + (p.R - 8) * e;
          c.globalAlpha = life * 0.8;
          c.strokeStyle = `rgb(${p.rgb})`;
          c.lineWidth = 3.5 * life + 0.8;
          for (let i = 0; i < 4; i++) { // broken arcs, like sound in a picture book
            const a0 = (i * TAU) / 4 + 0.25 + k * 0.6;
            c.beginPath(); c.ellipse(p.x, p.y, r, r * 0.62, 0, a0, a0 + 1.05); c.stroke();
          }
          break;
        }
        case 'sigil': {
          c.globalAlpha = Math.min(1, life * 2) * 0.8;
          c.strokeStyle = `rgb(${p.rgb})`;
          c.lineWidth = 1.6;
          const r = p.R * (0.6 + 0.4 * Math.min(1, k * 3));
          ell(c, p.x, p.y, r, r * 0.45); c.stroke();
          ell(c, p.x, p.y, r * 0.72, r * 0.72 * 0.45); c.stroke();
          for (let i = 0; i < 8; i++) {
            const a = this.t * 1.5 + (i * TAU) / 8;
            star(c, p.x + Math.cos(a) * r * 0.86, p.y + Math.sin(a) * r * 0.86 * 0.45, 2.6, 1);
            c.fillStyle = `rgb(${p.rgb})`; c.fill();
          }
          break;
        }
        case 'dust':
          c.globalAlpha = life * 0.85;
          circ(c, p.x, p.y, p.size * (0.5 + 0.5 * life)); c.fillStyle = p.color; c.fill();
          break;
        case 'puff': {
          const r = p.size * (0.6 + Math.sin(Math.min(1, k * 1.4) * Math.PI) * 0.7);
          c.globalAlpha = Math.min(1, life * 2.2);
          circ(c, p.x, p.y, r); c.fillStyle = p.color; c.fill(); inked(c, 1.2, 'rgba(42,29,26,.55)');
          circ(c, p.x - r * 0.3, p.y - r * 0.3, r * 0.35); c.fillStyle = 'rgba(255,255,255,.5)'; c.fill();
          break;
        }
        case 'smoke':
          c.globalAlpha = life * 0.4;
          circ(c, p.x, p.y, p.size * (1 + k * 1.5)); c.fillStyle = p.color; c.fill();
          break;
        case 'note': {
          c.globalAlpha = Math.min(1, life * 2);
          c.save(); c.translate(p.x + Math.sin(this.t * 5 + p.size) * 3, p.y); c.rotate(p.rot);
          ell(c, 0, 0, p.size * 0.55, p.size * 0.42, -0.4); fillInk(c, p.color, 1.1);
          c.beginPath(); c.moveTo(p.size * 0.5, -0.4); c.lineTo(p.size * 0.5, -p.size * 1.6); c.quadraticCurveTo(p.size * 1.1, -p.size * 1.2, p.size * 1.2, -p.size * 0.7); inked(c, 1.3);
          c.restore();
          break;
        }
        case 'bone': case 'skull': case 'helmet': case 'crown': {
          c.globalAlpha = Math.min(1, life * 2);
          c.save(); c.translate(p.x, p.y); c.rotate(p.rot); c.scale(p.size || 1, p.size || 1);
          if (p.type === 'bone') paintBone(c);
          else if (p.type === 'skull') paintSkull(c);
          else if (p.type === 'helmet') paintHelmet(c);
          else paintCrown(c);
          c.restore();
          break;
        }
        default: break;
      }
    }
    c.globalAlpha = 1;
  }

  // ---------------------------------------------------------------- placement
  drawHoverTile(c) {
    const { c: tc, r: tr, ok } = this.hover;
    const x = tc * T; const y = WORLD.top + tr * T;
    rr(c, x + 3, y + 3, T - 6, T - 6, 10);
    c.fillStyle = ok ? 'rgba(255,240,180,.16)' : 'rgba(255,90,80,.2)'; c.fill();
    c.lineWidth = 2.5; c.setLineDash([7, 5]); c.lineDashOffset = -this.t * 20;
    c.strokeStyle = ok ? 'rgba(255,240,200,.9)' : 'rgba(255,140,120,.9)'; c.stroke();
    c.setLineDash([]);
  }

  drawSelectBase(c, p) {
    const a = 0.75 + Math.sin(this.t * 5) * 0.2;
    ell(c, p.x, p.y + 14, 25, 9.5);
    c.fillStyle = `rgba(255,214,110,${0.18 * a})`; c.fill();
    c.lineWidth = 2.6; c.strokeStyle = `rgba(255,214,110,${a})`; c.stroke();
  }

  drawGhost(c) {
    const { c: tc, r: tr, ok, kind } = this.hover;
    if (!ok || !PIECES[kind]) return;
    const p = { id: -1, kind, c: tc, r: tr, x: tileX(tc), y: tileY(tr), lvl: 1, aim: Math.PI, target: 0, dimT: 0 };
    c.save();
    c.globalAlpha = 0.62;
    this.drawPiece(c, p);
    c.restore();
    this.pfx.delete(-1);
    this.drawRange(c, p, 1, false);
  }

  drawRange(c, p, lvl, solid) {
    const def = PIECES[p.kind];
    if (!def) return;
    const arr = def.range || def.light;
    if (!arr) return;
    const r = num(arr[clamp(lvl, 1, arr.length) - 1]) * T;
    const light = !def.range;
    const col = p.kind === 'brazier' ? '255,170,100' : light ? '255,214,140' : p.kind === 'bell' ? '180,225,255' : '200,230,255';
    c.save();
    circ(c, p.x, p.y, r);
    c.fillStyle = `rgba(${col},.07)`; c.fill();
    c.lineWidth = 4.5; c.strokeStyle = 'rgba(42,29,26,.35)'; c.stroke();
    c.lineWidth = 2.4; c.setLineDash(solid ? [] : [10, 7]); c.lineDashOffset = -this.t * 18;
    c.strokeStyle = `rgba(${col},.9)`; c.stroke();
    c.restore();
  }

  // ---------------------------------------------------------------- cached sprites
  blit(c, key, box, paint) {
    if (this.noCache) { paint(c); return; }
    let cv = this.cache.get(key);
    if (!cv) {
      const sk = this.sk;
      cv = mk((box[2] - box[0]) * sk, (box[3] - box[1]) * sk);
      const cc = cv.getContext('2d');
      cc.setTransform(sk, 0, 0, sk, -box[0] * sk, -box[1] * sk);
      cc.lineCap = 'round'; cc.lineJoin = 'round';
      paint(cc);
      this.cache.set(key, cv);
    }
    c.drawImage(cv, box[0], box[1], cv.width / this.sk, cv.height / this.sk);
  }

  // ---------------------------------------------------------------- the painted map (cached)
  paintTints() {
    const w = this.dark.width; const h = this.dark.height; const s = this.dk;
    const night = mk(w, h); let c = night.getContext('2d');
    c.setTransform(s, 0, 0, s, 0, 0);
    const [nr, ng, nb] = THEME.night || [16, 18, 52];
    const base = THEME.dark || 0.86;
    let g = c.createRadialGradient(W * 0.1, -60, 40, W * 0.3, H * 0.4, W * 1.05);
    g.addColorStop(0, `rgba(70,96,160,${base - 0.26})`);
    g.addColorStop(0.35, `rgba(${nr + 18},${ng + 24},${nb + 46},${base - 0.1})`);
    g.addColorStop(0.75, `rgba(${nr},${ng},${nb},${base})`);
    g.addColorStop(1, `rgba(${Math.max(0, nr - 8)},${Math.max(0, ng - 10)},${Math.max(0, nb - 22)},${Math.min(0.97, base + 0.06)})`);
    c.fillStyle = g; c.fillRect(0, 0, W, H);

    const dusk = mk(w, h); c = dusk.getContext('2d');
    c.setTransform(s, 0, 0, s, 0, 0);
    const da = THEME.dusk || 0.42;
    g = c.createLinearGradient(0, 0, W * 0.75, H * 1.1);
    g.addColorStop(0, `rgba(255,170,80,${da * 0.42})`);
    g.addColorStop(0.45, `rgba(214,96,120,${da * 0.55})`);
    g.addColorStop(1, `rgba(64,36,120,${da * 1.1})`);
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    g = c.createRadialGradient(-40, -40, 10, -40, -40, 520);
    g.addColorStop(0, 'rgba(255,214,140,.32)'); g.addColorStop(1, 'rgba(255,190,120,0)');
    c.fillStyle = g; c.fillRect(0, 0, W, H);

    // moonbeams, drawn with 'lighter' at night
    const beams = mk(W / 2, H / 2); c = beams.getContext('2d');
    c.scale(0.5, 0.5);
    for (const [x, wd, a] of [[90, 70, 0.12], [230, 46, 0.09], [380, 90, 0.07], [560, 40, 0.06]]) {
      c.save(); c.translate(x, -40); c.rotate(-0.42);
      const lg = c.createLinearGradient(-wd, 0, wd, 0);
      lg.addColorStop(0, 'rgba(150,180,255,0)'); lg.addColorStop(0.5, `rgba(170,200,255,${a})`); lg.addColorStop(1, 'rgba(150,180,255,0)');
      c.fillStyle = lg; c.fillRect(-wd, 0, wd * 2, 800);
      c.restore();
    }
    const fade = c.createLinearGradient(0, 0, W, H);
    fade.addColorStop(0, 'rgba(0,0,0,0)'); fade.addColorStop(0.7, 'rgba(0,0,0,1)');
    c.globalCompositeOperation = 'destination-out'; c.fillStyle = fade; c.fillRect(0, 0, W, H);
    return { night, dusk, beams };
  }

  paintBackdrop() {
    const cv = mk(this.canvas.width, this.canvas.height);
    const c = cv.getContext('2d');
    c.setTransform(this.k, 0, 0, this.k, 0, 0);
    c.lineCap = 'round'; c.lineJoin = 'round';
    const rng = makeRng(11);
    const R = () => rng.next();
    const RT = roadTiles();
    const free = (x, y) => { const cc = Math.floor(x / T); const r = Math.floor((y - WORLD.top) / T); return !RT.has(tkey(cc, r)) && !BLOCKED_SET.has(tkey(cc, r)) && !(cc >= KEEP.c0 && cc <= KEEP.c1 && r >= KEEP.r0 && r <= KEEP.r1); };
    const inKeep = (x, y) => x > KEEP.c0 * T - 4 && y > WORLD.top + KEEP.r0 * T - 30 && y < WORLD.top + (KEEP.r1 + 1) * T + 4;

    // 1. the meadow: a warm wash, big soft patches, then thousands of little brush dabs
    let g = c.createLinearGradient(0, 0, W * 0.4, H);
    g.addColorStop(0, '#79a352'); g.addColorStop(0.5, '#5f8f48'); g.addColorStop(1, '#4b7c42');
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    const patch = ['#8db55e', '#6a9a4c', '#4f8044', '#a4bf62', '#5a8c50', '#7fae58', '#3f6e3c'];
    for (let i = 0; i < 150; i++) {
      const x = R() * W; const y = R() * H; const r = 40 + R() * 120;
      const col = patch[Math.floor(R() * patch.length)];
      const rg = c.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, hexA(col, 0.32)); rg.addColorStop(1, hexA(col, 0));
      c.fillStyle = rg; c.fillRect(x - r, y - r, r * 2, r * 2);
    }
    const dab = ['#9cc266', '#83b05a', '#6c9c4e', '#4e7f43', '#3d6a39', '#b2c96e', '#5d9150'];
    for (let i = 0; i < 4200; i++) {
      const x = R() * W; const y = R() * H;
      c.fillStyle = hexA(dab[Math.floor(R() * dab.length)], 0.12 + R() * 0.16);
      ell(c, x, y, 2.5 + R() * 6, 1 + R() * 2, -0.35 + R() * 0.5); c.fill();
    }
    // 2. a faint mown checker on buildable tiles: it helps the eye find the grid
    for (let r = 0; r < WORLD.rows; r++) {
      for (let cc = 0; cc < WORLD.cols; cc++) {
        const x = cc * T; const y = WORLD.top + r * T;
        if (!free(x + T / 2, y + T / 2)) continue;
        rr(c, x + 2, y + 2, T - 4, T - 4, 9);
        c.fillStyle = (cc + r) % 2 ? 'rgba(255,255,210,.045)' : 'rgba(20,50,20,.04)'; c.fill();
      }
    }
    // 3. clover patches, grass tufts and flowers
    for (let i = 0; i < 55; i++) {
      const cx = R() * W; const cy = R() * H;
      if (nearRoad(cx, cy, 26) || inKeep(cx, cy)) continue;
      const n = 4 + Math.floor(R() * 7);
      for (let j = 0; j < n; j++) {
        const x = cx + (R() - 0.5) * 22; const y = cy + (R() - 0.5) * 12;
        clover(c, x, y, 1.6 + R() * 0.9, R() < 0.5 ? '#4c8a3e' : '#5a9a46', R() * 6);
      }
    }
    for (let i = 0; i < 520; i++) {
      const x = R() * W; const y = R() * H;
      if (nearRoad(x, y, 22) || inKeep(x, y)) continue;
      tuft(c, x, y, 0.8 + R() * 0.7, R() < 0.6 ? '#3e6a35' : '#9cc46a');
    }
    for (let i = 0; i < 70; i++) {
      const cx = R() * W; const cy = R() * H;
      if (nearRoad(cx, cy, 28) || inKeep(cx, cy)) continue;
      const col = THEME.flowers[Math.floor(R() * THEME.flowers.length)];
      const n = 2 + Math.floor(R() * 5);
      for (let j = 0; j < n; j++) flower(c, cx + (R() - 0.5) * 26, cy + (R() - 0.5) * 16, 1.6 + R() * 0.8, col);
    }

    // 4. the road: soft shoulder, dirt, worn middle, ruts, painterly dabs, flagstones
    const line = PATH.line;
    const path = () => { c.beginPath(); c.moveTo(line[0].x - 30, line[0].y); for (const p of line) c.lineTo(p.x, p.y); c.lineTo(GATE.x + 26, GATE.y); };
    const stroke = (w, col, dy = 0) => { c.save(); c.translate(0, dy); path(); c.lineWidth = w; c.strokeStyle = col; c.stroke(); c.restore(); };
    stroke(52, 'rgba(30,50,26,.28)', 3);
    stroke(44, '#7b5a3a');
    stroke(39, '#a98352');
    stroke(33, THEME.road || '#c9a46a');
    stroke(18, hexA(THEME.roadLight || '#e2c48c', 0.6));
    const S = PATH.samples;
    for (let i = 0; i < 900; i++) {
      const s = S[Math.floor(R() * S.length)];
      const off = (R() - 0.5) * 30;
      c.fillStyle = hexA(['#d9b981', '#b48d5a', '#e8d2a2', '#a07a4c'][Math.floor(R() * 4)], 0.3);
      ell(c, s.x - Math.sin(s.ang) * off, s.y + Math.cos(s.ang) * off, 2 + R() * 4, 1 + R() * 1.5, s.ang + (R() - 0.5) * 0.6); c.fill();
    }
    for (const side of [-1, 1]) { // wheel ruts
      c.beginPath();
      S.forEach((s, i) => { const x = s.x - Math.sin(s.ang) * 8 * side; const y = s.y + Math.cos(s.ang) * 8 * side; if (i) c.lineTo(x, y); else c.moveTo(x, y); });
      c.lineWidth = 2.4; c.strokeStyle = 'rgba(120,84,48,.22)'; c.stroke();
    }
    for (let d = 10; d < S.length; d += 9 + Math.floor(R() * 6)) { // flagstones
      const s = S[d];
      if (R() < 0.35) continue;
      const off = (R() - 0.5) * 20;
      stone(c, s.x - Math.sin(s.ang) * off, s.y + Math.cos(s.ang) * off, 4 + R() * 4.5, R);
    }
    for (let i = 0; i < S.length; i += 3) { // grass spilling over the edges
      const s = S[i];
      for (const side of [-1, 1]) {
        if (R() < 0.55) continue;
        const off = (19 + R() * 3) * side;
        tuft(c, s.x - Math.sin(s.ang) * off, s.y + Math.cos(s.ang) * off + 2, 0.7 + R() * 0.5, R() < 0.5 ? '#3e6a35' : '#6f9e52');
      }
    }
    // 5. little fences on the shoulders of the long straight stretches
    this.paintFences(c);
    // 6. decor on blocked tiles
    BLOCKED.forEach(([bc, br]) => {
      const x = tileX(bc); const y = tileY(br);
      const kind = DECOR[tkey(bc, br)] || ['oak', 'pine', 'rocks', 'stump'][(bc * 7 + br * 13) % 4];
      if (kind === 'pond') { this.pond = { x, y: y + 2, rx: 21, ry: 13 }; pond(c, x, y + 2, R); } else DECOR_PAINT[kind](c, x, y, R);
    });
    // 7. the keep
    this.paintKeep(c, R);
    // 8. a soft vignette, like the edge of a page
    g = c.createRadialGradient(W / 2, H / 2, H * 0.4, W / 2, H / 2, W * 0.66);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(30,20,40,.38)');
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    return cv;
  }

  paintFences(c) {
    const pts = ROAD.map(([cc, r]) => ({ x: tileX(cc), y: tileY(r) }));
    let side = -1;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]; const b = pts[i + 1];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 3.5 * T || Math.abs(b.y - a.y) > 1) { continue; }
      side = -side;
      const dx = (b.x - a.x) / len;
      const x0 = a.x + dx * len * 0.22; const x1 = a.x + dx * len * 0.72;
      if (Math.max(x0, x1) > KEEP.c0 * T - 30) continue;
      const y = a.y + side * 23;
      const lo = Math.min(x0, x1); const hi = Math.max(x0, x1);
      const posts = [];
      for (let x = lo; x <= hi; x += 15) posts.push(x);
      for (const ry of [-6.5, -2.5]) {
        c.beginPath(); c.moveTo(lo, y + ry); c.lineTo(posts[posts.length - 1], y + ry + 0.5);
        c.lineWidth = 3.6; c.strokeStyle = INK; c.stroke();
        c.lineWidth = 1.8; c.strokeStyle = '#a77a4c'; c.stroke();
      }
      for (const x of posts) {
        rr(c, x - 1.8, y - 10, 3.6, 11, 1.4); fillInk(c, '#8a5f3a', 1.3);
        c.beginPath(); c.moveTo(x - 1.4, y - 9.5); c.lineTo(x + 1.4, y - 9.5); inked(c, 0.8, '#c49866');
      }
    }
  }

  paintKeep(c) {
    const x0 = KEEP.c0 * T; const x1 = (KEEP.c1 + 1) * T;
    const y0 = WORLD.top + KEEP.r0 * T; const y1 = WORLD.top + (KEEP.r1 + 1) * T;
    const gx = GATE.x; const gy = GATE.y;
    const stoneCols = ['#eadcc0', '#cbb895', '#9c8a6c'];
    this.windows = [];
    this.flags = [];
    // ground: shadow and a cobbled apron before the gate
    shadow(c, (x0 + x1) / 2 + 8, y1 - 6, 62, 16, 0.35);
    ell(c, gx + 18, gy + 20, 34, 12); c.fillStyle = '#b49a72'; c.fill(); inked(c, 1.6, 'rgba(42,29,26,.5)');
    for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI + 0.1; stoneFlat(c, gx + 18 + Math.cos(a) * 24, gy + 20 + Math.sin(a) * 7, 4); }

    // the back rampart
    const wallTop = y0 + 22;
    rr(c, x0 + 22, wallTop, x1 - x0, 46, 3); fillInk(c, lin(c, 0, wallTop, 0, wallTop + 46, ['#b7a584', '#8f7e63']), 2.2);
    for (let x = x0 + 24; x < x1; x += 14) { rr(c, x, wallTop - 9, 9, 11, 2); fillInk(c, '#c2b08e', 2); }

    // the donjon (big round tower at the back right)
    const dx = x1 - 22; const dTop = y0 - 4;
    roundTower(c, dx, dTop, 26, 150, stoneCols);
    cone(c, dx, dTop, 31, 62);
    this.flags.push([dx, dTop - 62, 1.1]);
    for (const wy of [dTop + 26, dTop + 70]) { archWindow(c, dx - 2, wy, 5, 9); this.windows.push([dx - 2, wy + 3]); }

    // the front wall face
    const fx = x0 + 24; const fTop = y0 + 58;
    rr(c, fx, fTop, x1 - fx + 6, y1 - fTop - 10, 4);
    fillInk(c, lin(c, fx, 0, x1, 0, stoneCols), 2.4);
    c.save(); rr(c, fx, fTop, x1 - fx + 6, y1 - fTop - 10, 4); c.clip();
    bricks(c, fx, fTop, x1 - fx + 6, y1 - fTop - 10);
    // ivy
    for (let i = 0; i < 26; i++) { const ix = x1 - 18 + Math.sin(i * 1.7) * 14; const iy = y1 - 20 - i * 4.5; leaf(c, ix, iy, 3 + (i % 3), i % 2 ? '#4f8a3e' : '#6aa64c', i); }
    c.restore();
    for (let x = fx + 2; x < x1; x += 14) { rr(c, x, fTop - 9, 9, 11, 2); fillInk(c, '#d8c7a5', 2); }
    // banner
    const bx = x1 - 36;
    c.beginPath(); c.moveTo(bx - 9, fTop + 8); c.lineTo(bx + 9, fTop + 8); c.lineTo(bx + 9, fTop + 62); c.lineTo(bx, fTop + 54); c.lineTo(bx - 9, fTop + 62); c.closePath();
    fillInk(c, lin(c, bx - 9, 0, bx + 9, 0, ['#c8423a', '#9c2b2b']), 1.8);
    c.beginPath(); c.moveTo(bx - 11, fTop + 8); c.lineTo(bx + 11, fTop + 8); inked(c, 3, '#6b4024');
    miniLantern(c, bx, fTop + 30);
    for (const [wx, wy] of [[fx + 44, fTop + 92]]) { archWindow(c, wx, wy, 5, 9); this.windows.push([wx, wy + 3]); }

    // the gate tower (front left): the road runs into its arch
    const tx = gx + 22; const tTop = y0 + 30;
    roundTower(c, tx, tTop, 24, y1 - tTop - 4, stoneCols);
    cone(c, tx, tTop, 29, 50);
    this.flags.push([tx, tTop - 50, 1]);
    archWindow(c, tx, tTop + 16, 4.5, 8); this.windows.push([tx, tTop + 19]);
    // arch with a warm, safe inside
    const aw = 19; const aTop = gy - 30; const aBot = gy + 22;
    c.beginPath(); c.moveTo(tx - aw, aBot); c.lineTo(tx - aw, aTop + aw); c.arc(tx, aTop + aw, aw, Math.PI, 0); c.lineTo(tx + aw, aBot); c.closePath();
    fillInk(c, rad(c, tx, gy + 4, 30, ['#ffd98a', '#e89a48', '#7a3e1e']), 2.6);
    c.save(); c.clip();
    for (let i = -2; i <= 2; i++) { c.beginPath(); c.moveTo(tx + i * 8, aTop - 2); c.lineTo(tx + i * 8, aTop + 14); inked(c, 2.2, '#3c3f4a'); } // portcullis teeth
    c.beginPath(); c.moveTo(tx - aw, aTop + 12); c.lineTo(tx + aw, aTop + 12); inked(c, 2.2, '#3c3f4a');
    c.restore();
    // open doors folded against the arch
    for (const sd of [-1, 1]) {
      c.beginPath(); c.moveTo(tx + sd * aw, aBot); c.lineTo(tx + sd * (aw + 7), aBot - 3); c.lineTo(tx + sd * (aw + 7), aTop + aw); c.lineTo(tx + sd * aw, aTop + aw - 3); c.closePath();
      fillInk(c, '#6e4428', 1.8);
      c.beginPath(); c.moveTo(tx + sd * aw, aTop + aw + 10); c.lineTo(tx + sd * (aw + 7), aTop + aw + 12); c.moveTo(tx + sd * aw, aBot - 12); c.lineTo(tx + sd * (aw + 7), aBot - 13); inked(c, 1.6, '#3c3f4a');
    }
    // voussoirs and keystone
    for (let i = 0; i <= 8; i++) {
      const a = Math.PI + (i / 8) * Math.PI;
      const xA = tx + Math.cos(a) * aw; const yA = aTop + aw + Math.sin(a) * aw;
      const xB = tx + Math.cos(a) * (aw + 6); const yB = aTop + aw + Math.sin(a) * (aw + 6);
      c.beginPath(); c.moveTo(xA, yA); c.lineTo(xB, yB); inked(c, 1.4, 'rgba(42,29,26,.6)');
    }
    c.beginPath(); c.arc(tx, aTop + aw, aw + 6, Math.PI, 0); inked(c, 1.8);
    rr(c, tx - 4.5, aTop - 8, 9, 10, 2); fillInk(c, '#e8dcc4', 1.6);
    // the gate brazier above the arch
    const bwy = aTop - 14;
    c.beginPath(); c.moveTo(tx - 4, bwy + 6); c.lineTo(tx + 4, bwy + 6); c.lineTo(tx + 2, bwy + 12); c.lineTo(tx - 2, bwy + 12); c.closePath(); fillInk(c, '#4a4d5a', 1.4);
    c.beginPath(); c.moveTo(tx - 10, bwy - 1); c.quadraticCurveTo(tx, bwy + 12, tx + 10, bwy - 1); c.closePath(); fillInk(c, '#3c3f4a', 1.8);
    ell(c, tx, bwy - 1, 10, 3); fillInk(c, rad(c, tx, bwy - 1, 10, ['#ffe08a', '#ff7a2a', '#8a2a10']), 1.4);
    this.gateFire = { x: tx, y: bwy - 1 };

    // a little corner turret at the front right
    const qx = x1 - 12; const qTop = y1 - 74;
    roundTower(c, qx, qTop, 17, 64, stoneCols);
    cone(c, qx, qTop, 21, 36);
    this.flags.push([qx, qTop - 36, 0.8]);
    archWindow(c, qx, qTop + 20, 3.5, 6.5); this.windows.push([qx, qTop + 22]);
  }

  // Draws one piece or monster at the origin for icons (no caching, any scale).
  paintPieceIcon(c, kind, lvl) {
    this.drawPiece(c, { id: 0, kind, x: 0, y: 0, lvl, aim: -0.35, target: 1, dimT: 0 });
  }
}

// ---------------------------------------------------------------- decor table
const DECOR = { '1,5': 'pond', '7,5': 'oak', '12,6': 'rocks', '0,0': 'pine', '19,0': 'pine', '6,0': 'oak', '11,0': 'birch', '16,1': 'pine', '2,9': 'stump', '6,10': 'rocks', '11,10': 'oak', '17,10': 'pine' };
const DECOR_PAINT = { oak, pine, birch, rocks, stump, pond };

// ---------------------------------------------------------------- piece painters (static parts)
function towerTop(lvl) { return -16 - (lvl - 1) * 3; }

function paintTowerBack(c, lvl, kind) {
  const ty = towerTop(lvl);
  const mage = kind === 'mage';
  const cols = mage ? ['#c3cbe6', '#8d99c0', '#5d6890'] : ['#ecdcbf', '#c2ad8a', '#8f7b5f'];
  const rw = mage ? 15 : 17;
  // body
  c.beginPath(); c.moveTo(-rw, ty + 2); c.lineTo(-rw - 3, 9); c.quadraticCurveTo(0, 18, rw + 3, 9); c.lineTo(rw, ty + 2); c.closePath();
  fillInk(c, lin(c, -rw - 3, 0, rw + 3, 0, cols), 2.2);
  c.save(); c.clip();
  c.strokeStyle = 'rgba(42,29,26,.22)'; c.lineWidth = 1.1;
  for (let i = 0; i < 5; i++) {
    const yy = ty + 7 + i * 6;
    c.beginPath(); c.moveTo(-rw - 4, yy); c.quadraticCurveTo(0, yy + 4, rw + 4, yy); c.stroke();
    for (let j = 0; j < 4; j++) { const xx = -rw + 4 + j * 9 + (i % 2) * 4.5; c.beginPath(); c.moveTo(xx, yy + 2); c.lineTo(xx, yy + 6.5); c.stroke(); }
  }
  // moss at the foot
  for (let i = 0; i < 6; i++) { ell(c, -rw + i * 6.5, 12 - (i % 2), 4, 2.4); c.fillStyle = 'rgba(95,140,60,.7)'; c.fill(); }
  // shading on the right side
  const sh = c.createLinearGradient(0, 0, rw + 3, 0); sh.addColorStop(0, 'rgba(40,20,60,0)'); sh.addColorStop(1, 'rgba(40,20,60,.25)');
  c.fillStyle = sh; c.fillRect(0, ty, rw + 4, 30);
  c.restore();
  // window / arrow slit
  if (mage) { rr(c, -3.2, ty + 10, 6.4, 10, 3.2); fillInk(c, rad(c, 0, ty + 15, 7, ['#ffffff', '#d4b0ff', '#8a5cd6']), 1.4); } else { rr(c, -1.6, ty + 10, 3.2, 9, 1.6); fillInk(c, '#3a2a28', 1.2); }
  if (lvl >= 2) { // a banner on the tower
    const bc = mage ? '#6c44b8' : '#3f7a35';
    c.beginPath(); c.moveTo(6, ty + 7); c.lineTo(13, ty + 7); c.lineTo(13, ty + 22); c.lineTo(9.5, ty + 19); c.lineTo(6, ty + 22); c.closePath(); fillInk(c, bc, 1.3);
    star(c, 9.5, ty + 13, 2.2, 1); c.fillStyle = '#ffd45e'; c.fill();
  }
  if (lvl >= 3) { c.beginPath(); c.moveTo(-rw - 0.5, ty + 5); c.quadraticCurveTo(0, ty + 9, rw + 0.5, ty + 5); inked(c, 4); c.beginPath(); c.moveTo(-rw - 0.5, ty + 5); c.quadraticCurveTo(0, ty + 9, rw + 0.5, ty + 5); inked(c, 2.2, '#e6b84a'); }
  // the platform and the back merlons
  ell(c, 0, ty, rw + 3, 6.5); fillInk(c, mage ? '#4a3f6b' : '#8a5a34', 2);
  ell(c, 0, ty + 0.5, rw - 1, 4.5); c.fillStyle = mage ? '#5c4f84' : '#a06c42'; c.fill();
  for (let i = 0; i < 5; i++) {
    const a = Math.PI + 0.35 + (i / 4) * (Math.PI - 0.7);
    const x = Math.cos(a) * (rw + 1); const y = ty + Math.sin(a) * 5.5;
    rr(c, x - 3, y - 6, 6, 6.5, 1.5); fillInk(c, cols[1], 1.4);
  }
}

function paintTowerFront(c, lvl, kind) {
  const ty = towerTop(lvl);
  const mage = kind === 'mage';
  const cols = mage ? ['#c3cbe6', '#8d99c0', '#5d6890'] : ['#ecdcbf', '#c2ad8a', '#8f7b5f'];
  const rw = mage ? 15 : 17;
  // front parapet: a low curved wall with merlons
  c.beginPath(); c.moveTo(-rw - 3, ty); c.quadraticCurveTo(0, ty + 13, rw + 3, ty); c.lineTo(rw + 3, ty + 3); c.quadraticCurveTo(0, ty + 16, -rw - 3, ty + 3); c.closePath();
  fillInk(c, cols[1], 1.6);
  for (let i = 0; i < 4; i++) {
    const a = 0.45 + (i / 3) * (Math.PI - 0.9);
    const x = Math.cos(a) * (rw + 2); const y = ty + Math.sin(a) * 6.5;
    rr(c, x - 3.4, y - 5.5, 6.8, 7.5, 1.6); fillInk(c, cols[0], 1.5);
  }
  if (mage) for (const x of [-10, 0, 10]) { c.beginPath(); c.moveTo(x - 2.4, ty + 7); c.lineTo(x, ty + 1.5); c.lineTo(x + 2.4, ty + 7); c.lineTo(x, ty + 9.5); c.closePath(); fillInk(c, '#d9b8ff', 1.1); }
  if (lvl >= 3) { star(c, 0, ty + 9, 3, 1.3); c.fillStyle = '#ffd45e'; c.fill(); inked(c, 1); }
}

function paintLanternPost(c, lvl) {
  const top = -34 - (lvl - 1) * 5;
  // footing
  c.beginPath(); c.moveTo(-8, 14); c.quadraticCurveTo(-9, 7, -4, 6); c.lineTo(4, 6); c.quadraticCurveTo(9, 7, 8, 14); c.closePath();
  fillInk(c, lin(c, -8, 0, 8, 0, ['#c9c2b4', '#8e8778']), 1.6);
  if (lvl === 1) {
    rr(c, -2.8, top, 5.6, 8 - top, 2.4); fillInk(c, lin(c, -3, 0, 3, 0, ['#a06c42', '#6e4428']), 1.8);
    c.beginPath(); c.moveTo(-0.6, top + 6); c.lineTo(-0.6, 4); inked(c, 0.8, 'rgba(42,29,26,.35)');
    ell(c, 0, top - 1, 3.6, 2.4); fillInk(c, '#6e4428', 1.4);
  } else {
    rr(c, -2.2, top, 4.4, 8 - top, 2); fillInk(c, lin(c, -2, 0, 2, 0, ['#5d6272', '#3a3e4a']), 1.6);
    for (const yy of [top + 10, -2]) { rr(c, -3.4, yy, 6.8, 2.6, 1.2); fillInk(c, lvl >= 3 ? '#e6b84a' : '#6d7284', 1.1); }
    if (lvl >= 3) { c.beginPath(); c.arc(0, top - 6, 4.2, 0.6, TAU - 0.6, false); c.arc(1.8, top - 6.6, 3.4, TAU - 0.9, 0.9, true); c.closePath(); fillInk(c, '#ffd45e', 1.2); } else { circ(c, 0, top - 2.5, 2.8); fillInk(c, '#6d7284', 1.3); }
  }
  // the bracket arm, with a little curl
  c.beginPath(); c.moveTo(0, top + 3); c.quadraticCurveTo(7, top - 3, 14, top + 2); inked(c, 4.4); c.beginPath(); c.moveTo(0, top + 3); c.quadraticCurveTo(7, top - 3, 14, top + 2); inked(c, 2.2, lvl === 1 ? '#7a5032' : '#4a4e5a');
  c.beginPath(); c.moveTo(1, top + 9); c.quadraticCurveTo(6, top + 8, 6, top + 4); c.arc(4.5, top + 4.5, 1.5, 0, Math.PI, true); inked(c, 1.6, lvl === 1 ? '#7a5032' : '#4a4e5a');
}

function paintLanternBody(c, lvl) {
  const metal = lvl >= 3 ? '#c99a3a' : '#3c3f4a';
  // ring and cap
  c.beginPath(); c.arc(0, -10, 2, 0, TAU); inked(c, 1.3);
  c.beginPath(); c.moveTo(-4.5, -4); c.lineTo(-2.5, -8.5); c.lineTo(2.5, -8.5); c.lineTo(4.5, -4); c.closePath(); fillInk(c, metal, 1.3);
  rr(c, -6.5, -5.5, 13, 2.6, 1.2); fillInk(c, metal, 1.2);
  // glass
  rr(c, -5.5, -3.5, 11, 12, 3.5);
  fillInk(c, rad(c, 0, 3, 9, ['#fff8d2', '#ffd06a', '#ef8a2e']), 1.4);
  c.beginPath(); c.moveTo(-2, -3.5); c.lineTo(-2, 8.5); c.moveTo(2, -3.5); c.lineTo(2, 8.5); inked(c, 0.9, 'rgba(60,40,30,.5)');
  c.beginPath(); c.moveTo(-4, -1); c.lineTo(-4, 4); inked(c, 1.1, 'rgba(255,255,255,.7)');
  rr(c, -6.5, 8, 13, 2.8, 1.2); fillInk(c, metal, 1.2);
  circ(c, 0, 11.6, 1.2); fillInk(c, metal, 1);
}

function paintBellFrame(c, lvl) {
  const top = -44 - (lvl - 1) * 2;
  // stone plinth
  rr(c, -16, -4, 32, 17, 4); fillInk(c, lin(c, -16, 0, 16, 0, ['#e2d3b6', '#b8a482', '#8f7b5f']), 2);
  c.beginPath(); c.moveTo(-16, 3); c.lineTo(16, 3); c.moveTo(-6, -4); c.lineTo(-6, 3); c.moveTo(7, 3); c.lineTo(7, 13); inked(c, 1, 'rgba(42,29,26,.3)');
  ell(c, 0, -4, 16, 3.5); fillInk(c, '#c9b896', 1.6);
  // posts with a cross brace
  for (const sx of [-12, 12]) { rr(c, sx - 2.6, top, 5.2, -4 - top, 1.6); fillInk(c, lin(c, sx - 3, 0, sx + 3, 0, ['#9a6a40', '#6e4428']), 1.8); }
  c.beginPath(); c.moveTo(-11, -10); c.lineTo(11, top + 14); c.moveTo(11, -10); c.lineTo(-11, top + 14); inked(c, 3.4); c.beginPath(); c.moveTo(-11, -10); c.lineTo(11, top + 14); c.moveTo(11, -10); c.lineTo(-11, top + 14); inked(c, 1.6, '#8a5a34');
  // beam and roof
  rr(c, -16, top, 32, 5, 2); fillInk(c, '#7a4e2e', 1.8);
  c.beginPath(); c.moveTo(-22, top + 2); c.lineTo(0, top - 17); c.lineTo(22, top + 2); c.quadraticCurveTo(0, top - 2, -22, top + 2); c.closePath();
  fillInk(c, lin(c, -22, 0, 22, 0, ['#d0604a', '#a23a32', '#7a2a26']), 2);
  c.save(); c.clip();
  for (let i = 0; i < 4; i++) { const yy = top - 12 + i * 4.4; c.beginPath(); for (let x = -22; x < 22; x += 5) c.arc(x + 2.5 + (i % 2) * 2.5, yy, 2.5, 0, Math.PI); inked(c, 0.9, 'rgba(42,29,26,.35)'); }
  c.restore();
  if (lvl >= 2) { c.beginPath(); c.moveTo(0, top - 17); c.lineTo(0, top - 25); inked(c, 1.8); star(c, 0, top - 26, 3.4, 1.4); fillInk(c, '#ffd45e', 1.1); }
  if (lvl >= 3) { c.beginPath(); c.moveTo(-22, top + 2); c.quadraticCurveTo(0, top - 2, 22, top + 2); inked(c, 2.4, '#e6b84a'); }
}

function paintBell(c, lvl) {
  const gold = lvl >= 3;
  rr(c, -3, -1, 6, 4, 1.5); fillInk(c, '#5a4630', 1.2);
  c.beginPath(); c.moveTo(-5, 3); c.quadraticCurveTo(-6, 9, -8, 14); c.quadraticCurveTo(-10, 17.5, -11, 18); c.lineTo(11, 18); c.quadraticCurveTo(10, 17.5, 8, 14); c.quadraticCurveTo(6, 9, 5, 3); c.quadraticCurveTo(0, 0.5, -5, 3); c.closePath();
  fillInk(c, lin(c, -11, 0, 11, 0, gold ? ['#fff0a8', '#f0c14e', '#b8862a'] : ['#f4cf7a', '#d39a3e', '#9a6426']), 1.8);
  c.beginPath(); c.moveTo(-7.5, 12); c.quadraticCurveTo(0, 13.5, 7.5, 12); inked(c, 1, 'rgba(42,29,26,.45)');
  c.beginPath(); c.moveTo(-3.5, 5); c.quadraticCurveTo(-5, 10, -6.5, 14); inked(c, 1.4, 'rgba(255,255,255,.55)');
  ell(c, 0, 18, 11, 2.6); fillInk(c, gold ? '#d6a838' : '#a8702a', 1.5);
}

function paintBrazier(c, lvl) {
  const bw = 14 + lvl * 1.5; const by = -11 - (lvl - 1);
  // pedestal
  c.beginPath(); c.moveTo(-8, by + 4); c.lineTo(-11, 10); c.quadraticCurveTo(0, 16, 11, 10); c.lineTo(8, by + 4); c.closePath();
  fillInk(c, lin(c, -11, 0, 11, 0, ['#d9ccb4', '#a8987c', '#7d6e58']), 2);
  c.beginPath(); c.moveTo(-9.5, 1); c.quadraticCurveTo(0, 4, 9.5, 1); inked(c, 1.2, 'rgba(42,29,26,.4)');
  ell(c, 0, 11, 13, 4); fillInk(c, '#9c8c70', 1.6);
  // bowl
  c.beginPath(); c.moveTo(-bw, by); c.quadraticCurveTo(-bw + 1, by + 10, 0, by + 11); c.quadraticCurveTo(bw - 1, by + 10, bw, by); c.closePath();
  fillInk(c, lin(c, -bw, 0, bw, 0, ['#6d7284', '#3c3f4a', '#2a2c36']), 2);
  for (let i = -2; i <= 2; i++) { c.beginPath(); c.moveTo(i * bw * 0.36, by + 1); c.lineTo(i * bw * 0.3, by + 9.5); inked(c, 1, 'rgba(255,255,255,.18)'); }
  if (lvl >= 3) { c.beginPath(); c.moveTo(-bw + 1, by + 4); c.quadraticCurveTo(0, by + 9, bw - 1, by + 4); inked(c, 2, '#e6b84a'); }
  // the coals
  ell(c, 0, by, bw, 4.2); fillInk(c, rad(c, 0, by, bw, ['#fff0a0', '#ff9a3a', '#c43a1a', '#5a1a10']), 1.8);
  for (let i = 0; i < 5; i++) { circ(c, -bw * 0.6 + i * bw * 0.3, by + Math.sin(i * 2) * 1.2, 1.6); c.fillStyle = '#3a1a10'; c.fill(); }
}

// ---------------------------------------------------------------- monster painters (facing right, feet at 0,0)
function bobOf(kind, ph) {
  const s = Math.sin(ph * TAU);
  switch (kind) {
    case 'goblin': return -Math.abs(s) * 2.4;
    case 'wolf': return -Math.abs(s) * 2.2;
    case 'skeleton': return -Math.abs(s) * 1.6;
    case 'brute': return -Math.abs(s) * 2.2;
    case 'shade': return s * 2.2 - 2;
    case 'moth': return Math.sin(ph * TAU + 1.6) * 2.6;
    case 'queen': return Math.sin(ph * TAU + 1.6) * 3;
    case 'king': return -Math.abs(s) * 1.4;
    default: return 0;
  }
}

function paintMonster(c, kind, ph) {
  (MPAINT[kind] || MPAINT.goblin)(c, ph);
}

function limb(c, pts, w, col) {
  c.beginPath(); c.moveTo(pts[0][0], pts[0][1]);
  if (pts.length === 3) c.quadraticCurveTo(pts[1][0], pts[1][1], pts[2][0], pts[2][1]);
  else for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
  c.lineCap = 'round'; c.lineJoin = 'round';
  c.lineWidth = w + 2.6; c.strokeStyle = INK; c.stroke();
  c.lineWidth = w; c.strokeStyle = col; c.stroke();
}

const MPAINT = {
  goblin(c, ph) {
    const s = Math.sin(ph * TAU); const b = bobOf('goblin', ph);
    ell(c, -3 - s * 3.5, -2, 4.4, 2.6); fillInk(c, '#3c5a22', 1.5);
    c.save(); c.translate(0, b);
    limb(c, [[-4, -15], [-9, -11 - s * 2], [-8, -6 - s * 2]], 2.8, '#5f8f2e');
    // tunic
    c.beginPath(); c.moveTo(-8, -6); c.bezierCurveTo(-10, -12, -7, -19, 0, -19); c.bezierCurveTo(7, -19, 10, -12, 8, -6);
    c.lineTo(6, -2.5); c.lineTo(3.8, -5); c.lineTo(1.2, -2); c.lineTo(-1.4, -5); c.lineTo(-4, -2); c.lineTo(-6.5, -4.5); c.closePath();
    fillInk(c, lin(c, -8, -19, 8, -3, ['#b07c44', '#7a4f2a']), 1.8);
    c.beginPath(); c.moveTo(-8.5, -9.5); c.quadraticCurveTo(0, -7, 8.5, -9.5); inked(c, 2.2, '#4a2e18');
    rr(c, 1, -10.4, 3.6, 3, 0.8); fillInk(c, '#e8c25a', 0.9);
    // ears (both sweep back)
    c.beginPath(); c.moveTo(-4, -30); c.quadraticCurveTo(-16, -37, -19, -31); c.quadraticCurveTo(-12, -26, -5, -25); c.closePath(); fillInk(c, '#6c9e36', 1.5);
    // head
    circ(c, 1.5, -27, 9.8); fillInk(c, rad(c, -1.5, -31, 14, ['#c2e884', '#86bb4c', '#55862a']), 2);
    c.beginPath(); c.moveTo(-3, -31); c.quadraticCurveTo(-14, -41, -17, -36); c.quadraticCurveTo(-11, -30, -4, -27); c.closePath(); fillInk(c, '#8cc456', 1.5);
    c.beginPath(); c.moveTo(-5, -31); c.quadraticCurveTo(-12, -37, -14, -35.5); inked(c, 1.2, '#e88a8a');
    // eyes, nose, grin, blush
    for (const [ex, er] of [[2.5, 2.6], [7, 3.1]]) { ell(c, ex, -29.5, er, er * 1.15); fillInk(c, '#fff8d8', 1.1); circ(c, ex + 1, -29.2, er * 0.5); c.fillStyle = INK; c.fill(); circ(c, ex + 1.5, -30, 0.6); c.fillStyle = '#fff'; c.fill(); }
    c.beginPath(); c.moveTo(-1, -34); c.lineTo(8, -34.5); inked(c, 1.4);
    c.beginPath(); c.moveTo(9.5, -28); c.quadraticCurveTo(16, -26, 14.5, -23); c.quadraticCurveTo(11.5, -22, 9.5, -24.5); c.closePath(); fillInk(c, '#94ca5e', 1.4);
    c.beginPath(); c.moveTo(3, -21.5); c.quadraticCurveTo(7, -19, 10.5, -21.8); inked(c, 1.3);
    c.beginPath(); c.moveTo(7.6, -20.4); c.lineTo(8.3, -18.6); c.lineTo(9.2, -20.8); c.closePath(); c.fillStyle = '#fffbe8'; c.fill();
    circ(c, 0, -23.5, 1.8); c.fillStyle = 'rgba(240,110,90,.35)'; c.fill();
    // front leg (drawn after the tunic so it steps forward)
    c.restore();
    ell(c, 4 + s * 3.5, -2, 4.6, 2.7); fillInk(c, '#4c722b', 1.5);
    c.save(); c.translate(0, b);
    // front arm with a knobbly club
    c.save(); c.translate(5, -14); c.rotate(-0.5 + s * 0.4);
    limb(c, [[0, 0], [5, 2], [8, 0]], 2.8, '#7fb446');
    c.beginPath(); c.moveTo(8, 1); c.lineTo(11, -11); inked(c, 4.6); c.beginPath(); c.moveTo(8, 1); c.lineTo(11, -11); inked(c, 2.4, '#8a5a34');
    ell(c, 11.5, -13, 3.6, 5, 0.25); fillInk(c, lin(c, 8, 0, 15, 0, ['#b07c44', '#7a4f2a']), 1.6);
    circ(c, 10.2, -14, 0.9); c.fillStyle = INK; c.fill(); circ(c, 12.6, -11.5, 0.8); c.fill();
    c.restore();
    c.restore();
  },

  wolf(c, ph) {
    const s = Math.sin(ph * TAU); const b = bobOf('wolf', ph);
    const leg = (x, phase, col) => {
      const a = Math.sin(ph * TAU + phase);
      limb(c, [[x, -11 + b], [x + a * 3.5, -5], [x + a * 5, 0]], 3.2, col);
    };
    leg(-10, 0, '#5d6170'); leg(7, Math.PI, '#5d6170');
    c.save(); c.translate(0, b);
    // tail
    c.beginPath(); c.moveTo(-13, -15); c.quadraticCurveTo(-24, -18 + s * 3, -25, -27 + s * 2); c.quadraticCurveTo(-19, -22, -12, -11); c.closePath();
    fillInk(c, lin(c, -25, -27, -12, -11, ['#b8bccc', '#7d8194']), 1.6);
    // body
    c.beginPath(); c.moveTo(-14, -12); c.bezierCurveTo(-16, -22, -4, -24, 4, -22); c.bezierCurveTo(12, -21, 14, -15, 12, -10); c.bezierCurveTo(6, -7, -8, -6, -14, -12); c.closePath();
    fillInk(c, rad(c, 0, -20, 18, ['#d2d5e0', '#9a9eb0', '#6f7386']), 2);
    // fur tufts along the back and belly
    c.beginPath(); for (let i = 0; i < 5; i++) { const x = -10 + i * 4.5; c.moveTo(x, -22 + Math.abs(i - 2) * 0.6); c.lineTo(x + 2, -25 + Math.abs(i - 2) * 0.6); } inked(c, 1.3);
    c.beginPath(); c.moveTo(-6, -8); c.lineTo(-4, -5.5); c.moveTo(0, -7.5); c.lineTo(2, -5); inked(c, 1.1, 'rgba(42,29,26,.6)');
    c.restore();
    leg(-6, Math.PI * 0.6, '#7d8194'); leg(11, Math.PI * 1.6, '#7d8194');
    c.save(); c.translate(0, b);
    // head
    c.beginPath(); c.moveTo(8, -18); c.bezierCurveTo(8, -26, 14, -28, 18, -26); c.bezierCurveTo(23, -24, 27, -22, 28, -19); c.quadraticCurveTo(26, -16, 21, -16); c.quadraticCurveTo(14, -13, 8, -18); c.closePath();
    fillInk(c, rad(c, 14, -24, 12, ['#e2e5ee', '#a9adbe', '#7d8194']), 1.9);
    for (const ex of [10, 14]) { c.beginPath(); c.moveTo(ex, -25); c.lineTo(ex + 1.5, -33); c.lineTo(ex + 5, -26.5); c.closePath(); fillInk(c, '#8a8ea0', 1.4); }
    c.beginPath(); c.moveTo(11.5, -27); c.lineTo(12.4, -31); c.lineTo(14, -27.5); c.fillStyle = '#d99a9a'; c.fill();
    c.beginPath(); c.moveTo(19, -18); c.quadraticCurveTo(24, -17.5, 27, -18.5); inked(c, 1.1);
    circ(c, 27.6, -20.6, 1.6); c.fillStyle = INK; c.fill();
    ell(c, 17, -23.5, 1.9, 1.5, -0.2); c.fillStyle = '#ffd23a'; c.fill(); inked(c, 0.9);
    circ(c, 17.4, -23.4, 0.7); c.fillStyle = INK; c.fill();
    c.beginPath(); c.moveTo(14, -16.5); c.lineTo(10, -14); c.lineTo(15, -14.5); inked(c, 1, '#f0f1f6');
    c.restore();
  },

  skeleton(c, ph) {
    const s = Math.sin(ph * TAU); const b = bobOf('skeleton', ph);
    paintSkeleton(c, s, b, false);
  },

  shade(c, ph) {
    const s = Math.sin(ph * TAU); const b = bobOf('shade', ph);
    c.save(); c.translate(0, b);
    // trailing wisps
    for (let i = 0; i < 3; i++) {
      c.beginPath(); c.moveTo(-8, -14 + i * 4); c.quadraticCurveTo(-18 - i * 3, -12 + i * 4 + Math.sin(ph * TAU + i) * 3, -26 + i * 2, -16 + i * 5);
      c.lineWidth = 2.6 - i * 0.6; c.strokeStyle = `rgba(120,96,190,${0.6 - i * 0.15})`; c.stroke();
    }
    // cloak
    c.beginPath(); c.moveTo(1, -40);
    c.bezierCurveTo(13, -40, 14, -22, 12, -6);
    for (let i = 0; i <= 5; i++) { const x = 12 - i * 4.8; c.quadraticCurveTo(x - 1.2, 2 + Math.sin(ph * TAU * 2 + i * 1.7) * 2.2, x - 2.4, -4 + (i % 2) * 2); }
    c.bezierCurveTo(-14, -18, -11, -40, 1, -40); c.closePath();
    fillInk(c, rad(c, 3, -32, 26, ['#8c70d0', '#4e3788', '#22163f']), 1.9);
    // hood opening
    c.beginPath(); c.moveTo(1, -36); c.bezierCurveTo(9, -36, 11, -28, 10, -22); c.quadraticCurveTo(4, -19, -1, -22); c.bezierCurveTo(-3, -28, -3, -36, 1, -36); c.closePath();
    c.fillStyle = '#120a24'; c.fill(); inked(c, 1.2);
    for (const ex of [3, 8]) { ell(c, ex, -30, 1.7, 2.6); c.fillStyle = '#c6f4ff'; c.fill(); }
    // reaching arm
    c.beginPath(); c.moveTo(6, -20); c.quadraticCurveTo(13, -20 + s, 19, -17 + s * 1.5); c.lineWidth = 5; c.strokeStyle = INK; c.stroke(); c.lineWidth = 3; c.strokeStyle = '#5a4396'; c.stroke();
    for (let i = 0; i < 3; i++) { c.beginPath(); c.moveTo(19, -17 + s * 1.5); c.lineTo(23, -19 + i * 2.2 + s * 1.5); inked(c, 1.2, '#c6f4ff'); }
    c.restore();
  },

  moth(c, ph) { paintMothBody(c, ph, false); },

  brute(c, ph) {
    const s = Math.sin(ph * TAU); const b = bobOf('brute', ph);
    // back leg
    limb(c, [[-6, -16 + b], [-7 - s * 3, -8], [-7 - s * 5, -1]], 6, '#8a5a3e');
    ell(c, -6 - s * 5, -1.5, 6, 3); fillInk(c, '#4a3a30', 1.6);
    c.save(); c.translate(0, b);
    // club raised behind
    c.save(); c.translate(-10, -34); c.rotate(-0.9 + s * 0.15);
    limb(c, [[0, 0], [-3, -6], [-2, -12]], 5, '#c2906c');
    c.beginPath(); c.moveTo(-2, -10); c.lineTo(2, -30); inked(c, 7.5); c.beginPath(); c.moveTo(-2, -10); c.lineTo(2, -30); inked(c, 4.8, '#7a4f2a');
    ell(c, 2.5, -31, 6, 8, 0.15); fillInk(c, lin(c, -4, 0, 9, 0, ['#9a6a40', '#5e3a20']), 1.8);
    for (const [sx, sy] of [[-3.5, -33], [8, -30], [3, -38.5], [1, -25]]) { c.beginPath(); c.moveTo(sx, sy); c.lineTo(sx + (sx - 2.5) * 0.4, sy + (sy + 31) * 0.4); inked(c, 2.4, '#cfd3dc'); }
    c.restore();
    // body
    c.beginPath(); c.moveTo(-15, -14); c.bezierCurveTo(-20, -30, -12, -46, 2, -46); c.bezierCurveTo(16, -46, 20, -30, 15, -14); c.quadraticCurveTo(0, -6, -15, -14); c.closePath();
    fillInk(c, rad(c, -2, -36, 30, ['#e3ae88', '#c2906c', '#8a5a3e']), 2.2);
    // chest plate
    c.beginPath(); c.moveTo(-11, -40); c.quadraticCurveTo(2, -46, 14, -38); c.lineTo(13, -22); c.quadraticCurveTo(1, -16, -11, -22); c.closePath();
    fillInk(c, lin(c, -11, -40, 14, -20, ['#c9d0dc', '#8a93a6', '#5d6576']), 1.9);
    for (const [rx, ry] of [[-8, -37], [11, -35], [-8, -25], [11, -24]]) { circ(c, rx, ry, 1.1); c.fillStyle = '#eef1f6'; c.fill(); inked(c, 0.7); }
    c.beginPath(); c.moveTo(-12, -16); c.quadraticCurveTo(1, -11, 14, -16); inked(c, 4.4); c.beginPath(); c.moveTo(-12, -16); c.quadraticCurveTo(1, -11, 14, -16); inked(c, 2.4, '#6e4428');
    rr(c, -1, -16.5, 5, 4, 1); fillInk(c, '#e6b84a', 1);
    // head and helmet
    circ(c, 7, -48, 8.5); fillInk(c, rad(c, 5, -50, 10, ['#e3ae88', '#b98260']), 1.9);
    c.beginPath(); c.moveTo(10, -43.5); c.lineTo(11, -47); c.lineTo(12.4, -43.3); c.closePath(); fillInk(c, '#fff8e8', 0.9); // tusk
    c.beginPath(); c.moveTo(-2, -48); c.bezierCurveTo(-3, -60, 16, -62, 17, -49); c.lineTo(16.5, -46.5); c.lineTo(-1.5, -46); c.closePath();
    fillInk(c, lin(c, -2, -60, 17, -46, ['#d8dde6', '#8a93a6', '#5d6576']), 1.9);
    rr(c, 10, -50, 3, 9, 1.2); fillInk(c, '#8a93a6', 1.2); // nose guard
    c.beginPath(); c.moveTo(1, -56); c.quadraticCurveTo(-6, -60, -7, -67); c.quadraticCurveTo(-2, -62, 4, -59); c.closePath(); fillInk(c, '#f3ead8', 1.4); // horn
    c.beginPath(); c.moveTo(-2, -48.5); c.lineTo(17, -49.5); inked(c, 1.6, '#3c3f4a');
    c.restore();
    // front leg
    limb(c, [[5, -16 + b], [6 + s * 3, -8], [6 + s * 5, -1]], 6.4, '#a8724e');
    ell(c, 7 + s * 5, -1.5, 6.4, 3.2); fillInk(c, '#5a4638', 1.6);
    c.save(); c.translate(0, b);
    // shield held forward
    c.save(); c.translate(17, -27);
    ell(c, 0, 0, 7.5, 15); fillInk(c, lin(c, -7, 0, 7, 0, ['#a06c42', '#7a4f2a', '#5e3a20']), 2.2);
    ell(c, 0, 0, 7.5, 15); c.lineWidth = 2.6; c.strokeStyle = '#8a93a6'; c.stroke(); ell(c, 0, 0, 8.8, 16.3); inked(c, 1.3);
    c.beginPath(); c.moveTo(-6, -6); c.lineTo(6.5, -6); c.moveTo(-6, 6); c.lineTo(6.5, 6); inked(c, 1, 'rgba(42,29,26,.4)');
    ell(c, 1, 0, 3, 4.4); fillInk(c, rad(c, 0, -1.5, 5, ['#f0f2f6', '#9aa2b4']), 1.3);
    c.restore();
    c.restore();
  },

  queen(c, ph) {
    c.save(); c.scale(2.2, 2.2);
    paintMothBody(c, ph, true);
    c.restore();
  },

  king(c, ph) {
    const s = Math.sin(ph * TAU); const b = bobOf('king', ph);
    c.save(); c.scale(1.9, 1.9);
    paintSkeleton(c, s, b, true);
    c.restore();
  },
};

function paintSkeleton(c, s, b, king) {
  const bone = '#efe6d2';
  // back leg
  limb(c, [[-2, -13 + b], [-3 - s * 2, -7], [-3 - s * 3.5, -1]], 1.9, '#d8ccb2');
  ell(c, -2 - s * 3.5, -1, 3, 1.6); fillInk(c, '#d8ccb2', 1.2);
  c.save(); c.translate(0, b);
  if (king) {
    // royal cape with ermine trim
    c.beginPath(); c.moveTo(-5, -30); c.bezierCurveTo(-16, -22, -17, -8, -16 + s, 0); c.lineTo(-11, -2 + s * 0.5); c.lineTo(-6, 0); c.lineTo(-1, -2); c.lineTo(5, -1); c.quadraticCurveTo(6, -18, 5, -30); c.closePath();
    fillInk(c, lin(c, -16, -30, 5, 0, ['#8a3aa8', '#5a2378', '#3a1550']), 1.5);
    c.beginPath(); c.moveTo(-6, -31); c.quadraticCurveTo(0, -27, 7, -31); c.quadraticCurveTo(0, -24, -6, -31); c.closePath(); fillInk(c, '#f8f4ea', 1.2);
    for (const [dx, dy] of [[-2, -29], [2.5, -28.5]]) { circ(c, dx, dy, 0.6); c.fillStyle = INK; c.fill(); }
  } else {
    // a round wooden shield on the back arm
    ell(c, -8, -19, 5, 6.5); fillInk(c, lin(c, -13, 0, -3, 0, ['#9a6a40', '#6e4428']), 1.5);
    circ(c, -8, -19, 1.4); fillInk(c, '#b9c0cc', 0.9);
  }
  // spine and pelvis
  c.beginPath(); c.moveTo(0, -18); c.lineTo(0, -11); inked(c, 3.4); c.beginPath(); c.moveTo(0, -18); c.lineTo(0, -11); inked(c, 1.8, bone);
  ell(c, 0, -11, 4.5, 2.4); fillInk(c, bone, 1.3);
  // ribs
  rr(c, -5.5, -24, 11, 9, 4); fillInk(c, king ? '#e6dcc4' : bone, 1.6);
  c.strokeStyle = 'rgba(42,29,26,.6)'; c.lineWidth = 1;
  for (let i = 0; i < 3; i++) { c.beginPath(); c.moveTo(-4, -21.5 + i * 2.6); c.quadraticCurveTo(0, -20.5 + i * 2.6, 4, -21.5 + i * 2.6); c.stroke(); }
  if (king) { for (const sx of [-5.5, 5.5]) { ell(c, sx, -23.5, 4, 2.6, sx * 0.05); fillInk(c, lin(c, sx - 4, 0, sx + 4, 0, ['#ffe58a', '#d8a530']), 1.2); } }
  c.restore();
  // front leg
  limb(c, [[2, -13 + b], [2.5 + s * 2, -7], [3 + s * 3.5, -1]], 1.9, bone);
  ell(c, 4 + s * 3.5, -1, 3, 1.6); fillInk(c, bone, 1.2);
  c.save(); c.translate(0, b);
  // skull
  circ(c, 2, -31, 7.5); fillInk(c, rad(c, 0, -34, 10, ['#fffaf0', '#efe6d2', '#c9bea4']), 1.8);
  rr(c, 0.5, -26.5, 7, 4, 1.6); fillInk(c, bone, 1.3);
  c.beginPath(); c.moveTo(2.5, -26.5); c.lineTo(2.5, -23); c.moveTo(4.8, -26.5); c.lineTo(4.8, -23); inked(c, 0.8, 'rgba(42,29,26,.6)');
  for (const ex of [0.5, 5.5]) { ell(c, ex, -32, 2.1, 2.5); c.fillStyle = king ? '#1a3a2a' : INK; c.fill(); }
  if (king) for (const ex of [0.5, 5.5]) { circ(c, ex, -32, 1.1); c.fillStyle = '#9dffc4'; c.fill(); }
  c.beginPath(); c.moveTo(-3, -36); c.quadraticCurveTo(-1, -34, -2, -32); inked(c, 0.8, 'rgba(42,29,26,.45)');
  if (king) {
    // tall crown with gems
    c.beginPath(); c.moveTo(-5, -36); c.lineTo(-6, -46); c.lineTo(-2.5, -41); c.lineTo(1.5, -49); c.lineTo(5, -41); c.lineTo(9, -46); c.lineTo(8.5, -36); c.quadraticCurveTo(2, -38, -5, -36); c.closePath();
    fillInk(c, lin(c, -6, -49, 9, -36, ['#fff2a8', '#ffd45e', '#c8902a']), 1.4);
    circ(c, 1.5, -40, 1.6); fillInk(c, '#4ee08a', 0.8);
    circ(c, -3.5, -39, 1); c.fillStyle = '#e0405a'; c.fill(); circ(c, 6.5, -39, 1); c.fill();
    for (const [px, py] of [[-6, -46], [1.5, -49], [9, -46]]) { circ(c, px, py, 1); fillInk(c, '#fff2a8', 0.7); }
  }
  // the weapon arm
  if (king) {
    limb(c, [[3, -22], [8, -19 + s], [10, -21]], 1.8, bone);
    c.beginPath(); c.moveTo(10, -5); c.lineTo(15, -48); inked(c, 4); c.beginPath(); c.moveTo(10, -5); c.lineTo(15, -48); inked(c, 2.2, '#e0b040');
    circ(c, 15.3, -51, 4); fillInk(c, rad(c, 14, -52, 5, ['#e8fff0', '#5ef0a0', '#1a8a50']), 1.4);
    c.beginPath(); c.moveTo(11.5, -48); c.quadraticCurveTo(15.3, -45, 19, -48); inked(c, 1.6, '#e0b040');
  } else {
    limb(c, [[3, -22], [8, -18 + s], [10, -20 + s]], 1.8, bone);
    c.save(); c.translate(10, -20 + s); c.rotate(-1.1 + s * 0.2);
    c.beginPath(); c.moveTo(0, 0); c.lineTo(13, 0); inked(c, 3.6); c.beginPath(); c.moveTo(0, 0); c.lineTo(13, 0); inked(c, 2, '#b8a07a');
    c.beginPath(); c.moveTo(2, -3); c.lineTo(2, 3); inked(c, 1.6, '#6e4428');
    c.restore();
  }
  c.restore();
}

function paintMothBody(c, ph, queen) {
  const flap = Math.sin(ph * TAU);
  const b = bobOf(queen ? 'queen' : 'moth', ph) / (queen ? 2.2 : 1);
  const lift = queen ? -40 : -32;
  c.save(); c.translate(0, lift + b);
  const wy = 0.18 + 0.82 * (0.5 + 0.5 * flap); // how open the wings are
  const wing = (front, near) => {
    c.save();
    c.translate(near ? -1 : 2, -2);
    c.rotate(near ? -0.15 : -0.35);
    c.scale(1, front ? wy : wy * 0.9);
    c.beginPath();
    if (front) { c.moveTo(1, 0); c.bezierCurveTo(4, -12, -2, -23, -11, -22); c.bezierCurveTo(-20, -21, -19, -8, -10, -3); c.quadraticCurveTo(-4, 0, 1, 0); }
    else { c.moveTo(0, 0); c.bezierCurveTo(-5, -10, -16, -11, -16, -4); c.quadraticCurveTo(-10, 2, 0, 0); }
    c.closePath();
    const cols = queen ? (near ? ['#ffd6f6', '#e070c8', '#6a2a8a'] : ['#c890d8', '#9a4aa8', '#40184e']) : (near ? ['#fbf4ff', '#dccbf0', '#9c86c0'] : ['#d8cbe8', '#b4a2cc', '#7a6a9a']);
    fillInk(c, rad(c, -4, -6, 22, cols), queen ? 1.4 : 1.3);
    if (front) {
      c.save(); c.clip();
      c.beginPath(); c.moveTo(0, 0); c.lineTo(-12, -19); c.moveTo(0, 0); c.lineTo(-16, -11); inked(c, 0.6, 'rgba(42,29,26,.35)');
      // eye spot
      circ(c, -9, -12, queen ? 4.2 : 3.6); c.fillStyle = queen ? '#7ff0ff' : '#f4c46a'; c.fill(); inked(c, 0.8);
      circ(c, -9, -12, queen ? 2.2 : 1.8); c.fillStyle = queen ? '#ffffff' : '#4a2e40'; c.fill();
      if (queen) { circ(c, -15, -18, 2); c.fillStyle = '#ffe0fa'; c.fill(); circ(c, -4, -18, 1.5); c.fillStyle = '#7ff0ff'; c.fill(); }
      // dusky edge
      c.beginPath(); c.moveTo(-11, -22); c.bezierCurveTo(-20, -21, -19, -8, -10, -3); inked(c, 3, queen ? 'rgba(60,20,80,.6)' : 'rgba(110,90,140,.5)');
      c.restore();
    } else if (queen) {
      // swallowtail
      c.beginPath(); c.moveTo(-14, -3); c.quadraticCurveTo(-22, 2, -26, 10); c.quadraticCurveTo(-18, 4, -10, 0); c.closePath(); fillInk(c, '#9a4aa8', 1.2);
      circ(c, -9, -4, 1.8); c.fillStyle = '#7ff0ff'; c.fill();
    }
    c.restore();
  };
  // far wings
  wing(false, false); wing(true, false);
  // abdomen and thorax
  ell(c, -6, 1, 7, 3.6, 0.1); fillInk(c, lin(c, -13, 0, 1, 0, queen ? ['#8a4aa0', '#d090d8'] : ['#9c8064', '#d6bc94']), 1.3);
  c.beginPath(); for (const x of [-9, -6, -3]) { c.moveTo(x, -2.2); c.quadraticCurveTo(x - 0.8, 1, x, 4.4); } inked(c, 0.8, 'rgba(42,29,26,.5)');
  ell(c, 1, -1, 5, 4.2); fillInk(c, queen ? '#f6eefc' : '#e6d6bc', 1.3);
  // fluffy collar
  for (let i = 0; i < 5; i++) { circ(c, 1 + Math.cos(i * 1.3) * 3.5, -1 + Math.sin(i * 1.3) * 3, 1.8); c.fillStyle = '#ffffff'; c.fill(); }
  // head with big eyes
  circ(c, 5.5, -2.5, 3.6); fillInk(c, queen ? '#d9a8e8' : '#c9ab84', 1.2);
  circ(c, 7, -3, 2); c.fillStyle = queen ? '#4a1a5a' : '#2a1d1a'; c.fill();
  circ(c, 7.5, -3.6, 0.7); c.fillStyle = '#fff'; c.fill();
  // feathery antennae
  for (const [ax, ay] of [[11, -12], [8.5, -13]]) {
    c.beginPath(); c.moveTo(5.5, -5.5); c.quadraticCurveTo(ax - 2, ay + 3, ax, ay); inked(c, 0.9);
    for (let i = 1; i <= 3; i++) { const tx = 5.5 + (ax - 5.5) * (i / 4); const ty = -5.5 + (ay + 5.5) * (i / 4); c.beginPath(); c.moveTo(tx, ty); c.lineTo(tx + 1.8, ty - 0.4); inked(c, 0.6); }
  }
  if (queen) {
    // crown
    c.beginPath(); c.moveTo(3, -5.5); c.lineTo(2.5, -10); c.lineTo(4.4, -8); c.lineTo(5.6, -11); c.lineTo(6.8, -8); c.lineTo(8.6, -10); c.lineTo(8, -5.5); c.closePath();
    fillInk(c, lin(c, 2, -11, 9, -5, ['#fff2a8', '#ffd45e', '#c8902a']), 0.9);
    circ(c, 5.6, -7.2, 0.8); c.fillStyle = '#7ff0ff'; c.fill();
  }
  // dangling legs
  c.beginPath(); for (const lx of [-1, 1.5, 3.5]) { c.moveTo(lx, 2.5); c.lineTo(lx - 1, 5.5 + Math.sin(ph * TAU + lx) * 0.6); } inked(c, 0.8);
  // near wings
  wing(false, true); wing(true, true);
  c.restore();
}

// Bits that fly off when things break.
function paintBone(c) {
  c.beginPath(); c.moveTo(-4, 0); c.lineTo(4, 0); inked(c, 3.6); c.beginPath(); c.moveTo(-4, 0); c.lineTo(4, 0); inked(c, 1.9, '#efe6d2');
  for (const x of [-4.5, 4.5]) for (const y of [-1.2, 1.2]) { circ(c, x, y, 1.4); fillInk(c, '#efe6d2', 0.8); }
}
function paintSkull(c) {
  circ(c, 0, 0, 5); fillInk(c, '#efe6d2', 1.4);
  rr(c, -1.5, 3, 5, 3, 1); fillInk(c, '#efe6d2', 1);
  for (const x of [-1.5, 2]) { ell(c, x, -0.5, 1.4, 1.7); c.fillStyle = INK; c.fill(); }
}
function paintHelmet(c) {
  c.beginPath(); c.moveTo(-8, 3); c.bezierCurveTo(-9, -8, 9, -8, 8, 3); c.closePath(); fillInk(c, lin(c, -8, -6, 8, 3, ['#d8dde6', '#8a93a6', '#5d6576']), 1.5);
  c.beginPath(); c.moveTo(-3, -4); c.quadraticCurveTo(-9, -7, -10, -12); c.quadraticCurveTo(-5, -8, 0, -6); c.closePath(); fillInk(c, '#f3ead8', 1.1);
}
function paintCrown(c) {
  c.beginPath(); c.moveTo(-6, 3); c.lineTo(-7, -6); c.lineTo(-3, -2); c.lineTo(0, -8); c.lineTo(3, -2); c.lineTo(7, -6); c.lineTo(6, 3); c.closePath();
  fillInk(c, lin(c, -7, -8, 7, 3, ['#fff2a8', '#ffd45e', '#c8902a']), 1.2);
  circ(c, 0, -0.5, 1.4); fillInk(c, '#4ee08a', 0.7);
}

// ---------------------------------------------------------------- the keep's pieces
function roundTower(c, x, top, r, h, cols) {
  c.beginPath(); c.moveTo(x - r, top); c.lineTo(x - r, top + h - 4); c.quadraticCurveTo(x, top + h + 6, x + r, top + h - 4); c.lineTo(x + r, top); c.closePath();
  fillInk(c, lin(c, x - r, 0, x + r, 0, cols), 2.4);
  c.save(); c.clip();
  c.strokeStyle = 'rgba(42,29,26,.22)'; c.lineWidth = 1.2;
  for (let yy = top + 10, i = 0; yy < top + h + 4; yy += 9, i++) {
    c.beginPath(); c.moveTo(x - r - 2, yy); c.quadraticCurveTo(x, yy + 5, x + r + 2, yy); c.stroke();
    for (let j = -2; j <= 2; j++) { const xx = x + j * (r / 2.4) + (i % 2) * (r / 4.8); c.beginPath(); c.moveTo(xx, yy + 2); c.lineTo(xx, yy + 8); c.stroke(); }
  }
  const sh = c.createLinearGradient(x, 0, x + r, 0); sh.addColorStop(0, 'rgba(40,20,60,0)'); sh.addColorStop(1, 'rgba(40,20,60,.22)');
  c.fillStyle = sh; c.fillRect(x, top, r + 2, h + 8);
  c.restore();
  // crenellated top
  ell(c, x, top, r + 2, 6); fillInk(c, cols[1], 2);
  for (let i = 0; i < 5; i++) { const a = 0.35 + (i / 4) * (Math.PI - 0.7); rr(c, x + Math.cos(a) * (r + 1) - 3.5, top + Math.sin(a) * 5 - 6, 7, 8, 1.6); fillInk(c, cols[0], 1.5); }
}
function cone(c, x, base, r, h) {
  c.beginPath(); c.moveTo(x - r, base + 2); c.quadraticCurveTo(x, base + 10, x + r, base + 2); c.quadraticCurveTo(x + r * 0.35, base - h * 0.45, x + 1.5, base - h); c.lineTo(x - 1.5, base - h); c.quadraticCurveTo(x - r * 0.35, base - h * 0.45, x - r, base + 2); c.closePath();
  fillInk(c, lin(c, x - r, 0, x + r, 0, ['#e8705a', '#b8423a', '#7e2a2a']), 2.4);
  c.save(); c.clip();
  for (let i = 0; i < 7; i++) {
    const yy = base - h + 12 + i * ((h - 6) / 7);
    const w = r * ((yy - (base - h)) / h) + 2;
    c.beginPath();
    for (let xx = x - w; xx < x + w; xx += 6) c.arc(xx + 3 + (i % 2) * 3, yy, 3, 0, Math.PI);
    inked(c, 1, 'rgba(42,29,26,.32)');
  }
  c.restore();
  circ(c, x, base - h - 1, 2.6); fillInk(c, '#ffd45e', 1.3);
}
function archWindow(c, x, y, w, h) {
  c.beginPath(); c.moveTo(x - w, y + h); c.lineTo(x - w, y); c.arc(x, y, w, Math.PI, 0); c.lineTo(x + w, y + h); c.closePath();
  fillInk(c, rad(c, x, y + h * 0.4, h, ['#fff4c0', '#ffc860', '#e08a30']), 1.8);
  c.beginPath(); c.moveTo(x, y - w); c.lineTo(x, y + h); c.moveTo(x - w, y + h * 0.35); c.lineTo(x + w, y + h * 0.35); inked(c, 1.2, '#6e4428');
}
function bricks(c, x, y, w, h) {
  c.strokeStyle = 'rgba(42,29,26,.22)'; c.lineWidth = 1.2;
  for (let yy = y + 10, i = 0; yy < y + h; yy += 11, i++) {
    c.beginPath(); c.moveTo(x, yy); c.lineTo(x + w, yy); c.stroke();
    for (let xx = x + (i % 2) * 9; xx < x + w; xx += 18) { c.beginPath(); c.moveTo(xx, yy); c.lineTo(xx, yy + 11); c.stroke(); }
  }
  const sh = c.createLinearGradient(0, y, 0, y + h); sh.addColorStop(0, 'rgba(255,240,210,.12)'); sh.addColorStop(1, 'rgba(40,20,60,.18)');
  c.fillStyle = sh; c.fillRect(x, y, w, h);
}
function miniLantern(c, x, y) {
  c.beginPath(); c.moveTo(x - 3, y - 4); c.lineTo(x + 3, y - 4); c.lineTo(x + 2, y - 7); c.lineTo(x - 2, y - 7); c.closePath(); fillInk(c, '#ffd45e', 1);
  rr(c, x - 3.5, y - 4, 7, 9, 2.5); fillInk(c, '#ffd45e', 1.2);
  rr(c, x - 2, y - 2.5, 4, 6, 1.5); c.fillStyle = '#9c2b2b'; c.fill();
}

// ---------------------------------------------------------------- decor painters
function oak(c, x, y, R) {
  shadow(c, x + 5, y + 15, 24, 8, 0.38);
  c.beginPath(); c.moveTo(x - 5, y + 15); c.quadraticCurveTo(x - 2, y + 2, x - 4, y - 6); c.lineTo(x + 4, y - 6); c.quadraticCurveTo(x + 2, y + 2, x + 6, y + 15); c.closePath();
  fillInk(c, lin(c, x - 5, 0, x + 6, 0, ['#8a5a34', '#5e3a20']), 2);
  const blobs = [[-11, -11, 12], [11, -12, 12], [0, -24, 14], [-4, -8, 11], [6, -6, 10]];
  const hue = R() < 0.5;
  const cols = hue ? ['#a8d06e', '#6a9e45', '#3f6e2c'] : ['#b6cf6a', '#76a03a', '#4a7226'];
  for (const [bx, by, br] of blobs) { circ(c, x + bx, y + by, br); c.lineWidth = 4.6; c.strokeStyle = INK; c.stroke(); }
  for (const [bx, by, br] of blobs) { circ(c, x + bx, y + by, br); c.fillStyle = rad(c, x + bx - br * 0.4, y + by - br * 0.5, br * 1.5, cols); c.fill(); }
  for (let i = 0; i < 9; i++) { const a = R() * TAU; const d = R() * 14; c.beginPath(); c.arc(x + Math.cos(a) * d, y - 14 + Math.sin(a) * d * 0.8, 3, Math.PI * 1.1, Math.PI * 1.9); inked(c, 1, 'rgba(42,29,26,.3)'); }
  for (let i = 0; i < 4; i++) { circ(c, x - 10 + R() * 18, y - 28 + R() * 14, 2); c.fillStyle = 'rgba(255,255,220,.35)'; c.fill(); }
  if (R() < 0.6) for (let i = 0; i < 3; i++) { circ(c, x - 8 + R() * 18, y - 20 + R() * 16, 1.6); fillInk(c, '#e0405a', 0.8); } // apples
  mushroom(c, x + 13, y + 15, 0.9);
}
function pine(c, x, y, R) {
  shadow(c, x + 5, y + 15, 18, 6.5, 0.38);
  rr(c, x - 2.5, y + 4, 5, 11, 1.5); fillInk(c, '#6e4428', 1.6);
  const cols = R() < 0.5 ? ['#5a9a62', '#2f6a48', '#1f4a34'] : ['#6aa06a', '#3a7450', '#24503a'];
  for (let i = 0; i < 3; i++) {
    const ty = y + 6 - i * 11; const w = 17 - i * 4;
    c.beginPath(); c.moveTo(x - w, ty); c.quadraticCurveTo(x - w * 0.3, ty - 6, x, ty - 19); c.quadraticCurveTo(x + w * 0.3, ty - 6, x + w, ty); c.quadraticCurveTo(x, ty + 4, x - w, ty); c.closePath();
    fillInk(c, lin(c, x - w, 0, x + w, 0, cols), 2);
    c.beginPath(); c.moveTo(x - w * 0.5, ty - 2); c.lineTo(x - w * 0.2, ty - 6); inked(c, 1, 'rgba(255,255,255,.2)');
  }
  if (R() < 0.5) mushroom(c, x - 12, y + 15, 0.8);
}
function birch(c, x, y, R) {
  shadow(c, x + 5, y + 15, 20, 7, 0.36);
  rr(c, x - 3, y - 16, 6, 31, 2.5); fillInk(c, '#f2ede2', 1.8);
  for (let i = 0; i < 5; i++) { c.beginPath(); c.moveTo(x - 3, y - 12 + i * 6); c.lineTo(x - 0.5, y - 12 + i * 6 + 0.6); inked(c, 1.2); }
  const blobs = [[-9, -20, 10], [8, -22, 10], [0, -30, 11], [0, -16, 9]];
  for (const [bx, by, br] of blobs) { circ(c, x + bx, y + by, br); c.lineWidth = 4.2; c.strokeStyle = INK; c.stroke(); }
  for (const [bx, by, br] of blobs) { circ(c, x + bx, y + by, br); c.fillStyle = rad(c, x + bx - 3, y + by - 4, br * 1.4, ['#e6e07a', '#b8c04e', '#7a9036']); c.fill(); }
  mushroom(c, x + 10, y + 14, 0.8);
}
function rocks(c, x, y, R) {
  shadow(c, x + 4, y + 12, 20, 6.5, 0.34);
  rockShape(c, x - 3, y + 2, 15, R);
  rockShape(c, x + 11, y + 9, 8, R);
  if (R() < 0.8) { ell(c, x - 4, y - 8, 7, 3, -0.3); c.fillStyle = '#7fae55'; c.fill(); inked(c, 1, 'rgba(42,29,26,.4)'); }
  mushroom(c, x - 15, y + 13, 0.85); mushroom(c, x - 10, y + 15, 0.6);
}
function rockShape(c, x, y, s, R) {
  c.beginPath(); c.moveTo(x - s, y + s * 0.55); c.quadraticCurveTo(x - s * 1.15, y - s * 0.4, x - s * 0.35, y - s * 0.7); c.quadraticCurveTo(x + s * 0.3, y - s * 1.05, x + s * 0.8, y - s * 0.4); c.quadraticCurveTo(x + s * 1.2, y + s * 0.15, x + s * 0.9, y + s * 0.55); c.closePath();
  fillInk(c, rad(c, x - s * 0.35, y - s * 0.5, s * 1.7, ['#d4d7de', '#9aa0ae', '#666b7a']), 2.1);
  c.beginPath(); c.moveTo(x - s * 0.2, y - s * 0.55); c.quadraticCurveTo(x + s * 0.05, y - s * 0.1, x - s * 0.1, y + s * 0.3); inked(c, 1.1, 'rgba(42,29,26,.4)');
}
function stump(c, x, y, R) {
  shadow(c, x + 3, y + 12, 17, 6, 0.34);
  c.beginPath(); c.moveTo(x - 11, y - 2); c.lineTo(x - 12, y + 9); c.quadraticCurveTo(x - 15, y + 13, x - 10, y + 12); c.quadraticCurveTo(x, y + 15, x + 10, y + 12); c.quadraticCurveTo(x + 15, y + 13, x + 12, y + 9); c.lineTo(x + 11, y - 2); c.closePath();
  fillInk(c, lin(c, x - 12, 0, x + 12, 0, ['#9a6a40', '#6e4428', '#4e2e18']), 2);
  ell(c, x, y - 2, 11, 4.4); fillInk(c, '#d8b07a', 1.8);
  ell(c, x, y - 2, 6.5, 2.4); inked(c, 0.9, 'rgba(110,68,40,.6)'); ell(c, x, y - 2, 2.6, 1); inked(c, 0.9, 'rgba(110,68,40,.6)');
  mushroom(c, x + 13, y + 12, 1); mushroom(c, x + 8, y + 14, 0.7); mushroom(c, x - 14, y + 13, 0.75);
  // a little axe resting in it
  c.beginPath(); c.moveTo(x - 3, y - 3); c.lineTo(x - 12, y - 16); inked(c, 3.4); c.beginPath(); c.moveTo(x - 3, y - 3); c.lineTo(x - 12, y - 16); inked(c, 1.8, '#a06c42');
  c.beginPath(); c.moveTo(x - 4, y - 3); c.lineTo(x + 3, y - 8); c.quadraticCurveTo(x + 4, y - 3, x + 1, y); c.closePath(); fillInk(c, '#b9c0cc', 1.3);
}
function pond(c, x, y, R) {
  ell(c, x, y + 1, 24, 15.5); c.fillStyle = '#7a6a48'; c.fill(); inked(c, 1.6, 'rgba(42,29,26,.55)');
  ell(c, x, y, 21, 13);
  fillInk(c, rad(c, x - 5, y - 4, 24, ['#8fd0e0', '#4a9ab8', '#2a5a80']), 1.8);
  c.save(); ell(c, x, y, 21, 13); c.clip();
  c.beginPath(); c.moveTo(x - 14, y - 4); c.quadraticCurveTo(x - 4, y - 7, x + 6, y - 5); inked(c, 1.2, 'rgba(255,255,255,.45)');
  c.restore();
  for (const [lx, ly, r] of [[x + 9, y + 4, 4.2], [x - 10, y + 5, 3.4]]) {
    c.beginPath(); c.arc(lx, ly, r, 0.5, TAU - 0.1); c.lineTo(lx, ly); c.closePath(); fillInk(c, '#5f9a45', 1.1);
  }
  flower(c, x + 9, y + 3, 1.6, '#f6b2c8');
  for (let i = 0; i < 5; i++) { // reeds and cattails
    const rx = x + 14 + i * 2.6; const ry = y - 6 + (i % 2) * 2;
    c.beginPath(); c.moveTo(rx, ry + 8); c.quadraticCurveTo(rx + 1, ry - 4, rx - 1 + i * 0.5, ry - 12); inked(c, 2.6); c.beginPath(); c.moveTo(rx, ry + 8); c.quadraticCurveTo(rx + 1, ry - 4, rx - 1 + i * 0.5, ry - 12); inked(c, 1.3, '#6f9e52');
    if (i % 2 === 0) { rr(c, rx - 1.6 + i * 0.5, ry - 13, 3.2, 6, 1.5); fillInk(c, '#7a4f2a', 1); }
  }
  stoneFlat(c, x - 20, y + 9, 4); stoneFlat(c, x - 16, y + 13, 3);
}
function mushroom(c, x, y, s) {
  rr(c, x - 1.4 * s, y - 5 * s, 2.8 * s, 5 * s, 1 * s); fillInk(c, '#f4ead8', 1);
  c.beginPath(); c.moveTo(x - 4.5 * s, y - 4 * s); c.quadraticCurveTo(x - 4 * s, y - 9.5 * s, x, y - 9.5 * s); c.quadraticCurveTo(x + 4 * s, y - 9.5 * s, x + 4.5 * s, y - 4 * s); c.closePath();
  fillInk(c, '#e0504a', 1.1);
  circ(c, x - 1.6 * s, y - 7 * s, 0.9 * s); c.fillStyle = '#fff'; c.fill(); circ(c, x + 1.8 * s, y - 6 * s, 0.7 * s); c.fill();
}
function clover(c, x, y, s, col, rot) {
  c.save(); c.translate(x, y); c.rotate(rot);
  for (let i = 0; i < 3; i++) { const a = (i * TAU) / 3; circ(c, Math.cos(a) * s, Math.sin(a) * s, s * 1.05); c.fillStyle = col; c.fill(); }
  circ(c, 0, 0, s * 0.5); c.fillStyle = 'rgba(220,240,180,.5)'; c.fill();
  c.restore();
}
function tuft(c, x, y, s, col) {
  c.strokeStyle = col; c.lineWidth = 1.3;
  for (let j = -1; j <= 1; j++) { c.beginPath(); c.moveTo(x + j * 1.8 * s, y); c.quadraticCurveTo(x + j * 2.6 * s, y - 4 * s, x + j * 4 * s + 0.6, y - (6 + Math.abs(j)) * s); c.stroke(); }
}
function flower(c, x, y, s, col) {
  for (let a = 0; a < 5; a++) { circ(c, x + Math.cos(a * 1.2566) * s * 1.3, y + Math.sin(a * 1.2566) * s * 1.3, s); c.fillStyle = col; c.fill(); }
  circ(c, x, y, s * 0.75); c.fillStyle = '#fff1a0'; c.fill();
}
function stone(c, x, y, s, R) {
  c.beginPath();
  const n = 6;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * TAU; const rr2 = s * (0.8 + R() * 0.3);
    const px = x + Math.cos(a) * rr2; const py = y + Math.sin(a) * rr2 * 0.62;
    if (i) c.lineTo(px, py); else c.moveTo(px, py);
  }
  c.closePath();
  fillInk(c, R() < 0.5 ? '#ddd0b2' : '#cbbd9c', 1.3);
  ell(c, x - s * 0.25, y - s * 0.2, s * 0.4, s * 0.18); c.fillStyle = 'rgba(255,255,255,.35)'; c.fill();
}
function stoneFlat(c, x, y, s) {
  ell(c, x, y, s, s * 0.6); fillInk(c, '#d2c4a4', 1.1);
}
function leaf(c, x, y, s, col, i) {
  c.save(); c.translate(x, y); c.rotate(i * 0.9);
  c.beginPath(); c.moveTo(0, 0); c.quadraticCurveTo(s, -s, 0, -s * 2); c.quadraticCurveTo(-s, -s, 0, 0); c.closePath();
  fillInk(c, col, 0.9);
  c.restore();
}

// Long soft bands of mist, painted once at half resolution.
function paintMist() {
  const cv = mk(W / 2, H / 2);
  const c = cv.getContext('2d');
  c.scale(0.5, 0.5);
  const rng = makeRng(5);
  for (let i = 0; i < 46; i++) {
    const x = rng.next() * W; const y = H * (0.15 + rng.next() * 0.85); const r = 40 + rng.next() * 90;
    c.save(); c.translate(x, y); c.scale(2.6, 0.55);
    const g = c.createRadialGradient(0, 0, 0, 0, 0, r);
    g.addColorStop(0, 'rgba(225,232,255,.55)'); g.addColorStop(1, 'rgba(225,232,255,0)');
    c.fillStyle = g; c.fillRect(-r, -r, r * 2, r * 2);
    // wrap so the band tiles left to right
    c.restore();
    if (x > W - r * 2.6) { c.save(); c.translate(x - W, y); c.scale(2.6, 0.55); const g2 = c.createRadialGradient(0, 0, 0, 0, 0, r); g2.addColorStop(0, 'rgba(225,232,255,.55)'); g2.addColorStop(1, 'rgba(225,232,255,0)'); c.fillStyle = g2; c.fillRect(-r, -r, r * 2, r * 2); c.restore(); }
    if (x < r * 2.6) { c.save(); c.translate(x + W, y); c.scale(2.6, 0.55); const g2 = c.createRadialGradient(0, 0, 0, 0, 0, r); g2.addColorStop(0, 'rgba(225,232,255,.55)'); g2.addColorStop(1, 'rgba(225,232,255,0)'); c.fillStyle = g2; c.fillRect(-r, -r, r * 2, r * 2); c.restore(); }
  }
  return cv;
}

// ---------------------------------------------------------------- drawing helpers
function mk(w, h) { const cv = document.createElement('canvas'); cv.width = Math.max(1, Math.ceil(w)); cv.height = Math.max(1, Math.ceil(h)); return cv; }
function inked(c, w = 2, col = INK) { c.lineWidth = w; c.strokeStyle = col; c.lineJoin = 'round'; c.lineCap = 'round'; c.stroke(); }
function fillInk(c, fill, w = 2) { c.fillStyle = fill; c.fill(); inked(c, w); }
function rr(c, x, y, w, h, r) { c.beginPath(); c.roundRect(x, y, w, h, r); }
function ell(c, x, y, rx, ry, rot = 0) { c.beginPath(); c.ellipse(x, y, Math.abs(rx), Math.abs(ry), rot, 0, TAU); }
function circ(c, x, y, r) { c.beginPath(); c.arc(x, y, Math.abs(r), 0, TAU); }
function shadow(c, x, y, rx, ry, a = 0.3) { ell(c, x, y, rx, ry); c.fillStyle = `rgba(24,16,36,${a})`; c.fill(); }
function lin(c, x0, y0, x1, y1, cols) {
  const g = c.createLinearGradient(x0, y0, x1, y1);
  cols.forEach((col, i) => g.addColorStop(i / (cols.length - 1), col));
  return g;
}
function rad(c, x, y, r, cols) {
  const g = c.createRadialGradient(x, y, 0, x, y, Math.max(0.01, r));
  cols.forEach((col, i) => g.addColorStop(i / (cols.length - 1), col));
  return g;
}
function star(c, x, y, R, r) {
  c.beginPath();
  for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5; const rr2 = i % 2 ? r : R; c.lineTo(x + Math.cos(a) * rr2, y + Math.sin(a) * rr2); }
  c.closePath();
}
// A flame: three layers, the outer one inked, flickering with time.
function flame(c, x, y, w, h, lean, t, seed, small = false) {
  const cols = ['#ff6a2a', '#ffb03a', '#fff2b0'];
  for (let i = 0; i < 3; i++) {
    const hh = h * (1 - i * 0.3) * (1 + Math.sin(t * 13 + seed + i * 2.1) * 0.1 + Math.sin(t * 23 + seed * 3) * 0.05);
    const ww = w * (1 - i * 0.3);
    const tip = x + lean * hh * 0.6 + Math.sin(t * 9 + seed + i) * ww * 0.35;
    c.beginPath(); c.moveTo(x - ww, y);
    c.bezierCurveTo(x - ww * 1.15, y - hh * 0.45, tip - ww * 0.35, y - hh * 0.7, tip, y - hh);
    c.bezierCurveTo(tip + ww * 0.35, y - hh * 0.7, x + ww * 1.15, y - hh * 0.45, x + ww, y);
    c.quadraticCurveTo(x, y + ww * 0.55, x - ww, y);
    c.closePath();
    c.fillStyle = cols[i]; c.fill();
    if (i === 0 && !small) inked(c, 1.3);
  }
}
function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
function hexRgb(hex) {
  const n = parseInt(String(hex).slice(1), 16) || 0xffffff;
  return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
}
function rnd(a, b) { return a + Math.random() * (b - a); }
function nearRoad(x, y, d) {
  const S = PATH.samples;
  for (let i = 0; i < S.length; i += 5) { const s = S[i]; if ((s.x - x) ** 2 + (s.y - y) ** 2 < d * d) return true; }
  return false;
}

// Paints one piece or monster into a small canvas (build cards, inspector, tonight list).
const ICON_FRAME = { goblin: [46, -22], wolf: [58, -18], skeleton: [50, -24], shade: [48, -22], moth: [48, -36], brute: [72, -34], queen: [150, -92], king: [128, -62] };
export function paintIcon(canvas, kind, lvl = 1) {
  const dpr = Math.min(2.5, window.devicePixelRatio || 1);
  const size = canvas.clientWidth || 54;
  canvas.width = Math.round(size * dpr); canvas.height = Math.round(size * dpr);
  const c = canvas.getContext('2d');
  c.lineCap = 'round'; c.lineJoin = 'round';
  const s = Object.create(Scene.prototype);
  s.t = 0.6; s.pfx = new Map(); s.mst = new Map(); s.noCache = true; s.cache = new Map(); s.sk = 1;
  if (PIECES[kind]) {
    const span = kind === 'bell' ? 86 : 74;
    const k = canvas.width / span;
    const cy = kind === 'bell' ? 22 : kind === 'brazier' ? 8 : 14;
    c.setTransform(k, 0, 0, k, canvas.width / 2, canvas.height / 2);
    s.drawPiece(c, { id: 0, kind, x: kind === 'lantern' ? -4 : 0, y: cy, lvl: clamp(lvl || 1, 1, 3), aim: -0.35, target: kind === 'brazier' ? 0 : 1, dimT: 0 });
  } else {
    const mk2 = MBOX[kind] ? kind : 'goblin';
    const [span, cy] = ICON_FRAME[mk2];
    const k = canvas.width / span;
    c.setTransform(k, 0, 0, k, canvas.width / 2, canvas.height / 2 - cy * k);
    paintMonster(c, mk2, 0.15);
  }
}
