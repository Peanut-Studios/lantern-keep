// Automated playtest. Run: node tests/playtest.mjs
// Rule checks on the pure logic, then the bot plays whole runs.
// Exit code 0 = pass, 1 = fail. Update the bot when the mechanic changes;
// never delete checks to make it pass.
import { RULES, FLOORS, ENEMIES, WAVES, SITES } from '../game/js/data.js';
import { Game, PATH, ROAD_TILES, stackResult, floorRange, coverage } from '../game/js/logic.js';
import { Bot, apply } from '../game/js/bot.js';

const STEP = 1 / 60;
const failures = [];
function check(ok, what) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failures.push(what);
}
const run = (g, secs, until = () => false) => { for (let i = 0; i < secs * 60 && !g.over && !until(g); i++) g.step(STEP); };
const evs = (g, secs, type) => { let n = 0; for (let i = 0; i < secs * 60 && !g.over; i++) { g.step(STEP); n += g.events.filter((e) => e.type === type).length; } return n; };
const F = (kind, lvl = 1) => ({ kind, lvl });

function checkBoard() {
  check(PATH.length > 20, `the road is long (${PATH.length.toFixed(1)} tiles)`);
  check(SITES.every(([x, y]) => !ROAD_TILES.has(`${x},${y}`)), 'no tower site sits on the road');
  check(SITES.every(([x, y]) => coverage(x, y, 2.0) > 0.5), 'every site covers some road');
  check(new Set(SITES.map((s) => s.join())).size === SITES.length, 'sites are distinct');
}

function checkStacking() {
  let r = stackResult([], 'ballista');
  check(r.ok && r.floors.length === 1 && r.floors[0].lvl === 1, 'a floor on an empty site starts a tower');
  r = stackResult([F('ballista')], 'ballista');
  check(r.ok && r.floors.length === 1 && r.floors[0].lvl === 2 && r.fused === 1, 'two identical floors fuse into level 2');
  r = stackResult([F('ballista', 2), F('ballista')], 'ballista');
  check(r.ok && r.floors.length === 1 && r.floors[0].lvl === 3 && r.fused === 2, 'fusions chain: L2 + L1 + L1 becomes one L3');
  r = stackResult([F('cannon')], 'ballista');
  check(r.ok && r.floors.length === 2, 'different floors stack up');
  r = stackResult([F('ballista', 3)], 'ballista');
  check(r.ok && r.floors.length === 2, 'level 3 is the cap: another floor stacks on top');
  check(!stackResult([], 'roof').ok, 'a roof needs a floor under it');
  check(!stackResult([F('cannon'), F('roof')], 'ballista').ok, 'a roofed tower cannot grow');
  check(!stackResult(Array.from({ length: RULES.maxHeight }, (_, i) => F(i % 2 ? 'cannon' : 'ballista')), 'catapult').ok, `towers stop at ${RULES.maxHeight} floors`);
  const one = [F('ballista')]; const three = [F('ballista'), F('cannon'), F('catapult')];
  check(floorRange(three, 0) > floorRange(one, 0), 'a taller tower shoots farther (height is range)');
  check(floorRange([F('ballista'), F('roof')], 0) > floorRange([F('ballista'), F('cannon')], 0), 'a roof adds more range than a floor');
}

function checkRules() {
  const g = new Game(1);
  check(g.phase === 'break' && g.hearts === RULES.hearts && g.conveyor.length === RULES.startFloors.length, 'a run starts in a break with hearts and starting floors');
  const kind0 = g.conveyor[0].kind;
  check(g.place(0, 0) && g.towers[0].floors.length === 1 && g.towers[0].floors[0].kind === kind0 && g.conveyor.length === 2, 'placing moves a floor from the belt onto the site');
  g.conveyor.unshift({ id: 999, kind: kind0 });
  check(g.place(0, 0) && g.towers[0].floors[0].lvl === 2 && g.events.some((e) => e.type === 'fuse'), 'placing a matching floor fuses it (fuse event)');
  g.conveyor.unshift({ id: 998, kind: 'roof' });
  check(!g.place(0, 1) && g.events.some((e) => e.type === 'blocked'), 'an illegal drop is refused with a reason');
  check(g.trash(0) && !g.conveyor.some((c) => c.id === 998), 'trash removes a floor from the belt');

  const c = new Game(2);
  const n0 = c.conveyor.length;
  run(c, RULES.arriveBreak + 0.05);
  check(c.conveyor.length === n0 + 1, 'new floors arrive on the belt');
  run(c, RULES.arriveBreak * 3);
  check(c.conveyor.length === RULES.slots, 'the belt holds at most its slots');
  const oldest = c.conveyor[0].id;
  let drops = 0;
  for (let i = 0; i < 60 * 3 && !drops; i++) { c.step(STEP); drops += c.events.filter((e) => e.type === 'drop').length; }
  check(drops === 1 && c.conveyor.length === RULES.slots && !c.conveyor.some((x) => x.id === oldest), 'a full belt drops its oldest floor');

  const w = new Game(3);
  run(w, RULES.firstBreak + 0.1);
  check(w.phase === 'wave' && w.waveNo === 1, 'the first wave starts by itself after the break');
  const w2 = new Game(3);
  check(w2.callWave() && w2.phase === 'wave' && w2.bonus > 0, 'calling the wave early starts it and pays a bonus');

  // An undefended wave leaks into the keep, then the next break comes.
  const l = new Game(4);
  l.conveyor = [];
  l.arriveT = 1e9;
  l.callWave();
  run(l, 120, (x) => x.wave >= 1);
  check(l.hearts === RULES.hearts - WAVES[0][0][1] && l.phase === 'break' && l.wave === 1, 'unstopped enemies cost hearts, then a break comes');

  // A tower shoots, aims at its target and kills.
  const s = new Game(5);
  s.towers[0].floors = [{ id: 1, kind: 'ballista', lvl: 2, cd: 0, aim: 0, fired: -9, target: 0 }];
  s.callWave();
  let shots = 0; let aimed = false;
  for (let i = 0; i < 60 * 40 && s.wave < 1; i++) {
    s.step(STEP);
    shots += s.events.filter((e) => e.type === 'shoot').length;
    const f = s.towers[0].floors[0]; const m = s.monsters.find((q) => q.id === f.target);
    if (m && Math.abs(Math.atan2(m.y - s.towers[0].y, m.x - s.towers[0].x) - f.aim) < 0.01) aimed = true;
  }
  check(shots > 0 && s.kills > 0, `a ballista floor shoots and kills (${shots} shots, ${s.kills} kills)`);
  check(aimed, 'a floor aims at its target');

  // Crystal boosts its neighbours.
  const b = new Game(6);
  const hit = (floors) => {
    const x = new Game(6); x.towers[0].floors = floors.map((f, i) => ({ id: i + 1, kind: f.kind, lvl: f.lvl, cd: 0, aim: 0, fired: -9, target: 0 }));
    x.spawn('tank'); x.phase = 'wave'; const m = x.monsters[0]; m.d = 0; m.lane = 0;
    for (let i = 0; i < 60 * 30 && !x.shots.length; i++) { x.step(STEP); if (x.monsters[0]) x.monsters[0].d = Math.max(0, x.monsters[0].d); }
    return x.shots.length ? x.shots[0].dmg : 0;
  };
  void b;
  check(hit([F('ballista'), F('crystal')]) > hit([F('ballista'), F('cannon')]), 'a crystal boosts the floor next to it');

  // Armor blunts hits, but every hit does at least 1.
  const a = new Game(7);
  a.spawn('tank');
  const t = a.monsters[0]; const hp0 = t.hp;
  a.hurt(t, 10);
  check(hp0 - t.hp === 10 - ENEMIES.tank.armor, 'armor takes damage off each hit');
  a.hurt(t, 1);
  check(hp0 - t.hp === 10 - ENEMIES.tank.armor + 1, 'a blunted hit still does at least 1');

  // A zapper knocks the top floor off the tallest tower nearby.
  const z = new Game(8);
  z.towers[2].floors = ['ballista', 'cannon', 'catapult'].map((k, i) => ({ id: 50 + i, kind: k, lvl: 1, cd: 9, aim: 0, fired: -9, target: 0 }));
  z.towers[0].floors = [{ id: 60, kind: 'ballista', lvl: 1, cd: 9, aim: 0, fired: -9, target: 0 }];
  z.phase = 'wave'; z.queue = ['scout'];
  z.spawn('zapper');
  const zm = z.monsters[0];
  zm.d = 3.2; zm.zapT = 0.05;
  for (let i = 0; i < 60 * 2 && z.towers[2].floors.length === 3; i++) { z.step(STEP); for (const f of z.towers[2].floors) f.cd = 9; }
  check(z.towers[2].floors.length === 2 && z.towers[2].floors[1].kind === 'cannon', 'a zapper knocks the top floor off a tower');

  // Waves and the boss.
  check(WAVES.length === RULES.waves, `there are ${RULES.waves} waves`);
  check(WAVES.findIndex((wv) => wv.some(([k]) => ENEMIES[k].boss)) === RULES.waves - 1, 'only the last wave brings the Mothership');
  const boss = new Game(9);
  boss.wave = RULES.waves - 1; boss.callWave();
  check(boss.queue.includes('mothership'), 'the last wave queues the Mothership');
  const lk = new Game(10); lk.phase = 'wave'; lk.queue = ['scout']; lk.spawn('mothership'); lk.monsters[0].d = PATH.length - 0.01;
  lk.step(STEP);
  check(lk.hearts === RULES.hearts - ENEMIES.mothership.hearts, `the Mothership costs ${ENEMIES.mothership.hearts} hearts at the keep`);
  const r1 = new Game(11); const r2 = new Game(12);
  r1.callWave(); r2.callWave();
  const belt = (x) => { const o = []; for (let i = 0; i < 6; i++) { x.arrive(); o.push(x.conveyor[x.conveyor.length - 1].kind); } return o.join(); };
  check(belt(new Game(11)) !== belt(new Game(12)), 'two seeds give different belts');
  check(Object.keys(FLOORS).every((k) => FLOORS[k].weight > 0), 'every floor can arrive');
}

function play(seed, bot, maxSeconds = 1200) {
  const g = new Game(seed);
  while (!g.over && g.elapsed < maxSeconds) { g.step(STEP); apply(g, bot.decide(g, STEP)); }
  return g;
}

const t0 = Date.now();
checkBoard();
checkStacking();
checkRules();
const g = play(12345, new Bot());
console.log(`bot: won=${g.won} wave=${g.wave} hearts=${g.hearts} kills=${g.kills} fusions=${g.fusions} score=${g.score} time=${g.elapsed.toFixed(0)}s`);
check(g.over, 'the run ends');
check(g.elapsed > 150 && g.elapsed < 420, `a run lasts 2.5 to 7 minutes of game time (${g.elapsed.toFixed(0)} s)`);
const idle = play(12345, new Bot({ playing: false }));
check(idle.over && !idle.won && idle.wave <= 2, `the idle player loses early (wave ${idle.wave})`);

const N = 60;
let wins = 0; let hearts = 0; let blind = 0; let waves = 0; let blindWaves = 0; let fusions = 0;
for (let s = 1; s <= N; s++) {
  const a = play(s * 7919, new Bot({ seed: s }));
  if (a.won) { wins++; hearts += a.hearts; }
  waves += a.wave; fusions += a.fusions;
  const b = play(s * 7919, new Bot({ seed: s, smart: false }));
  if (b.won) blind++;
  blindWaves += b.wave;
}
const pct = (x) => Math.round((100 * x) / N);
console.log(`balance: ${N} runs, bot wins ${pct(wins)}% (avg ${(hearts / Math.max(1, wins)).toFixed(1)} hearts left), avg wave ${(waves / N).toFixed(2)}, avg fusions ${(fusions / N).toFixed(1)}`);
console.log(`balance: blind stacker (random sites) wins ${pct(blind)}%, avg wave ${(blindWaves / N).toFixed(2)}`);
check(pct(wins) >= 45 && pct(wins) <= 85, `the bot wins most runs but not all (${pct(wins)}%)`);
check(blind <= wins / 2, 'stacking with a plan does clearly better than stacking at random');
console.log(`(${((Date.now() - t0) / 1000).toFixed(1)} s)`);

if (failures.length) { console.log(`PLAYTEST FAIL (${failures.length})`); process.exit(1); }
console.log('PLAYTEST PASS');
