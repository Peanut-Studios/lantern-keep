// Browser smoke test: serves the game, lets the playtest bot play a whole run
// through real clicks (build cards, map tiles, upgrade and night buttons), fails on any
// script error, and saves screenshots.
// Run: node tests/smoke.mjs [dir]   (dir defaults to game/; verify.sh passes build/web)
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { serve } from '../tools/serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const dir = process.argv[2] || 'game';
const OUT = process.env.SCREENS || 'build/screens'; // SCREENS=dir keeps parallel runs apart
fs.mkdirSync(OUT, { recursive: true });

const server = await serve(dir);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('requestfailed', (r) => errors.push(`request failed: ${r.url()}`));
const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };

// Click the centre of map tile (c, r) on the real canvas.
async function clickTile(c, r) {
  const box = await page.locator('#scene').boundingBox();
  const W = await page.evaluate(() => window.__pw.world);
  const x = box.x + ((c * W.tile + W.tile / 2) / W.w) * box.width;
  const y = box.y + ((W.top + r * W.tile + W.tile / 2) / W.h) * box.height;
  await page.mouse.move(x, y);
  await page.mouse.click(x, y);
}

try {
  await page.goto(`http://127.0.0.1:${server.address().port}/?seed=4242&turbo=8`);
  await page.waitForSelector('body[data-ready="1"]', { timeout: 15000 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/1-title.png` });
  await page.evaluate(async () => { const m = await import('./js/bot.js'); window.__bot = new m.Bot(); window.__last = 0; });
  await page.click('[data-act="start"]');
  await page.waitForTimeout(300);
  const cards = await page.locator('[data-build]').count();
  check(cards === 5, `all 5 build cards are on the bar (${cards})`);
  // Pause: the clock stops while paused.
  await page.keyboard.press('p');
  const t0 = await page.evaluate(() => window.__pw.state.game.elapsed);
  await page.waitForTimeout(500);
  const t1 = await page.evaluate(() => window.__pw.state.game.elapsed);
  check(await page.evaluate(() => window.__pw.state.paused) && t1 === t0, 'pausing stops the clock');
  await page.keyboard.press('p');

  let builds = 0; let ups = 0; let nights = 0; let blessed = 0;
  const shots = { dusk: false, place: false, night: false, boss: false, bless: false };
  for (let i = 0; i < 6000; i++) {
    const s = await page.evaluate(() => {
      const g = window.__pw.state.game;
      const dt = g.elapsed - window.__last; window.__last = g.elapsed;
      return { phase: window.__pw.state.phase, gphase: g.phase, night: g.night, act: window.__bot.decide(g, Math.max(dt, 0.05)), boss: g.monsters.some((m) => m.kind === 'king'), monsters: g.monsters.length, pieces: g.pieces.length };
    });
    if (s.phase !== 'play') break;
    const act = s.act;
    if (act && act.type === 'build') {
      const placing = await page.evaluate(() => window.__pw.state.placing);
      if (placing !== act.kind) await page.click(`[data-build="${act.kind}"]`);
      if (!shots.place && s.pieces >= 3) {
        const box = await page.locator('#scene').boundingBox();
        await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5);
        await page.waitForTimeout(150);
        await page.screenshot({ path: `${OUT}/2-placing.png` }); shots.place = true;
      }
      await clickTile(act.c, act.r);
      builds++;
    } else if (act && act.type === 'upgrade') {
      const p = await page.evaluate((id) => { const q = window.__pw.state.game.piece(id); return q && { c: q.c, r: q.r }; }, act.id);
      if (p) {
        await page.keyboard.press('Escape');
        await clickTile(p.c, p.r);
        // The run can end between the bot's decision and this click; then there is nothing to upgrade.
        if ((await page.evaluate(() => window.__pw.state.phase)) !== 'play') break;
        // The inspector redraws as gold and moths change; fall back to the U key if the button moved under the click.
        try { await page.click('[data-act="upgrade"]', { timeout: 1500 }); } catch { await page.keyboard.press('u'); }
        ups++;
      }
    } else if (act && act.type === 'choose') {
      const sel = `[data-bless="${act.id}"]`;
      await page.waitForSelector(sel, { state: 'visible', timeout: 5000 });
      await page.waitForTimeout(350);
      if (!shots.bless) { await page.screenshot({ path: `${OUT}/4b-blessing.png` }); shots.bless = true; }
      await page.click(sel);
      blessed++;
    } else if (act && act.type === 'night') {
      await page.click('#nightBtn');
      nights++;
    }
    if (!shots.night && s.gphase === 'night' && s.night >= 2 && s.monsters >= 6) { await page.waitForTimeout(100); await page.screenshot({ path: `${OUT}/3-night.png` }); shots.night = true; }
    if (!shots.dusk && s.gphase === 'dusk' && s.night >= 3) { await page.keyboard.press('Escape'); await page.waitForTimeout(400); await page.screenshot({ path: `${OUT}/4-dusk.png` }); shots.dusk = true; }
    if (!shots.boss && s.boss) { await page.waitForTimeout(1200); await page.screenshot({ path: `${OUT}/5-boss.png` }); shots.boss = true; }
    await page.waitForTimeout(25);
  }
  await page.waitForTimeout(2200);
  await page.screenshot({ path: `${OUT}/6-over.png` });
  const end = await page.evaluate(() => { const g = window.__pw.state.game; return { phase: window.__pw.state.phase, won: g.won, night: g.night, kills: g.kills, score: g.score, pieces: g.pieces.length, blessings: (g.blessings || []).length }; });
  console.log(`smoke: ${JSON.stringify(end)} builds=${builds} upgrades=${ups} nights started=${nights}`);
  check(blessed >= 1 && end.blessings >= 1, `blessings are offered and taken by clicking (${blessed})`);
  check(end.phase === 'over', 'the bot plays a whole run by clicking the real page');
  check(builds >= 8 && end.pieces >= 6, `the bot builds through the cards and the map (${builds} builds)`);
  check(end.kills >= 30, `towers kill monsters in the browser (${end.kills})`);
  check(await page.isVisible('#modal.on [data-act="start"]'), 'the end screen offers a new run');
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/8-1280x720.png` });
  await page.setViewportSize({ width: 900, height: 1000 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/7-narrow.png`, fullPage: true });
} catch (e) {
  failures.push(String(e));
  console.log(`FAIL ${e}`);
}
check(errors.length === 0, `no script errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
await browser.close();
server.close();
if (failures.length) { console.log('SMOKE FAIL'); process.exit(1); }
console.log(`SMOKE PASS (screenshots in ${OUT}/)`);
