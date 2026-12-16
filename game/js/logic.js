// The rules of Lantern Keep. Pure logic: no DOM, runs in Node for the playtest.
// Place lanterns to light the road and towers to shoot inside that light.
// A tower never shoots a monster that stands in the dark.
//
// Rule decisions (v2):
// - Armor (brutes, the Bone King) blunts arrows only: damage - armor, at least 1 per hit.
//   Mage magic (PIECES.mage.pierce) and brazier fire ignore armor.
// - A bell slows lit monsters in its range; bosses feel RULES.bossSlow of it. The strongest
//   active slow wins, a new ring refreshes the timer.
// - A brazier is a light (its light radius) and burns every monster inside that light,
//   lit or not (its own light lights them anyway).
// - A moth inside a lantern's current light keeps that lantern dimmed (dimT); dim lights
//   shrink to RULES.dimLight. Boss and regular monster health both scale with the night.
// - Blessings are taken once each; the offer never repeats a blessing already taken.
import { WORLD, RULES, ROAD, KEEP, BLOCKED, PIECES, MONSTERS, NIGHTS, BLESSINGS } from './data.js';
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
    this.blessings = []; // blessing ids taken, in order
    this.offer = null; // null, or blessing ids waiting for a pick (dusk waits)
    this.lightList = [];
    this.refreshLights();
  }

  get nightNo() { return Math.min(RULES.nights, this.night + 1); }
  get score() { return this.kills + 25 * this.night + (this.won ? 10 * this.hearts : 0); }
  has(blessing) { return this.blessings.includes(blessing); }

  // ---------- piece stats (with blessings) ----------
  // Light radius of a piece in world units (lanterns: dimmed by moths; others: their glow).
  lightOf(p) {
    if (p.kind === 'lantern') {
      return PIECES.lantern.light[p.lvl - 1] * T * (this.has('bright') ? 1.2 : 1) * (p.dimT > 0 ? RULES.dimLight : 1);
    }
    const glow = RULES.glow * T * (this.has('hearth') ? 1.35 : 1);
    if (p.kind === 'brazier') return Math.max(glow, PIECES.brazier.light[p.lvl - 1] * T);
    return glow;
  }
  // Reach of a piece in world units: attack/ring range, or for lanterns and braziers their light.
  range(p) {
    const def = PIECES[p.kind];
    if (!def.range) return this.lightOf(p);
    return def.range[p.lvl - 1] * T * (this.has('eyes') ? 1.12 : 1);
  }
  dmgOf(p) {
    const d = PIECES[p.kind].dmg;
    if (!d) return 0;
    const mul = p.kind === 'archer' && this.has('fletching') ? 1.25 : p.kind === 'brazier' && this.has('embers') ? 1.4 : 1;
    return d[p.lvl - 1] * mul;
  }

  // ---------- light ----------
  refreshLights() {
    const L = [{ x: GATE.x + 10, y: GATE.y, r: RULES.keepLight * T * (this.has('hearth') ? 1.35 : 1), src: 'keep' }];
    const lamps = [];
    for (const p of this.pieces) {
      p.lightR = this.lightOf(p);
      L.push({ x: p.x, y: p.y, r: p.lightR, src: p.kind, id: p.id });
      if (p.kind === 'lantern') lamps.push(p);
    }
    this.lightList = L;
    this.lamps = lamps;
    this.lightsDirty = false;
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
    if (!def || !this.canBuild(c, r) || this.gold < def.cost) return null;
    this.gold -= def.cost;
    const p = { id: this.nextId++, kind, c, r, x: tileX(c), y: tileY(r), lvl: 1, spent: def.cost, cd: 0.3, aim: Math.PI, target: 0, fired: 0, dimT: 0 };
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

  // ---------- blessings ----------
  makeOffer() {
    const pool = Object.keys(BLESSINGS).filter((id) => !this.has(id));
    this.offer = this.rng.pickDistinct(pool, RULES.blessChoices);
    if (!this.offer.length) { this.offer = null; return; }
    this.events.push({ type: 'offer', ids: this.offer.slice() });
  }

  choose(id) {
    if (!this.offer || !this.offer.includes(id) || this.over) return false;
    this.offer = null;
    this.blessings.push(id);
    if (id === 'walls') this.hearts += 5;
    if (id === 'tithe') this.gold += 80;
    this.refreshLights(); // bright, hearth
    this.events.push({ type: 'bless', id });
    return true;
  }

  // ---------- nights ----------
  startNight() {
    if (this.phase !== 'dusk' || this.offer) return false;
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

  spawn(kind, d = 0) {
    const def = MONSTERS[kind];
    const hp = Math.round(def.hp * RULES.hpScale(this.nightNo));
    const s = pathAt(d);
    const m = {
      id: this.nextId++, kind, hp, maxHp: hp, d, x: s.x, y: s.y, ang: s.ang, lit: false, hitT: 0,
      wob: this.rng.next() * 6.28, lane: (this.rng.next() - 0.5) * (def.flying ? 22 : 12),
      slowT: 0, slow: 0, burnT: 0, armT: 0,
    };
    if (kind === 'queen') m.callT = RULES.queenCall * 0.6;
    this.monsters.push(m);
    return m;
  }

  // ---------- the clock ----------
  step(dt) {
    this.events = [];
    if (this.over) return;
    this.elapsed += dt;
    if (this.phase === 'dusk') {
      if (!this.offer) {
        this.duskT -= dt;
        if (this.duskT <= 0) this.startNight();
      }
      return;
    }

    if (this.queue.length) {
      this.spawnT -= dt;
      if (this.spawnT <= 0) {
        this.spawn(this.queue.shift());
        this.spawnT = RULES.spawnGap * (0.7 + this.rng.next() * 0.6);
      }
    }

    this.stepMoths(dt);
    if (this.lightsDirty) this.refreshLights();

    let moths = 0;
    for (const m of this.monsters) {
      const def = MONSTERS[m.kind];
      if (m.kind === 'moth') moths++;
      m.lit = this.isLit(m.x, m.y);
      m.hitT = Math.max(0, m.hitT - dt);
      m.burnT = Math.max(0, m.burnT - dt);
      m.armT = Math.max(0, m.armT - dt);
      if (m.slowT > 0) { m.slowT = Math.max(0, m.slowT - dt); if (m.slowT === 0) m.slow = 0; }
      const sp = def.speed * (def.dark && !m.lit ? RULES.darkSpeed : 1) * (m.slowT > 0 ? 1 - m.slow : 1);
      m.d += sp * dt;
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

    // The Moth Queen calls her brood.
    for (const m of this.monsters) {
      if (m.kind !== 'queen' || m.hp <= 0) continue;
      m.callT -= dt;
      if (m.callT > 0) continue;
      m.callT = RULES.queenCall;
      if (moths >= RULES.maxMoths) continue;
      for (let i = 0; i < RULES.queenBrood; i++) this.spawn('moth', Math.max(0, m.d - 8 - i * 16));
      moths += RULES.queenBrood;
      this.events.push({ type: 'summon', x: m.x, y: m.y, id: m.id });
    }

    const byId = new Map();
    for (const m of this.monsters) if (m.hp > 0) byId.set(m.id, m);

    for (const p of this.pieces) {
      if (p.kind === 'lantern') continue;
      const def = PIECES[p.kind];
      p.cd -= dt;
      if (p.kind === 'brazier') { this.stepBrazier(p, def); continue; }
      const range = this.range(p);
      const r2 = range * range;
      let best = null; let bestV = 0;
      let inRange = 0;
      for (const m of this.monsters) {
        if (m.hp <= 0 || !m.lit) continue;
        const dd = (m.x - p.x) ** 2 + (m.y - p.y) ** 2;
        if (dd > r2) continue;
        inRange++;
        // archers and mages: the lit monster closest to the keep; bells: the nearest
        const v = p.kind === 'bell' ? -dd : m.d;
        if (!best || v > bestV) { best = m; bestV = v; }
      }
      p.target = best ? best.id : 0;
      if (!best) continue;
      p.aim = Math.atan2(best.y - p.y, best.x - p.x);
      if (p.cd > 0) continue;
      p.cd = def.rate[p.lvl - 1];
      p.fired = this.elapsed;
      if (p.kind === 'bell') { this.ring(p, def, r2, inRange); continue; }
      const sy = p.y - 22;
      const splash = (def.splash || 0) * T * (p.kind === 'mage' && this.has('focus') ? 1.3 : 1);
      this.shots.push({ kind: p.kind, x: p.x, y: sy, target: best.id, tx: best.x, ty: best.y, dmg: this.dmgOf(p), speed: def.speed, splash, lvl: p.lvl, pierce: !!def.pierce });
      this.events.push({ type: 'shoot', kind: p.kind, id: p.id, x: p.x, y: sy });
    }

    for (const s of this.shots) {
      const t = byId.get(s.target);
      const alive = t && t.hp > 0;
      if (alive) { s.tx = t.x; s.ty = t.y; }
      const dx = s.tx - s.x; const dy = s.ty - s.y;
      const dist = Math.hypot(dx, dy);
      s.ang = Math.atan2(dy, dx);
      if (dist <= s.speed * dt + 2) {
        s.done = true;
        if (s.splash) {
          const r2 = s.splash * s.splash;
          for (const m of this.monsters) if (m.hp > 0 && (m.x - s.tx) ** 2 + (m.y - s.ty) ** 2 <= r2) this.hurt(m, s.dmg, s.pierce);
          this.events.push({ type: 'burst', x: s.tx, y: s.ty, r: s.splash });
        } else if (alive) {
          this.hurt(t, s.dmg, s.pierce);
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
    if (!this.queue.length && !this.monsters.length) this.dawn();
  }

  dawn() {
    const n = this.nightNo;
    this.night += 1;
    this.shots = [];
    for (const p of this.pieces) p.dimT = 0;
    this.refreshLights();
    if (n >= RULES.nights) {
      this.phase = 'won'; this.over = true; this.won = true;
      this.events.push({ type: 'win' });
      return;
    }
    const bonus = RULES.dawnGold(n);
    this.gold += bonus;
    this.phase = 'dusk';
    this.duskT = RULES.duskTime;
    this.events.push({ type: 'dawn', night: n, gold: bonus });
    if (RULES.blessAfter.includes(n)) this.makeOffer();
  }

  // Moths in a lantern's light dim it; a lantern with no moth for dimTime brightens again.
  stepMoths(dt) {
    const lamps = this.lamps;
    if (!lamps.length) return;
    for (const p of lamps) {
      if (p.dimT > 0) { p.dimT -= dt; if (p.dimT <= 0) { p.dimT = 0; this.lightsDirty = true; } }
    }
    if (this.has('wicks')) return;
    for (const m of this.monsters) {
      if (m.kind !== 'moth' || m.hp <= 0) continue;
      for (const p of lamps) {
        const r = p.lightR;
        if ((m.x - p.x) ** 2 + (m.y - p.y) ** 2 > r * r) continue;
        if (p.dimT <= 0) { this.lightsDirty = true; this.events.push({ type: 'snuff', id: p.id, x: p.x, y: p.y }); }
        p.dimT = RULES.dimTime;
      }
    }
  }

  ring(p, def, r2, count) {
    const slowTime = def.slowTime * (this.has('toll') ? 1.6 : 1);
    const base = def.slow[p.lvl - 1] + (this.has('toll') ? 0.05 : 0);
    for (const m of this.monsters) {
      if (m.hp <= 0 || !m.lit || (m.x - p.x) ** 2 + (m.y - p.y) ** 2 > r2) continue;
      const slow = MONSTERS[m.kind].boss ? base * RULES.bossSlow : base;
      m.slow = m.slowT > 0 ? Math.max(m.slow, slow) : slow;
      m.slowT = slowTime;
    }
    this.events.push({ type: 'ring', id: p.id, x: p.x, y: p.y, r: Math.sqrt(r2), count });
  }

  stepBrazier(p, def) {
    if (p.cd > 0) return;
    const r = p.lightR;
    const dmg = this.dmgOf(p);
    let hits = 0;
    p.target = 0;
    for (const m of this.monsters) {
      if (m.hp <= 0 || (m.x - p.x) ** 2 + (m.y - p.y) ** 2 > r * r) continue;
      if (!hits) { p.target = m.id; p.aim = Math.atan2(m.y - p.y, m.x - p.x); }
      m.burnT = RULES.burnShow;
      if (hits < 6) this.events.push({ type: 'burn', x: m.x, y: m.y, id: m.id });
      hits++;
      this.hurt(m, dmg, true);
    }
    if (!hits) return; // a cold brazier waits for the next monster, ready at once
    p.cd = def.rate[p.lvl - 1];
    p.fired = this.elapsed;
  }

  // pierce: magic and fire ignore armor.
  hurt(m, dmg, pierce = false) {
    const def = MONSTERS[m.kind];
    if (def.armor && !pierce) {
      const real = Math.max(1, dmg - def.armor);
      if (real < dmg && m.armT <= 0) { m.armT = 0.4; this.events.push({ type: 'armor', x: m.x, y: m.y, id: m.id }); }
      dmg = real;
    }
    m.hp -= dmg;
    m.hitT = 0.12;
    if (m.hp <= 0 && !m.dead) {
      m.dead = true;
      this.gold += def.gold;
      this.kills += 1;
      this.events.push({ type: 'kill', kind: m.kind, x: m.x, y: m.y, gold: def.gold, boss: !!def.boss });
    }
  }
}
