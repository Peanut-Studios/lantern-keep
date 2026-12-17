// Wires the rules (logic.js), the 3D board (scene3d.js), the page (ui.js) and the sound (audio.js).
import { RULES, FLOORS, ENEMIES, WAVES } from './data.js';
import { Game, KEEP } from './logic.js';
import { Scene3D } from './scene3d.js';
import * as ui from './ui.js';
import { audio } from './audio.js';

const $ = (id) => document.getElementById(id);
const STEP = 1 / 60;
const params = new URLSearchParams(location.search);
const BEST_KEY = 'stack-up.best';
const turbo = Number(params.get('turbo')) || 1; // test hook: extra speed
// Test hook: with ?manual the clock only moves when the smoke test calls __pw.advance(), so a slow
// software-GL machine plays the same run as a fast one (the bot still acts through real clicks).
const manual = params.has('manual');
let best = 0;
try { best = Number(localStorage.getItem(BEST_KEY) || 0); } catch { /* private mode */ }

const state = {
  phase: 'title', // title | play | over
  game: new Game(1), pick: -1, hover: -1, selected: -1, speed: 1, paused: false, best,
};
let placed = 0; // drops this run (for the first-time hint)
let drag = null; // {slot, x, y, moved}

const scene = new Scene3D($('scene'));
ui.setThumbs((k, l) => scene.thumbnail(k, l));

// ---------- the player's actions ----------
function pickSlot(slot) {
  if (state.phase !== 'play' || state.paused) return;
  const g = state.game;
  if (slot < 0 || slot >= g.conveyor.length || state.pick === slot) { state.pick = -1; audio.ui('close'); }
  else { state.pick = slot; audio.ui('pick'); }
}

function placeAt(site) {
  const g = state.game; const slot = state.pick;
  if (state.phase !== 'play' || state.paused || slot < 0 || !g.conveyor[slot]) return false;
  const id = g.conveyor[slot].id;
  const ok = g.place(slot, site);
  const evs = g.events; g.events = [];
  feed(evs);
  if (!ok) { audio.ui('deny'); const b = evs.find((e) => e.type === 'blocked'); if (b) ui.toast(b.why, 'bad'); return false; }
  ui.cardLeaves(id, 'placed');
  placed += 1;
  state.pick = g.conveyor.length ? Math.min(slot, g.conveyor.length - 1) : -1;
  if (placed === 1) state.pick = -1;
  state.selected = site;
  return true;
}

function trashSlot(slot) {
  const g = state.game;
  if (state.phase !== 'play' || state.paused || !g.conveyor[slot]) return;
  g.trash(slot);
  const evs = g.events; g.events = [];
  feed(evs);
  state.pick = -1;
}

function callWave() {
  const g = state.game;
  if (state.phase !== 'play' || state.paused || g.phase !== 'break') return;
  const bonus = Math.floor(g.breakT * RULES.callBonus);
  if (g.callWave()) { if (bonus > 0) ui.toast(`Called early: <b>+${bonus}</b> score`, 'gold'); const evs = g.events; g.events = []; feed(evs); }
}

function setPause(on) {
  if (state.phase !== 'play') return;
  state.paused = on;
  $('pause').classList.toggle('on', on);
  audio.ui(on ? 'open' : 'close');
}
const togglePause = () => setPause(!state.paused);
function toggleSpeed() { state.speed = state.speed === 1 ? 2 : 1; $('speedBtn').textContent = `x${state.speed}`; $('speedBtn').classList.toggle('fast', state.speed === 2); audio.ui('click'); }

function start() {
  const seed = params.has('seed') ? Number(params.get('seed')) : Math.floor(Math.random() * 1e9);
  state.game = new Game(seed);
  Object.assign(state, { phase: 'play', pick: -1, hover: -1, selected: -1, paused: false });
  placed = 0;
  $('pause').classList.remove('on');
  ui.resetBelt(); ui.resetHud(); ui.closeModal();
  document.body.classList.remove('over');
  audio.init(); audio.phase('break'); audio.ui('click');
  ui.banner('Stack up!', 'go', `Wave 1 in ${RULES.firstBreak}s`);
}

function finish() {
  const g = state.game;
  state.phase = 'over'; state.pick = -1;
  document.body.classList.add('over');
  const newBest = g.score > state.best;
  if (newBest) { state.best = g.score; try { localStorage.setItem(BEST_KEY, String(g.score)); } catch { /* ignore */ } }
  setTimeout(() => { if (state.phase === 'over') { ui.endScreen(g, newBest, state.best); audio.ui('open'); } }, 1600 / turbo);
}

// ---------- events: scene, sound and page juice ----------
function feed(events) {
  if (!events.length) return;
  scene.handle(events); audio.handle(events);
  const g = state.game;
  for (const ev of events) {
    const at = (h = 0.6) => scene.worldScreen(ev.x, ev.y, h);
    switch (ev.type) {
      case 'drop': ui.cardLeaves(ev.id, 'fell'); ui.toast(`A <b>${FLOORS[ev.kind].name}</b> fell off the full belt`, 'bad'); if (state.pick >= 0) state.pick = Math.max(-1, state.pick - 1); break;
      case 'trash': ui.cardLeaves(ev.id, 'trashed'); break;
      case 'fuse': { const p = scene.siteScreen(ev.site); ui.floater(p.x, p.y, `FUSE! L${ev.lvl}`, `fuse l${ev.lvl}`); if (ev.lvl === 3) ui.toast(`Level 3 <b>${FLOORS[ev.kind].name}</b>!`, 'gold'); break; }
      case 'zap': { const p = scene.siteScreen(ev.site); ui.floater(p.x, p.y, 'ZAP!', 'zap'); if (state.selected === ev.site) state.selected = ev.site; break; }
      case 'kill': if (ev.boss) { ui.banner('Mothership down!', 'win'); ui.shake(); } else { const p = at(); ui.floater(p.x, p.y, '+1'); } break;
      case 'leak': { const p = scene.worldScreen(KEEP.x, KEEP.y, 1); ui.floater(p.x, p.y, `-${ev.hearts} ♥`, 'leak'); ui.flash(); ui.shake(); scene.shake && scene.shake(ev.hearts > 1 ? 0.5 : 0.15); break; }
      case 'armor': break;
      case 'waveStart': {
        const list = WAVES[ev.wave - 1].map(([k, c]) => `${c} ${ENEMIES[k].name.toLowerCase()}${c > 1 ? 's' : ''}`).join(', ');
        if (ev.boss) { ui.banner('Mothership!', 'boss', 'It zaps floors and costs 10 hearts'); ui.toast('The <b>Mothership</b> is coming', 'boss'); }
        else ui.banner(`Wave ${ev.wave}`, '', list);
        break;
      }
      case 'waveEnd': ui.toast(`Wave ${ev.wave} cleared! <b>+40</b>`, 'good'); if (ev.wave === RULES.waves - 1) ui.toast('Next: the <b>Mothership</b>. Build tall, but keep spares.', 'boss'); break;
      case 'win': ui.banner('You held!', 'win', `${g.hearts} hearts left`); finish(); break;
      case 'lose': ui.banner('Keep fell', 'lose'); finish(); break;
      default: break;
    }
  }
}

// ---------- the frame ----------
function updateGhost() {
  const g = state.game;
  const site = state.hover;
  scene.hover = state.phase === 'play' ? site : -1;
  let preview = null;
  if (state.phase === 'play' && state.pick >= 0 && site >= 0) {
    preview = g.preview(state.pick, site);
    scene.ghost = preview.ok ? { site, floors: preview.floors } : { site, floors: null, bad: true };
    const item = g.conveyor[state.pick];
    const top = preview.ok && preview.floors[preview.floors.length - 1];
    const html = !preview.ok ? esc(preview.why)
      : preview.fused ? `Fuse! <b>${FLOORS[top.kind].name} L${top.lvl}</b>`
        : `${FLOORS[item.kind].name}<small>floor ${preview.floors.length} of ${RULES.maxHeight}</small>`;
    ui.siteTag(scene.siteScreen(site), html, !preview.ok ? 'bad' : preview.fused ? 'fuse' : '');
  } else { scene.ghost = null; ui.siteTag(null); }
  const shown = site >= 0 ? site : state.selected;
  scene.selected = state.phase === 'play' ? shown : -1;
  ui.renderInspect(g, state.phase === 'play' ? shown : -1, site >= 0 ? preview : null, state.pick >= 0 ? state.pick : undefined);
  const stage = $('stage');
  stage.classList.toggle('picking', state.pick >= 0);
  stage.classList.toggle('on-site', site >= 0);
  stage.classList.toggle('deny', !!(preview && !preview.ok));
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function renderPage() {
  const g = state.game;
  ui.renderBelt(g, state.phase === 'play' ? state.pick : -1, state.paused);
  ui.renderHud(g, state);
  ui.renderFoes(g);
  updateGhost();
  ui.hint(state.phase !== 'play' || state.paused ? ''
    : placed === 0 && state.pick < 0 ? 'Click a floor on the belt <kbd>1</kbd>, then a stone site on the board'
      : placed === 0 ? 'Now click a <b>stone site</b> to stack it there' : '');
}

let lastT = performance.now(); let acc = 0; let lastTick = 0;
function frame(now) {
  // Slow machines (and the software-GL smoke test) get fewer frames: in turbo test mode let one frame
  // carry more game time so a whole run still fits.
  const dt = Math.min(turbo > 1 ? 0.5 : 0.1, (now - lastT) / 1000); lastT = now;
  const g = state.game;
  let sdt = 0;
  if (state.phase === 'play' && !state.paused && !manual) {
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
  renderPage();
  requestAnimationFrame(frame);
}

// ---------- sizing: the stage keeps 16:9 inside its column ----------
function fit() {
  const host = $('stageHost');
  const w = host.clientWidth; const h = host.clientHeight;
  let sw = w; let sh = Math.round(w * 9 / 16);
  if (host.parentElement && getComputedStyle(host).getPropertyValue('--stacked').trim() !== '1' && sh > h) { sh = h; sw = Math.round(h * 16 / 9); }
  sw = Math.max(320, sw); sh = Math.max(180, sh);
  const st = $('stage');
  st.style.width = `${sw}px`; st.style.height = `${sh}px`;
  scene.resize(sw, sh);
}

// ---------- input ----------
function siteAt(e) { return scene.pick(e.clientX, e.clientY); }
const canvas = $('scene');
canvas.addEventListener('pointermove', (e) => { state.hover = siteAt(e); });
canvas.addEventListener('pointerleave', () => { state.hover = -1; });
canvas.addEventListener('click', (e) => {
  if (state.phase !== 'play' || state.paused) return;
  const site = siteAt(e);
  if (state.pick >= 0) { if (site >= 0) placeAt(site); else { state.pick = -1; } return; }
  state.selected = site;
  if (site >= 0) audio.ui('click');
});
canvas.addEventListener('contextmenu', (e) => { e.preventDefault(); state.pick = -1; });

const belt = $('beltTrack');
belt.addEventListener('pointerdown', (e) => {
  const card = e.target.closest('.card');
  if (!card || card.classList.contains('leaving') || e.button !== 0) return;
  audio.init();
  drag = { slot: Number(card.dataset.slot), x: e.clientX, y: e.clientY, moved: false, id: Number(card.dataset.id) };
});
belt.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const card = e.target.closest('.card');
  if (card && !card.classList.contains('leaving')) trashSlot(Number(card.dataset.slot));
});
window.addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 10) {
    drag.moved = true;
    const item = state.game.conveyor.find((i) => i.id === drag.id);
    if (!item) { drag = null; return; }
    state.pick = state.game.conveyor.indexOf(item);
    $('drag').querySelector('img').src = scene.thumbnail(item.kind, 1);
    $('drag').classList.add('on');
    audio.ui('pick');
  }
  if (drag.moved) {
    const d = $('drag'); d.style.left = `${e.clientX}px`; d.style.top = `${e.clientY}px`;
    const r = canvas.getBoundingClientRect();
    state.hover = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom ? siteAt(e) : -1;
  }
});
window.addEventListener('pointerup', (e) => {
  if (!drag) return;
  const d = drag; drag = null;
  $('drag').classList.remove('on');
  if (!d.moved) { pickSlot(d.slot); return; }
  const site = siteAt(e);
  if (site >= 0) placeAt(site); else state.pick = -1;
});

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  audio.init();
  const act = el.dataset.act;
  if (act === 'start' || act === 'restart') start();
  else if (act === 'wave') callWave();
  else if (act === 'pause' || act === 'resume') togglePause();
  else if (act === 'speed') toggleSpeed();
  else if (act === 'mute') { audio.toggleMute(); ui.renderSound(audio.muted, audio.volume); }
});
for (const id of ['vol', 'vol2']) {
  $(id).addEventListener('input', (e) => { audio.init(); audio.setVolume(Number(e.target.value) / 100); if (audio.muted && audio.volume > 0) audio.toggleMute(); ui.renderSound(audio.muted, audio.volume); });
}

window.addEventListener('keydown', (e) => {
  if (e.repeat && e.key !== 'x') return;
  audio.init();
  const k = e.key.toLowerCase();
  if (state.phase !== 'play') { if (k === 'enter' || k === ' ') { e.preventDefault(); start(); } return; }
  if (k === 'p' || (k === 'escape' && state.paused)) { togglePause(); return; }
  if (state.paused) return;
  if (k >= '1' && k <= '4') pickSlot(Number(k) - 1);
  else if (k === 'escape') { state.pick = -1; state.selected = -1; }
  else if (k === 'x' || k === 'delete' || k === 'backspace') { if (state.pick >= 0) trashSlot(state.pick); }
  else if (k === 'n') callWave();
  else if (k === 'f') toggleSpeed();
  else if (k === 'm') { audio.toggleMute(); ui.renderSound(audio.muted, audio.volume); }
});
document.addEventListener('visibilitychange', () => { if (document.hidden && state.phase === 'play' && !state.paused && turbo === 1) setPause(true); });
window.addEventListener('resize', fit);

// Test hook: move the game clock by `sec` seconds now, then sync the board and the page.
function advance(sec) {
  const g = state.game;
  if (state.phase !== 'play' || state.paused) return;
  for (let t = 0; t < sec - 1e-9 && !g.over; t += STEP) { g.step(STEP); if (g.events.length) feed(g.events); }
  scene.update(0, g);
  renderPage();
}

// A screen point (client px) that really picks `site`: the smoke test clicks there with the mouse.
function siteClickPoint(site) {
  const t = state.game.towers[site];
  const r = canvas.getBoundingClientRect();
  const hs = [0.05, 0.3, 0.6, 1, 1.5, 2, 2.5, 3, 3.5, 4];
  for (const h of hs) {
    for (const [dx, dy] of [[0, 0], [0.25, 0.25], [-0.25, 0.25], [0.25, -0.25], [-0.25, -0.25], [0, 0.35], [0.35, 0], [-0.35, 0], [0, -0.35]]) {
      const p = scene.worldScreen(t.x + dx, t.y + dy, h);
      const x = r.left + p.x; const y = r.top + p.y;
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
      if (scene.pick(x, y) === site) return { x, y };
    }
  }
  return null;
}

// ---------- boot ----------
ui.initTips();
fit();
await scene.load();
fit();
ui.renderSound(audio.muted, audio.volume);
ui.titleScreen(state.best);
window.__pw = { state, start, advance, pickSlot, placeAt, trashSlot, callWave, togglePause, setPause, siteClickPoint, scene, fit };
document.body.dataset.ready = '1';
requestAnimationFrame(frame);
