// Playtest bot. Decides one action at a time, the way a player would click.
// Used by tests/playtest.mjs (rules in Node) and tests/smoke.mjs (real clicks in a browser).
// It plays the real mechanic: for every floor on the conveyor it tries every site and keeps
// the drop that raises the stack's damage-on-the-road the most (fusions, crystals and roofs
// fall out of that), trashes floors that help nowhere when the belt is full.
import { RULES } from './data.js';
import { stackResult, stackValue } from './logic.js';
import { makeRng } from './rng.js';

export class Bot {
  // smart: false = the "blind stacker" who drops every floor on a random site (to prove stacking choices matter).
  constructor({ playing = true, seed = 1, smart = true } = {}) {
    this.playing = playing;
    this.smart = smart;
    this.rng = makeRng(seed);
    this.wait = 0.4;
  }

  // Returns {type: 'place', slot, site} | {type: 'trash', slot} | null.
  decide(game, dt) {
    if (!this.playing || game.over) return null;
    this.wait -= dt;
    if (this.wait > 0) return null;
    this.wait = 0.45 + this.rng.next() * 0.35; // a human-ish pause between drops
    if (!game.conveyor.length) return null;
    return this.smart ? this.best(game) : this.blind(game);
  }

  best(g) {
    let pick = null; let gain = 0;
    g.conveyor.forEach((item, slot) => {
      for (const t of g.towers) {
        const res = stackResult(t.floors, item.kind);
        if (!res.ok) continue;
        let v = stackValue(res.floors, t.x, t.y) - stackValue(t.floors, t.x, t.y);
        if (res.fused) v *= 1.15; // shorter towers are safer from zappers
        if (item.kind === 'roof') v *= Math.min(1, t.floors.length / 4); // a roof seals the tower: only cap tall ones
        if (v > gain) { gain = v; pick = { type: 'place', slot, site: t.site }; }
      }
    });
    if (pick) return pick;
    if (g.conveyor.length >= RULES.slots) return { type: 'trash', slot: 0 };
    return null;
  }

  blind(g) {
    for (let tries = 0; tries < 20; tries++) {
      const site = this.rng.int(0, g.towers.length - 1);
      if (stackResult(g.towers[site].floors, g.conveyor[0].kind).ok) return { type: 'place', slot: 0, site };
    }
    return { type: 'trash', slot: 0 };
  }
}

export function apply(game, act) {
  if (!act) return false;
  if (act.type === 'place') return game.place(act.slot, act.site);
  if (act.type === 'trash') return game.trash(act.slot);
  if (act.type === 'call') return game.callWave();
  return false;
}
