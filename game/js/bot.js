// Playtest bot. Decides one action at a time, the way a player would click.
// Used by tests/playtest.mjs (rules in Node) and tests/smoke.mjs (real clicks in a browser).
// It plays the real mechanic: lanterns where they light the most dark road, archers and mages
// where they cover the most lit road (more mages when brutes are coming), a bell at the
// busiest lit bend, a brazier now and then, upgrades with spare gold, a blessing at each
// offer, then it starts the night.
import { WORLD, PIECES, RULES, NIGHTS } from './data.js';
import { PATH, tileX, tileY } from './logic.js';
import { makeRng } from './rng.js';

const T = WORLD.tile;
// Road points every 24 units, weighted toward the keep (late road matters more).
const ROADPTS = PATH.samples.filter((_, i) => i % 12 === 0).map((s, i, a) => ({ x: s.x, y: s.y, w: 0.6 + (0.8 * i) / a.length }));

const comingHas = (g, kind, ahead = 1) => {
  for (let n = g.nightNo; n < g.nightNo + ahead && n <= RULES.nights; n++) if (NIGHTS[n - 1].some(([k]) => k === kind)) return true;
  return false;
};

export class Bot {
  // lanterns: false = the "blind" builder who never places lanterns or braziers (to prove light matters).
  constructor({ playing = true, seed = 1, lanterns = true } = {}) {
    this.playing = playing;
    this.lanterns = lanterns;
    this.rng = makeRng(seed);
    this.wait = 0.3;
  }

  // Returns {type: 'build', kind, c, r} | {type: 'upgrade', id} | {type: 'choose', id} | {type: 'night'} | null.
  decide(game, dt) {
    if (!this.playing || game.over) return null;
    this.wait -= dt;
    if (this.wait > 0) return null;
    this.wait = 0.25 + this.rng.next() * 0.3; // a human-ish pause between clicks
    if (game.offer) return { type: 'choose', id: this.pickBlessing(game) };
    const act = this.plan(game);
    if (act) return act;
    if (game.phase === 'dusk') return { type: 'night' };
    return null;
  }

  pickBlessing(g) {
    const n = (k) => g.pieces.filter((p) => p.kind === k).length;
    const value = {
      walls: g.hearts < 12 ? 12 : g.hearts < 17 ? 4 : 1,
      wicks: this.lanterns ? n('lantern') * 0.9 : 0,
      fletching: n('archer') * 0.8,
      focus: n('mage') * 1.1,
      bright: this.lanterns ? n('lantern') * 0.7 : 0,
      tithe: 3.5,
      toll: n('bell') * 2.5,
      embers: n('brazier') * 3,
      eyes: (n('archer') + n('mage')) * 0.45,
      hearth: 2.5,
    };
    let best = g.offer[0]; let bv = -1;
    for (const id of g.offer) { const v = (value[id] ?? 1) + this.rng.next() * 0.5; if (v > bv) { bv = v; best = id; } }
    return best;
  }

  plan(g) {
    const free = [];
    for (let c = 0; c < WORLD.cols; c++) for (let r = 0; r < WORLD.rows; r++) if (g.canBuild(c, r)) free.push([c, r]);
    const count = { lantern: 0, archer: 0, mage: 0, bell: 0, brazier: 0 };
    for (const p of g.pieces) count[p.kind]++;
    const towers = g.pieces.filter((p) => p.kind === 'archer' || p.kind === 'mage');
    const lamps = count.lantern;
    const lit = ROADPTS.map((p) => g.isLit(p.x, p.y));

    // Best spot for a piece: the most (lit, or dark for lights) road within reach.
    const spot = (reach, want) => {
      let best = null; let bv = 0;
      for (const [c, r] of free) {
        const x = tileX(c); const y = tileY(r);
        let v = 0;
        for (let i = 0; i < ROADPTS.length; i++) {
          const p = ROADPTS[i];
          if (want(i) && (p.x - x) ** 2 + (p.y - y) ** 2 <= reach * reach) v += p.w;
        }
        v -= g.pieces.filter((t) => t.kind !== 'lantern' && Math.abs(t.c - c) + Math.abs(t.r - r) <= 1).length * 1.5; // spread out a little
        if (v > bv) { bv = v; best = { c, r }; }
      }
      return best && { ...best, v: bv };
    };
    const litRoad = (i) => (this.lanterns ? lit[i] : true);
    const darkRoad = (i) => !lit[i];
    const buy = (kind, s) => ({ type: 'build', kind, c: s.c, r: s.r });

    // 1. Lanterns: one for every two towers, where they light the most dark road.
    const wantLamp = this.lanterns && (lamps === 0 || towers.length >= lamps * 2);
    if (wantLamp) {
      const s = spot(PIECES.lantern.light[0] * T, darkRoad);
      if (s && s.v >= 3) {
        if (g.gold >= PIECES.lantern.cost) return buy('lantern', s);
        return null; // save up for it
      }
    }
    // 2. A bell at the busiest lit bend once the walls hold (a second one late).
    const bellsWanted = towers.length >= 4 && g.night >= 2 ? (g.night >= 6 ? 2 : 1) : 0;
    if (count.bell < bellsWanted) {
      const s = spot(PIECES.bell.range[0] * T, litRoad);
      if (s && s.v >= 6) {
        if (g.gold >= PIECES.bell.cost) return buy('bell', s);
        return null;
      }
    }
    // 3. Now and then a brazier: it lights and burns a stretch of road.
    const braziersWanted = this.lanterns && towers.length >= 6 && g.night >= 4 ? (g.night >= 7 ? 2 : 1) : 0;
    if (count.brazier < braziersWanted) {
      const s = spot(PIECES.brazier.light[0] * T, () => true);
      if (s && s.v >= 4) {
        if (g.gold >= PIECES.brazier.cost) return buy('brazier', s);
        return null;
      }
    }
    // 4. Towers: archers, with a mage every third tower, and more mages when brutes come.
    const brutes = comingHas(g, 'brute', 2);
    const kind = (brutes && count.mage < count.archer) || (towers.length % 3 === 2 && g.night >= 1) ? 'mage' : 'archer';
    const s = spot(PIECES[kind].range[0] * T, litRoad);
    if (s && s.v >= 4 && towers.length < 18) {
      if (g.gold >= PIECES[kind].cost) return buy(kind, s);
      if (towers.length < 4) return null; // early on, save for towers
    }
    // 5. Spare gold: upgrade the cheapest piece.
    const ups = g.pieces.filter((p) => g.upCost(p) != null && g.upCost(p) <= g.gold && (this.lanterns || p.kind !== 'lantern'));
    if (ups.length && g.gold > 40 + g.night * 10) {
      ups.sort((a, b) => g.upCost(a) - g.upCost(b));
      return { type: 'upgrade', id: ups[0].id };
    }
    if (g.phase === 'dusk' && g.night === RULES.nights - 1 && ups.length) return { type: 'upgrade', id: ups[0].id };
    return null;
  }
}

export function apply(game, act) {
  if (!act) return false;
  if (act.type === 'build') return !!game.build(act.kind, act.c, act.r);
  if (act.type === 'upgrade') return game.upgrade(act.id);
  if (act.type === 'choose') return game.choose(act.id);
  if (act.type === 'night') return game.startNight();
  return false;
}
