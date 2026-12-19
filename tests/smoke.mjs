// Browser smoke test: serves the game, checks the real interface (Roll button and keys, clicking and
// dragging dice on the 3D table to move, swap and merge, power-ups, pause, next wave), then lets the
// playtest bot play a whole run through real clicks and drags. Fails on any script error; saves screenshots.
// Run: node tests/smoke.mjs [dir]   (dir defaults to game/; verify.sh passes build/web)
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { serve } from '../tools/serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const dir = process.argv[2] || 'game';
const OUT = process.env.SCREENS || 'build/screens'; // SCREENS=dir keeps parallel runs apart
fs.mkdirSync(OUT, { recursive: true });

const server = await serve(dir);
const URL = `http://127.0.0.1:${server.address().port}/?seed=4242&manual`;
// WebGL in headless Chromium runs on SwiftShader (software).
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error' && !/GPU stall|ReadPixels/.test(m.text())) errors.push(m.text()); });
page.on('requestfailed', (r) => errors.push(`request failed: ${r.url()}`));
const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };
const st = (fn, arg) => page.evaluate(fn, arg);
const G = (fn) => st(`(() => { const g = window.__pw.state.game; return (${fn})(g); })()`);
const advance = (sec) => st((s) => window.__pw.advance(s), sec);

// A point on the real canvas where the scene's own picking says `slot` is.
const point = (slot) => st((s) => window.__pw.slotClickPoint(s), slot);
async function clickSlot(slot) {
  const p = await point(slot);
  if (!p) return false;
  await page.mouse.move(p.x, p.y);
  await page.mouse.click(p.x, p.y);
  return true;
}
// Drag die `from` onto slot `to` with the mouse. `hold` runs while the die hangs over the target.
async function dragDie(from, to, hold) {
  const a = await point(from); const b = await point(to);
  if (!a || !b) return false;
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(a.x + 14, a.y - 12, { steps: 3 });
  await page.mouse.move(b.x, b.y, { steps: 6 });
  if (hold) await hold();
  await page.mouse.up();
  return true;
}
// Click a button where it is right now (no waiting for CSS animations to settle).
async function press(sel) {
  const b = await page.locator(sel).first().boundingBox({ timeout: 2000 }).catch(() => null);
  if (!b) return false;
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  return true;
}
// A pair of dice where dropping the first on the second does `kind` ('merge' | 'swap').
const findPair = (kind) => st((k) => {
  const g = window.__pw.state.game;
  for (let i = 0; i < 15; i++) for (let j = 0; j < 15; j++) if (i !== j && g.slots[i] && g.slots[j] && g.preview(i, j).kind === k) return [i, j];
  return null;
}, kind);
const snap = (name, opts = {}) => page.screenshot({ path: `${OUT}/${name}.png`, ...opts });
// Park the mouse off the buttons first so no tooltip covers the shot.
const snapClear = async (name) => { await page.mouse.move(4, 300); await page.waitForTimeout(150); await snap(name); };

try {
  // Every check moves the game clock itself (?manual): slow software GL on CI then plays exactly the
  // same game as a fast machine, and every action is still a real click, key or drag on the page.
  await page.goto(URL);
  await page.waitForSelector('body[data-ready="1"]', { timeout: 60000 });
  await page.waitForTimeout(900);
  await snap('1-title');
  check(await page.isVisible('#modal.on [data-act="start"]'), 'the title screen shows a Play button');
  await page.click('[data-act="start"]');
  await advance(0.05);

  // Rolling: the Roll button and the Space key.
  await press('#rollBtn');
  check(await G((g) => g.rolls === 1 && g.diceCount === 1), 'the Roll button rolls a die onto the table');
  await page.keyboard.press('Space');
  check(await G((g) => g.rolls === 2 && g.diceCount === 2), 'Space rolls another die');

  // Pause: the clock stops while paused.
  await page.keyboard.press('p');
  const t0 = await G((g) => g.elapsed);
  await advance(1);
  check(await st(() => window.__pw.state.paused) && (await G((g) => g.elapsed)) === t0, 'pausing stops the clock');
  await page.keyboard.press('p');
  check(!(await st(() => window.__pw.state.paused)), 'P resumes');

  // Clicking a die selects it; Esc lets go.
  const dice = await G((g) => g.slots.map((d, i) => (d ? i : -1)).filter((i) => i >= 0));
  await clickSlot(dice[0]);
  check(await st(() => window.__pw.state.selected) === dice[0], 'clicking a die selects it');
  await page.keyboard.press('Escape');
  check(await st(() => window.__pw.state.selected) === -1, 'Esc drops the selection');

  // Drag a die onto an empty slot: it moves.
  const empty = await G((g) => g.slots.findIndex((d) => !d));
  const id0 = await G((g) => g.slots.find(Boolean).id);
  const from0 = await G((g) => g.slots.findIndex(Boolean));
  await dragDie(from0, empty);
  check(await st(({ e, f, id }) => { const g = window.__pw.state.game; return !!g.slots[e] && g.slots[e].id === id && !g.slots[f]; }, { e: empty, f: from0, id: id0 }), 'dragging a die onto an empty slot moves it');

  // Drag a die onto a different die: they swap.
  let sw = await findPair('swap');
  for (let i = 0; i < 4 && !sw; i++) { await page.keyboard.press('r'); sw = await findPair('swap'); }
  if (sw) {
    const ids = await G((g) => g.slots.map((d) => (d ? d.id : 0)));
    await dragDie(sw[0], sw[1]);
    const after = await G((g) => g.slots.map((d) => (d ? d.id : 0)));
    check(after[sw[1]] === ids[sw[0]] && after[sw[0]] === ids[sw[1]], 'dragging a die onto a different die swaps them');
  } else check(false, 'found two different dice to swap');

  // Waves wait for the player: nothing comes until the Start wave button is pressed.
  await advance(20);
  check(await G((g) => g.phase === 'break' && !g.monsters.length), 'the first wave waits for the player');
  await press('#waveBtn');
  check(await G((g) => g.phase === 'wave'), 'the Start wave button starts the wave');

  // Merge: roll (earning chips by playing the wave) until two dice match, then drag one onto the other.
  let mp = await findPair('merge');
  for (let i = 0; i < 240 && !mp; i++) {
    const can = await G((g) => !g.over && g.chips >= g.rollCost && g.slots.some((d) => !d));
    const brk = await G((g) => g.phase === 'break' && !g.over);
    if (can) await page.keyboard.press('Space'); else if (brk) await page.keyboard.press('n'); else await advance(0.5);
    mp = await findPair('merge');
  }
  if (mp) {
    const m0 = await G((g) => g.merges);
    let tag = false;
    await dragDie(mp[0], mp[1], async () => {
      await page.waitForTimeout(350);
      tag = await page.isVisible('#dropTag.on.merge');
      await snap('2-drag');
    });
    check(tag, 'dragging over a matching die shows the merge tag');
    check(await G((g) => g.merges) === m0 + 1, 'dragging a die onto a matching die merges them');
  } else check(false, 'rolled two matching dice to merge');

  // A power-up button buys a level once there are chips for it.
  for (let i = 0; i < 400 && !(await G((g) => g.over || g.chips >= g.powerCost(3))); i++) await advance(0.5);
  await press('.pw[data-face="3"]');
  check(await G((g) => g.power[3] === 1), 'a power-up button buys a level');

  // The bot plays a whole run. The test moves the game clock itself (?manual), a quarter second per
  // look, so slow software GL on CI plays the same run as a fast machine; every action is a real click,
  // key press or drag on the page.
  await page.goto(URL);
  await page.waitForSelector('body[data-ready="1"]', { timeout: 60000 });
  await page.evaluate(async () => { const m = await import('./js/bot.js'); window.__bot = new m.Bot(); });
  await page.click('[data-act="start"]');

  const acts = { roll: 0, move: 0, power: 0, call: 0, missed: 0 };
  const shots = { wave: false, hand: false, boss: false };
  const deadline = Date.now() + 15 * 60 * 1000;
  while (Date.now() < deadline) {
    const s = await st(() => {
      window.__pw.advance(0.25);
      const g = window.__pw.state.game;
      const act = window.__bot.decide(g, 0.25);
      return { phase: window.__pw.state.phase, gphase: g.phase, wave: g.waveNo, act, boss: g.monsters.some((m) => m.kind === 'gravelord' || m.kind === 'count' || m.kind === 'lich'), monsters: g.monsters.length };
    });
    if (s.phase !== 'play') break;
    const act = s.act;
    if (act && act.type === 'roll') { if (acts.roll % 3 === 2) await page.keyboard.press('Space'); else await press('#rollBtn'); acts.roll++; }
    else if (act && act.type === 'move') { if (await dragDie(act.from, act.to)) acts.move++; else acts.missed++; }
    else if (act && act.type === 'power') { await press(`.pw[data-face="${act.face}"]`); acts.power++; }
    else if (act && act.type === 'call') { if (acts.call % 4 === 3) await page.keyboard.press('n'); else await press('#waveBtn'); acts.call++; }
    if (act && !shots.hand && s.wave >= 2 && (await page.locator('#floaters .fl.hand:not(.lost)').count())) {
      await snapClear('4-hand'); shots.hand = true;
    }
    if (!shots.wave && s.gphase === 'wave' && s.wave >= 4 && s.monsters >= 8) { await snapClear('3-wave'); shots.wave = true; }
    if (!shots.boss && s.boss) { await advance(3); await page.waitForTimeout(450); await snapClear('5-boss'); shots.boss = true; }
  }
  await page.waitForTimeout(2500);
  await snap('6-over');
  const end = await G((g) => ({ phase: window.__pw.state.phase, won: g.won, wave: g.wave, kills: g.kills, rolls: g.rolls, merges: g.merges, power: Object.values(g.power).reduce((a, b) => a + b, 0), score: g.score, hearts: g.hearts }));
  console.log(`smoke: ${JSON.stringify(end)} actions=${JSON.stringify(acts)}`);
  check(end.phase === 'over', 'the bot plays a whole run by clicking and dragging on the real page');
  check(end.rolls >= 20, `dice are rolled through the page (${end.rolls})`);
  check(end.merges >= 5, `dice merge through real drags (${end.merges})`);
  check(acts.call >= 10, `waves are started through the Start wave button and N (${acts.call})`);
  check(end.kills >= 100, `dice kill monsters in the browser (${end.kills})`);
  check(shots.hand, 'a row hand label shows over the table');
  check(await page.isVisible('#modal.on [data-act="restart"]'), 'the end screen offers Play again');
  await page.click('#modal.on [data-act="restart"]');
  await page.waitForTimeout(400);
  check(await st(() => window.__pw.state.phase === 'play' && window.__pw.state.game.wave === 0 && window.__pw.state.game.rolls === 0), 'Play again starts a fresh run');
  // A few dice and the first monsters for the layout shots.
  for (let i = 0; i < 4; i++) await page.keyboard.press('Space');
  await advance(9);
  await page.mouse.move(2, 2);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.waitForTimeout(700);
  await snap('7-1280x720');
  await page.setViewportSize({ width: 900, height: 1000 });
  await page.waitForTimeout(700);
  await snap('8-narrow', { fullPage: true });
} catch (e) {
  failures.push(String(e));
  console.log(`FAIL ${e}`);
}
check(errors.length === 0, `no script errors${errors.length ? `: ${errors.slice(0, 5).join(' | ')}` : ''}`);
await browser.close();
server.close();
if (failures.length) { console.log('SMOKE FAIL'); process.exit(1); }
console.log(`SMOKE PASS (screenshots in ${OUT}/)`);
