// The page around the 3D table: top bar, the dock (roll, power-ups, next wave), the side panels
// (hands, the next wave, the die inspector), overlays (boss bar, banners, floaters, drop tag, hints),
// toasts, tooltips and modals. Pure DOM: main.js owns the state.
import { RULES, FACES, FACE_IDS, HANDS, ENEMIES, BOSS_AT, waveMix } from './data.js';
import { rowHand, boardPower, SLOTS } from './logic.js';

const $ = (id) => document.getElementById(id);
export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const CHIP = '<img class="ci" src="assets/ui/chip.svg" alt="">';
export const TIERS = ['Ivory', 'Jade', 'Sapphire', 'Ruby', 'Amethyst', 'Gold'];
export const HAND_ORDER = Object.keys(HANDS); // weakest to strongest
const EXAMPLE = { pair: [1, 1], twopair: [2, 2, 5, 5], three: [3, 3, 3], full: [4, 4, 4, 6, 6], straight: [1, 2, 3, 4, 5], four: [5, 5, 5, 5], five: [6, 6, 6, 6, 6] };
const PIPS = { 1: [[50, 50]], 2: [[27, 27], [73, 73]], 3: [[25, 25], [50, 50], [75, 75]], 4: [[27, 27], [73, 27], [27, 73], [73, 73]], 5: [[25, 25], [75, 25], [50, 50], [25, 75], [75, 75]], 6: [[27, 22], [73, 22], [27, 50], [73, 50], [27, 78], [73, 78]] };
const FOE_TAG = { skeleton: '', ghost: 'fast', zombie: 'tough', pumpkin: 'splits', vampire: 'heals', pumpkinling: 'tiny' };
const stars = (t) => `<span class="stars">${'★'.repeat(t)}<i>${'★'.repeat(RULES.maxTier - t)}</i></span>`;
const pct = (v) => `${Math.round(v * 100)}%`;
const bossTitle = (name) => (name.startsWith('The ') ? name : `The ${name}`);

// ---------- thumbnails from the scene (cached data URLs) ----------
let scene = null;
const thumbs = new Map();
export function setScene(s) { scene = s; }
export function dieImg(face, tier = 1) {
  const k = `${face}:${tier}`;
  if (!thumbs.has(k)) { let u = ''; try { u = scene.thumbnail(face, tier) || ''; } catch { /* scene not ready */ } if (u) thumbs.set(k, u); return u; }
  return thumbs.get(k);
}
export function foeImg(kind) {
  const k = `m:${kind}`;
  if (!thumbs.has(k)) { let u = ''; try { u = scene.monsterThumb(kind) || ''; } catch { /* scene not ready */ } if (u) thumbs.set(k, u); return u; }
  return thumbs.get(k);
}
// A tiny CSS die (used in the hands cheat sheet).
export function miniDie(face) {
  const f = FACES[face];
  const bg = PIPS[face].map(([x, y]) => `radial-gradient(circle at ${x}% ${y}%, ${f.pip} 0 15%, transparent 17%)`).join(',');
  return `<i class="md" style="background:${bg},${f.color}"></i>`;
}

// ---------- numbers ----------
export function dieStats(g, i) {
  const d = g.slots[i]; const f = FACES[d.face]; const b = g.bonus[i];
  const tierMul = RULES.tierPower[d.tier - 1]; const pw = RULES.powerUp.per * g.power[d.face];
  const mul = tierMul * (1 + pw);
  if (f.chips) return { lucky: true, chips: Math.round(f.chips * d.tier * (1 + pw) * (1 + b.dmg)), every: f.every / (1 + b.rate), tierMul, pw, b };
  return { dmg: f.dmg * mul * (1 + b.dmg), every: f.rate / (1 + b.rate), tierMul, pw, b };
}
const fmt = (n) => (n >= 100 ? Math.round(n).toLocaleString('en') : n >= 10 ? n.toFixed(0) : n.toFixed(1));

// What dropping die `from` on slot `to` does to the row hands: [{row, kind, was, gain}].
export function handChanges(g, from, to, kind) {
  const s = g.slots.slice();
  if (kind === 'merge') { s[from] = null; s[to] = null; } else { const a = s[from]; s[from] = s[to]; s[to] = a; }
  const out = [];
  for (let r = 0; r < 3; r++) {
    const ids = SLOTS.filter((q) => q.r === r).map((q) => q.i);
    const h = rowHand(ids.map((i) => (s[i] ? s[i].face : null)));
    const now = h ? h.kind : null; const was = g.hands[r] ? g.hands[r].kind : null;
    if (now === was) continue;
    out.push({ row: r, kind: now, was, gain: HAND_ORDER.indexOf(now) > HAND_ORDER.indexOf(was) });
  }
  return out;
}

// ---------- top bar ----------
let last = {};
let shownChips = 0;
function setText(id, v, anim) {
  if (last[id] === v) return;
  const had = last[id] !== undefined;
  last[id] = v;
  $(id).textContent = v;
  if (had && anim) bump($(id).closest('.stat'), anim);
}
export function bump(el, cls) { if (!el) return; el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); }
export function resetHud(chips) { last = {}; shownChips = chips; $('chipDelta').className = 'delta'; }

export function renderHud(g, st, dt) {
  setText('hearts', String(g.hearts), 'hurt');
  setText('waveNo', `${g.waveNo}/${RULES.waves}`, 'bump');
  setText('score', String(g.score), 'bump');
  setText('best', String(Math.max(st.best, g.score)));
  $('hearts').closest('.stat').classList.toggle('low', g.hearts <= 3 && !g.over);
  // Chips count up or down to the real number, with a bump and a +N / -N tag.
  if (last.chipsReal !== undefined && g.chips !== last.chipsReal) {
    const d = g.chips - last.chipsReal;
    const el = $('chipDelta');
    el.textContent = d > 0 ? `+${d}` : `${d}`;
    bump(el, d > 0 ? 'gain' : 'spend'); el.classList.remove(d > 0 ? 'spend' : 'gain');
    bump($('chips').closest('.stat'), d > 0 ? 'gain' : 'spend');
  }
  last.chipsReal = g.chips;
  shownChips += (g.chips - shownChips) * Math.min(1, dt * 14);
  if (Math.abs(g.chips - shownChips) < 0.5) shownChips = g.chips;
  const sc = String(Math.round(shownChips));
  if (last.chips !== sc) { last.chips = sc; $('chips').textContent = sc; }
  // Wave progress.
  let fill = g.wave ? 1 : 0;
  if (g.phase === 'wave') {
    const left = g.queue.length + g.monsters.filter((m) => !ENEMIES[m.kind].small).length;
    fill = 1 - left / Math.max(1, st.waveTotal);
  }
  if (g.over) fill = 1;
  $('waveFill').style.transform = `scaleX(${Math.max(0, Math.min(1, fill))})`;
  $('waveNo').closest('.stat').classList.toggle('boss', !!BOSS_AT[g.waveNo]);
  renderBoss(g);
  return fill;
}

function renderBoss(g) {
  const boss = g.monsters.find((m) => ENEMIES[m.kind].boss && m.hp > 0);
  $('bossBar').classList.toggle('on', !!boss);
  if (!boss) return;
  if (last.boss !== boss.kind) { last.boss = boss.kind; $('bossName').textContent = ENEMIES[boss.kind].name; $('bossIco').src = foeImg(boss.kind); }
  $('bossFill').style.transform = `scaleX(${Math.max(0, boss.hp / boss.maxHp)})`;
  $('bossHp').textContent = `${Math.max(0, Math.ceil(boss.hp)).toLocaleString('en')} / ${boss.maxHp.toLocaleString('en')}`;
}

export function renderSound(muted, volume) {
  const btn = $('muteBtn');
  btn.classList.toggle('off', muted);
  btn.innerHTML = muted
    ? '<svg viewBox="0 0 24 24"><path class="sp" d="M4 9h4l5-4v14l-5-4H4z"/><path class="ln" d="M16 9l5 6M21 9l-5 6"/></svg>'
    : '<svg viewBox="0 0 24 24"><path class="sp" d="M4 9h4l5-4v14l-5-4H4z"/><path class="ln" d="M16 8.5a5 5 0 0 1 0 7M18.6 6a8.5 8.5 0 0 1 0 12"/></svg>';
  for (const id of ['vol', 'vol2']) {
    const r = $(id);
    r.value = Math.round(volume * 100);
    r.style.setProperty('--v', `${r.value}%`);
    r.classList.toggle('off', muted);
  }
}

// ---------- the dock: roll, power-ups, next wave ----------
export function buildDock() {
  $('powers').innerHTML = FACE_IDS.map((f) => `<button class="pw" data-act="power" data-face="${f}" style="--fc:${FACES[f].color};--fp:${FACES[f].pip}">`
    + `<kbd>${f}</kbd><span class="pw-art"><img alt="" src="${dieImg(f, 1)}"></span>`
    + `<span class="pw-name">${FACES[f].name}</span><span class="pips">${'<i></i>'.repeat(RULES.powerUp.max)}</span>`
    + `<span class="pw-cost">${CHIP}<b></b></span></button>`).join('');
}
function powerTip(g, f) {
  const lvl = g.power[f]; const n = g.slots.filter((d) => d && d.face === f).length;
  const next = lvl < RULES.powerUp.max ? `Next level: <b>+${pct(RULES.powerUp.per * (lvl + 1))}</b> for ${g.powerCost(f)} chips.` : 'Maxed out.';
  return `<h4>${FACES[f].name} power-up</h4>${FACES[f].blurb}<div class="tk">Level <b>${lvl}/${RULES.powerUp.max}</b>: <b>+${pct(RULES.powerUp.per * lvl)}</b> ${f === 6 ? 'chips' : 'damage'} for every ${FACES[f].name} die. ${next}</div><div class="tk">${n} on the table · key ${f}</div>`;
}

export function renderDock(g, st) {
  const playing = st.phase === 'play' && !st.paused;
  // Roll.
  const full = g.slots.every(Boolean);
  const poor = g.chips < g.rollCost;
  const rk = `${g.rollCost}|${full}|${poor}|${playing}`;
  if (last.roll !== rk) {
    last.roll = rk;
    $('rollCost').textContent = g.rollCost;
    const b = $('rollBtn');
    b.classList.toggle('off', full || poor || !playing);
    $('rollWhy').textContent = full ? 'Table full: merge!' : poor ? `Need ${g.rollCost - g.chips} more` : '';
    b.classList.toggle('why', full || poor);
    b.dataset.tip = `<h4>Roll a die</h4>A tier 1 die with a random face lands on a random empty slot. Each roll costs 4 more than the last.<div class="tk">${full ? 'The table is full: merge two matching dice to make room.' : `This roll: <b>${g.rollCost}</b> chips.`} Key Space or R.</div>`;
  }
  if (last.rollPoor !== undefined && last.rollPoor && !poor && !full) bump($('rollBtn'), 'ready');
  last.rollPoor = poor || full;
  // Power-ups.
  for (const el of $('powers').children) {
    const f = Number(el.dataset.face); const lvl = g.power[f]; const cost = g.powerCost(f);
    const k = `${lvl}|${cost}|${g.chips >= cost}|${g.slots.filter((d) => d && d.face === f).length}`;
    if (el.dataset.k === k) continue;
    if (el.dataset.lvl !== undefined && Number(el.dataset.lvl) < lvl) bump(el, 'up');
    el.dataset.k = k; el.dataset.lvl = lvl;
    [...el.querySelectorAll('.pips i')].forEach((p, i) => p.classList.toggle('on', i < lvl));
    el.querySelector('.pw-cost b').textContent = Number.isFinite(cost) ? cost : 'MAX';
    el.classList.toggle('max', !Number.isFinite(cost));
    el.classList.toggle('can', Number.isFinite(cost) && g.chips >= cost);
    el.dataset.tip = powerTip(g, f);
    const img = el.querySelector('img'); if (!img.getAttribute('src')) img.src = dieImg(f, 1);
  }
  // Next wave.
  const b = $('waveBtn');
  let label; let sub; let prog = 0; let dis = true; let cls = '';
  if (g.over) { label = g.won ? 'Victory!' : 'Defeat'; sub = `Score ${g.score}`; cls = 'done'; prog = 1; }
  else if (g.phase === 'break') {
    dis = false;
    label = `${BOSS_AT[g.waveNo] ? 'Boss wave' : `Wave ${g.waveNo}`} <kbd>N</kbd>`;
    sub = `in ${Math.max(0, Math.ceil(g.breakT))}s · call now +${Math.floor(g.breakT * 3)}`;
    prog = 1 - g.breakT / (g.wave ? RULES.breakTime : RULES.firstBreak);
    if (BOSS_AT[g.waveNo]) cls = 'boss';
  } else {
    const left = g.queue.length + g.monsters.length;
    label = `Wave ${g.waveNo}`;
    sub = `${left} monster${left === 1 ? '' : 's'} left`;
    prog = st.waveFill;
    if (BOSS_AT[g.waveNo]) cls = 'boss';
  }
  const key = `${label}|${sub}|${dis}|${cls}`;
  if (last.btn !== key) {
    last.btn = key;
    b.querySelector('.ft').innerHTML = label; b.querySelector('small').textContent = sub; b.disabled = dis;
    b.classList.toggle('boss', cls === 'boss'); b.classList.toggle('done', cls === 'done');
  }
  b.classList.toggle('urgent', !dis && g.breakT < 3);
  b.querySelector('.prog i').style.transform = `scaleX(${Math.max(0, Math.min(1, prog))})`;
}

// ---------- side panel: hands cheat sheet ----------
export function renderHands(g) {
  const rows = {};
  g.hands.forEach((h) => { if (h) (rows[h.kind] = rows[h.kind] || []).push(h.row + 1); });
  const key = JSON.stringify(rows);
  if (last.hands === key && $('handList').children.length) return;
  last.hands = key;
  $('handList').innerHTML = HAND_ORDER.slice().reverse().map((k) => {
    const h = HANDS[k]; const on = rows[k];
    const bonus = `<span>+${pct(h.dmg)} dmg</span>${h.rate ? `<em>+${pct(h.rate)} rate</em>` : ''}`;
    return `<div class="hand${on ? ' on' : ''}" data-tip="<h4>${h.name}</h4>${esc(h.blurb)}">`
      + `<span class="ex">${EXAMPLE[k].map(miniDie).join('')}</span><span class="hn">${h.name}</span>`
      + `<span class="hb">${on ? `<span class="rows">${on.map((r) => `<span class="row">Row ${r}</span>`).join('')}</span>` : bonus}</span></div>`;
  }).join('');
}

// ---------- side panel: the next wave ----------
export function renderFoes(g, st) {
  const n = g.waveNo;
  const live = g.phase === 'wave';
  let head; let html = ''; let count = '';
  if (g.over) head = g.won ? 'All waves beaten' : 'The run is over';
  else if (live) {
    head = `Wave ${n} now`;
    const c = {};
    for (const k of g.queue) c[k] = (c[k] || 0) + 1;
    for (const m of g.monsters) c[m.kind] = (c[m.kind] || 0) + 1;
    const total = Object.values(c).reduce((a, b) => a + b, 0);
    count = `${total} left`;
    html = Object.entries(c).sort((a, b) => b[1] - a[1]).map(([k, v]) => foeRow(k, `${v}×`)).join('');
  } else {
    head = `Wave ${n} brings`;
    const mix = waveMix(n); const sum = Object.values(mix).reduce((a, b) => a + b, 0); const tot = RULES.count(n);
    count = `${tot + (BOSS_AT[n] ? 1 : 0)} monsters`;
    if (BOSS_AT[n]) html += `<div class="boss-warn" data-tip="<h4>${ENEMIES[BOSS_AT[n]].name}</h4>${esc(ENEMIES[BOSS_AT[n]].blurb)}"><img alt="" src="${foeImg(BOSS_AT[n])}"><span><b>Boss: ${ENEMIES[BOSS_AT[n]].name}</b>${esc(ENEMIES[BOSS_AT[n]].blurb)}</span></div>`;
    html += Object.entries(mix).sort((a, b) => b[1] - a[1]).map(([k, w]) => foeRow(k, `~${Math.max(1, Math.round((tot * w) / sum))}`)).join('');
    if (n > 1 && st && n % 5 !== 0 && BOSS_AT[n + 1]) html += `<div class="next-boss">Next wave: <b>${ENEMIES[BOSS_AT[n + 1]].name}</b></div>`;
  }
  const k = head + count + html;
  if (last.foes === k) return;
  last.foes = k;
  $('incomingH').textContent = head; $('incomingN').textContent = count;
  $('foes').innerHTML = html;
}
function foeRow(k, n) {
  const d = ENEMIES[k]; const tag = d.boss ? 'boss' : FOE_TAG[k];
  return `<div class="foe${d.boss ? ' boss' : ''}" data-tip="<h4>${d.name}</h4>${esc(d.blurb)}<div class='tk'>${d.boss ? `Costs ${d.hearts} hearts if it gets round.` : `Pays ${d.chips}+ chips.`}</div>">`
    + `<img alt="" src="${foeImg(k)}"><b>${n}</b><span class="fn">${d.name}</span>${tag ? `<span class="tag ${tag}">${tag}</span>` : ''}</div>`;
}

// ---------- side panel: the inspector ----------
export function renderInspect(g, slot, ctx) {
  let html;
  const d = slot >= 0 ? g.slots[slot] : null;
  if (!d) {
    const n = g.diceCount;
    html = `<div class="panel-h"><span>Your table</span><span class="sub">${n}/15 dice</span></div>`
      + `<div class="tsum"><span class="pill gold">~${fmt(boardPower(g.slots, g.power))} power</span><span class="pill">${g.merges} merges</span></div>`
      + '<p class="idle"><b>Point at a die</b> to see what it does. <b>Drag</b> it onto a die with the <b>same face and tier</b> to merge, anywhere else to move or swap.</p>';
  } else {
    const f = FACES[d.face]; const s = dieStats(g, slot); const b = s.b;
    const parts = [`<span class="pill">×${s.tierMul} tier</span>`];
    if (b.dmg) parts.push(`<span class="pill hot">+${pct(b.dmg)} ${HANDS[g.hands[SLOTS[slot].r].kind].name}</span>`);
    if (s.pw) parts.push(`<span class="pill teal">+${pct(s.pw)} power-up</span>`);
    const main = s.lucky ? `<b>${s.chips}</b> chips every ${s.every.toFixed(1)}s` : `<b>${fmt(s.dmg)}</b> damage every ${s.every.toFixed(2)}s`;
    const mates = g.slots.filter((q, i) => q && i !== slot && q.face === d.face && q.tier === d.tier).length;
    const merge = d.tier >= RULES.maxTier ? 'Top tier: it cannot merge any more.'
      : `Merge with another <b>tier ${d.tier} ${f.name}</b> → tier ${d.tier + 1}, new random face. ${mates ? `<span class="ok">${mates} on the table!</span>` : 'None on the table yet.'}`;
    html = `<div class="panel-h"><span>${ctx && ctx.drag ? 'Moving' : 'Die'}</span><span class="sub">row ${SLOTS[slot].r + 1}, slot ${SLOTS[slot].c + 1}</span></div>`
      + `<div class="die-head" style="--fc:${f.color}"><img alt="" src="${dieImg(d.face, d.tier)}"><span><b class="dn">${f.name}</b>${stars(d.tier)}<small>Tier ${d.tier} · ${TIERS[d.tier - 1]}</small></span></div>`
      + `<p class="dmain">${main}</p><div class="tsum">${parts.join('')}</div>`
      + `<p class="blurb">${esc(f.blurb)}</p><p class="mergeinfo">${merge}</p>`;
    if (ctx && ctx.note) html += `<p class="note ${ctx.noteCls || ''}">${ctx.note}</p>`;
  }
  if (html !== last.inspect) { last.inspect = html; $('inspect').innerHTML = html; }
}

// ---------- over the stage ----------
export function banner(text, kind = '', sub = '') {
  const el = $('banner');
  el.className = 'banner';
  el.innerHTML = `<span class="bt">${text}</span>${sub ? `<small>${sub}</small>` : ''}`;
  void el.offsetWidth;
  el.className = `banner show ${kind}`;
}
export function toast(text, kind = '') {
  const box = $('toasts');
  while (box.children.length > 3) box.firstChild.remove();
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.innerHTML = text;
  box.appendChild(el);
  setTimeout(() => el.remove(), 3000);
}
export function floater(x, y, text, kind = '', life = 1300, key = '') {
  const box = $('floaters');
  if (box.children.length > 28) box.firstChild.remove();
  if (key) for (const old of box.querySelectorAll(`[data-key="${key}"]`)) old.remove();
  const el = document.createElement('div');
  if (key) el.dataset.key = key;
  el.className = `fl ${kind}`;
  el.style.left = `${x}px`; el.style.top = `${y}px`;
  el.innerHTML = text;
  box.appendChild(el);
  setTimeout(() => el.remove(), life);
}
export function hint(html) {
  const el = $('hint');
  if (el.dataset.h === html) return;
  el.dataset.h = html;
  if (html) el.innerHTML = html;
  el.classList.toggle('on', !!html);
}
export function dropTag(pos, html, kind = '') {
  const el = $('dropTag');
  if (!pos || !html) { if (el.dataset.h) { el.className = 'droptag'; el.dataset.h = ''; } return; }
  el.style.left = `${pos.x}px`; el.style.top = `${pos.y}px`;
  const key = html + kind;
  if (el.dataset.h === key) return;
  el.dataset.h = key;
  el.innerHTML = html;
  el.className = `droptag on ${kind}`;
}
export function flash(kind = '') { const el = $('flash'); el.className = 'flash'; void el.offsetWidth; el.className = `flash on ${kind}`; }
export function shake() { bump($('stage'), 'shake'); }

// ---------- tooltips (any element with data-tip) ----------
export function initTips() {
  const tip = $('tip');
  let on = null;
  const place = (x0, y0) => {
    const w = tip.offsetWidth; const h = tip.offsetHeight;
    let x = x0 + 16; let y = y0 + 18;
    if (x + w > innerWidth - 8) x = x0 - w - 12;
    if (y + h > innerHeight - 8) y = y0 - h - 12;
    tip.style.transform = `translate(${Math.max(4, x)}px, ${Math.max(4, y)}px)`;
  };
  document.addEventListener('pointerover', (e) => {
    const el = e.target.closest && e.target.closest('[data-tip]');
    if (!el || e.pointerType === 'touch') { on = null; tip.classList.remove('on'); return; }
    on = el; tip.innerHTML = el.dataset.tip; tip.classList.add('on'); place(e.clientX, e.clientY);
  });
  document.addEventListener('pointermove', (e) => {
    if (!on) return;
    if (tip.innerHTML !== on.dataset.tip) tip.innerHTML = on.dataset.tip;
    place(e.clientX, e.clientY);
  });
  document.addEventListener('pointerdown', () => { on = null; tip.classList.remove('on'); });
}

// ---------- modals ----------
export function modal(html, cls = '') {
  $('modalCard').className = `modal-card ${cls}`;
  $('modalCard').innerHTML = html;
  $('modal').classList.add('on');
}
export function closeModal() { $('modal').classList.remove('on'); }

const LOGO = '<div class="logo"><img class="ld l" src="assets/ui/die.svg" alt=""><span class="lw"><span>Dice</span><b>Siege</b></span><img class="ld r" src="assets/ui/die.svg" alt=""></div>';
export function titleScreen(best) {
  const t = (f, tier = 1) => `<img alt="" src="${dieImg(f, tier)}">`;
  modal(`${LOGO}<p class="tagline">Monsters circle the midnight casino. <em>Roll</em> dice onto the felt, <em>merge</em> the matching ones and make <em>poker hands</em> in a row to hold 15 waves.</p>`
    + '<div class="steps">'
    + `<div class="step"><span class="n">1</span><div class="art">${t(2)}${t(4)}</div><b>Roll</b><span>Every face is a defender: Arrow, Fire, Frost, Bolt, Venom and Lucky.</span></div>`
    + `<div class="step"><span class="n">2</span><div class="art sm">${t(3)}<i>+</i>${t(3)}<i>=</i>${t(5, 2)}</div><b>Merge</b><span>Drag a die onto the same face and tier: one tier up, a new random face.</span></div>`
    + `<div class="step"><span class="n">3</span><div class="art xs">${[1, 2, 3, 4, 5].map((f) => t(f)).join('')}</div><b>Make hands</b><span>Pairs, straights and more in a row power up those dice.</span></div>`
    + '</div><div class="btnrow"><button class="btn go big" data-act="start"><span class="ft">Play</span><small>Enter</small></button></div>'
    + `<p class="best-line">${best ? `Best score <b>${best}</b>` : 'About six minutes a run. Bosses on waves 5, 10 and 15.'}</p>`, 'title');
}
export function endScreen(g, run, newBest, best) {
  const win = g.won;
  const hand = run.bestHand ? HANDS[run.bestHand].name : 'None';
  modal(`<div class="end-art">${win ? `<img alt="" src="${dieImg(6, 6)}">` : `<img alt="" src="${foeImg(BOSS_AT[Math.min(15, Math.ceil(g.waveNo / 5) * 5)] || 'skeleton')}">`}</div>`
    + `<h1>${win ? 'The house wins!' : 'The casino fell'}</h1>`
    + `<p>${win ? `All ${RULES.waves} waves beaten with ${g.hearts} hearts left.` : `The monsters broke through on wave ${g.waveNo}.`}</p>`
    + '<div class="stats-grid">'
    + `<div><span>Waves</span><b>${g.wave}/${RULES.waves}</b></div><div><span>Kills</span><b>${g.kills}</b></div><div><span>Merges</span><b>${g.merges}</b></div>`
    + `<div><span>Best hand</span><b class="sm">${hand}</b></div><div><span>Top tier</span><b class="sm">${run.topTier ? `${run.topTier} · ${TIERS[run.topTier - 1]}` : '–'}</b></div>`
    + `<div class="score"><span>Score</span><b>${g.score}</b>${newBest ? '<em class="ribbon">New best!</em>' : ''}</div></div>`
    + '<div class="btnrow"><button class="btn go big" data-act="restart"><span class="ft">Play again</span><small>Enter</small></button></div>'
    + `<p class="best-line">Best score <b>${best}</b></p>`, `end ${win ? 'win' : 'lose'}`);
}
export { bossTitle };
