// Playtest bot. Decides one action at a time, the way a player would click.
// Used by tests/playtest.mjs (rules in Node) and tests/smoke.mjs (real clicks in a browser).
// It plays the real mechanic: it rolls, merges matching dice, rearranges rows into hands
// (pairs, straights...) and buys power-ups, always taking the move that raises the board's
// damage the most per chip.
//   style 'smart'   : everything above
//   style 'noarrange': smart, but never moves dice just to make hands (proves hands matter)
//   style 'blind'   : rolls whenever it can, merges a random pair when the table is full
import { RULES, FACE_IDS } from './data.js';
import { boardPower } from './logic.js';
import { makeRng } from './rng.js';

export class Bot {
  constructor({ playing = true, seed = 1, style = 'smart' } = {}) {
    this.playing = playing;
    this.style = style;
    this.rng = makeRng(seed);
    this.wait = 0.5;
  }

  // Returns {type: 'roll'} | {type: 'move', from, to} | {type: 'power', face} | {type: 'call'} | null.
  decide(g, dt) {
    if (!this.playing || g.over) return null;
    this.wait -= dt;
    if (this.wait > 0) return null;
    this.wait = 0.35 + this.rng.next() * 0.3; // a human-ish pause between clicks
    const act = this.style === 'blind' ? this.blind(g) : this.best(g);
    // Nothing useful left to do in the break: start the next wave.
    if (!act && g.phase === 'break') return { type: 'call' };
    return act;
  }

  pairs(g) {
    const out = [];
    g.slots.forEach((a, i) => g.slots.forEach((b, j) => { if (a && b && i < j && a.face === b.face && a.tier === b.tier && a.tier < RULES.maxTier) out.push([i, j]); }));
    return out;
  }

  blind(g) {
    const empty = g.slots.some((d) => !d);
    if (empty && g.chips >= g.rollCost) return { type: 'roll' };
    if (!empty) { const p = this.pairs(g); if (p.length) { const [a, b] = this.rng.pick(p); return { type: 'move', from: a, to: b }; } }
    return null;
  }

  best(g) {
    const pw = g.power;
    const base = boardPower(g.slots, pw);
    const empty = g.slots.map((d, i) => (d ? -1 : i)).filter((i) => i >= 0);
    // The expected value of one roll on this board (a random face on a random empty slot).
    const rollGain = (slots) => {
      const free = slots.map((d, i) => (d ? -1 : i)).filter((i) => i >= 0);
      if (!free.length) return 0;
      const b0 = boardPower(slots, pw);
      let sum = 0; let n = 0;
      for (const i of free.length > 5 ? free.filter((_, k) => k % 2 === 0) : free) for (const f of FACE_IDS) {
        const s = slots.slice(); s[i] = { face: f, tier: 1 }; sum += boardPower(s, pw) - b0; n++;
      }
      return sum / n;
    };
    // 1. Free moves: merges and (unless 'noarrange') rearranging rows into hands.
    let bestFree = null; let freeGain = 0.5;
    const roll = empty.length ? rollGain(g.slots) : 0;
    for (const [a, b] of this.pairs(g)) {
      for (const [from, to] of [[a, b], [b, a]]) {
        let sum = 0;
        for (const f of FACE_IDS) { const s = g.slots.slice(); s[from] = null; s[to] = { face: f, tier: g.slots[a].tier + 1 }; sum += boardPower(s, pw); }
        const s1 = g.slots.slice(); s1[from] = null;
        // A merge also frees a slot: worth a roll if we can afford one soon.
        const gain = sum / FACE_IDS.length - base + (g.chips >= g.rollCost * 0.6 ? rollGain(s1) * 0.8 : 0);
        if (gain > freeGain) { freeGain = gain; bestFree = { type: 'move', from, to }; }
      }
    }
    if (this.style !== 'noarrange') {
      for (let i = 0; i < g.slots.length; i++) for (let j = 0; j < g.slots.length; j++) {
        if (i === j || !g.slots[i]) continue;
        const b = g.slots[j];
        if (b && b.face === g.slots[i].face && b.tier === g.slots[i].tier) continue; // that would merge
        if (!b && j < i) continue;
        const s = g.slots.slice(); s[j] = g.slots[i]; s[i] = b;
        const gain = boardPower(s, pw) - base;
        if (gain > freeGain * 1.0 && gain > base * 0.02) { freeGain = gain; bestFree = { type: 'move', from: i, to: j }; }
      }
    }
    if (bestFree) return bestFree;
    // 2. Spend chips: a roll or a power-up, whichever buys more damage per chip.
    let pick = null; let per = 0;
    if (empty.length && g.chips >= g.rollCost) { per = Math.max(roll, base * 0.02) / g.rollCost; pick = { type: 'roll' }; }
    for (const f of FACE_IDS) {
      const cost = g.powerCost(f);
      if (!Number.isFinite(cost) || g.chips < cost) continue;
      const p2 = { ...pw, [f]: pw[f] + 1 };
      const v = (boardPower(g.slots, p2) - base) / cost;
      if (v > per) { per = v; pick = { type: 'power', face: f }; }
    }
    return pick;
  }
}

export function apply(game, act) {
  if (!act) return false;
  if (act.type === 'roll') return game.roll();
  if (act.type === 'move') return game.move(act.from, act.to);
  if (act.type === 'power') return game.powerUp(act.face);
  if (act.type === 'call') return game.callWave();
  return false;
}
