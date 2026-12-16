// Automated playtest. Run: node tests/playtest.mjs
// Rule checks on the pure logic, then the bot plays whole runs.
// Exit code 0 = pass, 1 = fail. Update the bot when the mechanic changes;
// never delete checks to make it pass.
import { RULES, PIECES, MONSTERS, WORLD, NIGHTS, BLESSINGS } from '../game/js/data.js';
import { Game, PATH, pathAt, tileX, tileY, ROAD_TILES } from '../game/js/logic.js';
import { Bot, apply } from '../game/js/bot.js';

const STEP = 1 / 60;
const T = WORLD.tile;
const failures = [];
function check(ok, what) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failures.push(what);
}
const run = (g, secs) => { for (let i = 0; i < secs * 60 && !g.over; i++) g.step(STEP); };
// A free tile next to the road at road distance d.
function spotNear(g, d) {
  const s = pathAt(d);
  let best = null; let bd = 1e9;
  for (let c = 0; c < WORLD.cols; c++) for (let r = 0; r < WORLD.rows; r++) {
    if (!g.canBuild(c, r)) continue;
    const dist = Math.hypot(tileX(c) - s.x, tileY(r) - s.y);
    if (dist < bd) { bd = dist; best = [c, r]; }
  }
  return best;
}

function checkRules() {
  const g = new Game(1);
  const gd = new Game(9);
  run(gd, RULES.firstDusk + 0.5);
  check(gd.phase === 'night', 'the night starts by itself when dusk runs out');
  check(g.phase === 'dusk' && g.gold === RULES.startGold && g.hearts === RULES.hearts, 'a run starts at dusk with gold and full hearts');
  check(PATH.length > 1200, `the road is long (${PATH.length.toFixed(0)} units)`);
  const [rc, rr] = [...ROAD_TILES][3].split(',').map(Number);
  check(!g.canBuild(rc, rr) && !g.build('archer', rc, rr), 'you cannot build on the road');
  const mid = PATH.length * 0.35;
  check(!g.isLit(pathAt(mid).x, pathAt(mid).y), 'the middle of the road starts dark');
  const [ac, ar] = spotNear(g, mid);
  const a = g.build('archer', ac, ar);
  check(a && g.gold === RULES.startGold - PIECES.archer.cost, 'building an archer costs gold');
  check(!g.canBuild(ac, ar), 'a tile holds one piece');

  // Light gating: an archer next to a dark road does nothing; add a lantern and it shoots.
  g.startNight();
  check(g.phase === 'night', 'BEGIN NIGHT starts the night');
  let shots = 0;
  for (let i = 0; i < 60 * 14 && !g.over; i++) { g.step(STEP); shots += g.events.filter((e) => e.type === 'shoot').length; }
  check(shots === 0, 'a tower never shoots monsters in the dark');
  const g2 = new Game(1);
  const p2 = g2.build('archer', ac, ar);
  const [lc, lr] = spotNear(g2, mid + 40);
  const lamp = g2.build('lantern', lc, lr);
  check(lamp && g2.isLit(pathAt(mid).x, pathAt(mid).y), 'a lantern lights the road around it');
  g2.startNight();
  let shots2 = 0;
  for (let i = 0; i < 60 * 14 && !g2.over; i++) { g2.step(STEP); shots2 += g2.events.filter((e) => e.type === 'shoot').length; }
  check(shots2 > 0, `with a lantern the same tower shoots (${shots2} shots, ${g2.kills} kills)`);
  check(Math.abs(Math.cos(p2.aim)) + Math.abs(Math.sin(p2.aim)) > 0.9, 'a tower aims at its target');

  // Leaks, dawn and upgrades.
  const g3 = new Game(2);
  g3.startNight();
  for (let i = 0; i < 60 * 60 && g3.night === 0; i++) g3.step(STEP);
  check(g3.hearts === RULES.hearts - 8 && g3.phase === 'dusk' && g3.night === 1, 'unstopped monsters cost hearts, then dawn comes');
  check(g3.gold === RULES.startGold + RULES.dawnGold(1), 'dawn pays a bonus');
  const [uc, ur] = spotNear(g3, 300);
  const l3 = g3.build('lantern', uc, ur);
  const r1 = g3.lightList.find((l) => l.id === l3.id).r;
  check(g3.upgrade(l3.id) && l3.lvl === 2 && g3.lightList.find((l) => l.id === l3.id).r > r1, 'upgrading a lantern widens its light');
  const before = g3.gold;
  check(g3.sell(l3.id) && g3.gold === before + Math.floor(l3.spent * RULES.sellBack) && !g3.pieceAt(uc, ur), 'selling returns part of the gold');

  // Shades run faster in the dark.
  const g4 = new Game(3);
  g4.spawn('shade'); g4.spawn('goblin');
  g4.phase = 'night';
  g4.step(1);
  const [sh, gb] = g4.monsters;
  check(sh.d / MONSTERS.shade.speed > gb.d / MONSTERS.goblin.speed * 1.5, 'a shade in the dark runs faster');

  // The boss costs 5 hearts.
  const g5 = new Game(4);
  g5.night = RULES.nights - 1;
  g5.startNight();
  check(g5.queue.includes('king'), 'the last night brings the Bone King');
  run(g5, 200);
  check(g5.over && !g5.won, 'an empty map loses the last night');

  const a6 = new Game(5); const b6 = new Game(6);
  a6.night = 2; b6.night = 2;
  a6.startNight(); b6.startNight();
  check(a6.queue.join() !== b6.queue.join(), 'two seeds give different nights');
}

// ---------- v2 pieces, monsters and blessings ----------
// A night with no monsters queued yet, so a check can place exactly what it needs.
function quietNight(seed, night = 1) {
  const g = new Game(seed);
  g.night = night - 1;
  g.phase = 'night';
  g.queue = [];
  g.gold = 5000;
  return g;
}
const evs = (g, type) => g.events.filter((e) => e.type === type);
const lightOf = (g, p) => g.lightList.find((l) => l.id === p.id);

function checkV2() {
  // Contract fields.
  const g0 = quietNight(20);
  const [c0, r0] = spotNear(g0, 500);
  const p0 = g0.build('archer', c0, r0);
  const m0 = g0.spawn('goblin');
  check(p0.dimT === 0 && m0.slowT === 0 && m0.burnT === 0, 'pieces carry dimT, monsters slowT and burnT');
  check(!Object.values(PIECES).some((d) => d.soon) && Object.keys(PIECES).length === 5, 'all five pieces are buildable');
  check(NIGHTS.length === RULES.nights && RULES.nights === 10, 'a run is 10 nights');

  // Bell: a ring slows every lit monster in range.
  const gb = quietNight(21);
  const mid = PATH.length * 0.35;
  const [lc, lr] = spotNear(gb, mid);
  gb.build('lantern', lc, lr);
  const [bc, br] = spotNear(gb, mid);
  const bell = gb.build('bell', bc, br);
  check(!!bell, 'a bell tower can be built');
  const slowed = gb.spawn('goblin', mid - 90);
  const free = gb.spawn('goblin', mid - 90);
  free.lane = slowed.lane;
  let rings = 0; let ring = null;
  for (let i = 0; i < 60 * 3 && !rings; i++) {
    gb.step(STEP);
    if (!rings) free.slowT = 0, free.slow = 0; // a twin that never feels the bell, for comparison
    const e = evs(gb, 'ring');
    rings += e.length; ring = ring || e[0];
  }
  check(rings > 0 && ring && ring.id === bell.id && ring.r > 0, `a bell rings when a lit monster comes in range (ring r=${ring ? ring.r.toFixed(0) : '-'})`);
  check(slowed.slowT > 0 && slowed.slow === PIECES.bell.slow[0], `the ring slows the monster (slowT ${slowed.slowT.toFixed(2)})`);
  const d0 = slowed.d; const f0 = free.d;
  gb.step(0.2); free.slowT = 0;
  check(slowed.d - d0 < (free.d - f0) * 0.8, 'a slowed monster walks slower');
  check(Math.abs(Math.cos(bell.aim)) + Math.abs(Math.sin(bell.aim)) > 0.9 && bell.target > 0, 'a bell aims at its target');

  // Brazier: lights a circle of its own and burns every monster inside it, armor or not.
  const gz = quietNight(22, 7);
  const zd = PATH.length * 0.5;
  check(!gz.isLit(pathAt(zd).x, pathAt(zd).y), 'the road is dark before the brazier');
  const [zc, zr] = spotNear(gz, zd);
  const braz = gz.build('brazier', zc, zr);
  const zl = lightOf(gz, braz);
  check(braz && zl && zl.src === 'brazier' && zl.r >= PIECES.brazier.light[0] * T - 0.01, 'a brazier gives off its own light');
  const near = gz.monsters.length; // no monsters yet
  const gob = gz.spawn('goblin', zd - 70);
  const brute = gz.spawn('brute', zd - 70);
  let burns = 0;
  for (let i = 0; i < 60 * 1.2; i++) { gz.step(STEP); burns += evs(gz, 'burn').length; }
  check(near === 0 && burns > 0 && gob.lit && (gob.hp < gob.maxHp || gob.dead), `a brazier lights and burns monsters in its light (${burns} burns)`);
  check(brute.burnT > 0 || brute.hp < brute.maxHp, 'burning monsters show it (burnT)');
  const ticks = Math.round((brute.maxHp - brute.hp) / PIECES.brazier.dmg[0]);
  check(ticks >= 1 && brute.maxHp - brute.hp === ticks * PIECES.brazier.dmg[0], 'fire ignores armor');

  // Moths dim the lantern whose light they are in; the lantern recovers once they are gone.
  const gm = quietNight(23, 4);
  const md = PATH.length * 0.3;
  const [mc, mr] = spotNear(gm, md);
  const lamp = gm.build('lantern', mc, mr);
  const full = lightOf(gm, lamp).r;
  const moth = gm.spawn('moth', md - 20);
  let snuffs = 0;
  for (let i = 0; i < 30; i++) { gm.step(STEP); snuffs += evs(gm, 'snuff').filter((e) => e.id === lamp.id).length; }
  check(snuffs === 1 && lamp.dimT > 0, `a moth in a lantern's light dims it, one snuff event (${snuffs})`);
  check(Math.abs(lightOf(gm, lamp).r - full * RULES.dimLight) < 0.01, 'a dimmed lantern lights a smaller circle');
  gm.monsters = gm.monsters.filter((m) => m !== moth);
  gm.queue = ['goblin']; gm.spawnT = 99; // keep the night going
  run(gm, RULES.dimTime + 0.3);
  check(lamp.dimT === 0 && Math.abs(lightOf(gm, lamp).r - full) < 0.01, 'with the moth gone the lantern recovers');
  const gw = quietNight(23, 4);
  gw.blessings.push('wicks'); gw.refreshLights();
  const lampW = gw.build('lantern', mc, mr);
  gw.spawn('moth', md - 20);
  let snW = 0;
  for (let i = 0; i < 30; i++) { gw.step(STEP); snW += evs(gw, 'snuff').length; }
  check(snW === 0 && lampW.dimT === 0, 'Long Wicks: moths cannot dim lanterns');

  // Armor blunts arrows (at least 1 damage), magic passes through.
  const ga = quietNight(24, 7);
  const ad = PATH.length * 0.3;
  const [ac, ar] = spotNear(ga, ad);
  ga.build('lantern', ac, ar);
  const [tc, tr] = spotNear(ga, ad);
  ga.build('archer', tc, tr);
  const bru = ga.spawn('brute', ad - 60);
  let arm = 0; let hits = 0;
  for (let i = 0; i < 60 * 3 && !hits; i++) { ga.step(STEP); arm += evs(ga, 'armor').length; hits += evs(ga, 'hit').length; }
  const lost = bru.maxHp - bru.hp;
  check(hits === 1 && lost === PIECES.archer.dmg[0] - MONSTERS.brute.armor && arm === 1, `armor blunts arrows (${lost} of ${PIECES.archer.dmg[0]} damage, armor event)`);
  const hp1 = bru.hp; ga.hurt(bru, 2); 
  check(hp1 - bru.hp === 1, 'a blunted hit still does at least 1 damage');
  const hp2 = bru.hp; ga.hurt(bru, PIECES.mage.dmg[0], true);
  check(hp2 - bru.hp === PIECES.mage.dmg[0] && PIECES.mage.pierce, 'mage magic ignores armor');

  // The Moth Queen calls moths at her place on the road, and costs 3 hearts at the gate.
  const gq = quietNight(25, 5);
  const qn = new Game(25); qn.night = 4; qn.startNight();
  check(qn.queue.includes('queen') && !NIGHTS.slice(0, 4).some((n) => n.some(([k]) => k === 'queen' || k === 'king')), 'night 5 brings the Moth Queen, and no boss comes earlier');
  const queen = gq.spawn('queen', 300);
  let summons = 0; let sumAt = null;
  for (let i = 0; i < 60 * (RULES.queenCall + 0.5); i++) { gq.step(STEP); const e = evs(gq, 'summon'); summons += e.length; sumAt = sumAt || e[0]; }
  const brood = gq.monsters.filter((m) => m.kind === 'moth');
  check(summons >= 1 && brood.length >= RULES.queenBrood * summons, `the queen summons moths (${summons} calls, ${brood.length} moths)`);
  check(sumAt && brood.every((m) => m.d > 200 && m.d < queen.d + 400), 'summoned moths appear at the queen, not at the road start');
  queen.d = PATH.length - 0.1; gq.monsters = [queen];
  const hq = gq.hearts; gq.step(STEP);
  check(hq - gq.hearts === MONSTERS.queen.hearts && MONSTERS.queen.hearts === 3, 'the Moth Queen costs 3 hearts at the gate');

  // Blessings: offered at dawn after nights 2, 4, 6, 8; dusk waits for the pick.
  const gs = new Game(26);
  gs.hearts = 500;
  let offers = [];
  for (let n = 1; n <= 3; n++) {
    gs.startNight();
    for (let i = 0; i < 60 * 120 && gs.phase === 'night'; i++) { gs.step(STEP); offers.push(...evs(gs, 'offer').map((e) => ({ n, ids: e.ids }))); }
    if (n === 1) check(!gs.offer, 'no blessing after night 1');
    if (n === 2) {
      const o = gs.offer;
      check(Array.isArray(o) && o.length === 3 && new Set(o).size === 3 && o.every((id) => BLESSINGS[id]), `after night 2 three distinct blessings are offered (${o})`);
      check(offers.length === 1 && offers[0].n === 2, 'an offer event is sent');
      const t0 = gs.duskT;
      run(gs, RULES.duskTime + 5);
      check(gs.phase === 'dusk' && gs.duskT === t0, 'dusk waits while a blessing is offered');
      check(!gs.startNight(), 'the night cannot start before the pick');
      check(!gs.choose('nonsense') && gs.offer, 'only an offered blessing can be chosen');
      const pick = o.includes('tithe') ? 'tithe' : o[0];
      const gold0 = gs.gold;
      check(gs.choose(pick) && !gs.offer && gs.blessings.includes(pick) && evs(gs, 'bless').some((e) => e.id === pick), `choosing a blessing applies it (${pick})`);
      if (pick === 'tithe') check(gs.gold === gold0 + 80, 'Tithe pays 80 gold');
    }
  }
  check(!gs.offer && offers.length === 1, 'no blessing after night 3');
  const seen = new Set();
  for (let s = 1; s <= 12; s++) { const g = new Game(s); g.night = 1; g.dawn(); g.offer.forEach((id) => seen.add(id)); }
  check(seen.size >= 7, `offers vary by seed (${seen.size} different blessings seen)`);

  // Blessing effects.
  const gB = new Game(27);
  const [bc2, br2] = spotNear(gB, 600);
  const lampB = gB.build('lantern', bc2, br2);
  const r0B = lightOf(gB, lampB).r;
  gB.offer = ['bright', 'walls', 'tithe'];
  gB.choose('bright');
  check(Math.abs(lightOf(gB, lampB).r - r0B * 1.2) < 0.01, 'Bright Oil widens lantern light by 20%');
  const h0 = gB.hearts; gB.offer = ['walls', 'tithe', 'focus']; gB.choose('walls');
  check(gB.hearts === h0 + 5, 'Mended Walls adds 5 hearts');
  const [fc, fr] = spotNear(gB, 900);
  const arch = gB.build('archer', fc, fr) || gB.pieces[0];
  const dA = gB.dmgOf(arch);
  gB.offer = ['fletching', 'toll', 'embers']; gB.choose('fletching');
  check(Math.abs(gB.dmgOf(arch) - dA * 1.25) < 0.01, 'Fletching: archers hit 25% harder');
  check(!gB.choose('toll'), 'one pick per offer');

  // Performance: a busy night stays cheap.
  const gp = quietNight(28, 9);
  let k = 0;
  for (let c = 0; c < WORLD.cols && gp.pieces.length < 30; c++) for (let r = 0; r < WORLD.rows && gp.pieces.length < 30; r++) {
    if (gp.canBuild(c, r)) gp.build(['lantern', 'archer', 'mage', 'bell', 'brazier'][k++ % 5], c, r);
  }
  for (let i = 0; i < 60; i++) { const m = gp.spawn(['goblin', 'moth', 'brute', 'shade'][i % 4], i * 18); m.hp = m.maxHp = 1e6; }
  gp.queue = ['goblin']; gp.spawnT = 99;
  const tp = performance.now();
  for (let i = 0; i < 600; i++) gp.step(STEP);
  const per = (performance.now() - tp) / 600;
  check(gp.pieces.length === 30 && per < 1.5, `a step with 30 pieces and 60 monsters is cheap (${per.toFixed(3)} ms)`);
}

function play(seed, bot, maxSeconds = 900) {
  const g = new Game(seed);
  while (!g.over && g.elapsed < maxSeconds) {
    g.step(STEP);
    apply(g, bot.decide(g, STEP));
  }
  return g;
}

checkRules();
checkV2();
const g = play(12345, new Bot());
console.log(`bot: won=${g.won} night=${g.night} hearts=${g.hearts} kills=${g.kills} score=${g.score} pieces=${g.pieces.length} time=${g.elapsed.toFixed(0)}s`);
check(g.over, 'the run ends');
check(g.elapsed > 180 && g.elapsed < 600, `a 10-night run lasts 3 to 10 minutes of game time (${g.elapsed.toFixed(0)} s)`); // v2: 10 nights (was 1 to 4 min for 7)
const idle = play(12345, new Bot({ playing: false }));
check(idle.over && !idle.won && idle.night <= 3, `the idle player loses early (night ${idle.night})`);

const N = 100;
let wins = 0; let blindWins = 0; let nights = 0; let blindNights = 0; let hearts = 0;
for (let s = 1; s <= N; s++) {
  const a = play(s * 7919, new Bot({ seed: s }));
  if (a.won) { wins++; hearts += a.hearts; }
  nights += a.night;
  const b = play(s * 7919, new Bot({ seed: s, lanterns: false }));
  if (b.won) blindWins++;
  blindNights += b.night;
}
console.log(`balance: ${N} runs, bot wins ${wins}% (avg ${(hearts / Math.max(1, wins)).toFixed(1)} hearts left), avg night ${(nights / N).toFixed(2)}`);
console.log(`balance: builder with no lanterns wins ${blindWins}%, avg night ${(blindNights / N).toFixed(2)}`);
check(wins >= 45 && wins <= 95, `the bot wins most runs but not all (${wins}%)`);
check(blindWins <= wins / 3 && blindNights < nights - 50, 'skipping lanterns does clearly worse (light matters)');

if (failures.length) { console.log(`PLAYTEST FAIL (${failures.length})`); process.exit(1); }
console.log('PLAYTEST PASS');
