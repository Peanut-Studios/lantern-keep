// The rules of Dice Siege. Pure logic: no DOM, runs in Node for the playtest.
// Roll dice onto the table: a die's face is its defender, its tier is its power. Drop a die on a
// matching die (same face, same tier) and they merge into one die a tier up with a NEW random face.
// The five dice in a row make poker-style hands (pairs, straights...) that power the whole row.
import { BOARD, TRACK, RULES, FACES, FACE_IDS, HANDS, ENEMIES, BOSS_AT, waveMix } from './data.js';
import { makeRng } from './rng.js';

// ---------- the table ----------
export const SLOTS = [];
for (let r = 0; r < BOARD.rows; r++) for (let c = 0; c < BOARD.cols; c++) {
  SLOTS.push({ i: SLOTS.length, r, c, x: (c - (BOARD.cols - 1) / 2) * BOARD.gap, y: (r - (BOARD.rows - 1) / 2) * BOARD.gap });
}

// ---------- the track: a polyline sampled every 0.05 units ----------
const SAMPLE = 0.05;
function buildTrack() {
  const samples = [];
  for (let i = 0; i < TRACK.length - 1; i++) {
    const [ax, ay] = TRACK[i]; const [bx, by] = TRACK[i + 1];
    const len = Math.hypot(bx - ax, by - ay);
    const ang = Math.atan2(by - ay, bx - ax);
    const n = Math.round(len / SAMPLE);
    for (let k = 0; k < n; k++) samples.push({ x: ax + ((bx - ax) * k) / n, y: ay + ((by - ay) * k) / n, ang });
  }
  const [lx, ly] = TRACK[TRACK.length - 1];
  samples.push({ x: lx, y: ly, ang: samples[samples.length - 1].ang });
  return { samples, length: (samples.length - 1) * SAMPLE };
}
export const PATH = buildTrack();
export function pathAt(d) {
  const i = Math.max(0, Math.min(PATH.samples.length - 1, Math.round(d / SAMPLE)));
  return PATH.samples[i];
}

// ---------- hands ----------
// For one row of faces (null = empty slot), the best hand and which positions it powers.
export function rowHand(faces) {
  const present = faces.map((f, i) => ({ f, i })).filter((p) => p.f);
  if (present.length < 2) return null;
  const groups = new Map();
  for (const p of present) { if (!groups.has(p.f)) groups.set(p.f, []); groups.get(p.f).push(p.i); }
  const sizes = [...groups.values()].sort((a, b) => b.length - a.length);
  const all = present.map((p) => p.i);
  const distinct = new Set(present.map((p) => p.f));
  if (present.length === 5 && distinct.size === 5) {
    const s = [...distinct].sort((a, b) => a - b);
    if (s[4] - s[0] === 4) return { kind: 'straight', idx: all };
  }
  const top = sizes[0];
  if (top.length === 5) return { kind: 'five', idx: all };
  if (top.length === 4) return { kind: 'four', idx: top };
  if (top.length === 3 && sizes[1] && sizes[1].length === 2) return { kind: 'full', idx: all };
  if (top.length === 3) return { kind: 'three', idx: top };
  if (top.length === 2 && sizes[1] && sizes[1].length === 2) return { kind: 'twopair', idx: [...top, ...sizes[1]] };
  if (top.length === 2) return { kind: 'pair', idx: top };
  return null;
}
// Per slot: {dmg, rate} bonus from its row's hand. Also the hands themselves (for the page).
export function handBonuses(slots) {
  const bonus = slots.map(() => ({ dmg: 0, rate: 0 }));
  const hands = [];
  for (let r = 0; r < BOARD.rows; r++) {
    const ids = SLOTS.filter((s) => s.r === r).map((s) => s.i);
    const h = rowHand(ids.map((i) => (slots[i] ? slots[i].face : null)));
    hands.push(h ? { row: r, kind: h.kind, slots: h.idx.map((k) => ids[k]) } : null);
    if (!h) continue;
    const def = HANDS[h.kind];
    for (const k of h.idx) { bonus[ids[k]].dmg += def.dmg; bonus[ids[k]].rate += def.rate; }
  }
  return { bonus, hands };
}
// How strong a board is (damage per second, before enemies): the bot's yardstick and the page's.
export function boardPower(slots, power = {}) {
  const { bonus } = handBonuses(slots);
  let v = 0;
  slots.forEach((d, i) => {
    if (!d) return;
    const f = FACES[d.face];
    const p = RULES.tierPower[d.tier - 1] * (1 + RULES.powerUp.per * (power[d.face] || 0));
    if (!f.dmg) { v += 0.6 * f.chips * p / f.every; return; } // Lucky: chips are worth something
    const k = (f.splash ? 1.8 : 1) * (f.chain ? 2.2 : 1) * (f.slow ? 1.8 : 1) * (f.poison ? 2 : 1);
    v += (f.dmg * p * (1 + bonus[i].dmg) * k) / (f.rate / (1 + bonus[i].rate));
  });
  return v;
}

export class Game {
  constructor(seed = 0) {
    this.rng = makeRng(seed);
    this.hearts = RULES.hearts;
    this.chips = RULES.startChips;
    this.wave = 0; // waves cleared
    this.phase = 'break'; // break | wave | won | lost
    this.breakT = RULES.firstBreak;
    this.over = false; this.won = false;
    this.slots = SLOTS.map(() => null);
    this.rolls = 0; this.merges = 0; this.kills = 0; this.leaks = 0; this.chipsEarned = 0;
    this.power = Object.fromEntries(FACE_IDS.map((f) => [f, 0]));
    this.monsters = []; this.shots = []; this.queue = []; this.spawnT = 0;
    this.elapsed = 0; this.nextId = 1; this.events = [];
    this.bestHand = null;
    this.refreshHands();
  }

  get waveNo() { return Math.min(RULES.waves, this.wave + 1); }
  get rollCost() { return RULES.rollCost(this.rolls); }
  get score() { return this.kills + 50 * this.wave + 5 * this.merges + (this.won ? 25 * this.hearts : 0); }
  get diceCount() { return this.slots.filter(Boolean).length; }
  powerCost(face) { const l = this.power[face]; return l >= RULES.powerUp.max ? Infinity : RULES.powerUp.cost[l]; }

  refreshHands() {
    const { bonus, hands } = handBonuses(this.slots);
    this.bonus = bonus; this.hands = hands;
  }

  newDie(face, tier) { return { id: this.nextId++, face, tier, cd: 0.3 + this.rng.next() * 0.4, aim: -Math.PI / 2, fired: -9, made: 0 }; }

  // ---------- the player's actions ----------
  roll() {
    if (this.over) return false;
    const empty = this.slots.map((d, i) => (d ? -1 : i)).filter((i) => i >= 0);
    if (!empty.length) { this.events.push({ type: 'blocked', why: 'The table is full. Merge two matching dice to make room.' }); return false; }
    const cost = this.rollCost;
    if (this.chips < cost) { this.events.push({ type: 'blocked', why: `A roll costs ${cost} chips.` }); return false; }
    this.chips -= cost;
    this.rolls += 1;
    const slot = this.rng.pick(empty);
    const d = this.newDie(this.rng.pick(FACE_IDS), 1);
    this.slots[slot] = d;
    this.refreshHands();
    this.events.push({ type: 'roll', slot, face: d.face, tier: 1, id: d.id, cost });
    return true;
  }

  // Can die `from` go onto slot `to`? {ok, kind: 'move' | 'swap' | 'merge', why}
  preview(from, to) {
    const a = this.slots[from]; const b = this.slots[to];
    if (!a || from === to || this.over) return { ok: false, why: 'Nothing to move.' };
    if (!b) return { ok: true, kind: 'move' };
    if (a.face === b.face && a.tier === b.tier) {
      if (a.tier >= RULES.maxTier) return { ok: true, kind: 'swap', why: 'Top tier: these dice cannot merge.' };
      return { ok: true, kind: 'merge', tier: a.tier + 1 };
    }
    return { ok: true, kind: 'swap' };
  }

  move(from, to) {
    const p = this.preview(from, to);
    if (!p.ok) return false;
    const a = this.slots[from]; const b = this.slots[to];
    if (p.kind === 'move') { this.slots[to] = a; this.slots[from] = null; this.events.push({ type: 'move', from, to, id: a.id }); }
    else if (p.kind === 'swap') { this.slots[to] = a; this.slots[from] = b; this.events.push({ type: 'swap', from, to, a: a.id, b: b.id }); }
    else {
      const d = this.newDie(this.rng.pick(FACE_IDS), a.tier + 1);
      this.slots[from] = null; this.slots[to] = d;
      this.merges += 1;
      this.events.push({ type: 'merge', from, to, face: d.face, tier: d.tier, id: d.id, was: a.face, gone: [a.id, b.id] });
    }
    const before = this.hands.map((h) => (h ? h.kind : null));
    this.refreshHands();
    this.hands.forEach((h, r) => { if (h && h.kind !== before[r]) this.events.push({ type: 'hand', row: r, kind: h.kind, slots: h.slots }); });
    return true;
  }

  powerUp(face) {
    const cost = this.powerCost(face);
    if (this.over || !Number.isFinite(cost)) return false;
    if (this.chips < cost) { this.events.push({ type: 'blocked', why: `That power-up costs ${cost} chips.` }); return false; }
    this.chips -= cost;
    this.power[face] += 1;
    this.events.push({ type: 'powerUp', face, lvl: this.power[face] });
    return true;
  }

  // "Next wave now": skip the rest of the break for chips.
  callWave() {
    if (this.phase !== 'break' || this.over) return false;
    const bonus = Math.floor(this.breakT * 3);
    this.chips += bonus;
    this.startWave();
    return bonus;
  }

  // ---------- waves ----------
  startWave() {
    const n = this.waveNo;
    const mix = waveMix(n);
    const kinds = Object.keys(mix); const total = kinds.reduce((a, k) => a + mix[k], 0);
    const list = [];
    for (let i = 0; i < RULES.count(n); i++) {
      let r = this.rng.next() * total;
      for (const k of kinds) { r -= mix[k]; if (r < 0) { list.push(k); break; } }
    }
    if (BOSS_AT[n]) list.splice(Math.floor(list.length / 4), 0, BOSS_AT[n]);
    this.queue = list;
    this.spawnT = 0.2;
    this.phase = 'wave';
    this.events.push({ type: 'waveStart', wave: n, boss: BOSS_AT[n] || null });
  }

  spawn(kind, d = 0) {
    const def = ENEMIES[kind];
    const hp = Math.round(def.hp * (def.boss ? 1 : RULES.hpScale(this.waveNo)));
    const s = pathAt(d);
    const m = { id: this.nextId++, kind, hp, maxHp: hp, d, x: s.x, y: s.y, ang: s.ang, hitT: 0, slowT: 0, slow: 0, poisonT: 0, poison: 0, calmT: 0, lane: (this.rng.next() - 0.5) * 0.35, wob: this.rng.next() * 6.28, powerT: def.power ? def.power.every : 0 };
    this.monsters.push(m);
    this.events.push({ type: 'spawn', kind, id: m.id, x: m.x, y: m.y, boss: !!def.boss });
    return m;
  }

  // ---------- the clock ----------
  step(dt) {
    this.events = [];
    if (this.over) return;
    this.elapsed += dt;
    this.diceTick(dt);
    if (this.phase === 'break') {
      this.breakT -= dt;
      if (this.breakT <= 0) this.startWave();
      return;
    }
    if (this.queue.length) {
      this.spawnT -= dt;
      if (this.spawnT <= 0) { this.spawn(this.queue.shift()); this.spawnT = RULES.spawnGap(this.waveNo) * (0.7 + this.rng.next() * 0.6); }
    }
    for (const m of this.monsters) this.monsterTick(m, dt);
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
      const bonus = RULES.waveBonus(n);
      this.chips += bonus; this.chipsEarned += bonus;
      if (n >= RULES.waves) {
        this.phase = 'won'; this.over = true; this.won = true;
        this.events.push({ type: 'win' });
      } else {
        this.phase = 'break';
        this.breakT = RULES.breakTime;
        this.events.push({ type: 'waveEnd', wave: n, bonus });
      }
    }
  }

  monsterTick(m, dt) {
    const def = ENEMIES[m.kind];
    m.hitT = Math.max(0, m.hitT - dt);
    m.calmT += dt;
    if (m.slowT > 0) { m.slowT -= dt; if (m.slowT <= 0) m.slow = 0; }
    if (m.poisonT > 0) {
      m.poisonT -= dt;
      this.damage(m, m.poison * m.maxHp * dt, 'venom', true);
      if (m.hp <= 0) return;
    }
    if (def.heal && m.calmT > 1) m.hp = Math.min(m.maxHp, m.hp + def.heal * m.maxHp * dt);
    m.d += def.speed * (1 - m.slow) * dt;
    const s = pathAt(m.d);
    m.x = s.x - Math.sin(s.ang) * m.lane;
    m.y = s.y + Math.cos(s.ang) * m.lane;
    m.ang = s.ang;
    if (def.power) this.bossTick(m, def, dt);
    if (m.d >= PATH.length) {
      m.hp = 0; m.leaked = true;
      const cost = def.hearts || 1;
      this.hearts = Math.max(0, this.hearts - cost);
      this.leaks += 1;
      this.events.push({ type: 'leak', kind: m.kind, hearts: cost, x: m.x, y: m.y, boss: !!def.boss });
    }
  }

  bossTick(m, def, dt) {
    m.powerT -= dt;
    if (m.powerT > 0) return;
    m.powerT = def.power.every;
    const filled = this.slots.map((d, i) => (d ? i : -1)).filter((i) => i >= 0);
    const kind = def.power.kind;
    if (kind === 'summon') {
      for (let k = 0; k < 2; k++) this.spawn('pumpkinling', Math.max(0, m.d - 0.3 - 0.3 * k));
      this.events.push({ type: 'summon', id: m.id, x: m.x, y: m.y });
    }
    if (!filled.length) return;
    // Bosses go for your best die.
    filled.sort((a, b) => this.slots[b].tier - this.slots[a].tier || this.rng.next() - 0.5);
    const slot = filled[Math.min(filled.length - 1, Math.floor(this.rng.next() * 3))];
    const d = this.slots[slot];
    if (kind === 'drain') {
      if (d.tier > 1) { d.tier -= 1; this.events.push({ type: 'drain', slot, id: d.id, tier: d.tier, x: m.x, y: m.y }); }
      else { this.slots[slot] = null; this.events.push({ type: 'drain', slot, id: d.id, tier: 0, x: m.x, y: m.y }); }
    } else {
      const was = d.face;
      d.face = this.rng.pick(FACE_IDS.filter((f) => f !== was));
      this.events.push({ type: 'scramble', slot, id: d.id, face: d.face, was, x: m.x, y: m.y });
    }
    this.refreshHands();
  }

  // ---------- the dice ----------
  front(exclude = null) {
    let best = null;
    for (const m of this.monsters) if (m.hp > 0 && m !== exclude && (!best || m.d > best.d)) best = m;
    return best;
  }

  diceTick(dt) {
    this.slots.forEach((d, i) => {
      if (!d) return;
      const f = FACES[d.face];
      const pw = RULES.tierPower[d.tier - 1] * (1 + RULES.powerUp.per * this.power[d.face]);
      const b = this.bonus[i];
      d.cd -= dt * (1 + b.rate);
      if (f.chips) { // Lucky makes chips, waves or not
        if (d.cd <= 0) { d.cd = f.every; const c = Math.round(f.chips * d.tier * (1 + RULES.powerUp.per * this.power[d.face]) * (1 + b.dmg)); this.chips += c; this.chipsEarned += c; d.fired = this.elapsed; this.events.push({ type: 'chips', slot: i, amount: c }); }
        return;
      }
      if (this.phase !== 'wave') { d.cd = Math.max(d.cd, 0.2); return; }
      const t = this.front();
      if (!t) return;
      const s = SLOTS[i];
      d.aim = Math.atan2(t.y - s.y, t.x - s.x);
      if (d.cd > 0) return;
      d.cd = f.rate;
      d.fired = this.elapsed;
      const dmg = f.dmg * pw * (1 + b.dmg);
      this.events.push({ type: 'shoot', face: d.face, slot: i, tier: d.tier, x: s.x, y: s.y });
      if (f.chain) { // lightning is instant
        const hit = []; let cur = t;
        for (let k = 0; k < f.chain && cur; k++) {
          hit.push({ x: cur.x, y: cur.y, id: cur.id });
          this.damage(cur, dmg * (k === 0 ? 1 : 0.7), 'bolt');
          const prev = cur; cur = null; let bd = 1e9;
          for (const m of this.monsters) {
            if (m.hp <= 0 || hit.some((h) => h.id === m.id)) continue;
            const dd = (m.x - prev.x) ** 2 + (m.y - prev.y) ** 2;
            if (dd < 2.5 * 2.5 && dd < bd) { bd = dd; cur = m; }
          }
        }
        this.events.push({ type: 'bolt', slot: i, tier: d.tier, x: s.x, y: s.y, chain: hit });
        return;
      }
      const speed = f.splash ? 8 : 12;
      this.shots.push({ id: this.nextId++, face: d.face, tier: d.tier, x: s.x, y: s.y, x0: s.x, y0: s.y, h: 0.6, tx: t.x, ty: t.y, target: t.id, dmg, t: 0, T: Math.max(0.08, Math.hypot(t.x - s.x, t.y - s.y) / speed), ang: d.aim });
    });
  }

  shotTick(dt) {
    for (const s of this.shots) {
      const m = this.monsters.find((q) => q.id === s.target && q.hp > 0);
      if (m) { s.tx = m.x; s.ty = m.y; }
      s.t += dt;
      const k = Math.min(1, s.t / s.T);
      s.x = s.x0 + (s.tx - s.x0) * k;
      s.y = s.y0 + (s.ty - s.y0) * k;
      s.h = 0.6 + Math.sin(Math.PI * k) * (FACES[s.face].splash ? 1.2 : 0.35);
      s.ang = Math.atan2(s.ty - s.y0, s.tx - s.x0);
      if (k < 1) continue;
      s.done = true;
      const f = FACES[s.face];
      if (f.splash) {
        for (const q of this.monsters) if (q.hp > 0 && (q.x - s.tx) ** 2 + (q.y - s.ty) ** 2 <= f.splash ** 2) this.damage(q, s.dmg, 'fire');
        this.events.push({ type: 'burst', face: s.face, x: s.tx, y: s.ty, r: f.splash, tier: s.tier });
        continue;
      }
      if (!m) continue;
      if (f.slow) { m.slow = Math.max(m.slow, f.slow); m.slowT = f.slowTime; }
      if (f.poison) { m.poison = Math.max(m.poison, f.poison * Math.min(3, 1 + (s.tier - 1) * 0.35)); m.poisonT = f.poisonTime; }
      this.damage(m, s.dmg, FACES[s.face].key);
      this.events.push({ type: 'hit', face: s.face, x: m.x, y: m.y, tier: s.tier });
    }
    this.shots = this.shots.filter((s) => !s.done);
  }

  damage(m, dmg, how, quiet = false) {
    if (m.hp <= 0) return;
    m.hp -= dmg;
    if (!quiet) { m.hitT = 0.12; m.calmT = 0; }
    if (m.hp > 0) return;
    const def = ENEMIES[m.kind];
    this.kills += 1;
    const c = Math.round(def.chips * (def.boss ? 1 : RULES.chipMul * (1 + 0.06 * (this.waveNo - 1))));
    this.chips += c; this.chipsEarned += c;
    this.events.push({ type: 'kill', kind: m.kind, x: m.x, y: m.y, boss: !!def.boss, chips: c, how });
    if (def.split) for (let k = 0; k < def.split; k++) this.spawn('pumpkinling', Math.max(0, m.d - 0.25 * k));
  }
}
