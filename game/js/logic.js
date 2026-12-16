// The rules of Lantern Keep. Pure logic: no DOM, runs in Node for the playtest.
// Place lanterns to light the road and towers to shoot inside that light.
// A tower never shoots a monster that stands in the dark.
import { WORLD, RULES, ROAD, KEEP, BLOCKED, PIECES, MONSTERS, NIGHTS } from './data.js';
import { makeRng } from './rng.js';

const T = WORLD.tile;
export const tileX = (c) => c * T + T / 2;
export const tileY = (r) => WORLD.top + r * T + T / 2;
export const tileAt = (x, y) => [Math.floor(x / T), Math.floor((y - WORLD.top) / T)];

// ---- the road: a polyline with rounded corners, sampled every 2 units ----
const SAMPLE = 2;
function buildRoad() {
  const pts = ROAD.map(([c, r]) => ({ x: tileX(c), y: tileY(r) }));
  const R = T / 2;
  const line = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1]; const p = pts[i]; const b = pts[i + 1];
    const da = norm(p.x - a.x, p.y - a.y); const db = norm(b.x - p.x, b.y - p.y);
    const s = { x: p.x - da.x * R, y: p.y - da.y * R };
    const e = { x: p.x + db.x * R, y: p.y + db.y * R };
    for (let k = 0; k <= 8; k++) { // quadratic curve through the corner
      const t = k / 8;
      line.push({ x: (1 - t) ** 2 * s.x + 2 * (1 - t) * t * p.x + t * t * e.x, y: (1 - t) ** 2 * s.y + 2 * (1 - t) * t * p.y + t * t * e.y });
    }
  }
  line.push(pts[pts.length - 1]);
  const samples = [];
  let carry = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i]; const b = line[i + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    for (let d = carry; d < len; d += SAMPLE) samples.push({ x: a.x + Math.cos(ang) * d, y: a.y + Math.sin(ang) * d, ang });
    carry = SAMPLE - ((len - carry) % SAMPLE || SAMPLE);
  }
  const last = line[line.length - 1];
  samples.push({ x: last.x, y: last.y, ang: 0 });
  return { line, samples, length: (samples.length - 1) * SAMPLE };
}
function norm(x, y) { const l = Math.hypot(x, y) || 1; return { x: x / l, y: y / l }; }

export const PATH = buildRoad();
export function pathAt(d) {
  const i = Math.max(0, Math.min(PATH.samples.length - 1, Math.floor(d / SAMPLE)));
  return PATH.samples[i];
}

// Tiles the road covers, the keep's tiles and the blocked tiles.
const key = (c, r) => `${c},${r}`;
export const ROAD_TILES = new Set();
for (let i = 0; i < ROAD.length - 1; i++) {
  const [c0, r0] = ROAD[i]; const [c1, r1] = ROAD[i + 1];
  const steps = Math.max(Math.abs(Math.floor(c1) - Math.floor(c0)), Math.abs(r1 - r0));
  for (let s = 0; s <= steps; s++) {
    const c = Math.floor(c0 + ((Math.floor(c1) - Math.floor(c0)) * s) / (steps || 1));
    const r = Math.round(r0 + ((r1 - r0) * s) / (steps || 1));
    if (c >= 0) ROAD_TILES.add(key(c, r));
  }
}
export const BLOCKED_TILES = new Set(BLOCKED.map(([c, r]) => key(c, r)));
export const isKeepTile = (c, r) => c >= KEEP.c0 && c <= KEEP.c1 && r >= KEEP.r0 && r <= KEEP.r1;
export const GATE = { x: KEEP.c0 * T, y: tileY(7) };

export class Game {
  constructor(seed = 0) {
    this.rng = makeRng(seed);
    this.gold = RULES.startGold;
    this.hearts = RULES.hearts;
    this.night = 0; // nights survived; the coming (or running) night is night + 1
    this.phase = 'dusk'; // dusk (build) | night | won | lost
    this.over = false;
    this.won = false;
    this.pieces = [];
    this.monsters = [];
    this.shots = [];
    this.queue = [];
    this.spawnT = 0;
    this.duskT = RULES.firstDusk; // dusk countdown: the night starts by itself at 0
    this.elapsed = 0;
    this.kills = 0;
    this.leaks = 0;
    this.nextId = 1;
    this.events = [];
    this.lightList = [];
    this.refreshLights();
  }

  get nightNo() { return Math.min(RULES.nights, this.night + 1); }
  get score() { return this.kills + 25 * this.night + (this.won ? 10 * this.hearts : 0); }

  // ---------- light ----------
  refreshLights() {
    const L = [{ x: GATE.x + 10, y: GATE.y, r: RULES.keepLight * T, src: 'keep' }];
    for (const p of this.pieces) {
      const r = p.kind === 'lantern' ? PIECES.lantern.light[p.lvl - 1] * T : RULES.glow * T;
      L.push({ x: p.x, y: p.y, r, src: p.kind, id: p.id });
    }
    this.lightList = L;
  }

  isLit(x, y) {
    for (const l of this.lightList) { const dx = x - l.x; const dy = y - l.y; if (dx * dx + dy * dy <= l.r * l.r) return true; }
    return false;
  }

  // ---------- building ----------
  canBuild(c, r) {
    if (this.over) return false;
    if (c < 0 || r < 0 || c >= WORLD.cols || r >= WORLD.rows) return false;
    if (ROAD_TILES.has(key(c, r)) || BLOCKED_TILES.has(key(c, r)) || isKeepTile(c, r)) return false;
    return !this.pieces.some((p) => p.c === c && p.r === r);
  }

  pieceAt(c, r) { return this.pieces.find((p) => p.c === c && p.r === r) || null; }
  piece(id) { return this.pieces.find((p) => p.id === id) || null; }
  upCost(p) { return p.lvl >= 3 ? null : PIECES[p.kind].up[p.lvl - 1]; }
  sellValue(p) { return Math.floor(p.spent * RULES.sellBack); }

  build(kind, c, r) {
    const def = PIECES[kind];
    if (!def || def.soon || !this.canBuild(c, r) || this.gold < def.cost) return null;
    this.gold -= def.cost;
    const p = { id: this.nextId++, kind, c, r, x: tileX(c), y: tileY(r), lvl: 1, spent: def.cost, cd: 0.3, aim: Math.PI, target: 0, fired: 0 };
    this.pieces.push(p);
    this.refreshLights();
    this.events.push({ type: 'build', id: p.id, kind, x: p.x, y: p.y });
    return p;
  }

  upgrade(id) {
    const p = this.piece(id);
    if (!p || this.over) return false;
    const cost = this.upCost(p);
    if (cost == null || this.gold < cost) return false;
    this.gold -= cost;
    p.spent += cost;
    p.lvl += 1;
    this.refreshLights();
    this.events.push({ type: 'upgrade', id: p.id, kind: p.kind, lvl: p.lvl, x: p.x, y: p.y });
    return true;
  }

  sell(id) {
    const p = this.piece(id);
    if (!p || this.over) return false;
    const back = this.sellValue(p);
    this.gold += back;
    this.pieces = this.pieces.filter((q) => q !== p);
    this.refreshLights();
    this.events.push({ type: 'sell', id, kind: p.kind, gold: back, x: p.x, y: p.y });
    return true;
  }

  // ---------- nights ----------
  startNight() {
    if (this.phase !== 'dusk') return false;
    const n = this.nightNo;
    const list = [];
    for (const [kind, count] of NIGHTS[n - 1]) for (let i = 0; i < count; i++) if (!MONSTERS[kind].boss) list.push(kind);
    for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(this.rng.next() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
    for (const [kind] of NIGHTS[n - 1]) if (MONSTERS[kind].boss) list.splice(Math.floor(list.length / 3), 0, kind);
    this.queue = list;
    this.spawnT = 0.4;
    this.phase = 'night';
    this.events.push({ type: 'nightStart', night: n });
    return true;
  }

  spawn(kind) {
    const def = MONSTERS[kind];
    const hp = Math.round(def.hp * RULES.hpScale(this.nightNo));
    const s = pathAt(0);
    this.monsters.push({ id: this.nextId++, kind, hp, maxHp: hp, d: 0, x: s.x, y: s.y, ang: s.ang, lit: false, hitT: 0, wob: this.rng.next() * 6.28, lane: (this.rng.next() - 0.5) * 12 });
  }

  // ---------- the clock ----------
  step(dt) {
    this.events = [];
    if (this.over) return;
    this.elapsed += dt;
    if (this.phase === 'dusk') {
      this.duskT -= dt;
      if (this.duskT <= 0) this.startNight();
      return;
    }

    if (this.queue.length) {
      this.spawnT -= dt;
      if (this.spawnT <= 0) {
        this.spawn(this.queue.shift());
        this.spawnT = RULES.spawnGap * (0.7 + this.rng.next() * 0.6);
      }
    }

    for (const m of this.monsters) {
      const def = MONSTERS[m.kind];
      m.lit = this.isLit(m.x, m.y);
      const sp = def.speed * (def.dark && !m.lit ? RULES.darkSpeed : 1);
      m.d += sp * dt;
      m.hitT = Math.max(0, m.hitT - dt);
      const s = pathAt(m.d);
      m.x = s.x - Math.sin(s.ang) * m.lane;
      m.y = s.y + Math.cos(s.ang) * m.lane;
      m.ang = s.ang;
      if (m.d >= PATH.length) {
        m.hp = 0; m.leaked = true;
        const cost = def.hearts || 1;
        this.hearts = Math.max(0, this.hearts - cost);
        this.leaks += 1;
        this.events.push({ type: 'leak', kind: m.kind, hearts: cost, x: m.x, y: m.y });
      }
    }

    for (const p of this.pieces) {
      if (p.kind === 'lantern') continue;
      const def = PIECES[p.kind];
      p.cd -= dt;
      const range = def.range[p.lvl - 1] * T;
      let best = null;
      for (const m of this.monsters) {
        if (m.hp <= 0 || !m.lit) continue;
        if ((m.x - p.x) ** 2 + (m.y - p.y) ** 2 > range * range) continue;
        if (!best || m.d > best.d) best = m;
      }
      p.target = best ? best.id : 0;
      if (!best) continue;
      p.aim = Math.atan2(best.y - p.y, best.x - p.x);
      if (p.cd > 0) continue;
      p.cd = def.rate[p.lvl - 1];
      p.fired = this.elapsed;
      const sy = p.y - 22;
      this.shots.push({ kind: p.kind, x: p.x, y: sy, target: best.id, tx: best.x, ty: best.y, dmg: def.dmg[p.lvl - 1], speed: def.speed, splash: (def.splash || 0) * T, lvl: p.lvl });
      this.events.push({ type: 'shoot', kind: p.kind, id: p.id, x: p.x, y: sy });
    }

    for (const s of this.shots) {
      const t = this.monsters.find((m) => m.id === s.target && m.hp > 0);
      if (t) { s.tx = t.x; s.ty = t.y; }
      const dx = s.tx - s.x; const dy = s.ty - s.y;
      const dist = Math.hypot(dx, dy);
      s.ang = Math.atan2(dy, dx);
      if (dist <= s.speed * dt + 2) {
        s.done = true;
        if (s.splash) {
          for (const m of this.monsters) if (m.hp > 0 && (m.x - s.tx) ** 2 + (m.y - s.ty) ** 2 <= s.splash * s.splash) this.hurt(m, s.dmg);
          this.events.push({ type: 'burst', x: s.tx, y: s.ty, r: s.splash });
        } else if (t) {
          this.hurt(t, s.dmg);
          this.events.push({ type: 'hit', x: s.tx, y: s.ty, ang: s.ang });
        }
      } else {
        s.x += (dx / dist) * s.speed * dt;
        s.y += (dy / dist) * s.speed * dt;
      }
    }
    this.shots = this.shots.filter((s) => !s.done);
    this.monsters = this.monsters.filter((m) => m.hp > 0);

    if (this.hearts <= 0) {
      this.phase = 'lost'; this.over = true;
      this.events.push({ type: 'lose' });
      return;
    }
    if (!this.queue.length && !this.monsters.length) {
      const n = this.nightNo;
      this.night += 1;
      this.shots = [];
      if (n >= RULES.nights) {
        this.phase = 'won'; this.over = true; this.won = true;
        this.events.push({ type: 'win' });
      } else {
        const bonus = RULES.dawnGold(n);
        this.gold += bonus;
        this.phase = 'dusk';
        this.duskT = RULES.duskTime;
        this.events.push({ type: 'dawn', night: n, gold: bonus });
      }
    }
  }

  hurt(m, dmg) {
    m.hp -= dmg;
    m.hitT = 0.12;
    if (m.hp <= 0) {
      const def = MONSTERS[m.kind];
      this.gold += def.gold;
      this.kills += 1;
      this.events.push({ type: 'kill', kind: m.kind, x: m.x, y: m.y, gold: def.gold, boss: !!def.boss });
    }
  }
}
