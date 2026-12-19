// Wires the rules (logic.js), the 3D table (scene3d.js), the page (ui.js, input.js) and the sound (audio.js).
import { RULES, FACES, HANDS, ENEMIES, BOSS_AT } from './data.js';
import { Game } from './logic.js';
import { Scene3D } from './scene3d.js';
import * as ui from './ui.js';
import { initInput, dropInfo } from './input.js';
import { audio } from './audio.js';

const $ = (id) => document.getElementById(id);
const STEP = 1 / 60;
const params = new URLSearchParams(location.search);
const BEST_KEY = 'dice-siege.best';
const TUT_KEY = 'dice-siege.tut';
const turbo = Number(params.get('turbo')) || 1; // test hook: extra speed
// Test hook: with ?manual the clock only moves when the smoke test calls __pw.advance(), so a slow
// software-GL machine plays the same run as a fast one (the bot still acts through real clicks and drags).
const manual = params.has('manual');
const store = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { /* private mode */ } return null; };

const state = {
  phase: 'title', // title | play | over
  game: new Game(1), hover: -1, selected: -1, drag: null, speed: 1, paused: false,
  best: Number(store(BEST_KEY) || 0), tutDone: store(TUT_KEY) === '1',
  waveTotal: 1, waveFill: 0, run: null,
};
const scene = new Scene3D($('scene'));
ui.setScene(scene);
let sceneReady = false;
const playing = () => state.phase === 'play' && !state.paused;

// ---------- the player's actions ----------
function flush() { const g = state.game; const evs = g.events; g.events = []; feed(evs); }
function roll() {
  if (!playing()) return false;
  const ok = state.game.roll(); flush();
  return ok;
}
function moveDie(from, to) {
  const g = state.game;
  if (!playing() || !g.preview(from, to).ok) { audio.ui('deny'); return false; }
  const ok = g.move(from, to); flush();
  state.selected = -1;
  return ok;
}
function powerUp(face) {
  if (!playing()) return false;
  const ok = state.game.powerUp(face); flush();
  if (!ok && !Number.isFinite(state.game.powerCost(face))) { audio.ui('deny'); ui.toast(`<b>${FACES[face].name}</b> is maxed out`, 'bad'); }
  return ok;
}
function callWave() {
  const g = state.game;
  if (!playing() || g.phase !== 'break') return false;
  const bonus = g.callWave(); flush();
  if (bonus > 0) ui.toast(`Called early: <b>+${bonus}</b> chips`, 'gold');
  return true;
}
function setPause(on) {
  if (state.phase !== 'play' || state.paused === on) return;
  state.paused = on; state.drag = null;
  $('pause').classList.toggle('on', on);
  document.body.classList.toggle('paused', on);
  audio.ui(on ? 'open' : 'close');
}
const togglePause = () => setPause(!state.paused);
function toggleSpeed() { state.speed = state.speed === 1 ? 2 : 1; $('speedBtn').textContent = `x${state.speed}`; $('speedBtn').classList.toggle('fast', state.speed === 2); audio.ui('click'); }
function toggleMute() { audio.toggleMute(); ui.renderSound(audio.muted, audio.volume); }

function start() {
  const seed = params.has('seed') ? Number(params.get('seed')) : Math.floor(Math.random() * 1e9);
  state.game = new Game(seed);
  Object.assign(state, { phase: 'play', hover: -1, selected: -1, drag: null, paused: false, waveTotal: 1, waveFill: 0 });
  state.run = { bestHand: null, topTier: 0, hands: [null, null, null], handMade: false, summonTold: false };
  $('pause').classList.remove('on');
  document.body.classList.remove('paused', 'over');
  ui.resetHud(state.game.chips); ui.closeModal();
  audio.init(); audio.phase('break'); audio.ui('click');
  ui.banner('Place your bets!', 'go', `Wave 1 in ${RULES.firstBreak}s`);
}

function finish() {
  const g = state.game;
  state.phase = 'over'; state.selected = -1; state.drag = null;
  document.body.classList.add('over');
  const newBest = g.score > state.best;
  if (newBest) { state.best = g.score; store(BEST_KEY, String(g.score)); }
  setTimeout(() => { if (state.phase === 'over') { ui.endScreen(g, state.run, newBest, state.best); audio.ui('open'); } }, 1600 / turbo);
}

// ---------- events: scene, sound and page juice ----------
const RANK = ui.HAND_ORDER;
const bossName = () => { const m = state.game.monsters.find((q) => ENEMIES[q.kind].boss); return ui.bossTitle(m ? ENEMIES[m.kind].name : 'boss'); };
function feed(events) {
  if (!events.length) return;
  scene.handle(events); audio.handle(events);
  const g = state.game; const run = state.run || {};
  let hands = false;
  for (const ev of events) {
    const at = (h = 0.9) => scene.worldScreen(ev.x, ev.y, h);
    const atSlot = (s) => scene.slotScreen(s);
    switch (ev.type) {
      case 'roll': case 'move': case 'swap': hands = true; break;
      case 'merge': {
        hands = true; run.topTier = Math.max(run.topTier || 0, ev.tier);
        const p = atSlot(ev.to);
        ui.floater(p.x, p.y, `MERGE! <b>T${ev.tier}</b>`, `merge t${ev.tier}`, 1500, `s${ev.to}`);
        setTimeout(() => { const q = scene.slotScreen(ev.to); ui.floater(q.x, q.y + 28, `${FACES[ev.face].name}!`, 'face', 1300, `f${ev.to}`); }, 260);
        if (ev.tier >= 4) ui.toast(`Tier ${ev.tier} <b>${ui.TIERS[ev.tier - 1]} ${FACES[ev.face].name}</b> die!`, 'gold');
        break;
      }
      case 'hand': run.handMade = true; break;
      case 'powerUp': ui.toast(`<b>${FACES[ev.face].name}</b> power-up level ${ev.lvl}: +${ev.lvl * 20}% ${ev.face === 6 ? 'chips' : 'damage'}`, 'good'); break;
      case 'blocked': ui.toast(ui.esc(ev.why), 'bad'); audio.ui('deny'); break;
      case 'waveStart':
        state.waveTotal = Math.max(1, g.queue.length);
        if (ev.boss) { const b = ENEMIES[ev.boss]; ui.banner(`${b.name}!`, 'boss', `Boss wave ${ev.wave}: ${b.blurb}`); ui.toast(`<b>${ui.bossTitle(b.name)}</b> enters the casino`, 'boss'); }
        else ui.banner(`Wave ${ev.wave}`, '', `${g.queue.length} monsters`);
        break;
      case 'waveEnd':
        ui.toast(`Wave ${ev.wave} cleared! <b>+${ev.bonus}</b> chips`, 'gold');
        if (BOSS_AT[ev.wave + 1]) ui.toast(`Next: <b>${ENEMIES[BOSS_AT[ev.wave + 1]].name}</b>. ${ENEMIES[BOSS_AT[ev.wave + 1]].blurb}`, 'boss');
        break;
      case 'kill': {
        const p = at();
        if (ev.boss) { ui.banner(`${ENEMIES[ev.kind].name} down!`, 'win', ev.chips ? `+${ev.chips} chips` : ''); ui.shake(); }
        else ui.floater(p.x, p.y, `+${ev.chips}`, 'coin', 1000);
        break;
      }
      case 'chips': { const p = atSlot(ev.slot); ui.floater(p.x, p.y - 10, `+${ev.amount}`, 'coin lucky'); break; }
      case 'leak': {
        const p = at(0.6);
        ui.floater(p.x, p.y, `-${ev.hearts} ♥`, 'leak'); ui.flash(); if (ev.boss) ui.shake();
        if (ev.boss) ui.toast(`${bossName()} got round: <b>-${ev.hearts} hearts</b>`, 'bad');
        break;
      }
      case 'scramble': {
        hands = true; const p = atSlot(ev.slot);
        ui.floater(p.x, p.y, 'REROLL!', 'boss-hit');
        ui.toast(`${bossName()} rerolled your <b>${FACES[ev.was].name}</b> die into <b>${FACES[ev.face].name}</b>!`, 'boss');
        break;
      }
      case 'drain': {
        hands = true; const p = atSlot(ev.slot); const d = g.slots[ev.slot];
        ui.floater(p.x, p.y, ev.tier ? `DRAIN! T${ev.tier}` : 'DRAINED!', 'boss-hit');
        ui.toast(ev.tier ? `${bossName()} drained your <b>${FACES[d.face].name}</b> die to tier ${ev.tier}!` : `${bossName()} drained a die away!`, 'boss');
        if (!ev.tier && state.selected === ev.slot) state.selected = -1;
        break;
      }
      case 'summon': {
        const p = at(1.4); ui.floater(p.x, p.y, 'SUMMON!', 'boss-hit');
        if (!run.summonTold) { run.summonTold = true; ui.toast(`${bossName()} summons pumpkinlings!`, 'boss'); }
        break;
      }
      case 'win': ui.banner('The house wins!', 'win', `${g.hearts} hearts left`); finish(); break;
      case 'lose': ui.banner('Casino overrun', 'lose'); finish(); break;
      default: break;
    }
  }
  if (hands) checkHands(events);
}

// Neon hand labels over a row when its hand improves (rolls, moves, merges and boss powers all count).
function checkHands(events) {
  const g = state.game; const run = state.run; if (!run) return;
  g.hands.forEach((h, r) => {
    const now = h ? h.kind : null; const was = run.hands[r];
    if (now === was) return;
    const p = scene.slotScreen(r * 5 + 2);
    if (now && RANK.indexOf(now) > RANK.indexOf(was)) {
      ui.floater(p.x, p.y, `${HANDS[now].name.toUpperCase()}!`, `hand k-${now}`, 1900, `r${r}`);
      if (!events.some((e) => e.type === 'hand' && e.row === r)) audio.ui('hand');
      if (!run.bestHand || RANK.indexOf(now) > RANK.indexOf(run.bestHand)) run.bestHand = now;
    } else ui.floater(p.x, p.y + 6, now ? `${HANDS[now].name}` : `${HANDS[was].name} broken`, 'hand lost', 1400, `r${r}`);
  });
  run.hands = g.hands.map((h) => (h ? h.kind : null));
}

// ---------- the frame ----------
function tutorial() {
  const g = state.game; const run = state.run;
  if (!playing() || state.tutDone || !run) return '';
  if (g.rolls === 0) return 'Roll a die: press <b>Roll</b> or <kbd>Space</kbd>';
  if (g.merges === 0) {
    const pair = g.slots.some((a, i) => a && g.slots.some((b, j) => b && j !== i && a.face === b.face && a.tier === b.tier));
    return pair ? '<b>Drag a die</b> onto a matching die (same face, same tier) to <b>merge</b>' : 'Roll more: two dice with the <b>same face</b> can merge';
  }
  if (!run.handMade && g.wave < 4) return 'Make <b>pairs</b> and <b>straights</b> in a row: drag dice to arrange them';
  state.tutDone = true; store(TUT_KEY, '1');
  return '';
}

function renderPage(dt) {
  const g = state.game;
  const d = state.drag;
  if (d && (!playing() || !g.slots[d.from])) state.drag = null;
  if (state.selected >= 0 && !g.slots[state.selected]) state.selected = -1;
  const info = dropInfo(state, scene);
  scene.hover = state.phase === 'play' ? state.hover : -1;
  scene.selected = state.phase === 'play' ? (state.drag ? state.drag.from : state.selected) : -1;
  scene.drag = state.drag;
  state.waveFill = ui.renderHud(g, state, dt);
  ui.renderDock(g, state);
  ui.renderHands(g);
  ui.renderFoes(g, state);
  const look = state.drag ? state.drag.from : state.hover >= 0 && g.slots[state.hover] && !(state.selected >= 0 && info) ? state.hover : state.selected;
  ui.renderInspect(g, state.phase === 'play' || state.phase === 'over' ? look : -1, info && { drag: !!state.drag, note: info.html, noteCls: info.cls });
  ui.dropTag(info && info.pos, info && info.html, info && info.cls);
  ui.hint(tutorial());
  const stage = $('stage');
  stage.classList.toggle('dragging', !!state.drag);
  stage.classList.toggle('on-die', state.hover >= 0 && !!g.slots[state.hover]);
}

let lastT = performance.now(); let acc = 0; let lastTick = 0;
function frame(now) {
  const dt = Math.min(turbo > 1 ? 0.5 : 0.1, (now - lastT) / 1000); lastT = now;
  const g = state.game;
  let sdt = 0;
  if (playing() && !manual) {
    sdt = dt * state.speed;
    acc += sdt * turbo;
    let n = 0;
    while (acc >= STEP && n < 60 * turbo) {
      acc -= STEP; n++;
      g.step(STEP);
      if (g.events.length) feed(g.events);
      if (g.over) { acc = 0; break; }
    }
    if (g.phase === 'break' && Math.ceil(g.breakT) !== lastTick) { lastTick = Math.ceil(g.breakT); if (lastTick <= 3 && lastTick > 0) audio.ui('tick'); }
  } else if (state.phase === 'over' || manual) sdt = dt; // let effects play out
  scene.update(sdt, g);
  scene.render(g);
  renderPage(dt);
  requestAnimationFrame(frame);
}

// ---------- sizing: the stage keeps 16:9 inside its column ----------
function fit() {
  const host = $('stageHost');
  const stacked = getComputedStyle(host).getPropertyValue('--stacked').trim() === '1';
  const w = host.clientWidth; const h = host.clientHeight;
  let sw = w; let sh = Math.round((w * 9) / 16);
  if (!stacked && sh > h) { sh = h; sw = Math.round((h * 16) / 9); }
  sw = Math.max(320, sw); sh = Math.max(180, sh);
  const st = $('stage');
  st.style.width = `${sw}px`; st.style.height = `${sh}px`;
  if (sceneReady) scene.resize(sw, sh);
}

// Test hook: move the game clock by `sec` seconds now, then sync the table and the page.
function advance(sec) {
  const g = state.game;
  if (!playing()) return;
  for (let t = 0; t < sec - 1e-9 && !g.over; t += STEP) { g.step(STEP); if (g.events.length) feed(g.events); }
  scene.update(0, g);
  renderPage(0);
}

// A screen point (client px) where the scene's own picking returns `slot`: the smoke test clicks there.
function slotClickPoint(slot) {
  const r = $('scene').getBoundingClientRect();
  const c = scene.slotScreen(slot);
  for (let rad = 0; rad <= 30; rad += 5) {
    for (let k = 0; k < (rad ? 8 : 1); k++) {
      const a = (k / 8) * Math.PI * 2;
      const x = r.left + c.x + Math.cos(a) * rad; const y = r.top + c.y + Math.sin(a) * rad;
      if (x > r.left && x < r.right && y > r.top && y < r.bottom && scene.pickSlot(x, y) === slot) return { x, y };
    }
  }
  return null;
}

// ---------- boot ----------
ui.initTips();
initInput({ state, scene, audio, actions: { roll, moveDie, powerUp, callWave, togglePause, toggleSpeed, toggleMute, start, playing } });
for (const id of ['vol', 'vol2']) {
  $(id).addEventListener('input', (e) => { audio.init(); audio.setVolume(Number(e.target.value) / 100); if (audio.muted && audio.volume > 0) audio.toggleMute(); ui.renderSound(audio.muted, audio.volume); });
}
document.addEventListener('visibilitychange', () => { if (document.hidden && playing() && turbo === 1 && !manual) setPause(true); });
window.addEventListener('resize', fit);
fit();
await scene.load();
sceneReady = true;
fit();
ui.buildDock();
ui.renderSound(audio.muted, audio.volume);
ui.titleScreen(state.best);
audio.phase('title');
window.__pw = { state, start, advance, roll, moveDie, powerUp, callWave, togglePause, setPause, slotClickPoint, scene, fit };
document.body.dataset.ready = '1';
requestAnimationFrame(frame);
