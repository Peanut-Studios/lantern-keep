// The play area: a hand-painted storybook map drawn in vector shapes on a full-resolution canvas.
// It only draws. The game hands it its state and events.
// World units are 960x540; the canvas backing store matches the screen (device pixels).
import { WORLD, THEME, PIECES, MONSTERS, BLOCKED, KEEP } from './data.js';
import { PATH, GATE, tileX, tileY } from './logic.js';
import { makeRng } from './rng.js';

export const W = WORLD.w;
export const H = WORLD.h;
const T = WORLD.tile;
const INK = THEME.ink;
const TAU = Math.PI * 2;

export class Scene {
  constructor(canvas, floatersEl) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.floatersEl = floatersEl;
    this.k = 1; // device pixels per world unit
    this.css = 1; // css pixels per world unit
    this.t = 0;
    this.particles = [];
    this.flies = Array.from({ length: 26 }, (_, i) => ({ x: (i * 137) % W, y: (i * 71) % H, p: i * 1.7 }));
    this.shake = 0;
    this.darkness = THEME.dusk;
    this.face = new Map(); // monster id -> 1 (right) or -1 (left)
    this.fx = new Map(); // piece id -> {pop, recoil}
    this.hover = null; // {c, r, kind, ok}
    this.selected = 0;
    this.gateHit = 0;
    this.dark = document.createElement('canvas');
    this.resize(W, H);
  }

  resize(cssW, cssH) {
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(cssW * dpr);
    this.canvas.height = Math.round(cssH * dpr);
    this.dark.width = this.canvas.width;
    this.dark.height = this.canvas.height;
    this.k = this.canvas.width / W;
    this.css = cssW / W;
    this.bg = this.paintBackdrop();
  }

  // ---------------- events from the rules ----------------
  handle(events) {
    for (const e of events) {
      if (e.type === 'build' || e.type === 'upgrade') {
        this.fx.set(e.id, { pop: 1, recoil: 0 });
        for (let i = 0; i < 16; i++) this.spark(e.x, e.y, i % 2 ? '#fff1c4' : '#ffc36b', 1, 'dust');
      } else if (e.type === 'sell') {
        this.float(e.x, e.y - 30, `+${e.gold}`, 'gold');
        for (let i = 0; i < 14; i++) this.spark(e.x, e.y, '#d9c3a0', 1, 'dust');
      } else if (e.type === 'shoot') {
        const f = this.fx.get(e.id) || { pop: 0, recoil: 0 };
        f.recoil = 1;
        this.fx.set(e.id, f);
      } else if (e.type === 'hit') {
        for (let i = 0; i < 6; i++) this.spark(e.x, e.y - 12, '#fff4d6', 0.8);
      } else if (e.type === 'burst') {
        for (let i = 0; i < 22; i++) this.spark(e.x, e.y - 10, i % 3 ? '#c99bff' : '#ffffff', 1.4);
        this.particles.push({ ring: true, x: e.x, y: e.y - 6, r: 6, R: e.r, life: 0.35, max: 0.35 });
      } else if (e.type === 'kill') {
        this.float(e.x, e.y - 30, `+${e.gold}`, e.boss ? 'crit' : 'gold');
        const col = { goblin: '#8cc152', wolf: '#a3a7b5', skeleton: '#efe6d2', shade: '#9a7be0', king: '#ffd45e' }[e.kind];
        for (let i = 0; i < (e.boss ? 60 : 16); i++) this.spark(e.x, e.y - 12, i % 2 ? col : '#ffe9a8', e.boss ? 2 : 1.1);
        if (e.boss) this.shake = 14;
      } else if (e.type === 'leak') {
        this.float(GATE.x - 10, GATE.y - 40, `-${e.hearts} ♥`, 'hurt');
        this.shake = e.hearts > 1 ? 14 : 7;
        this.gateHit = 1;
      } else if (e.type === 'lose') {
        this.shake = 16;
      }
    }
  }

  spark(x, y, color, power, kind = 'spark') {
    const a = Math.random() * TAU;
    const sp = (40 + Math.random() * 110) * power;
    this.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 60, life: 0.4 + Math.random() * 0.5, max: 0.9, color, kind, size: kind === 'dust' ? 3 + Math.random() * 3 : 1.5 + Math.random() * 2 });
  }

  float(x, y, text, kind) {
    const el = document.createElement('div');
    el.className = `floater ${kind}`;
    el.textContent = text;
    el.style.left = `${x * this.css}px`;
    el.style.top = `${y * this.css}px`;
    this.floatersEl.appendChild(el);
    setTimeout(() => el.remove(), 950);
  }

  update(dt, game) {
    this.t += dt;
    const want = game.phase === 'night' || game.phase === 'lost' ? THEME.dark : THEME.dusk;
    this.darkness += (want - this.darkness) * Math.min(1, dt * 1.6);
    this.shake = Math.max(0, this.shake - dt * 40);
    this.gateHit = Math.max(0, this.gateHit - dt * 3);
    for (const f of this.fx.values()) { f.pop = Math.max(0, f.pop - dt * 3); f.recoil = Math.max(0, f.recoil - dt * 6); }
    for (const p of this.particles) {
      p.life -= dt;
      if (p.ring) continue;
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.vx *= 1 - dt * 2.5; p.vy = p.vy * (1 - dt * 2.5) + 260 * dt;
    }
    this.particles = this.particles.filter((p) => p.life > 0);
    for (const f of this.flies) {
      f.p += dt;
      f.x += Math.cos(f.p * 0.7) * 12 * dt + 6 * dt;
      f.y += Math.sin(f.p * 1.1) * 10 * dt;
      if (f.x > W + 10) f.x = -10;
    }
    for (const m of game.monsters) {
      const c = Math.cos(m.ang);
      if (Math.abs(c) > 0.3) this.face.set(m.id, c > 0 ? 1 : -1);
      else if (!this.face.has(m.id)) this.face.set(m.id, 1);
    }
  }

  // ---------------- the frame ----------------
  draw(game) {
    const c = this.ctx;
    const k = this.k;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const sx = this.shake ? (Math.random() - 0.5) * this.shake : 0;
    const sy = this.shake ? (Math.random() - 0.5) * this.shake : 0;
    c.setTransform(k, 0, 0, k, sx * k, sy * k);
    c.drawImage(this.bg, 0, 0, W, H);
    this.drawKeepFlags(c);

    // Selection and placement rings go under the pieces.
    if (this.hover && this.hover.c >= 0) this.drawHoverTile(c);

    // Everything that stands on the map, back to front.
    const things = [];
    for (const p of game.pieces) things.push({ y: p.y, f: () => this.drawPiece(c, p) });
    for (const m of game.monsters) things.push({ y: m.y, f: () => this.drawMonster(c, m) });
    things.sort((a, b) => a.y - b.y);
    for (const th of things) th.f();

    for (const s of game.shots) this.drawShot(c, s);
    this.drawParticles(c, false);

    // The night: darkness with holes cut by every light.
    this.drawDarkness(c, game);

    // Above the dark: eyes of monsters in the dark, glows, health bars, rings, UI marks.
    for (const m of game.monsters) if (!m.lit) this.drawEyes(c, m);
    this.drawGlows(c, game);
    this.drawParticles(c, true);
    this.drawFlies(c);
    for (const m of game.monsters) this.drawHp(c, m);
    for (const s of game.shots) if (s.kind === 'mage') this.drawOrbGlow(c, s);
    if (this.selected) { const p = game.piece(this.selected); if (p) this.drawRange(c, p.x, p.y, p, p.lvl, true); }
    if (this.hover && this.hover.c >= 0 && this.hover.kind) this.drawGhost(c, game);
  }

  // ---------------- darkness and light ----------------
  drawDarkness(c, game) {
    const d = this.dark.getContext('2d');
    const k = this.k;
    d.setTransform(1, 0, 0, 1, 0, 0);
    d.globalCompositeOperation = 'source-over';
    d.clearRect(0, 0, this.dark.width, this.dark.height);
    const [r, g, b] = THEME.night;
    d.fillStyle = `rgba(${r},${g},${b},${this.darkness})`;
    d.fillRect(0, 0, this.dark.width, this.dark.height);
    d.setTransform(k, 0, 0, k, 0, 0);
    d.globalCompositeOperation = 'destination-out';
    const lights = game.lightList.slice();
    if (this.hover && this.hover.kind === 'lantern' && this.hover.ok) {
      lights.push({ x: tileX(this.hover.c), y: tileY(this.hover.r), r: PIECES.lantern.light[0] * T, preview: true });
    }
    for (const l of lights) {
      const fl = l.preview ? 1 : 1 + Math.sin(this.t * 7 + l.x) * 0.012 + Math.sin(this.t * 13 + l.y) * 0.008;
      const R = l.r * fl * 1.06;
      const grad = d.createRadialGradient(l.x, l.y, 0, l.x, l.y, R);
      grad.addColorStop(0, 'rgba(0,0,0,1)');
      grad.addColorStop(0.78, `rgba(0,0,0,${l.preview ? 0.7 : 0.95})`);
      grad.addColorStop(0.94, 'rgba(0,0,0,0.35)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      d.fillStyle = grad;
      d.beginPath(); d.arc(l.x, l.y, R, 0, TAU); d.fill();
    }
    d.globalCompositeOperation = 'source-over';
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.drawImage(this.dark, 0, 0);
    c.restore();
  }

  drawGlows(c, game) {
    c.save();
    c.globalCompositeOperation = 'lighter';
    const night = Math.max(0, (this.darkness - 0.3) / 0.6);
    for (const l of game.lightList) {
      const isLamp = l.src === 'lantern' || l.src === 'keep';
      const R = isLamp ? l.r * 0.85 : l.r * 0.9;
      const a = (isLamp ? 0.2 : 0.1) * (0.6 + night * 0.6) * (1 + Math.sin(this.t * 9 + l.x) * 0.06);
      const grad = c.createRadialGradient(l.x, l.y - 18, 0, l.x, l.y - 18, R);
      grad.addColorStop(0, `rgba(${THEME.warm},${a})`);
      grad.addColorStop(0.5, `rgba(${THEME.warm},${a * 0.35})`);
      grad.addColorStop(1, `rgba(${THEME.warm},0)`);
      c.fillStyle = grad;
      c.beginPath(); c.arc(l.x, l.y - 18, R, 0, TAU); c.fill();
    }
    // Lantern flames and keep windows shine through the dark.
    for (const p of game.pieces) {
      if (p.kind !== 'lantern') continue;
      const lp = this.lanternPos(p);
      const grad = c.createRadialGradient(lp.x, lp.y, 0, lp.x, lp.y, 18 + p.lvl * 3);
      grad.addColorStop(0, 'rgba(255,236,170,0.9)');
      grad.addColorStop(0.3, 'rgba(255,190,90,0.45)');
      grad.addColorStop(1, 'rgba(255,150,60,0)');
      c.fillStyle = grad;
      c.beginPath(); c.arc(lp.x, lp.y, 18 + p.lvl * 3, 0, TAU); c.fill();
    }
    for (const [wx, wy] of this.windows) {
      const grad = c.createRadialGradient(wx, wy, 0, wx, wy, 14);
      grad.addColorStop(0, `rgba(255,214,130,${0.35 * night + 0.1})`);
      grad.addColorStop(1, 'rgba(255,170,80,0)');
      c.fillStyle = grad;
      c.beginPath(); c.arc(wx, wy, 14, 0, TAU); c.fill();
    }
    // Brazier fire at the gate.
    const bx = GATE.x + 6; const by = GATE.y - 52;
    const fg = c.createRadialGradient(bx, by, 0, bx, by, 26);
    fg.addColorStop(0, 'rgba(255,230,150,0.9)');
    fg.addColorStop(0.4, 'rgba(255,140,60,0.4)');
    fg.addColorStop(1, 'rgba(255,100,40,0)');
    c.fillStyle = fg;
    c.beginPath(); c.arc(bx, by, 26, 0, TAU); c.fill();
    c.restore();
    this.drawFlame(c, bx, by + 4, 1);
  }

  drawFlame(c, x, y, s) {
    const t = this.t;
    for (let i = 0; i < 3; i++) {
      const h = (16 - i * 4) * s * (1 + Math.sin(t * 14 + i * 2) * 0.12);
      const w = (7 - i * 2) * s;
      c.fillStyle = ['#ff7a2a', '#ffb347', '#fff0b0'][i];
      c.beginPath();
      c.moveTo(x - w, y);
      c.quadraticCurveTo(x - w, y - h * 0.5, x + Math.sin(t * 9 + i) * 2, y - h);
      c.quadraticCurveTo(x + w, y - h * 0.5, x + w, y);
      c.closePath();
      c.fill();
    }
  }

  drawFlies(c) {
    const vis = Math.max(0, (this.darkness - 0.35) / 0.5);
    if (!vis) return;
    c.save();
    c.globalCompositeOperation = 'lighter';
    for (const f of this.flies) {
      const a = (0.5 + Math.sin(f.p * 3) * 0.5) * vis * 0.8;
      const g = c.createRadialGradient(f.x, f.y, 0, f.x, f.y, 6);
      g.addColorStop(0, `rgba(220,255,150,${a})`);
      g.addColorStop(1, 'rgba(220,255,150,0)');
      c.fillStyle = g;
      c.beginPath(); c.arc(f.x, f.y, 6, 0, TAU); c.fill();
    }
    c.restore();
  }

  drawEyes(c, m) {
    const def = MONSTERS[m.kind];
    const f = this.face.get(m.id) || 1;
    const s = def.boss ? 1.8 : 1;
    const bob = this.bob(m);
    const ey = m.y - (m.kind === 'wolf' ? 17 : m.kind === 'shade' ? 20 : 22) * s + bob;
    const ex = m.x + (m.kind === 'wolf' ? 13 : 2) * f * s;
    c.save();
    c.globalCompositeOperation = 'lighter';
    const col = m.kind === 'shade' ? '160,230,255' : '255,90,60';
    for (const dx of [-3.2, 3.2]) {
      const x = ex + dx * s; const y = ey;
      const g = c.createRadialGradient(x, y, 0, x, y, 6 * s);
      g.addColorStop(0, `rgba(${col},0.95)`);
      g.addColorStop(0.35, `rgba(${col},0.35)`);
      g.addColorStop(1, `rgba(${col},0)`);
      c.fillStyle = g;
      c.beginPath(); c.arc(x, y, 6 * s, 0, TAU); c.fill();
    }
    c.restore();
  }

  // ---------------- pieces ----------------
  lanternPos(p) {
    const sway = Math.sin(this.t * 1.8 + p.id) * 0.12;
    const L = 9;
    return { x: p.x + 11 + Math.sin(sway) * L, y: p.y - 30 + Math.cos(sway) * L, sway };
  }

  drawPiece(c, p) {
    const f = this.fx.get(p.id) || { pop: 0, recoil: 0 };
    const sq = 1 + f.pop * 0.18;
    c.save();
    c.translate(p.x, p.y + 14);
    c.scale(1 / sq, sq);
    c.translate(-p.x, -(p.y + 14));
    shadow(c, p.x, p.y + 14, p.kind === 'lantern' ? 12 : 21, p.kind === 'lantern' ? 4 : 7);
    if (p.kind === 'lantern') this.drawLantern(c, p);
    else if (p.kind === 'archer') this.drawArcher(c, p, f);
    else this.drawMage(c, p, f);
    c.restore();
    this.drawLevel(c, p);
  }

  drawLevel(c, p) {
    for (let i = 0; i < p.lvl; i++) {
      const x = p.x - (p.lvl - 1) * 5 + i * 10; const y = p.y + 19;
      star(c, x, y, 4.2, 1.9);
      c.fillStyle = '#ffd45e'; c.fill();
      c.lineWidth = 1.4; c.strokeStyle = INK; c.stroke();
    }
  }

  drawLantern(c, p) {
    const x = p.x; const y = p.y;
    // post
    roundRect(c, x - 3, y - 34, 6, 48, 2.5);
    c.fillStyle = grad(c, x - 3, 0, x + 3, 0, ['#8a5a34', '#5e3a20']); c.fill(); inked(c, 1.8);
    roundRect(c, x - 6, y + 9, 12, 6, 2.5); c.fillStyle = '#6b6f7a'; c.fill(); inked(c, 1.6);
    // arm
    c.beginPath(); c.moveTo(x - 1, y - 33); c.quadraticCurveTo(x + 6, y - 38, x + 12, y - 33);
    c.lineWidth = 4.5; c.strokeStyle = INK; c.stroke();
    c.lineWidth = 2.2; c.strokeStyle = '#4a4e5a'; c.stroke();
    // the lantern itself, swinging
    const lp = this.lanternPos(p);
    const s = 0.9 + p.lvl * 0.12;
    c.beginPath(); c.moveTo(x + 11, y - 33); c.lineTo(lp.x, lp.y - 7 * s); c.lineWidth = 1.4; c.strokeStyle = INK; c.stroke();
    c.save();
    c.translate(lp.x, lp.y);
    c.rotate(-lp.sway);
    c.scale(s, s);
    roundRect(c, -6, -7, 12, 3, 1.5); c.fillStyle = '#3c3f4a'; c.fill(); inked(c, 1.3);
    roundRect(c, -5.5, -4, 11, 12, 3.5);
    const glass = c.createRadialGradient(0, 2, 0, 0, 2, 9);
    glass.addColorStop(0, '#fff6c8'); glass.addColorStop(0.5, '#ffc45a'); glass.addColorStop(1, '#e0782a');
    c.fillStyle = glass; c.fill(); inked(c, 1.4);
    c.beginPath(); c.moveTo(0, -4); c.lineTo(0, 8); c.lineWidth = 1; c.strokeStyle = 'rgba(42,29,26,.55)'; c.stroke();
    roundRect(c, -6, 7, 12, 3, 1.5); c.fillStyle = '#3c3f4a'; c.fill(); inked(c, 1.3);
    c.restore();
  }

  drawTowerBase(c, x, y, stone, top) {
    // round stone tower: body + rim, with stone courses
    c.beginPath();
    c.moveTo(x - 16, y - 18);
    c.lineTo(x - 18, y + 8);
    c.quadraticCurveTo(x, y + 16, x + 18, y + 8);
    c.lineTo(x + 16, y - 18);
    c.closePath();
    c.fillStyle = grad(c, x - 18, 0, x + 18, 0, stone); c.fill(); inked(c, 2);
    c.save(); c.clip();
    c.strokeStyle = 'rgba(42,29,26,.28)'; c.lineWidth = 1.2;
    for (let i = 0; i < 4; i++) {
      const yy = y - 12 + i * 7;
      c.beginPath(); c.moveTo(x - 20, yy); c.quadraticCurveTo(x, yy + 5, x + 20, yy); c.stroke();
      for (let j = 0; j < 3; j++) { const xx = x - 10 + j * 10 + (i % 2) * 5; c.beginPath(); c.moveTo(xx, yy + 2); c.lineTo(xx, yy + 7); c.stroke(); }
    }
    c.restore();
    c.beginPath(); c.ellipse(x, y - 18, 17, 6, 0, 0, TAU);
    c.fillStyle = top; c.fill(); inked(c, 2);
  }

  drawArcher(c, p, f) {
    const x = p.x; const y = p.y;
    this.drawTowerBase(c, x, y, ['#c9b79a', '#9c8a70', '#7a6a55'], '#8a5a34');
    // wooden rail
    c.beginPath(); c.ellipse(x, y - 18, 12, 4, 0, 0, TAU); c.fillStyle = '#6e4428'; c.fill();
    // the archer, facing the target
    const face = Math.cos(p.aim) >= 0 ? 1 : -1;
    const aim = face > 0 ? p.aim : Math.PI - p.aim; // angle in the mirrored frame
    const ax = Math.max(-0.9, Math.min(0.9, aim));
    c.save();
    c.translate(x, y - 20);
    c.scale(face, 1);
    // cloak
    c.beginPath(); c.moveTo(-8, 0); c.quadraticCurveTo(-9, -14, 0, -16); c.quadraticCurveTo(9, -14, 8, 0); c.closePath();
    c.fillStyle = grad(c, -8, 0, 8, 0, ['#5f9a45', '#3d6b2c']); c.fill(); inked(c, 1.8);
    // head + hood
    c.beginPath(); c.arc(0, -20, 6.5, 0, TAU); c.fillStyle = '#3d6b2c'; c.fill(); inked(c, 1.8);
    c.beginPath(); c.arc(2.2, -19.5, 4, 0, TAU); c.fillStyle = '#f2c79a'; c.fill();
    c.beginPath(); c.arc(4, -20.5, 0.9, 0, TAU); c.fillStyle = INK; c.fill();
    // bow
    c.save();
    c.translate(4, -11);
    c.rotate(ax);
    const pull = f.recoil > 0.5 ? 0 : 3 * (1 - f.recoil);
    c.beginPath(); c.arc(-2, 0, 11, -1.15, 1.15); c.lineWidth = 3.6; c.strokeStyle = INK; c.stroke();
    c.lineWidth = 2; c.strokeStyle = '#a0663a'; c.stroke();
    const ex = -2 + Math.cos(1.15) * 11; const ey = Math.sin(1.15) * 11;
    c.beginPath(); c.moveTo(ex, -ey); c.lineTo(-pull - 1, 0); c.lineTo(ex, ey); c.lineWidth = 0.9; c.strokeStyle = '#f3ead8'; c.stroke();
    if (f.recoil < 0.4) { c.beginPath(); c.moveTo(-pull - 1, 0); c.lineTo(12, 0); c.lineWidth = 1.6; c.strokeStyle = '#5e3a20'; c.stroke(); }
    c.restore();
    c.restore();
  }

  drawMage(c, p, f) {
    const x = p.x; const y = p.y;
    this.drawTowerBase(c, x, y, ['#9aa7c7', '#6f7da3', '#525e82'], '#4a3f6b');
    // glowing window
    roundRect(c, x - 3, y - 8, 6, 9, 3); c.fillStyle = '#c99bff'; c.fill(); inked(c, 1.4);
    const face = Math.cos(p.aim) >= 0 ? 1 : -1;
    const aim = face > 0 ? p.aim : Math.PI - p.aim;
    const ax = Math.max(-1, Math.min(1, aim));
    c.save();
    c.translate(x, y - 20);
    c.scale(face, 1);
    // robe
    c.beginPath(); c.moveTo(-9, 0); c.quadraticCurveTo(-6, -14, 0, -16); c.quadraticCurveTo(6, -14, 9, 0); c.closePath();
    c.fillStyle = grad(c, -9, 0, 9, 0, ['#8a5cd6', '#5a3796']); c.fill(); inked(c, 1.8);
    // face, beard, hat
    c.beginPath(); c.arc(1.5, -19, 4.5, 0, TAU); c.fillStyle = '#f2c79a'; c.fill(); inked(c, 1.4);
    c.beginPath(); c.moveTo(-2, -17); c.quadraticCurveTo(2, -8, 6, -17); c.closePath(); c.fillStyle = '#f4f1ea'; c.fill(); inked(c, 1.2);
    c.beginPath(); c.arc(3.5, -20, 0.9, 0, TAU); c.fillStyle = INK; c.fill();
    c.beginPath(); c.moveTo(-8, -21); c.quadraticCurveTo(0, -24, 9, -21); c.lineTo(-1 + Math.sin(this.t * 2) * 1.5, -36); c.closePath();
    c.fillStyle = grad(c, -8, 0, 9, 0, ['#6c44b8', '#43287a']); c.fill(); inked(c, 1.6);
    star(c, 1, -27, 2.2, 1); c.fillStyle = '#ffd45e'; c.fill();
    // staff toward the target
    c.save();
    c.translate(5, -9);
    c.rotate(ax - 0.5 - f.recoil * 0.3);
    c.beginPath(); c.moveTo(-6, 0); c.lineTo(16, 0); c.lineWidth = 3.4; c.strokeStyle = INK; c.stroke();
    c.lineWidth = 1.8; c.strokeStyle = '#8a5a34'; c.stroke();
    const glow = 3.2 + f.recoil * 2 + Math.sin(this.t * 5 + p.id) * 0.5;
    const g = c.createRadialGradient(17, 0, 0, 17, 0, glow * 2.2);
    g.addColorStop(0, '#ffffff'); g.addColorStop(0.35, '#d8b4ff'); g.addColorStop(1, 'rgba(160,100,255,0)');
    c.fillStyle = g; c.beginPath(); c.arc(17, 0, glow * 2.2, 0, TAU); c.fill();
    c.restore();
    c.restore();
  }

  // ---------------- monsters ----------------
  bob(m) { return -Math.abs(Math.sin(this.t * 9 + m.wob)) * 2.5; }

  drawMonster(c, m) {
    const def = MONSTERS[m.kind];
    const face = this.face.get(m.id) || 1;
    const fl = m.hitT > 0;
    shadow(c, m.x, m.y + 1, def.boss ? 24 : m.kind === 'wolf' ? 15 : 11, def.boss ? 7 : 4);
    c.save();
    c.translate(m.x, m.y + this.bob(m));
    c.scale(face, 1);
    if (def.boss) c.scale(1.8, 1.8);
    const step = Math.sin(this.t * 12 + m.wob);
    if (m.kind === 'goblin') this.goblin(c, step, fl);
    else if (m.kind === 'wolf') this.wolf(c, step, fl);
    else if (m.kind === 'skeleton') this.skeleton(c, step, fl, false);
    else if (m.kind === 'shade') this.shade(c, fl);
    else this.skeleton(c, step, fl, true);
    c.restore();
  }

  goblin(c, step, fl) {
    const C = (col) => (fl ? '#ffffff' : col);
    // feet
    for (const s of [-1, 1]) { c.beginPath(); c.ellipse(s * 4 + step * s * 1.5, -1.5, 3.5, 2.2, 0, 0, TAU); c.fillStyle = C('#3d5a22'); c.fill(); inked(c, 1.4); }
    // ears
    for (const s of [-1, 1]) {
      c.beginPath(); c.moveTo(s * 7, -19); c.quadraticCurveTo(s * 17, -24, s * 15, -16); c.quadraticCurveTo(s * 11, -15, s * 7, -14); c.closePath();
      c.fillStyle = C('#7fb446'); c.fill(); inked(c, 1.5);
    }
    // body
    c.beginPath(); c.ellipse(0, -12, 10, 11.5, 0, 0, TAU);
    c.fillStyle = fl ? '#fff' : radial(c, -3, -17, 14, ['#a8d468', '#6e9f3a', '#4c7a26']); c.fill(); inked(c, 2);
    // loincloth
    c.beginPath(); c.moveTo(-8, -6); c.quadraticCurveTo(0, -3, 8, -6); c.lineTo(6, -2); c.quadraticCurveTo(0, 0, -6, -2); c.closePath();
    c.fillStyle = C('#8a5a34'); c.fill(); inked(c, 1.2);
    // eyes looking forward
    for (const ex of [-0.5, 5]) { c.beginPath(); c.ellipse(ex, -15, 2.8, 3.2, 0, 0, TAU); c.fillStyle = '#fffbe8'; c.fill(); inked(c, 1); c.beginPath(); c.arc(ex + 1.2, -14.8, 1.3, 0, TAU); c.fillStyle = INK; c.fill(); }
    // grin
    c.beginPath(); c.moveTo(0, -9); c.quadraticCurveTo(4, -6.5, 7.5, -9.5); c.lineWidth = 1.3; c.strokeStyle = INK; c.stroke();
    c.beginPath(); c.moveTo(5.5, -8.6); c.lineTo(6.3, -6.8); c.lineTo(7, -8.9); c.fillStyle = '#fffbe8'; c.fill();
  }

  wolf(c, step, fl) {
    const C = (col) => (fl ? '#ffffff' : col);
    // legs
    for (const [lx, ph] of [[-9, 0], [-5, 1], [6, 1], [10, 0]]) {
      const sw = Math.sin(this.t * 16 + ph * Math.PI) * 2.5;
      roundRect(c, lx + sw - 1.6, -8, 3.2, 8, 1.5); c.fillStyle = C('#5d6170'); c.fill(); inked(c, 1.2);
    }
    // tail
    c.beginPath(); c.moveTo(-12, -13); c.quadraticCurveTo(-22, -16 + step * 2, -21, -24); c.quadraticCurveTo(-17, -17, -11, -10);
    c.fillStyle = C('#8a8ea0'); c.fill(); inked(c, 1.5);
    // body
    c.beginPath(); c.ellipse(-1, -12, 13, 7, -0.05, 0, TAU);
    c.fillStyle = fl ? '#fff' : radial(c, 0, -16, 15, ['#c4c7d4', '#8a8ea0', '#6a6e80']); c.fill(); inked(c, 2);
    // head
    c.beginPath(); c.ellipse(12, -17, 7, 6, 0, 0, TAU);
    c.fillStyle = fl ? '#fff' : radial(c, 11, -20, 8, ['#d4d7e2', '#9a9eb0']); c.fill(); inked(c, 1.8);
    // ears
    for (const ex of [8, 12]) { c.beginPath(); c.moveTo(ex, -21); c.lineTo(ex + 2, -28); c.lineTo(ex + 4.5, -21.5); c.closePath(); c.fillStyle = C('#8a8ea0'); c.fill(); inked(c, 1.3); }
    // snout
    c.beginPath(); c.moveTo(16, -19); c.quadraticCurveTo(24, -17, 23, -14); c.quadraticCurveTo(19, -12, 15, -13.5); c.closePath();
    c.fillStyle = C('#e4e6ee'); c.fill(); inked(c, 1.4);
    c.beginPath(); c.arc(22.6, -16.2, 1.4, 0, TAU); c.fillStyle = INK; c.fill();
    c.beginPath(); c.arc(14.5, -18.5, 1.3, 0, TAU); c.fillStyle = fl ? INK : '#ffcf3a'; c.fill();
  }

  skeleton(c, step, fl, king) {
    const C = (col) => (fl ? '#ffffff' : col);
    const bone = C('#efe6d2');
    if (king) {
      // cape
      c.beginPath(); c.moveTo(-6, -20); c.quadraticCurveTo(-15, -8, -13 + step, 0); c.lineTo(9, 0); c.quadraticCurveTo(10, -10, 6, -20); c.closePath();
      c.fillStyle = fl ? '#fff' : grad(c, -13, 0, 9, 0, ['#5a2a7a', '#8a3a9a']); c.fill(); inked(c, 1.4);
    }
    // legs
    for (const s of [-1, 1]) { c.beginPath(); c.moveTo(s * 2.5, -9); c.lineTo(s * 3.5 + step * s * 2, -1); c.lineWidth = 3.6; c.strokeStyle = INK; c.stroke(); c.lineWidth = 1.8; c.strokeStyle = bone; c.stroke(); }
    // ribs
    roundRect(c, -5.5, -19, 11, 10, 4); c.fillStyle = bone; c.fill(); inked(c, 1.6);
    c.strokeStyle = 'rgba(42,29,26,.6)'; c.lineWidth = 1;
    for (let i = 0; i < 3; i++) { c.beginPath(); c.moveTo(-4, -16.5 + i * 2.8); c.lineTo(4, -16.5 + i * 2.8); c.stroke(); }
    // arm with a rusty blade or scepter
    c.beginPath(); c.moveTo(3, -16); c.lineTo(9, -12 + step); c.lineWidth = 3.4; c.strokeStyle = INK; c.stroke(); c.lineWidth = 1.6; c.strokeStyle = bone; c.stroke();
    if (king) {
      c.beginPath(); c.moveTo(9, -4); c.lineTo(11, -26); c.lineWidth = 3.4; c.strokeStyle = INK; c.stroke(); c.lineWidth = 1.8; c.strokeStyle = C('#d8a530'); c.stroke();
      c.beginPath(); c.arc(11.2, -27.5, 2.8, 0, TAU); c.fillStyle = C('#e0405a'); c.fill(); inked(c, 1.2);
    } else {
      c.beginPath(); c.moveTo(9, -12 + step); c.lineTo(15, -21 + step); c.lineWidth = 3.4; c.strokeStyle = INK; c.stroke(); c.lineWidth = 2; c.strokeStyle = C('#a88a6a'); c.stroke();
    }
    // skull
    c.beginPath(); c.arc(1, -26, 7.5, 0, TAU);
    c.fillStyle = fl ? '#fff' : radial(c, -1, -29, 9, ['#fffaf0', '#efe6d2', '#c9bea4']); c.fill(); inked(c, 1.8);
    roundRect(c, -1.5, -21, 7, 4, 1.5); c.fillStyle = bone; c.fill(); inked(c, 1.3);
    for (const ex of [0, 5]) { c.beginPath(); c.ellipse(ex, -26.5, 2, 2.4, 0, 0, TAU); c.fillStyle = INK; c.fill(); }
    if (king) {
      c.beginPath(); c.moveTo(-6, -31); c.lineTo(-6, -38); c.lineTo(-3, -34); c.lineTo(1, -40); c.lineTo(4, -34); c.lineTo(8, -38); c.lineTo(8, -31); c.closePath();
      c.fillStyle = fl ? '#fff' : grad(c, -6, -40, 8, -31, ['#ffe58a', '#d8a530']); c.fill(); inked(c, 1.3);
      c.beginPath(); c.arc(1, -33.5, 1.3, 0, TAU); c.fillStyle = C('#e0405a'); c.fill();
    }
  }

  shade(c, fl) {
    const t = this.t;
    c.save();
    c.globalAlpha = 0.92;
    c.beginPath();
    c.moveTo(0, -30);
    c.bezierCurveTo(12, -30, 12, -14, 11, -4);
    for (let i = 0; i <= 4; i++) { const x = 11 - i * 5.5; c.lineTo(x, -2 + Math.sin(t * 10 + i * 1.7) * 2.5 * (i % 2 ? 1 : -0.4)); }
    c.bezierCurveTo(-12, -14, -12, -30, 0, -30);
    c.fillStyle = fl ? '#fff' : radial(c, 2, -24, 18, ['#8b6cc9', '#4b3381', '#221640']); c.fill(); inked(c, 1.8);
    c.restore();
    // trailing wisps
    c.beginPath(); c.moveTo(-10, -14); c.quadraticCurveTo(-18, -12 + Math.sin(t * 6) * 3, -22, -16); c.lineWidth = 2; c.strokeStyle = 'rgba(139,108,201,.5)'; c.stroke();
    for (const ex of [-1, 5]) { c.beginPath(); c.ellipse(ex, -20, 1.8, 2.8, 0, 0, TAU); c.fillStyle = '#c6f4ff'; c.fill(); }
  }

  drawHp(c, m) {
    if (m.hp >= m.maxHp) return;
    const def = MONSTERS[m.kind];
    const w = def.boss ? 56 : 24; const y = m.y - (def.boss ? 82 : 40);
    roundRect(c, m.x - w / 2 - 1.5, y - 1.5, w + 3, 7, 3.5); c.fillStyle = 'rgba(30,20,20,.85)'; c.fill();
    roundRect(c, m.x - w / 2, y, Math.max(2, (w * m.hp) / m.maxHp), 4, 2);
    c.fillStyle = m.hp / m.maxHp > 0.5 ? '#8fdc5a' : m.hp / m.maxHp > 0.25 ? '#ffc94a' : '#ff6a5a'; c.fill();
  }

  // ---------------- shots and particles ----------------
  drawShot(c, s) {
    c.save();
    c.translate(s.x, s.y);
    c.rotate(s.ang || 0);
    if (s.kind === 'archer') {
      c.beginPath(); c.moveTo(-10, 0); c.lineTo(6, 0); c.lineWidth = 3; c.strokeStyle = INK; c.stroke();
      c.lineWidth = 1.5; c.strokeStyle = '#c08a58'; c.stroke();
      c.beginPath(); c.moveTo(9, 0); c.lineTo(4, -3); c.lineTo(4, 3); c.closePath(); c.fillStyle = '#e8ecf4'; c.fill(); inked(c, 1);
      c.beginPath(); c.moveTo(-10, 0); c.lineTo(-13, -3); c.moveTo(-10, 0); c.lineTo(-13, 3); c.lineWidth = 1.6; c.strokeStyle = '#f4f1ea'; c.stroke();
    } else {
      for (let i = 1; i <= 4; i++) { c.beginPath(); c.arc(-i * 5, 0, 5 - i, 0, TAU); c.fillStyle = `rgba(200,150,255,${0.5 - i * 0.1})`; c.fill(); }
      c.beginPath(); c.arc(0, 0, 5.5, 0, TAU); c.fillStyle = radial(c, -1.5, -1.5, 6, ['#ffffff', '#d8b4ff', '#8a5cd6']); c.fill(); inked(c, 1.4);
    }
    c.restore();
  }

  drawOrbGlow(c, s) {
    c.save();
    c.globalCompositeOperation = 'lighter';
    const g = c.createRadialGradient(s.x, s.y, 0, s.x, s.y, 22);
    g.addColorStop(0, 'rgba(210,170,255,0.6)'); g.addColorStop(1, 'rgba(160,100,255,0)');
    c.fillStyle = g; c.beginPath(); c.arc(s.x, s.y, 22, 0, TAU); c.fill();
    c.restore();
  }

  drawParticles(c, glowing) {
    c.save();
    if (glowing) c.globalCompositeOperation = 'lighter';
    for (const p of this.particles) {
      const a = Math.min(1, p.life / 0.3);
      if (p.ring) {
        if (!glowing) continue;
        const k = 1 - p.life / p.max;
        c.beginPath(); c.ellipse(p.x, p.y, p.r + (p.R - p.r) * k, (p.r + (p.R - p.r) * k) * 0.6, 0, 0, TAU);
        c.lineWidth = 4 * (1 - k) + 1; c.strokeStyle = `rgba(200,150,255,${(1 - k) * 0.9})`; c.stroke();
        continue;
      }
      if ((p.kind === 'spark') !== glowing) continue;
      c.globalAlpha = a * (glowing ? 0.9 : 0.75);
      c.fillStyle = p.color;
      c.beginPath(); c.arc(p.x, p.y, p.size * (glowing ? 1 : 1.2), 0, TAU); c.fill();
    }
    c.restore();
  }

  // ---------------- placement ----------------
  drawHoverTile(c) {
    const { c: tc, r: tr, ok, kind } = this.hover;
    if (!kind) return;
    const x = tc * T; const y = WORLD.top + tr * T;
    roundRect(c, x + 3, y + 3, T - 6, T - 6, 9);
    c.fillStyle = ok ? 'rgba(160,255,140,.18)' : 'rgba(255,90,80,.2)'; c.fill();
    c.lineWidth = 2.5; c.setLineDash([6, 5]); c.lineDashOffset = -this.t * 20;
    c.strokeStyle = ok ? 'rgba(220,255,200,.85)' : 'rgba(255,140,120,.9)'; c.stroke();
    c.setLineDash([]);
  }

  drawGhost(c, game) {
    const { c: tc, r: tr, ok, kind } = this.hover;
    if (!ok) return;
    const p = { id: -1, kind, x: tileX(tc), y: tileY(tr), lvl: 1, aim: Math.PI };
    c.save();
    c.globalAlpha = 0.6;
    if (kind === 'lantern') this.drawLantern(c, p);
    else if (kind === 'archer') this.drawArcher(c, p, { recoil: 0 });
    else this.drawMage(c, p, { recoil: 0 });
    c.restore();
    this.drawRange(c, p.x, p.y, p, 1, false);
  }

  drawRange(c, x, y, p, lvl, solid) {
    const def = PIECES[p.kind];
    const r = (p.kind === 'lantern' ? def.light[lvl - 1] : def.range[lvl - 1]) * T;
    c.save();
    c.beginPath(); c.arc(x, y, r, 0, TAU);
    c.fillStyle = p.kind === 'lantern' ? 'rgba(255,210,120,.07)' : 'rgba(170,220,255,.08)'; c.fill();
    c.lineWidth = 2.5; c.setLineDash(solid ? [] : [10, 7]); c.lineDashOffset = -this.t * 18;
    c.strokeStyle = p.kind === 'lantern' ? 'rgba(255,214,140,.85)' : 'rgba(190,230,255,.85)'; c.stroke();
    c.restore();
  }

  // ---------------- the painted map (cached) ----------------
  paintBackdrop() {
    const cv = document.createElement('canvas');
    cv.width = this.canvas.width; cv.height = this.canvas.height;
    const c = cv.getContext('2d');
    c.setTransform(this.k, 0, 0, this.k, 0, 0);
    const rng = makeRng(11);
    // meadow
    c.fillStyle = grad(c, 0, 0, W, H, [THEME.grass[2], THEME.grass[1], THEME.grass[0]]);
    c.fillRect(0, 0, W, H);
    for (let i = 0; i < 70; i++) {
      const x = rng.next() * W; const y = rng.next() * H; const r = 30 + rng.next() * 80;
      const col = THEME.grass[rng.int(0, 4)];
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, hexA(col, 0.45)); g.addColorStop(1, hexA(col, 0));
      c.fillStyle = g; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill();
    }
    // grass strokes
    c.lineCap = 'round';
    for (let i = 0; i < 520; i++) {
      const x = rng.next() * W; const y = rng.next() * H;
      c.strokeStyle = hexA(THEME.grass[rng.int(rng.next() < 0.5 ? 0 : 3, 4)], 0.75); c.lineWidth = 1.4;
      for (let j = -1; j <= 1; j++) { c.beginPath(); c.moveTo(x + j * 2, y); c.quadraticCurveTo(x + j * 3, y - 4, x + j * 4 + 1, y - 6 - rng.next() * 3); c.stroke(); }
    }
    // road: soft edge, sand, light center, pebbles
    const line = PATH.line;
    const stroke = (w, col) => {
      c.beginPath(); c.moveTo(line[0].x, line[0].y);
      for (const p of line) c.lineTo(p.x, p.y);
      c.lineTo(GATE.x + 20, GATE.y);
      c.lineJoin = 'round'; c.lineCap = 'round'; c.lineWidth = w; c.strokeStyle = col; c.stroke();
    };
    stroke(46, 'rgba(40,60,30,.35)');
    stroke(40, THEME.roadEdge);
    stroke(34, THEME.road);
    stroke(16, hexA(THEME.roadLight, 0.55));
    for (let i = 0; i < PATH.samples.length; i += 7) {
      const s = PATH.samples[i];
      const off = (rng.next() - 0.5) * 26;
      c.beginPath(); c.ellipse(s.x - Math.sin(s.ang) * off, s.y + Math.cos(s.ang) * off, 1.5 + rng.next() * 2, 1 + rng.next() * 1.4, rng.next() * 3, 0, TAU);
      c.fillStyle = rng.next() < 0.5 ? '#a9845a' : '#ead2a0'; c.fill();
    }
    // flowers
    for (let i = 0; i < 90; i++) {
      const x = rng.next() * W; const y = rng.next() * H;
      if (nearRoad(x, y, 30)) continue;
      const col = THEME.flowers[rng.int(0, 3)];
      for (let a = 0; a < 5; a++) { c.beginPath(); c.arc(x + Math.cos(a * 1.256) * 2.2, y + Math.sin(a * 1.256) * 2.2, 1.6, 0, TAU); c.fillStyle = col; c.fill(); }
      c.beginPath(); c.arc(x, y, 1.2, 0, TAU); c.fillStyle = '#fff3b0'; c.fill();
    }
    // trees and rocks on blocked tiles
    BLOCKED.forEach(([bc, br], i) => {
      const x = tileX(bc); const y = tileY(br);
      if (i % 3 === 2) rock(c, x, y, rng); else tree(c, x, y, rng);
    });
    this.paintKeep(c);
    // soft vignette
    const v = c.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, W * 0.62);
    v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(20,10,30,.35)');
    c.fillStyle = v; c.fillRect(0, 0, W, H);
    return cv;
  }

  paintKeep(c) {
    const x0 = KEEP.c0 * T; const y0 = WORLD.top + KEEP.r0 * T;
    const x1 = (KEEP.c1 + 1) * T; const y1 = WORLD.top + (KEEP.r1 + 1) * T;
    shadow(c, (x0 + x1) / 2 + 6, y1 - 8, 56, 14);
    const stone = ['#d8cbb2', '#b3a385', '#8d7d62'];
    // curtain wall
    roundRect(c, x0 + 8, y0 + 64, x1 - x0 - 4, y1 - y0 - 84, 6);
    c.fillStyle = grad(c, x0, 0, x1, 0, stone); c.fill(); inked(c, 2.4);
    c.save(); c.clip();
    c.strokeStyle = 'rgba(42,29,26,.25)'; c.lineWidth = 1.3;
    for (let yy = y0 + 72, i = 0; yy < y1; yy += 12, i++) {
      c.beginPath(); c.moveTo(x0, yy); c.lineTo(x1, yy); c.stroke();
      for (let xx = x0 + (i % 2) * 10; xx < x1; xx += 20) { c.beginPath(); c.moveTo(xx, yy); c.lineTo(xx, yy + 12); c.stroke(); }
    }
    c.restore();
    // crenels
    for (let xx = x0 + 10; xx < x1 - 6; xx += 16) { roundRect(c, xx, y0 + 56, 10, 11, 2); c.fillStyle = stone[1]; c.fill(); inked(c, 2); }
    // two round towers with red cones
    this.windows = [];
    for (const [tx, ty, h] of [[x0 + 26, y0 + 40, 96], [x1 - 16, y0 + 10, 130]]) {
      roundRect(c, tx - 17, ty, 34, h, 10);
      c.fillStyle = grad(c, tx - 17, 0, tx + 17, 0, stone); c.fill(); inked(c, 2.4);
      c.beginPath(); c.moveTo(tx - 22, ty + 4); c.quadraticCurveTo(tx, ty + 12, tx + 22, ty + 4); c.lineTo(tx + 2, ty - 44); c.quadraticCurveTo(tx, ty - 47, tx - 2, ty - 44); c.closePath();
      c.fillStyle = grad(c, tx - 22, 0, tx + 22, 0, ['#e0604a', '#b23a32', '#7e2626']); c.fill(); inked(c, 2.4);
      roundRect(c, tx - 4, ty + 22, 8, 13, 4); c.fillStyle = '#ffcf6a'; c.fill(); inked(c, 1.6);
      this.windows.push([tx, ty + 28]);
      this.flagAt = this.flagAt || [];
      this.flagAt.push([tx, ty - 45]);
    }
    // gate facing the road
    const gx = GATE.x + 2; const gy = GATE.y;
    c.beginPath(); c.moveTo(gx - 2, gy + 22); c.lineTo(gx - 2, gy - 8); c.quadraticCurveTo(gx + 16, gy - 34, gx + 34, gy - 8); c.lineTo(gx + 34, gy + 22); c.closePath();
    c.fillStyle = '#4a2e1c'; c.fill(); inked(c, 2.4);
    c.strokeStyle = 'rgba(255,220,160,.25)'; c.lineWidth = 1.4;
    for (let i = 1; i < 4; i++) { c.beginPath(); c.moveTo(gx - 2 + i * 9, gy - 14); c.lineTo(gx - 2 + i * 9, gy + 22); c.stroke(); }
    // brazier stand
    c.beginPath(); c.moveTo(gx + 2, gy - 36); c.lineTo(gx + 14, gy - 36); c.lineTo(gx + 10, gy - 44); c.lineTo(gx + 6, gy - 44); c.closePath();
    roundRect(c, gx - 4, gy - 48, 20, 8, 3); c.fillStyle = '#3c3f4a'; c.fill(); inked(c, 1.8);
  }

  drawKeepFlags(c) {
    for (const [fx, fy] of this.flagAt || []) {
      c.beginPath(); c.moveTo(fx, fy); c.lineTo(fx, fy - 20); c.lineWidth = 2; c.strokeStyle = INK; c.stroke();
      c.beginPath(); c.moveTo(fx, fy - 20);
      for (let i = 0; i <= 6; i++) c.lineTo(fx + i * 3.5, fy - 20 + Math.sin(this.t * 5 - i * 0.8) * 2 * (i / 6) + i * 0.3);
      for (let i = 6; i >= 0; i--) c.lineTo(fx + i * 3.5, fy - 12 + Math.sin(this.t * 5 - i * 0.8) * 2 * (i / 6) - i * 0.3);
      c.closePath(); c.fillStyle = '#ffd45e'; c.fill(); inked(c, 1.4);
    }
    if (this.gateHit) {
      c.save(); c.globalAlpha = this.gateHit * 0.5;
      const g = c.createRadialGradient(GATE.x + 16, GATE.y, 0, GATE.x + 16, GATE.y, 50);
      g.addColorStop(0, '#ff5a4a'); g.addColorStop(1, 'rgba(255,90,74,0)');
      c.fillStyle = g; c.beginPath(); c.arc(GATE.x + 16, GATE.y, 50, 0, TAU); c.fill();
      c.restore();
    }
  }
}

// ---------------- drawing helpers ----------------
function inked(c, w = 2) { c.lineWidth = w; c.strokeStyle = INK; c.lineJoin = 'round'; c.stroke(); }
function roundRect(c, x, y, w, h, r) { c.beginPath(); c.roundRect(x, y, w, h, r); }
function shadow(c, x, y, rx, ry) { c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, TAU); c.fillStyle = 'rgba(20,14,30,.32)'; c.fill(); }
function grad(c, x0, y0, x1, y1, cols) {
  const g = c.createLinearGradient(x0, y0, x1, y1);
  cols.forEach((col, i) => g.addColorStop(i / (cols.length - 1), col));
  return g;
}
function radial(c, x, y, r, cols) {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  cols.forEach((col, i) => g.addColorStop(i / (cols.length - 1), col));
  return g;
}
function star(c, x, y, R, r) {
  c.beginPath();
  for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5; const rr = i % 2 ? r : R; c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
  c.closePath();
}
function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
function nearRoad(x, y, d) {
  for (let i = 0; i < PATH.samples.length; i += 6) { const s = PATH.samples[i]; if ((s.x - x) ** 2 + (s.y - y) ** 2 < d * d) return true; }
  return false;
}
function tree(c, x, y, rng) {
  shadow(c, x + 4, y + 14, 22, 8);
  c.beginPath(); c.moveTo(x - 4, y + 14); c.quadraticCurveTo(x - 2, y, x - 3, y - 6); c.lineTo(x + 3, y - 6); c.quadraticCurveTo(x + 2, y, x + 4, y + 14); c.closePath();
  c.fillStyle = '#6e4428'; c.fill(); inked(c, 2);
  const blobs = [[-9, -12, 12], [9, -12, 12], [0, -22, 14], [0, -10, 12]];
  const hue = rng.int(0, 1);
  for (const [bx, by, br] of blobs) { c.beginPath(); c.arc(x + bx, y + by, br, 0, TAU); c.lineWidth = 4.4; c.strokeStyle = INK; c.stroke(); }
  for (const [bx, by, br] of blobs) {
    c.beginPath(); c.arc(x + bx, y + by, br, 0, TAU);
    c.fillStyle = radial(c, x + bx - br * 0.4, y + by - br * 0.5, br * 1.4, hue ? ['#9bc76a', '#5f9a45', '#3d6b2c'] : ['#a8c86a', '#6c9a3a', '#466e26']); c.fill();
  }
  for (let i = 0; i < 4; i++) { c.beginPath(); c.arc(x - 8 + rng.next() * 16, y - 24 + rng.next() * 14, 1.8, 0, TAU); c.fillStyle = 'rgba(255,255,220,.35)'; c.fill(); }
}
function rock(c, x, y, rng) {
  shadow(c, x + 3, y + 10, 18, 6);
  c.beginPath(); c.moveTo(x - 16, y + 9); c.quadraticCurveTo(x - 18, y - 6, x - 6, y - 10); c.quadraticCurveTo(x + 4, y - 16, x + 12, y - 6); c.quadraticCurveTo(x + 19, y + 2, x + 14, y + 9); c.closePath();
  c.fillStyle = radial(c, x - 5, y - 8, 24, ['#c6c9d2', '#8d92a0', '#646876']); c.fill(); inked(c, 2.2);
  c.beginPath(); c.moveTo(x - 4, y - 8); c.quadraticCurveTo(x, y - 2, x - 2, y + 4); c.lineWidth = 1.2; c.strokeStyle = 'rgba(42,29,26,.4)'; c.stroke();
  if (rng.next() < 0.7) { c.beginPath(); c.ellipse(x + 8, y - 6, 5, 3, -0.4, 0, TAU); c.fillStyle = '#7fae55'; c.fill(); }
}

// Paints one piece or monster into a small canvas (build cards, inspector, tonight list).
export function paintIcon(canvas, kind, lvl = 1) {
  const dpr = Math.min(2.5, window.devicePixelRatio || 1);
  const size = canvas.clientWidth || 54;
  canvas.width = Math.round(size * dpr); canvas.height = Math.round(size * dpr);
  const c = canvas.getContext('2d');
  const p = Object.create(Scene.prototype);
  p.t = 0.6; p.fx = new Map(); p.face = new Map();
  const boss = MONSTERS[kind] && MONSTERS[kind].boss;
  const span = PIECES[kind] ? 66 : boss ? 84 : 44; // world units shown across the icon
  const k = canvas.width / span;
  c.setTransform(k, 0, 0, k, canvas.width / 2, canvas.height / 2);
  if (PIECES[kind]) p.drawPiece(c, { id: 0, kind, x: kind === 'lantern' ? -4 : 0, y: 10, lvl, aim: -0.35 });
  else p.drawMonster(c, { id: 0, kind, x: kind === 'wolf' ? -3 : 0, y: boss ? 36 : 17, ang: 0, wob: 0, hitT: 0 });
}
