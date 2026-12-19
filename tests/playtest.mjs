// Automated playtest. Run: node tests/playtest.mjs
// Rule checks on the pure logic, then the bot plays whole runs.
// Exit code 0 = pass, 1 = fail. Update the bot when the mechanic changes;
// never delete checks to make it pass.
import { RULES, FACES, FACE_IDS, ENEMIES, BOSS_AT, HANDS } from '../game/js/data.js';
import { Game, SLOTS, PATH, pathAt, rowHand, handBonuses, boardPower } from '../game/js/logic.js';
import { Bot, apply } from '../game/js/bot.js';

const STEP = 1 / 30;
const failures = [];
const t0 = Date.now();
function check(ok, what) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failures.push(what);
}
const run = (g, secs, until = () => false) => { for (let i = 0; i < secs / STEP && !g.over && !until(g); i++) g.step(STEP); };
const collect = (g, secs, type, until = () => false) => { const out = []; for (let i = 0; i < secs / STEP && !g.over && !until(g); i++) { g.step(STEP); out.push(...g.events.filter((e) => e.type === type)); } return out; };
const die = (face, tier = 1) => ({ id: 0, face, tier, cd: 0, aim: 0, fired: -9 });
const fresh = (seed = 1) => { const g = new Game(seed); g.events = []; return g; };
// A game with these dice on the table (array of [slot, face, tier]).
function withDice(list, seed = 1) {
  const g = fresh(seed);
  for (const [s, f, t] of list) { g.slots[s] = g.newDie(f, t || 1); }
  g.refreshHands();
  return g;
}

function checkTable() {
  check(SLOTS.length === 15 && SLOTS.filter((s) => s.r === 0).length === 5, 'the table has 3 rows of 5 slots');
  const near = Math.min(...PATH.samples.map((p) => Math.min(...SLOTS.map((s) => Math.hypot(p.x - s.x, p.y - s.y)))));
  check(near > 1.2, `the monsters' track keeps clear of the dice (${near.toFixed(2)})`);
  check(PATH.length > 15, `the track is long (${PATH.length.toFixed(1)})`);
}

function checkHands() {
  const H = (faces) => { const h = rowHand(faces); return h ? h.kind : null; };
  check(H([1, 1, null, 3, 4]) === 'pair', 'two of a face is a pair');
  check(H([1, 1, 3, 3, 5]) === 'twopair', 'two pairs');
  check(H([2, 2, 2, 5, 6]) === 'three', 'three of a kind');
  check(H([2, 2, 2, 5, 5]) === 'full', 'a full house');
  check(H([3, 1, 2, 5, 4]) === 'straight' && H([6, 2, 5, 3, 4]) === 'straight', 'straights in any order (1-5 and 2-6)');
  check(H([1, 2, 3, 4, 6]) === null, 'a gap is no straight');
  check(H([4, 4, 4, 4, 1]) === 'four' && H([6, 6, 6, 6, 6]) === 'five', 'four of a kind and a jackpot');
  check(H([1, null, null, null, null]) === null && H([1, 2, null, 4, 6]) === null, 'no hand from singles');
  const g = withDice([[0, 2], [1, 2], [2, 5]]);
  check(g.bonus[0].dmg === HANDS.pair.dmg && g.bonus[1].dmg === HANDS.pair.dmg && g.bonus[2].dmg === 0, 'a pair powers only its two dice');
  const s = withDice([[5, 1], [6, 2], [7, 3], [8, 4], [9, 5]]);
  check(s.bonus.slice(5, 10).every((b) => b.rate === HANDS.straight.rate) && s.hands[1].kind === 'straight', 'a straight powers the whole row');
  const a = withDice([[0, 1], [1, 3], [2, 5]]); const b = withDice([[0, 1], [1, 1], [2, 5]]);
  check(boardPower(b.slots) > boardPower(a.slots), 'a hand makes the board stronger');
}

function checkActions() {
  let g = fresh();
  const c0 = g.chips; const cost = g.rollCost;
  check(g.roll() && g.chips === c0 - cost && g.diceCount === 1 && g.slots.find(Boolean).tier === 1, 'a roll costs chips and puts a tier 1 die on the table');
  check(g.rollCost > cost, 'every roll costs more than the last');
  g = fresh(); g.chips = 99999;
  let n = 0; while (g.roll()) n++;
  check(n === 15 && g.events.some((e) => e.type === 'blocked'), 'rolling stops when the table is full');
  g = fresh(); g.chips = 0;
  check(!g.roll() && g.events.some((e) => e.type === 'blocked'), 'no roll without chips');

  g = withDice([[0, 3, 2]]);
  check(g.move(0, 4) && !g.slots[0] && g.slots[4].face === 3, 'a die moves to an empty slot');
  g = withDice([[0, 3], [1, 5]]);
  check(g.move(0, 1) && g.slots[0].face === 5 && g.slots[1].face === 3, 'dropping a die on a different die swaps them');
  g = withDice([[0, 3, 2], [1, 3, 1]]);
  check(g.preview(0, 1).kind === 'swap', 'different tiers do not merge');
  g = withDice([[0, 4, 2], [7, 4, 2]]);
  const id0 = g.slots[0].id;
  check(g.move(0, 7) && !g.slots[0] && g.slots[7].tier === 3 && g.slots[7].id !== id0 && g.merges === 1, 'two matching dice merge into one die a tier up');
  const faces = new Set();
  for (let s = 1; s <= 60; s++) { const q = withDice([[0, 4], [1, 4]], s); q.move(0, 1); faces.add(q.slots[1].face); }
  check(faces.size === 6, 'a merged die gets a random new face');
  g = withDice([[0, 2, RULES.maxTier], [1, 2, RULES.maxTier]]);
  check(g.preview(0, 1).kind === 'swap', `tier ${RULES.maxTier} dice do not merge`);

  g = fresh(); g.chips = 0;
  check(!g.powerUp(1), 'power-ups cost chips');
  g.chips = 99999;
  check(g.powerUp(1) && g.power[1] === 1 && g.powerCost(1) > RULES.powerUp.cost[0], 'a power-up levels a face');
  for (let i = 0; i < 10; i++) g.powerUp(1);
  check(g.power[1] === RULES.powerUp.max, `power-ups stop at level ${RULES.powerUp.max}`);
}

function checkWaves() {
  let g = fresh();
  check(g.phase === 'break', 'the run starts with a short break');
  run(g, 120);
  check(g.phase === 'break' && !g.monsters.length, 'the next wave waits for the player (no timer)');
  check(g.callWave() && g.phase === 'wave' && !g.callWave(), 'starting the wave works once');
  g = fresh(); g.callWave(); run(g, 3);
  const firstGap = RULES.spawnGap(1);
  check(firstGap >= 0.9 && RULES.spawnGap(15) >= 0.5, `monsters in a wave come about a second apart (${firstGap.toFixed(2)} s at first)`);
  check(g.monsters.length <= 4, `a wave does not flood the table at once (${g.monsters.length} out after 3 s)`);
  g = fresh(); g.startWave();
  const leaks = collect(g, 200, 'leak');
  check(leaks.length > 0 && g.hearts === RULES.hearts - leaks.length, 'every monster that gets round the table costs a heart');
  check(g.over || g.phase === 'break', 'a wave ends when its monsters are gone');
  const bossWaves = Object.keys(BOSS_AT).map(Number);
  check(bossWaves.join() === '5,10,15' && bossWaves.every((w) => ENEMIES[BOSS_AT[w]].boss), 'bosses come on waves 5, 10 and 15');
  g = fresh(); g.wave = 4; g.startWave();
  check(g.queue.filter((k) => ENEMIES[k].boss).length === 1, 'a boss wave queues one boss');
  g = fresh(); g.wave = 3; g.startWave();
  check(!g.queue.some((k) => ENEMIES[k].boss), 'other waves have no boss');
}

function checkDice() {
  // Every attack face hurts, and each does its own thing.
  for (const f of FACE_IDS.filter((x) => FACES[x].dmg)) {
    const g = withDice([[7, f]]); g.startWave(); g.queue = [];
    const m = g.spawn('zombie'); m.hp = m.maxHp = 1e6;
    run(g, 4);
    check(m.hp < 1e6, `${FACES[f].name} dice hit monsters`);
  }
  let g = withDice([[7, 3]]); g.startWave(); g.queue = [];
  let m = g.spawn('zombie'); m.hp = m.maxHp = 1e6; run(g, 2);
  check(m.slow > 0, 'Frost slows');
  g = withDice([[7, 5]]); g.startWave(); g.queue = [];
  m = g.spawn('zombie'); m.hp = m.maxHp = 1e6; run(g, 2);
  check(m.poisonT > 0, 'Venom poisons');
  g = withDice([[7, 4]]); g.startWave(); g.queue = [];
  const ms = [0, 0.3, 0.6].map((d) => { const q = g.spawn('zombie', d); q.hp = q.maxHp = 1e6; return q; });
  const bolts = collect(g, 3, 'bolt');
  check(bolts.some((b) => b.chain.length >= 3) && ms.every((q) => q.hp < 1e6), 'Bolt chains through several monsters');
  g = withDice([[7, 2]]); g.startWave(); g.queue = [];
  const grp = [0, 0.1, 0.2].map((d) => { const q = g.spawn('zombie', d); q.hp = q.maxHp = 1e6; return q; });
  run(g, 4);
  check(grp.every((q) => q.hp < 1e6), 'Fire bursts hit a group');
  g = withDice([[7, 6, 2]]); const c = g.chips; run(g, 5);
  check(g.chips > c, 'Lucky dice make chips');
  // Tiers and power-ups.
  const dmgOf = (tier, power = 0) => { const q = withDice([[7, 1, tier]]); q.power[1] = power; q.startWave(); q.queue = []; const z = q.spawn('zombie'); z.hp = z.maxHp = 1e6; run(q, 6); return 1e6 - z.hp; };
  check(dmgOf(2) > dmgOf(1) * 2, 'a tier 2 die hits more than twice as hard as tier 1');
  check(dmgOf(1, 3) > dmgOf(1) * 1.4, 'power-ups add damage');
}

function checkMonsters() {
  let g = fresh(); g.wave = 6; g.startWave(); g.queue = [];
  const p = g.spawn('pumpkin'); g.damage(p, 1e9, 'fire');
  check(g.monsters.filter((m) => m.kind === 'pumpkinling').length === ENEMIES.pumpkin.split, 'a pumpkin bursts into pumpkinlings');
  g = fresh(); g.startWave(); g.queue = [];
  const v = g.spawn('vampire'); v.hp = v.maxHp / 2; run(g, 3);
  check(v.hp > v.maxHp / 2, 'an untouched vampire heals');
  g = withDice([[0, 1, 3], [1, 2, 2], [2, 3, 2]]); g.wave = 4; g.startWave(); g.queue = [];
  const lord = g.spawn('gravelord'); lord.hp = 1e9;
  const sc = collect(g, 12, 'scramble');
  check(sc.length >= 2 && sc.every((e) => e.face !== e.was), 'the Grave Lord rerolls your dice');
  g = withDice([[0, 1, 3], [1, 2, 2]]); g.wave = 9; g.startWave(); g.queue = [];
  const count = g.spawn('count'); count.hp = 1e9;
  const dr = collect(g, 8, 'drain');
  check(dr.length >= 1 && g.slots[0].tier < 3, 'The Count drains your best die');
  g = withDice([[0, 1]]); g.wave = 14; g.startWave(); g.queue = [];
  const king = g.spawn('lich'); king.hp = 1e9;
  collect(g, 6, 'summon');
  check(g.monsters.some((m) => m.kind === 'pumpkinling'), 'the Pumpkin King summons pumpkinlings');
  g = fresh(); g.wave = 4; g.startWave(); g.queue = [];
  const boss = g.spawn('gravelord'); boss.hp = 1e9; boss.d = PATH.length - 0.01; g.step(STEP);
  check(g.hearts === RULES.hearts - ENEMIES.gravelord.hearts, `a boss that gets round costs ${ENEMIES.gravelord.hearts} hearts`);
  const s = new Set(); for (let k = 1; k <= 5; k++) { const q = fresh(k); q.chips = 1e4; for (let i = 0; i < 6; i++) q.roll(); s.add(q.slots.map((d) => (d ? d.face : 0)).join()); }
  check(s.size >= 4, 'different seeds roll different dice');
  check(pathAt(0).x < 0 && pathAt(PATH.length).x > 0, 'monsters come in on the left and leave on the right');
}

function playOne(seed, style) {
  const g = new Game(seed); const b = new Bot({ seed, style }); let acts = 0;
  while (!g.over && g.elapsed < 1500) { g.step(STEP); const a = b.decide(g, STEP); if (a && apply(g, a)) acts++; }
  return { won: g.won, wave: g.wave, hearts: g.hearts, t: g.elapsed, merges: g.merges, rolls: g.rolls, acts, tier: Math.max(0, ...g.slots.filter(Boolean).map((d) => d.tier)), score: g.score };
}

function checkBot() {
  const one = playOne(4242, 'smart');
  console.log(`bot: ${JSON.stringify(one)}`);
  check(one.wave >= 1, 'the run ends');
  const idle = new Game(7); for (let i = 0; i < 900 / STEP && !idle.over; i++) { if (idle.phase === 'break') idle.callWave(); idle.step(STEP); }
  check(idle.over && !idle.won && idle.wave <= 2, `a player who never rolls loses early (wave ${idle.wave})`);
  const N = 60;
  const stats = {};
  for (const style of ['smart', 'noarrange', 'blind']) {
    const rs = []; for (let s = 1; s <= N; s++) rs.push(playOne(s, style));
    const avg = (k) => rs.reduce((a, r) => a + r[k], 0) / N;
    stats[style] = { win: rs.filter((r) => r.won).length / N, wave: avg('wave'), t: avg('t'), merges: avg('merges'), rolls: avg('rolls'), acts: avg('acts'), tier: avg('tier') };
    const st = stats[style];
    console.log(`balance ${style}: wins ${Math.round(st.win * 100)}%, avg wave ${st.wave.toFixed(1)}, ${Math.round(st.t)} s, ${st.rolls.toFixed(0)} rolls, ${st.merges.toFixed(0)} merges, ${(st.acts / (st.t / 60)).toFixed(1)} actions a minute, top tier ${st.tier.toFixed(1)}`);
  }
  const s = stats.smart;
  check(s.win >= 0.4 && s.win <= 0.85, `the bot wins most runs but not all (${Math.round(s.win * 100)}%)`);
  check(s.t >= 240 && s.t <= 480, `a run lasts 4 to 8 minutes (${Math.round(s.t)} s)`);
  check(stats.noarrange.win <= s.win / 2 && stats.noarrange.wave < s.wave - 1, 'arranging rows into hands clearly matters');
  check(stats.blind.win <= s.win / 3, 'rolling and merging without a plan does much worse');
  check(s.merges >= 8 && s.tier >= 3, `the bot merges dice up to tier 3+ (${s.merges.toFixed(0)} merges)`);
  check(s.acts / (s.t / 60) >= 8, 'there is something to do every few seconds');
}

checkTable();
checkHands();
checkActions();
checkWaves();
checkDice();
checkMonsters();
checkBot();
console.log(`(${((Date.now() - t0) / 1000).toFixed(1)} s)`);
if (failures.length) { console.log(`PLAYTEST FAIL (${failures.length})`); process.exit(1); }
console.log('PLAYTEST PASS');
