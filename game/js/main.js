// Wires the rules (logic.js), the painted map (scene.js), the page (ui.js) and the sound (audio.js).
import { WORLD, PIECES, MONSTERS, NIGHTS, RULES } from './data.js';
import { Game, tileAt, ROAD_TILES, BLOCKED_TILES, isKeepTile } from './logic.js';
import { Scene, W, H } from './scene.js';
import * as ui from './ui.js';
import { audio } from './audio.js';

const $ = (id) => document.getElementById(id);
const STEP = 1 / 60;
const params = new URLSearchParams(location.search);
const BEST_KEY = 'lantern-keep.best';
const turbo = Number(params.get('turbo')) || 1; // test hook: extra speed for the smoke test

const state = {
  phase: 'title', // title | play | over
  game: new Game(1), placing: null, selected: 0, speed: 1, paused: false, boss: false,
  best: Number(localStorage.getItem(BEST_KEY) || 0),
};
let once = {}; // one-time teaching toasts, per run
let offerAt = 0; // when the last blessing offer arrived

function render() {
  const g = state.game;
  ui.renderHud(g, state);
  ui.renderInspect(g, state);
  ui.renderTonight(g);
  scene.selected = state.selected;
  const d = state.placing && PIECES[state.placing];
  ui.hint(state.phase !== 'play' ? ''
    : d ? `Placing <b>${d.name}</b> · ${touchMode ? 'tap a tile twice to build' : 'click a free tile'} · <kbd>Esc</kbd> cancel`
      : g.pieces.length === 0 && g.phase === 'dusk' ? `Pick the <b>Lantern</b> card below <kbd>${PIECES.lantern.key}</kbd> and hang it beside the road` : '');
}

function feed(events) { scene.handle(events); audio.handle(events); }

function start() {
  const seed = params.has('seed') ? Number(params.get('seed')) : Math.floor(Math.random() * 1e9);
  state.game = new Game(seed);
  Object.assign(state, { phase: 'play', placing: null, selected: 0, paused: false, boss: false });
  once = {};
  $('pause').classList.remove('on');
  ui.resetHud();
  ui.closeModal();
  audio.phase('dusk');
  ui.banner('Dusk', '', 'Hang lanterns, then build towers in their light');
  render();
}

// ---------- the player's actions (the smoke test calls these through real clicks) ----------
function pick(kind) {
  if (state.phase !== 'play' || state.paused) return;
  if (!PIECES[kind] || PIECES[kind].soon) return;
  state.placing = state.placing === kind ? null : kind;
  state.selected = 0;
  if (state.placing && state.game.gold < PIECES[kind].cost) ui.toast(`A ${PIECES[kind].name} costs ${PIECES[kind].cost} gold`, 'bad');
  refreshHover();
  render();
}

// Why a piece cannot go on this tile (null when it can).
function denyReason(c, r, kind) {
  const g = state.game;
  const k = `${c},${r}`;
  if (c < 0 || r < 0 || c >= WORLD.cols || r >= WORLD.rows) return 'Off the map';
  if (ROAD_TILES.has(k)) return 'That is the road. Build beside it.';
  if (isKeepTile(c, r)) return 'That is the keep itself.';
  if (BLOCKED_TILES.has(k)) return 'An old tree or rock is in the way.';
  if (g.pieceAt(c, r)) return 'Something is already built here.';
  if (kind && g.gold < PIECES[kind].cost) return `You need ${PIECES[kind].cost - g.gold} more gold.`;
  if (!g.canBuild(c, r)) return 'You cannot build right now.';
  return null;
}

function clickTile(c, r) {
  if (state.phase !== 'play' || state.paused) return;
  const g = state.game;
  if (state.placing) {
    const kind = state.placing;
    const p = g.pieceAt(c, r);
    if (p) { state.placing = null; state.selected = p.id; audio.ui('pick'); render(); return; }
    const why = denyReason(c, r, kind);
    if (why) { ui.toast(why, 'bad'); audio.ui('deny'); render(); return; }
    if (g.build(kind, c, r)) {
      feed(g.events); g.events = [];
      if (g.gold < PIECES[kind].cost) state.placing = null;
    }
  } else {
    const p = g.pieceAt(c, r);
    state.selected = p ? p.id : 0;
    if (p) audio.ui('pick');
  }
  refreshHover();
  render();
}

function upgrade() {
  const g = state.game;
  if (state.phase !== 'play' || state.paused || !state.selected) return;
  const p0 = g.piece(state.selected);
  if (!p0) return;
  const cost = g.upCost(p0);
  if (cost == null) { ui.toast(`This ${PIECES[p0.kind].name} is at its best`, ''); audio.ui('deny'); return; }
  if (!g.upgrade(state.selected)) { ui.toast(`You need ${cost - g.gold} more gold`, 'bad'); audio.ui('deny'); return; }
  feed(g.events); g.events = [];
  const p = g.piece(state.selected);
  ui.toast(`${PIECES[p.kind].name} is now level ${p.lvl}`, 'gold');
  render();
}

function sell() {
  const g = state.game;
  if (state.phase !== 'play' || state.paused || !state.selected) return;
  if (!g.sell(state.selected)) return;
  feed(g.events); g.events = [];
  state.selected = 0;
  render();
}

function beginNight() {
  if (state.phase !== 'play' || state.paused) return;
  if (state.game.startNight()) handleEvents(state.game.events);
  state.game.events = [];
  render();
}

// Take a blessing from the offer (the modal's cards, or keys 1-3).
function choose(id) {
  const g = state.game;
  if (state.phase !== 'play' || !g.offer || typeof g.choose !== 'function') return false;
  if (!g.choose(id)) return false;
  handleEvents(g.events);
  g.events = [];
  ui.closeModal();
  audio.ui('close');
  render();
  return true;
}

function showOffer() {
  const g = state.game;
  if (state.phase !== 'play' || !Array.isArray(g.offer) || !g.offer.length) return;
  if (ui.currentModal() === 'blessing') return;
  ui.blessingModal(g.offer, g.night);
  audio.ui('open');
}

function toggleSpeed() {
  state.speed = state.speed === 1 ? 2 : 1;
  $('speedBtn').textContent = `x${state.speed}`;
  $('speedBtn').classList.toggle('fast', state.speed > 1);
}

function setPause(on) {
  if (on && state.phase !== 'play') return;
  if (state.paused === on) return;
  state.paused = on;
  $('pause').classList.toggle('on', on);
  document.body.classList.toggle('paused', on);
  audio.ui(on ? 'open' : 'close');
  render();
}
const togglePause = () => setPause(!state.paused);

function setMute() { audio.toggleMute(); ui.renderSound(audio.muted, audio.volume); ui.toast(audio.muted ? 'Sound off' : 'Sound on'); }
function setVolume(v) {
  audio.setVolume(v);
  if (audio.muted && v > 0) audio.toggleMute();
  ui.renderSound(audio.muted, audio.volume);
}

// ---------- events from the rules: banners, toasts, sound, the blessing modal ----------
function bossOf(n) { const b = (NIGHTS[n - 1] || []).find(([k]) => MONSTERS[k] && MONSTERS[k].boss); return b && MONSTERS[b[0]]; }
function teach(key, text, kind = '') { if (once[key]) return; once[key] = true; ui.toast(text, kind); }

function handleEvents(events) {
  const g = state.game;
  for (const e of events) {
    if (e.type === 'nightStart') {
      const boss = bossOf(e.night);
      ui.banner(`Night ${e.night}`, boss ? 'boss' : '', boss ? `${boss.name} walks tonight` : e.night === RULES.nights ? 'The last night' : 'Keep the road lit');
    } else if (e.type === 'dawn') ui.banner('Dawn', 'win', `+${e.gold} gold`);
    else if (e.type === 'leak') {
      if (e.hearts > 1) ui.toast(`${MONSTERS[e.kind] ? MONSTERS[e.kind].name : 'A boss'} reached the gate! −${e.hearts} hearts`, 'bad');
      else teach('leak', 'A monster reached the gate! Light the road farther out.', 'bad');
    } else if (e.type === 'kill' && e.boss) ui.banner(`${MONSTERS[e.kind] ? MONSTERS[e.kind].name : 'The boss'} falls!`, 'win', `+${e.gold} gold`);
    else if (e.type === 'snuff') teach('snuff', 'Moths are dimming a lantern! Shoot them down.', 'bad');
    else if (e.type === 'summon') teach('summon', 'The Moth Queen calls her brood!', 'bad');
    else if (e.type === 'armor') teach('armor', 'Arrows glance off armor. Mages and braziers pass through.', '');
    else if (e.type === 'offer') offerAt = performance.now();
    else if (e.type === 'bless') ui.toast(`Blessing: <b>${ui.blessLabel(e.id)}</b>`, 'gold');
  }
  feed(events);
  const boss = g.phase === 'night' && g.monsters.some((m) => MONSTERS[m.kind] && MONSTERS[m.kind].boss);
  if (boss !== state.boss) { state.boss = boss; if (boss) audio.phase('boss'); else if (g.phase === 'night') audio.phase('night'); }
}

function checkOver() {
  const g = state.game;
  if (!g.over || state.phase !== 'play') return;
  state.phase = 'over';
  state.placing = null;
  state.selected = 0;
  const newBest = g.score > state.best;
  if (newBest) { state.best = g.score; localStorage.setItem(BEST_KEY, String(g.score)); }
  ui.banner(g.won ? 'Victory' : 'Darkness falls', g.won ? 'win' : 'lose', g.won ? 'The sun rises on the keep' : '');
  setTimeout(() => { if (state.game === g) { ui.endScreen(g, newBest, state.best); audio.ui('open'); } }, 1700);
  render();
}

// ---------- the loop ----------
let last = performance.now();
let acc = 0;
let tipT = 0;
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (state.phase === 'play' && !state.paused) {
    acc += dt * state.speed * turbo;
    let n = 0;
    while (acc >= STEP && n++ < 40) {
      acc -= STEP;
      state.game.step(STEP);
      if (state.game.events.length) handleEvents(state.game.events);
      checkOver();
    }
    if (acc > STEP * 40) acc = 0;
    render();
    // An offer waits a moment after dawn so the dawn banner gets its beat.
    if (state.game.offer && ui.currentModal() !== 'blessing' && performance.now() - offerAt > 900) showOffer();
  }
  if ((tipT -= dt) <= 0) { tipT = 0.12; if (mouse.over) mapTip(); }
  if (!state.paused) scene.update(dt, state.game);
  scene.draw(state.game);
  requestAnimationFrame(frame);
}
// ---------- input on the map: mouse hover, tooltips, clicks and two-tap touch placement ----------
const stage = $('stageWrap');
const tip = $('tip');
const mouse = { over: false, x: 0, y: 0, cx: 0, cy: 0 };
let touchMode = false;
let touchArm = null; // the tile a first tap previewed: a second tap on it builds

function worldAt(clientX, clientY) {
  const r = $('scene').getBoundingClientRect();
  return { x: ((clientX - r.left) / r.width) * W, y: ((clientY - r.top) / r.height) * H };
}
function refreshHover() {
  if (!mouse.over && !touchArm) { scene.hover = null; return; }
  const [c, r] = tileAt(mouse.x, mouse.y);
  const kind = state.placing;
  scene.hover = { c, r, kind, ok: !kind || !denyReason(c, r, kind) };
  stage.classList.toggle('placing', !!kind);
  stage.style.cursor = !kind && state.game.pieceAt(c, r) ? 'pointer' : '';
}
function showTip(html, x, y) {
  if (tip.dataset.h !== html) { tip.innerHTML = html; tip.dataset.h = html; }
  tip.classList.add('on');
  tip.style.left = `${Math.max(8, Math.min(window.innerWidth - tip.offsetWidth - 8, x + 16))}px`;
  tip.style.top = `${Math.max(8, Math.min(window.innerHeight - tip.offsetHeight - 8, y + 18))}px`;
}
function hideTip() { tip.classList.remove('on'); }

// The tooltip over the map: why a tile is denied, or what a monster or piece is.
function mapTip() {
  if (state.phase !== 'play' || ui.modalOpen() || state.paused || touchMode) { hideTip(); return; }
  const g = state.game;
  const { x, y } = mouse;
  const [c, r] = tileAt(x, y);
  if (state.placing) {
    const p = g.pieceAt(c, r);
    const why = p ? null : denyReason(c, r, state.placing);
    if (why) showTip(`<div class="deny">${why}</div>`, mouse.cx, mouse.cy); else hideTip();
    return;
  }
  let best = null; let bd = 1e9;
  for (const m of g.monsters) {
    const s = (MONSTERS[m.kind] && MONSTERS[m.kind].size) || 15;
    const d = Math.hypot(m.x - x, m.y - s * 0.7 - y);
    if (d < s + 10 && d < bd) { bd = d; best = m; }
  }
  if (best) { showTip(ui.monsterTip(best.kind, best), mouse.cx, mouse.cy); return; }
  const p = g.pieceAt(c, r);
  if (p) { showTip(ui.pieceMapTip(g, p), mouse.cx, mouse.cy); return; }
  if (isKeepTile(c, r)) { showTip(`<h4>The keep</h4>${g.hearts} hearts left. Every monster at the gate takes one.`, mouse.cx, mouse.cy); return; }
  hideTip();
}

stage.addEventListener('pointermove', (ev) => {
  if (ev.pointerType === 'touch') return;
  touchMode = false;
  Object.assign(mouse, worldAt(ev.clientX, ev.clientY), { over: !ev.target.closest('button'), cx: ev.clientX, cy: ev.clientY });
  refreshHover();
  if (mouse.over) mapTip(); else scene.hover = null;
});
stage.addEventListener('pointerleave', (ev) => { if (ev.pointerType === 'touch') return; mouse.over = false; scene.hover = null; hideTip(); });
stage.addEventListener('pointerdown', (ev) => { if (ev.pointerType === 'touch') touchMode = true; });
stage.addEventListener('click', (ev) => {
  if (ev.target.closest('button')) return;
  const w = worldAt(ev.clientX, ev.clientY);
  const [c, r] = tileAt(w.x, w.y);
  if (touchMode && state.placing && !state.game.pieceAt(c, r)) {
    // Touch: the first tap shows the ghost and the range, a second tap on the same tile builds.
    Object.assign(mouse, w);
    if (!touchArm || touchArm[0] !== c || touchArm[1] !== r) {
      touchArm = [c, r];
      refreshHover();
      const why = denyReason(c, r, state.placing);
      if (why) { ui.toast(why, 'bad'); audio.ui('deny'); touchArm = null; }
      return;
    }
    touchArm = null;
  }
  clickTile(c, r);
  if (touchMode) { touchArm = null; scene.hover = null; }
});
stage.addEventListener('contextmenu', (ev) => { ev.preventDefault(); cancel(); });

function cancel() {
  if (state.placing || state.selected) audio.ui('close');
  state.placing = null; state.selected = 0; touchArm = null;
  refreshHover();
  render();
}

// ---------- buttons and keys ----------
document.addEventListener('click', (ev) => {
  audio.init();
  const t = ev.target.closest('[data-build],[data-act],[data-bless]');
  if (!t || t.disabled) return;
  if (t.dataset.bless) { choose(t.dataset.bless); return; }
  if (t.dataset.build) { audio.ui('pick'); pick(t.dataset.build); return; }
  const act = t.dataset.act;
  if (act !== 'mute') audio.ui('click');
  if (act === 'start') start();
  else if (act === 'night') beginNight();
  else if (act === 'upgrade') upgrade();
  else if (act === 'sell') sell();
  else if (act === 'speed') toggleSpeed();
  else if (act === 'deselect') cancel();
  else if (act === 'pause') togglePause();
  else if (act === 'resume') setPause(false);
  else if (act === 'restart') { setPause(false); start(); }
  else if (act === 'mute') setMute();
});
document.addEventListener('mouseover', (ev) => {
  const t = ev.target.closest('.card,.bless-card');
  if (t && !t.contains(ev.relatedTarget)) audio.ui('hover');
});
for (const id of ['vol', 'vol2']) $(id).addEventListener('input', (ev) => { audio.init(); setVolume(Number(ev.target.value) / 100); });

document.addEventListener('keydown', (ev) => {
  audio.init();
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
  const key = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
  if (key === 'm') { if (!ev.repeat) setMute(); return; }
  if (key === 'p' || (key === 'Escape' && state.paused)) { if (!ev.repeat) togglePause(); return; }
  if (state.paused) return;
  const modal = ui.currentModal();
  if (modal === 'blessing') {
    const i = Number(key) - 1;
    const ids = state.game.offer || [];
    if (i >= 0 && i < ids.length) choose(ids[i]);
    if (ev.code === 'Space') ev.preventDefault();
    return;
  }
  if (modal) { // title or end screen
    if ((ev.code === 'Space' || key === 'Enter') && !ev.repeat) { ev.preventDefault(); start(); }
    return;
  }
  if (state.phase !== 'play') return;
  const kind = Object.keys(PIECES).find((k) => PIECES[k].key === key && !PIECES[k].soon);
  if (kind) { audio.ui('pick'); pick(kind); }
  else if (ev.code === 'Space') { ev.preventDefault(); if (!ev.repeat) beginNight(); }
  else if (key === 'f') toggleSpeed();
  else if (key === 'Escape') cancel();
  else if (key === 'u') upgrade();
});

// Tooltips for page elements with data-tip (HTML allowed). The map has its own (mapTip).
document.addEventListener('mousemove', (ev) => {
  if (ev.target.closest('#stageWrap') && !ev.target.closest('[data-tip]')) return;
  const el = ev.target.closest('[data-tip]');
  if (!el) { hideTip(); return; }
  showTip(el.dataset.tip, ev.clientX, ev.clientY);
});
document.addEventListener('pointerdown', (ev) => { if (ev.pointerType === 'touch') hideTip(); });

// Lose focus, lose the clock: pause when the tab hides.
document.addEventListener('visibilitychange', () => { if (document.hidden && state.phase === 'play') setPause(true); });

// ---------- layout: the map keeps 16:9 and fills the space it has, at device pixels ----------
const host = $('stageHost');
let fitKey = '';
function fit() {
  const stacked = getComputedStyle(host).getPropertyValue('--stacked').trim() === '1';
  const border = 6; // the stage panel's ink border, both sides
  const aw = host.clientWidth - border;
  const ah = stacked ? Infinity : host.clientHeight - border;
  let w = Math.min(aw, (ah * 16) / 9);
  w = Math.max(256, Math.floor(w / 16) * 16); // a multiple of 16 keeps the height whole
  const h = (w * 9) / 16;
  const k = `${w}x${h}@${window.devicePixelRatio}`;
  if (k === fitKey) return;
  fitKey = k;
  stage.style.width = `${w}px`;
  stage.style.height = `${h}px`;
  scene.resize(w, h);
}

const scene = new Scene($('scene'), $('floaters'));
await document.fonts.ready;
ui.buildCards();
ui.renderSound(audio.muted, audio.volume);
fit();
new ResizeObserver(fit).observe(host);
window.addEventListener('resize', fit);
render();
ui.titleScreen(state.best);
audio.phase('title');
requestAnimationFrame(frame);

// Hooks for the browser smoke test (tests/smoke.mjs). Keep these.
window.__pw = { state, start, pick, clickTile, beginNight, upgrade, sell, choose, togglePause, setPause, fit, world: WORLD, ui };
document.body.dataset.ready = '1';
