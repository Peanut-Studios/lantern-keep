// Wires the rules (logic.js), the painted map (scene.js) and the page (ui.js) together.
import { WORLD, PIECES, MONSTERS } from './data.js';
import { Game, tileAt } from './logic.js';
import { Scene, W, H } from './scene.js';
import * as ui from './ui.js';
import { audio } from './audio.js';

const $ = (id) => document.getElementById(id);
const STEP = 1 / 60;
const params = new URLSearchParams(location.search);
const BEST_KEY = 'lantern-keep.best';
const turbo = Number(params.get('turbo')) || 1; // test hook: extra speed for the smoke test

const state = { phase: 'title', game: new Game(1), placing: null, selected: 0, speed: 1, best: Number(localStorage.getItem(BEST_KEY) || 0) };

function render() {
  const g = state.game;
  ui.renderHud(g, state);
  ui.renderInspect(g, state);
  ui.renderTonight(g);
  scene.selected = state.selected;
}

function start() {
  const seed = params.has('seed') ? Number(params.get('seed')) : Math.floor(Math.random() * 1e9);
  state.game = new Game(seed);
  state.phase = 'play';
  state.placing = null;
  state.selected = 0;
  ui.resetHud();
  ui.closeModal();
  audio.phase('dusk');
  ui.banner('Dusk', '', 'Hang lanterns, then build towers in their light');
  render();
}

// ---------- the player's actions (the smoke test calls these through real clicks) ----------
function pick(kind) {
  if (state.phase !== 'play') return;
  state.placing = state.placing === kind ? null : kind;
  state.selected = 0;
  render();
}

function clickTile(c, r) {
  if (state.phase !== 'play') return;
  const g = state.game;
  if (state.placing) {
    const kind = state.placing;
    if (g.canBuild(c, r)) {
      if (g.gold < PIECES[kind].cost) { ui.toast(`Not enough gold for a ${PIECES[kind].name}`, 'bad'); return; }
      g.build(kind, c, r);
      scene.handle(g.events);
      audio.handle(g.events);
      g.events = [];
      if (g.gold < PIECES[kind].cost) state.placing = null;
    } else {
      const p = g.pieceAt(c, r);
      if (p) { state.placing = null; state.selected = p.id; }
    }
  } else {
    const p = g.pieceAt(c, r);
    state.selected = p ? p.id : 0;
  }
  render();
}

function upgrade() {
  const g = state.game;
  if (!state.selected || !g.upgrade(state.selected)) return;
  scene.handle(g.events); audio.handle(g.events); g.events = [];
  const p = g.piece(state.selected);
  ui.toast(`${PIECES[p.kind].name} is now level ${p.lvl}`, 'gold');
  render();
}

function sell() {
  const g = state.game;
  if (!state.selected || !g.sell(state.selected)) return;
  scene.handle(g.events); audio.handle(g.events); g.events = [];
  state.selected = 0;
  render();
}

function beginNight() {
  if (state.phase !== 'play') return;
  if (state.game.startNight()) handleEvents(state.game.events);
  state.game.events = [];
  render();
}

function toggleSpeed() {
  state.speed = state.speed === 1 ? 2 : 1;
  $('speedBtn').textContent = `x${state.speed}`;
}

function handleEvents(events) {
  for (const e of events) {
    if (e.type === 'nightStart') ui.banner(`Night ${e.night}`, '', e.night === 7 ? 'The Bone King walks tonight' : 'Keep the road lit');
    else if (e.type === 'dawn') ui.banner('Dawn', 'win', `+${e.gold} gold`);
    else if (e.type === 'leak' && e.hearts > 1) ui.toast('The Bone King reached the gate!', 'bad');
  }
  scene.handle(events);
  audio.handle(events);
  const boss = state.game.phase === 'night' && state.game.monsters.some((m) => MONSTERS[m.kind].boss);
  if (boss !== state.boss) { state.boss = boss; if (boss) audio.phase('boss'); else if (state.game.phase === 'night') audio.phase('night'); }
}

function checkOver() {
  const g = state.game;
  if (!g.over || state.phase !== 'play') return;
  state.phase = 'over';
  state.placing = null;
  const newBest = g.score > state.best;
  if (newBest) { state.best = g.score; localStorage.setItem(BEST_KEY, String(g.score)); }
  ui.banner(g.won ? 'Victory' : 'Darkness falls', g.won ? 'win' : 'lose');
  setTimeout(() => ui.endScreen(g, newBest, state.best), 1500);
  render();
}

// ---------- the loop ----------
let last = performance.now();
let acc = 0;
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (state.phase === 'play') {
    acc += dt * state.speed * turbo;
    let n = 0;
    while (acc >= STEP && n++ < 40) {
      acc -= STEP;
      state.game.step(STEP);
      if (state.game.events.length) handleEvents(state.game.events);
      checkOver();
    }
    render();
  }
  scene.update(dt, state.game);
  scene.draw(state.game);
  requestAnimationFrame(frame);
}

// ---------- input ----------
const stage = $('stageWrap');
function worldAt(ev) {
  const r = $('scene').getBoundingClientRect();
  return { x: ((ev.clientX - r.left) / r.width) * W, y: ((ev.clientY - r.top) / r.height) * H };
}
stage.addEventListener('mousemove', (ev) => {
  const { x, y } = worldAt(ev);
  const [c, r] = tileAt(x, y);
  const g = state.game;
  scene.hover = { c, r, kind: state.placing, ok: g.canBuild(c, r) && (!state.placing || g.gold >= PIECES[state.placing].cost) };
  stage.classList.toggle('placing', !!state.placing);
  stage.style.cursor = !state.placing && g.pieceAt(c, r) ? 'pointer' : '';
});
stage.addEventListener('mouseleave', () => { scene.hover = null; });
stage.addEventListener('click', (ev) => {
  if (ev.target.closest('button')) return;
  const { x, y } = worldAt(ev);
  const [c, r] = tileAt(x, y);
  clickTile(c, r);
  if (scene.hover) scene.hover.ok = state.game.canBuild(c, r);
});
stage.addEventListener('contextmenu', (ev) => { ev.preventDefault(); state.placing = null; state.selected = 0; if (scene.hover) scene.hover.kind = null; render(); });

document.addEventListener('click', (ev) => {
  audio.init();
  const t = ev.target.closest('[data-build],[data-act]');
  if (!t) return;
  audio.ui(t.dataset.build ? 'pick' : 'click');
  if (t.dataset.build) pick(t.dataset.build);
  else if (t.dataset.act === 'start') start();
  else if (t.dataset.act === 'night') beginNight();
  else if (t.dataset.act === 'upgrade') upgrade();
  else if (t.dataset.act === 'sell') sell();
  else if (t.dataset.act === 'speed') toggleSpeed();
});
document.addEventListener('keydown', (ev) => {
  audio.init();
  if (ev.key === 'm' || ev.key === 'M') { audio.toggleMute(); ui.toast(audio.muted ? 'Sound off' : 'Sound on'); return; }
  const kind = Object.keys(PIECES).find((k) => PIECES[k].key === ev.key);
  if (kind) pick(kind);
  else if (ev.code === 'Space') { ev.preventDefault(); if (state.phase === 'play') beginNight(); else start(); }
  else if (ev.key === 'f' || ev.key === 'F') toggleSpeed();
  else if (ev.key === 'Escape') { state.placing = null; state.selected = 0; render(); }
  else if (ev.key === 'u' || ev.key === 'U') upgrade();
});

// Tooltips: any element with data-tip (HTML allowed).
const tip = $('tip');
document.addEventListener('mousemove', (ev) => {
  const el = ev.target.closest('[data-tip]');
  if (!el) { tip.classList.remove('on'); return; }
  tip.innerHTML = el.dataset.tip;
  tip.classList.add('on');
  tip.style.left = `${Math.min(window.innerWidth - tip.offsetWidth - 8, ev.clientX + 14)}px`;
  tip.style.top = `${Math.min(window.innerHeight - tip.offsetHeight - 8, ev.clientY + 16)}px`;
});

// The map keeps 16:9 and fills the space it has.
function fit() {
  const wide = window.innerWidth > 1100;
  const availW = wide ? window.innerWidth - 40 - 18 - 340 : window.innerWidth - 40;
  const availH = window.innerHeight - 64 - 32 - 110 - 20;
  let w = Math.min(availW, Math.max(560, (availH * 16) / 9), 1280);
  w = Math.max(320, Math.floor(w));
  const h = Math.round((w * 9) / 16);
  stage.style.width = `${w}px`;
  stage.style.height = `${h}px`;
  scene.resize(w, h);
}

const scene = new Scene($('scene'), $('floaters'));
await document.fonts.ready;
ui.buildCards();
fit();
window.addEventListener('resize', fit);
render();
ui.titleScreen(state.best);
audio.phase('title');
requestAnimationFrame(frame);

// Hooks for the browser smoke test (tests/smoke.mjs). Keep these.
window.__pw = { state, start, pick, clickTile, beginNight, upgrade, sell, world: WORLD };
document.body.dataset.ready = '1';
