// Browser smoke test: serves the game, lets the playtest bot play a whole run through real
// clicks (belt cards, then the tower site on the 3D board; drag and drop; right click to trash;
// the next-wave button), fails on any script error, and saves screenshots.
// Run: node tests/smoke.mjs [dir]   (dir defaults to game/; verify.sh passes build/web)
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { serve } from '../tools/serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const dir = process.argv[2] || 'game';
const OUT = process.env.SCREENS || 'build/screens'; // SCREENS=dir keeps parallel runs apart
fs.mkdirSync(OUT, { recursive: true });

const server = await serve(dir);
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

// Click the real canvas where the scene's own picking says `site` is.
async function clickSite(site) {
  const p = await st((s) => window.__pw.siteClickPoint(s), site);
  if (!p) return false;
  await page.mouse.move(p.x, p.y);
  await page.mouse.click(p.x, p.y);
  return true;
}
const card = (slot) => page.locator(`#beltTrack .card[data-slot="${slot}"]:not(.leaving)`);
// Click a belt card where it is right now (cards slide along the belt, so no waiting for them to settle).
async function clickCard(slot, button = 'left') {
  const b = await card(slot).boundingBox({ timeout: 1500 }).catch(() => null);
  if (!b) return false;
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2, { button });
  return true;
}

try {
  // Every check moves the game clock itself (?manual): slow software GL on CI then plays exactly the
  // same game as a fast machine, and every action is still a real click on the page.
  await page.goto(`http://127.0.0.1:${server.address().port}/?seed=4242&manual`);
  await page.waitForSelector('body[data-ready="1"]', { timeout: 60000 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/1-title.png` });
  check(await page.isVisible('#modal.on [data-act="start"]'), 'the title screen shows a Play button');
  await page.click('[data-act="start"]');
  await st(() => window.__pw.advance(0.05));
  await page.waitForTimeout(700); // cards slide in from the hopper
  const n0 = await page.locator('#beltTrack .card:not(.leaving)').count();
  check(n0 >= 3, `the belt starts with at least 3 floor cards (${n0})`);

  // Pause: the clock stops while paused.
  await page.keyboard.press('p');
  const t0 = await st(() => window.__pw.state.game.elapsed);
  await st(() => window.__pw.advance(1));
  const t1 = await st(() => window.__pw.state.game.elapsed);
  check(await st(() => window.__pw.state.paused) && t1 === t0, 'pausing stops the clock');
  await page.keyboard.press('p');
  await page.waitForFunction(() => !document.body.classList.contains('paused'), null, { timeout: 10000 });
  await page.waitForTimeout(300);

  // Click a card, hover a site: the ghost preview and the site tag show. Then click to place.
  // Use the newest card: the oldest falls off when the belt is full. Retry like a player would if a
  // card moved under the pointer.
  const newest = () => st(() => window.__pw.state.game.conveyor.length - 1);
  let slot = -1;
  for (let i = 0; i < 6; i++) {
    slot = await newest();
    await clickCard(slot);
    if ((await st(() => window.__pw.state.pick)) === slot) break;
    await page.keyboard.press('Escape');
  }
  check(await st(() => window.__pw.state.pick) >= 0, 'clicking a card picks it up');
  const p0 = await st(() => window.__pw.siteClickPoint(0));
  await page.mouse.move(p0.x, p0.y);
  const ghost = await page.waitForFunction(() => !!window.__pw.scene.ghost && window.__pw.scene.ghost.site === 0, null, { timeout: 10000 }).then(() => true, () => false);
  check(ghost, 'hovering a site shows the ghost stack');
  check(await page.waitForSelector('#siteTag.on', { timeout: 10000 }).then(() => true, () => false), 'the site tag explains the drop');
  await page.screenshot({ path: `${OUT}/2-placing.png` });
  await page.mouse.click(p0.x, p0.y);
  check(await st(() => window.__pw.state.game.towers[0].floors.length) === 1, 'clicking the site stacks the floor there');

  // Drag and drop the newest card onto site 1.
  await page.waitForTimeout(600); // let the belt settle after the drop
  const box = await card(await newest()).boundingBox();
  const p1 = await st(() => window.__pw.siteClickPoint(1));
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 40, box.y - 40, { steps: 4 });
  await page.mouse.move(p1.x, p1.y, { steps: 6 });
  await page.waitForTimeout(200);
  await page.mouse.up();
  check(await st(() => window.__pw.state.game.towers[1].floors.length) === 1, 'drag and drop stacks a floor');

  // Right click trashes a card.
  const before = await st(() => window.__pw.state.game.conveyor.length);
  if (before) {
    await page.waitForTimeout(600);
    await clickCard(0, 'right');
    check(await st(() => window.__pw.state.game.conveyor.length) === before - 1, 'right click on a card trashes it');
  }
  // The next-wave button calls the wave early.
  await page.click('#waveBtn');
  check(await st(() => window.__pw.state.game.phase) === 'wave', 'the next-wave button starts the wave early');

  // The bot plays a whole run. The test moves the game clock itself (?manual), a quarter second per
  // look, so slow software GL on CI plays the same run as a fast machine; every action is a real click.
  await page.goto(`http://127.0.0.1:${server.address().port}/?seed=4242&manual`);
  await page.waitForSelector('body[data-ready="1"]', { timeout: 60000 });
  await page.evaluate(async () => { const m = await import('./js/bot.js'); window.__bot = new m.Bot(); window.__last = 0; });
  await page.click('[data-act="start"]');

  let drops = 0; let trashes = 0;
  const shots = { wave: false, boss: false, inspect: false };
  const deadline = Date.now() + 15 * 60 * 1000;
  while (Date.now() < deadline) {
    const s = await st(() => {
      window.__pw.advance(0.25);
      const g = window.__pw.state.game;
      const act = window.__bot.decide(g, 0.25);
      return { phase: window.__pw.state.phase, gphase: g.phase, wave: g.waveNo, act, boss: g.monsters.some((m) => m.kind === 'mothership'), monsters: g.monsters.length, pick: window.__pw.state.pick };
    });
    if (s.phase !== 'play') break;
    const act = s.act;
    if (act && act.type === 'place') {
      if (s.pick !== act.slot && !(await clickCard(act.slot))) continue;
      if ((await st(() => window.__pw.state.pick)) !== act.slot) continue;
      if (await clickSite(act.site)) drops++;
    } else if (act && act.type === 'trash') {
      if (await clickCard(act.slot, 'right')) trashes++;
    }
    if (!shots.wave && s.gphase === 'wave' && s.wave >= 4 && s.monsters >= 8) { await page.screenshot({ path: `${OUT}/3-wave.png` }); shots.wave = true; }
    if (!shots.inspect && s.wave >= 6 && s.gphase === 'break') {
      const p = await st(() => { const g = window.__pw.state.game; const t = g.towers.reduce((a, b) => (b.floors.length > a.floors.length ? b : a)); return window.__pw.siteClickPoint(t.site); });
      if (p) { await page.keyboard.press('Escape'); await page.mouse.move(p.x, p.y); await page.waitForTimeout(250); await page.screenshot({ path: `${OUT}/4-inspect.png` }); shots.inspect = true; }
    }
    if (!shots.boss && s.boss) { await st(() => window.__pw.advance(3)); await page.waitForTimeout(600); await page.screenshot({ path: `${OUT}/5-boss.png` }); shots.boss = true; }
  }
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${OUT}/6-over.png` });
  const end = await st(() => { const g = window.__pw.state.game; return { phase: window.__pw.state.phase, won: g.won, wave: g.wave, kills: g.kills, fusions: g.fusions, score: g.score, floors: g.towers.reduce((a, t) => a + t.floors.length, 0), hearts: g.hearts }; });
  console.log(`smoke: ${JSON.stringify(end)} drops=${drops} trashes=${trashes}`);
  check(end.phase === 'over', 'the bot plays a whole run by clicking the real page');
  check(drops >= 25, `the bot stacks floors through the belt and the board (${drops} drops)`);
  check(end.fusions >= 3, `floors fuse in the browser (${end.fusions})`);
  check(end.kills >= 60, `towers kill saucers in the browser (${end.kills})`);
  check(await page.isVisible('#modal.on [data-act="restart"]'), 'the end screen offers a new run');
  await page.click('[data-act="restart"]');
  await page.waitForTimeout(400);
  check(await st(() => window.__pw.state.phase === 'play' && window.__pw.state.game.wave === 0), 'Play again starts a fresh run');
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/7-1280x720.png` });
  await page.setViewportSize({ width: 900, height: 1000 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/8-narrow.png`, fullPage: true });
} catch (e) {
  failures.push(String(e));
  console.log(`FAIL ${e}`);
}
check(errors.length === 0, `no script errors${errors.length ? `: ${errors.slice(0, 5).join(' | ')}` : ''}`);
await browser.close();
server.close();
if (failures.length) { console.log('SMOKE FAIL'); process.exit(1); }
console.log(`SMOKE PASS (screenshots in ${OUT}/)`);
