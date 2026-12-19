// Mouse and keyboard. Drag a die on the 3D table (pointerdown on a die, drop on a slot), or click a die
// and then a slot. Esc or right click cancels. Buttons use data-act. main.js owns the state.
import { HANDS } from './data.js';
import { handChanges } from './ui.js';

// What dropping the dragged (or selected) die on the slot under the pointer would do: {pos, html, cls}.
export function dropInfo(state, scene) {
  const g = state.game;
  let from = -1; let to = -1;
  if (state.drag) { from = state.drag.from; to = state.drag.target; }
  else if (state.selected >= 0 && state.hover >= 0) { from = state.selected; to = state.hover; }
  const p = from >= 0 && to >= 0 && to !== from ? g.preview(from, to) : null;
  if (state.drag) state.drag.kind = p && p.ok ? p.kind : 'bad';
  if (!p || !p.ok) return null;
  let html; let cls = p.kind;
  if (p.kind === 'merge') html = `Merge → tier ${p.tier}, new face!`;
  else if (p.kind === 'swap') html = p.why ? 'Swap <small>top tier dice do not merge</small>' : 'Swap';
  else html = 'Move';
  const lines = handChanges(g, from, to, p.kind).map((c) => {
    if (c.gain) return `<span class="gain">Row ${c.row + 1}: ${HANDS[c.kind].name}!</span>`;
    const what = `Row ${c.row + 1} ${HANDS[c.was].name}`;
    return `<span class="loss">${p.kind === 'merge' ? 'may break' : 'breaks'} ${what}</span>`;
  });
  if (lines.length) { html += lines.join(''); if (lines.some((l) => l.includes('gain')) && cls !== 'merge') cls += ' good'; }
  return { pos: scene.slotScreen(to), html, cls };
}

export function initInput({ state, scene, audio, actions }) {
  const canvas = scene.canvas || document.getElementById('scene');
  const { playing } = actions;
  let press = null; // {slot, x, y, die}
  const inside = (e) => { const r = canvas.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; };
  const pick = (e) => (inside(e) ? scene.pickSlot(e.clientX, e.clientY) : -1);
  const cancel = () => { const had = state.drag || state.selected >= 0; press = null; state.drag = null; state.selected = -1; if (had) audio.ui('close'); };

  function clickSlot(slot) {
    const g = state.game; const sel = state.selected;
    if (sel >= 0 && g.slots[sel]) {
      if (slot === sel || slot < 0) { cancel(); return; }
      if (g.preview(sel, slot).ok) { actions.moveDie(sel, slot); return; }
    }
    if (slot >= 0 && g.slots[slot]) { state.selected = slot; audio.ui('pick'); } else state.selected = -1;
  }

  canvas.addEventListener('pointerdown', (e) => {
    audio.init();
    if (e.button === 2) { cancel(); return; }
    if (e.button !== 0 || !playing()) return;
    e.preventDefault();
    const slot = scene.pickSlot(e.clientX, e.clientY);
    press = { slot, x: e.clientX, y: e.clientY, die: slot >= 0 && !!state.game.slots[slot] };
  });
  canvas.addEventListener('pointermove', (e) => { if (!state.drag) state.hover = playing() ? scene.pickSlot(e.clientX, e.clientY) : -1; });
  canvas.addEventListener('pointerleave', () => { if (!state.drag) state.hover = -1; });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  window.addEventListener('pointermove', (e) => {
    if (!press) return;
    if (!state.drag && press.die && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 6) {
      if (!state.game.slots[press.slot]) { press = null; return; }
      state.drag = { from: press.slot, clientX: e.clientX, clientY: e.clientY, target: -1, kind: 'bad' };
      state.selected = -1;
      audio.ui('pick');
    }
    if (state.drag) {
      state.drag.clientX = e.clientX; state.drag.clientY = e.clientY;
      const t = pick(e);
      if (t !== state.drag.target && t >= 0 && t !== state.drag.from) audio.ui('hover');
      state.drag.target = t; state.hover = t;
    }
  });
  window.addEventListener('pointerup', (e) => {
    if (!press) return;
    const p = press; press = null;
    if (state.drag) {
      const d = state.drag; state.drag = null;
      const t = pick(e);
      if (!(t >= 0 && t !== d.from && playing() && state.game.preview(d.from, t).ok && actions.moveDie(d.from, t))) audio.ui('close');
      state.hover = t;
      return;
    }
    if (e.button === 0 && playing()) clickSlot(p.slot);
  });
  window.addEventListener('pointercancel', () => { press = null; state.drag = null; });

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    audio.init();
    if (e.detail > 0) el.blur(); // so Space never re-clicks a focused button
    const act = el.dataset.act;
    if (act === 'start' || act === 'restart') actions.start();
    else if (act === 'roll') actions.roll();
    else if (act === 'power') actions.powerUp(Number(el.dataset.face));
    else if (act === 'wave') actions.callWave();
    else if (act === 'pause' || act === 'resume') actions.togglePause();
    else if (act === 'speed') actions.toggleSpeed();
    else if (act === 'mute') actions.toggleMute();
  });
  document.addEventListener('pointerover', (e) => { if (e.target.closest && e.target.closest('.pw.can, .rollbtn:not(.off), .nextbtn:not(:disabled)') && !e.target.closest('.pw.can, .rollbtn, .nextbtn').contains(e.relatedTarget)) audio.ui('hover'); });

  window.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    if (k === ' ' || k === 'enter') { e.preventDefault(); if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); }
    if (e.repeat) return;
    audio.init();
    if (state.phase !== 'play') { if (k === 'enter' || k === ' ') actions.start(); return; }
    if (k === 'p' || (k === 'escape' && state.paused)) { actions.togglePause(); return; }
    if (state.paused) return;
    if (k === ' ' || k === 'r') actions.roll();
    else if (k >= '1' && k <= '6') actions.powerUp(Number(k));
    else if (k === 'escape') cancel();
    else if (k === 'n') actions.callWave();
    else if (k === 'f') actions.toggleSpeed();
    else if (k === 'm') actions.toggleMute();
  });
}
