// Playtest bot. Decides one action at a time, the way a player would click.
// Used by tests/playtest.mjs (rules in Node) and tests/smoke.mjs (real clicks in a browser).
// It plays the real mechanic: lanterns where they light the most road, towers where they
// cover the most lit road, upgrades with spare gold, then it starts the night.
import { WORLD, PIECES, RULES } from './data.js';
import { PATH, tileX, tileY } from './logic.js';
import { makeRng } from './rng.js';

const T = WORLD.tile;
// Road points every 24 units, weighted toward the keep (late road matters more).
const ROADPTS = PATH.samples.filter((_, i) => i % 12 === 0).map((s, i, a) => ({ x: s.x, y: s.y, w: 0.6 + (0.8 * i) / a.length }));

export class Bot {
  // lanterns: false = the "blind" builder who never places lanterns (to prove light matters).
  constructor({ playing = true, seed = 1, lanterns = true } = {}) {
    this.playing = playing;
    this.lanterns = lanterns;
    this.rng = makeRng(seed);
    this.wait = 0.3;
  }

  // Returns {type: 'build', kind, c, r} | {type: 'upgrade', id} | {type: 'night'} | null.
  decide(game, dt) {
    if (!this.playing || game.over) return null;
    this.wait -= dt;
    if (this.wait > 0) return null;
    this.wait = 0.25 + this.rng.next() * 0.3; // a human-ish pause between clicks
    const act = this.plan(game);
    if (act) return act;
    if (game.phase === 'dusk') return { type: 'night' };
    return null;
  }

  plan(g) {
    const free = [];
    for (let c = 0; c < WORLD.cols; c++) for (let r = 0; r < WORLD.rows; r++) if (g.canBuild(c, r)) free.push([c, r]);
    const towers = g.pieces.filter((p) => p.kind !== 'lantern');
    const lamps = g.pieces.filter((p) => p.kind === 'lantern');
    const lit = ROADPTS.map((p) => g.isLit(p.x, p.y));

    // Best tower spot: most lit road in range (the blind builder counts all road).
    const towerSpot = (kind) => {
      const range = PIECES[kind].range[0] * T;
      let best = null; let bv = 0;
      for (const [c, r] of free) {
        const x = tileX(c); const y = tileY(r);
        let v = 0;
        ROADPTS.forEach((p, i) => { if ((this.lanterns ? lit[i] : true) && (p.x - x) ** 2 + (p.y - y) ** 2 <= range * range) v += p.w; });
        v -= towers.filter((t) => Math.abs(t.c - c) + Math.abs(t.r - r) <= 1).length * 1.5; // spread out a little
        if (v > bv) { bv = v; best = { c, r }; }
      }
      return best && { ...best, v: bv };
    };
    // Best lantern spot: most newly lit road.
    const lampSpot = () => {
      const rad = PIECES.lantern.light[0] * T;
      let best = null; let bv = 0;
      for (const [c, r] of free) {
        const x = tileX(c); const y = tileY(r);
        let v = 0;
        ROADPTS.forEach((p, i) => { if (!lit[i] && (p.x - x) ** 2 + (p.y - y) ** 2 <= rad * rad) v += p.w; });
        if (v > bv) { bv = v; best = { c, r }; }
      }
      return best && { ...best, v: bv };
    };

    const kind = towers.length % 3 === 2 && g.night >= 1 ? 'mage' : 'archer';
    const wantLamp = this.lanterns && (lamps.length === 0 || towers.length >= lamps.length * 2);
    if (wantLamp) {
      const s = lampSpot();
      if (s && s.v >= 3) {
        if (g.gold >= PIECES.lantern.cost) return { type: 'build', kind: 'lantern', c: s.c, r: s.r };
        return null; // save up for it
      }
    }
    const s = towerSpot(kind);
    if (s && s.v >= 4 && towers.length < 18) {
      if (g.gold >= PIECES[kind].cost) return { type: 'build', kind, c: s.c, r: s.r };
      if (towers.length < 4) return null; // early on, save for towers
    }
    // Spare gold: upgrade the cheapest piece, lanterns that light towers first.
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
  if (act.type === 'night') return game.startNight();
  return false;
}
