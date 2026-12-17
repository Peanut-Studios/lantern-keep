// The rules of Stack Up. Pure logic: no DOM, runs in Node for the playtest.
// Floors arrive on a conveyor. Stack them on tower sites: a tower's height is its range,
// every floor is its own weapon, and two identical floors on top of each other fuse.
import { BOARD, ROAD, SITES, RULES, FLOORS, ENEMIES, WAVES } from './data.js';
import { makeRng } from './rng.js';

// ---------- the road: a polyline sampled every 0.05 units ----------
const SAMPLE = 0.05;
function buildRoad() {
  const samples = [];
  for (let i = 0; i < ROAD.length - 1; i++) {
    const [ax, ay] = ROAD[i]; const [bx, by] = ROAD[i + 1];
    const len = Math.hypot(bx - ax, by - ay);
    const ang = Math.atan2(by - ay, bx - ax);
    const n = Math.round(len / SAMPLE);
    for (let k = 0; k < n; k++) samples.push({ x: ax + ((bx - ax) * k) / n, y: ay + ((by - ay) * k) / n, ang });
  }
  const [lx, ly] = ROAD[ROAD.length - 1];
  samples.push({ x: lx, y: ly, ang: samples[samples.length - 1].ang });
  return { samples, length: (samples.length - 1) * SAMPLE };
}
export const PATH = buildRoad();
export function pathAt(d) {
  const i = Math.max(0, Math.min(PATH.samples.length - 1, Math.round(d / SAMPLE)));
  return PATH.samples[i];
}
// Tiles the road covers (for the board and the 3D tiles).
export const ROAD_TILES = new Set();
for (let i = 0; i < ROAD.length - 1; i++) {
  const [ax, ay] = ROAD[i]; const [bx, by] = ROAD[i + 1];
  for (let k = 0; k <= 100; k++) {
    const x = Math.round(ax + ((bx - ax) * k) / 100); const y = Math.round(ay + ((by - ay) * k) / 100);
    if (x >= 0 && x < BOARD.cols && y >= 0 && y < BOARD.rows) ROAD_TILES.add(`${x},${y}`);
  }
}
export const KEEP = { x: ROAD[ROAD.length - 1][0], y: ROAD[ROAD.length - 1][1] };

// How much road (weighted toward the keep) a circle covers. Memoized: the bot and the UI ask often.
const covMemo = new Map();
export function coverage(x, y, r) {
  const k = `${x},${y},${r.toFixed(2)}`;
  let v = covMemo.get(k);
  if (v !== undefined) return v;
  v = 0;
  const n = PATH.samples.length;
  for (let i = 0; i < n; i += 4) { const s = PATH.samples[i]; if ((s.x - x) ** 2 + (s.y - y) ** 2 <= r * r) v += 0.6 + (0.8 * i) / n; }
  v *= SAMPLE * 4;
  covMemo.set(k, v);
  return v;
}

// ---------- stacking (pure, shared by the rules, the bot and the UI preview) ----------
// Returns {floors, fused: number of fusions, ok, why} for dropping a level-1 `kind` on top.
export function stackResult(floors, kind) {
  const top = floors[floors.length - 1];
  if (top && top.kind === 'roof') return { ok: false, why: 'This tower has a roof: it cannot grow.' };
  if (kind === 'roof' && !floors.length) return { ok: false, why: 'A roof needs at least one floor under it.' };
  const out = floors.map((f) => ({ ...f }));
  out.push({ kind, lvl: 1 });
  let fused = 0;
  while (out.length >= 2) {
    const a = out[out.length - 1]; const b = out[out.length - 2];
    if (a.kind !== b.kind || a.lvl !== b.lvl || a.kind === 'roof' || a.lvl >= 3) break;
    out.pop();
    b.lvl += 1;
    fused++;
  }
  if (out.length > RULES.maxHeight) return { ok: false, why: `A tower is at most ${RULES.maxHeight} floors tall.` };
  return { ok: true, floors: out, fused };
}

export function towerRangeBonus(floors) {
  const roofed = floors.length && floors[floors.length - 1].kind === 'roof';
  const h = floors.filter((f) => f.kind !== 'roof').length;
  return RULES.rangePerFloor * Math.max(0, h - 1) + (roofed ? FLOORS.roof.rangeBonus : 0);
}
export function floorRange(floors, i) { return (FLOORS[floors[i].kind].range || 0) + towerRangeBonus(floors); }
export function floorBoost(floors, i) {
  let b = 0;
  for (const j of [i - 1, i + 1]) { const f = floors[j]; if (f && f.kind === 'crystal') b += FLOORS.crystal.boost[f.lvl - 1]; }
  return b;
}
// Expected damage per second a stack deals to the road at site (x, y): the bot's yardstick.
export function stackValue(floors, x, y) {
  let v = 0;
  floors.forEach((f, i) => {
    const d = FLOORS[f.kind];
    if (!d.dmg) return;
    const dps = (d.dmg[f.lvl - 1] * (1 + floorBoost(floors, i))) / d.rate[f.lvl - 1] * (d.splash ? 1.7 : 1);
    v += dps * coverage(x, y, floorRange(floors, i));
  });
  return v;
}

export class Game {
  constructor(seed = 0) {
    this.rng = makeRng(seed);
    this.hearts = RULES.hearts;
    this.wave = 0; // waves cleared
    this.phase = 'break'; // break | wave | won | lost
    this.breakT = RULES.firstBreak;
    this.over = false;
    this.won = false;
    this.towers = SITES.map(([x, y], i) => ({ site: i, x, y, floors: [] }));
    this.conveyor = RULES.startFloors.map((kind) => ({ id: 0, kind }));
    this.arriveT = RULES.arriveBreak;
    this.monsters = [];
    this.shots = [];
    this.queue = [];
    this.spawnT = 0;
    this.elapsed = 0;
    this.kills = 0;
    this.fusions = 0;
    this.leaks = 0;
    this.bonus = 0;
    this.nextId = 1;
    for (const it of this.conveyor) it.id = this.nextId++;
    this.events = [];
  }

  get waveNo() { return Math.min(RULES.waves, this.wave + 1); }
  get score() { return this.kills + 40 * this.wave + 3 * this.fusions + this.bonus + (this.won ? 10 * this.hearts : 0); }

  // ---------- the conveyor ----------
  drawKind() {
    const w = this.waveNo;
    const kinds = Object.keys(FLOORS).filter((k) => !FLOORS[k].fromWave || w >= FLOORS[k].fromWave);
    let total = 0;
    for (const k of kinds) total += FLOORS[k].weight;
    let r = this.rng.next() * total;
    for (const k of kinds) { r -= FLOORS[k].weight; if (r < 0) return k; }
    return kinds[0];
  }

  arrive() {
    const kind = this.drawKind();
    if (this.conveyor.length >= RULES.slots) {
      const lost = this.conveyor.shift();
      this.events.push({ type: 'drop', kind: lost.kind, id: lost.id });
    }
    const item = { id: this.nextId++, kind };
    this.conveyor.push(item);
    this.events.push({ type: 'arrive', kind, id: item.id });
  }

  // What would happen if conveyor slot `slot` went on site `site` (for the UI preview and the bot).
  preview(slot, site) {
    const item = this.conveyor[slot]; const t = this.towers[site];
    if (!item || !t || this.over) return { ok: false, why: 'Nothing to place.' };
    return stackResult(t.floors, item.kind);
  }

  place(slot, site) {
    const res = this.preview(slot, site);
    if (!res.ok) { this.events.push({ type: 'blocked', why: res.why, site }); return false; }
    const item = this.conveyor.splice(slot, 1)[0];
    const t = this.towers[site];
    // Keep each floor's own clock and aim where it survives.
    const old = t.floors;
    t.floors = res.floors.map((f, i) => ({ id: old[i] && old[i].kind === f.kind ? old[i].id : this.nextId++, kind: f.kind, lvl: f.lvl, cd: old[i] ? old[i].cd : 0.4, aim: old[i] ? old[i].aim : Math.PI, fired: old[i] ? old[i].fired : -9, target: 0 }));
    this.fusions += res.fused;
    const top = t.floors[t.floors.length - 1];
    this.events.push({ type: 'place', site, kind: item.kind, x: t.x, y: t.y, height: t.floors.length, fused: res.fused, lvl: top.lvl });
    if (res.fused) this.events.push({ type: 'fuse', site, kind: top.kind, lvl: top.lvl, x: t.x, y: t.y, height: t.floors.length });
    return true;
  }

  trash(slot) {
    const item = this.conveyor[slot];
    if (!item || this.over) return false;
    this.conveyor.splice(slot, 1);
    this.events.push({ type: 'trash', kind: item.kind, id: item.id });
    return true;
  }

  // ---------- waves ----------
  startWave() {
    if (this.phase !== 'break') return false;
    const n = this.waveNo;
    const list = [];
    for (const [kind, count] of WAVES[n - 1]) for (let i = 0; i < count; i++) if (!ENEMIES[kind].boss) list.push(kind);
    for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(this.rng.next() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
    for (const [kind] of WAVES[n - 1]) if (ENEMIES[kind].boss) list.splice(Math.floor(list.length / 4), 0, kind);
    this.queue = list;
    this.spawnT = 0.3;
    this.phase = 'wave';
    this.arriveT = Math.min(this.arriveT, RULES.arrive);
    this.events.push({ type: 'waveStart', wave: n, boss: list.some((k) => ENEMIES[k].boss) });
    return true;
  }

  // "Next wave now": skip the rest of the break for a score bonus.
  callWave() {
    if (this.phase !== 'break' || this.over) return false;
    this.bonus += Math.floor(this.breakT * RULES.callBonus);
    return this.startWave();
  }

  spawn(kind) {
    const def = ENEMIES[kind];
    const hp = Math.round(def.hp * (def.boss ? 1 : RULES.hpScale(this.waveNo))); // the boss has fixed health
    const s = pathAt(0);
    const m = { id: this.nextId++, kind, hp, maxHp: hp, d: 0, x: s.x, y: s.y, ang: s.ang, hitT: 0, wob: this.rng.next() * 6.28, lane: (this.rng.next() - 0.5) * 0.3, zapT: def.zap ? def.zap.every * (0.5 + this.rng.next() * 0.5) : 0, aim: 0 };
    this.monsters.push(m);
    this.events.push({ type: 'spawn', kind, id: m.id, x: m.x, y: m.y, boss: !!def.boss });
  }

  // ---------- the clock ----------
  step(dt) {
    this.events = [];
    if (this.over) return;
    this.elapsed += dt;

    this.arriveT -= dt;
    if (this.arriveT <= 0) { this.arrive(); this.arriveT = this.phase === 'wave' ? RULES.arrive : RULES.arriveBreak; }

    if (this.phase === 'break') {
      this.breakT -= dt;
      if (this.breakT <= 0) this.startWave();
      return;
    }

    if (this.queue.length) {
      this.spawnT -= dt;
      if (this.spawnT <= 0) { this.spawn(this.queue.shift()); this.spawnT = RULES.spawnGap * (0.7 + this.rng.next() * 0.6); }
    }

    for (const m of this.monsters) {
      const def = ENEMIES[m.kind];
      m.d += def.speed * dt;
      m.hitT = Math.max(0, m.hitT - dt);
      const s = pathAt(m.d);
      m.x = s.x - Math.sin(s.ang) * m.lane;
      m.y = s.y + Math.cos(s.ang) * m.lane;
      m.ang = s.ang;
      if (def.zap) this.zapTick(m, def, dt);
      if (m.d >= PATH.length) {
        m.hp = 0; m.leaked = true;
        const cost = def.hearts || 1;
        this.hearts = Math.max(0, this.hearts - cost);
        this.leaks += 1;
        this.events.push({ type: 'leak', kind: m.kind, hearts: cost, x: m.x, y: m.y });
      }
    }

    for (const t of this.towers) this.towerTick(t, dt);
    this.shotTick(dt);
    this.monsters = this.monsters.filter((m) => m.hp > 0);

    if (this.hearts <= 0) {
      this.phase = 'lost'; this.over = true;
      this.events.push({ type: 'lose' });
      return;
    }
    if (!this.queue.length && !this.monsters.length) {
      const n = this.waveNo;
      this.wave += 1;
      this.shots = [];
      if (n >= RULES.waves) {
        this.phase = 'won'; this.over = true; this.won = true;
        this.events.push({ type: 'win' });
      } else {
        this.phase = 'break';
        this.breakT = RULES.breakTime;
        this.events.push({ type: 'waveEnd', wave: n });
      }
    }
  }

  zapTick(m, def, dt) {
    let best = null;
    for (const t of this.towers) {
      if (!t.floors.length) continue;
      const dd = (t.x - m.x) ** 2 + (t.y - m.y) ** 2;
      if (dd > def.zap.range ** 2) continue;
      if (!best || t.floors.length > best.floors.length || (t.floors.length === best.floors.length && dd < best.dd)) { best = t; best.dd = dd; }
    }
    if (best) m.aim = Math.atan2(best.y - m.y, best.x - m.x);
    m.zapT -= dt;
    if (m.zapT > 0 || !best) return;
    m.zapT = def.zap.every;
    const lost = best.floors.pop();
    this.events.push({ type: 'zap', id: m.id, x: m.x, y: m.y, site: best.site, tx: best.x, ty: best.y, kind: lost.kind, lvl: lost.lvl, height: best.floors.length + 1 });
  }

  towerTick(t, dt) {
    const fl = t.floors;
    for (let i = 0; i < fl.length; i++) {
      const f = fl[i];
      const d = FLOORS[f.kind];
      if (!d.dmg) continue;
      f.cd -= dt;
      const range = floorRange(fl, i);
      let best = null;
      for (const m of this.monsters) {
        if (m.hp <= 0) continue;
        if ((m.x - t.x) ** 2 + (m.y - t.y) ** 2 > range * range) continue;
        if (!best || m.d > best.d) best = m;
      }
      f.target = best ? best.id : 0;
      if (!best) continue;
      f.aim = Math.atan2(best.y - t.y, best.x - t.x);
      if (f.cd > 0) continue;
      f.cd = d.rate[f.lvl - 1];
      f.fired = this.elapsed;
      const h = 0.35 + i * 0.5 + 0.3; // the floor's height in the 3D stack
      const dmg = d.dmg[f.lvl - 1] * (1 + floorBoost(fl, i));
      // Lead the target: aim where it will be when the shot lands.
      const dist = Math.hypot(best.x - t.x, best.y - t.y);
      const T = dist / d.speed;
      const ahead = pathAt(best.d + ENEMIES[best.kind].speed * T);
      const homing = !d.splash;
      const tx = homing ? best.x : ahead.x; const ty = homing ? best.y : ahead.y;
      this.shots.push({ id: this.nextId++, kind: f.kind, lvl: f.lvl, x: t.x, y: t.y, h, x0: t.x, y0: t.y, h0: h, tx, ty, target: best.id, homing, dmg, speed: d.speed, splash: d.splash || 0, lob: !!d.lob, t: 0, T: Math.max(0.08, T), ang: f.aim });
      this.events.push({ type: 'shoot', kind: f.kind, site: t.site, floor: i, lvl: f.lvl, x: t.x, y: t.y, h });
    }
  }

  shotTick(dt) {
    for (const s of this.shots) {
      if (s.homing) {
        const m = this.monsters.find((q) => q.id === s.target && q.hp > 0);
        if (m) { s.tx = m.x; s.ty = m.y; }
      }
      s.t += dt;
      const k = Math.min(1, s.t / s.T);
      s.x = s.x0 + (s.tx - s.x0) * k;
      s.y = s.y0 + (s.ty - s.y0) * k;
      s.h = s.h0 + (0.35 - s.h0) * k + (s.lob ? Math.sin(Math.PI * k) * 1.6 : 0);
      s.ang = Math.atan2(s.ty - s.y0, s.tx - s.x0);
      if (k < 1) continue;
      s.done = true;
      if (s.splash) {
        for (const m of this.monsters) if (m.hp > 0 && (m.x - s.tx) ** 2 + (m.y - s.ty) ** 2 <= s.splash * s.splash) this.hurt(m, s.dmg);
        this.events.push({ type: 'burst', kind: s.kind, x: s.tx, y: s.ty, r: s.splash });
      } else {
        const m = this.monsters.find((q) => q.id === s.target && q.hp > 0);
        if (m) { this.hurt(m, s.dmg); this.events.push({ type: 'hit', kind: s.kind, x: m.x, y: m.y, ang: s.ang }); }
      }
    }
    this.shots = this.shots.filter((s) => !s.done);
  }

  hurt(m, dmg) {
    const def = ENEMIES[m.kind];
    const real = Math.max(1, Math.round(dmg - def.armor));
    m.hp -= real;
    m.hitT = 0.12;
    if (def.armor && dmg - def.armor < dmg * 0.6) this.events.push({ type: 'armor', x: m.x, y: m.y });
    if (m.hp <= 0) {
      this.kills += 1;
      this.events.push({ type: 'kill', kind: m.kind, x: m.x, y: m.y, boss: !!def.boss });
    }
  }
}
