// Automated playtest. Run: node tests/playtest.mjs
// Rule checks on the pure logic, then the bot plays whole runs.
// Exit code 0 = pass, 1 = fail. Update the bot when the mechanic changes;
// never delete checks to make it pass.
import { RULES, PIECES, MONSTERS, WORLD } from '../game/js/data.js';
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

function play(seed, bot, maxSeconds = 900) {
  const g = new Game(seed);
  while (!g.over && g.elapsed < maxSeconds) {
    g.step(STEP);
    apply(g, bot.decide(g, STEP));
  }
  return g;
}

checkRules();
const g = play(12345, new Bot());
console.log(`bot: won=${g.won} night=${g.night} hearts=${g.hearts} kills=${g.kills} score=${g.score} pieces=${g.pieces.length} time=${g.elapsed.toFixed(0)}s`);
check(g.over, 'the run ends');
check(g.elapsed > 60 && g.elapsed < 240, `a run lasts 1 to 4 minutes of game time (${g.elapsed.toFixed(0)} s)`);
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
