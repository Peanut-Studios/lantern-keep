// The page around the 3D board: the belt of floor cards, the top bar, the inspector, the wave list,
// toasts, banners, floating numbers, tooltips and modals. Pure DOM; main.js owns the state.
import { RULES, FLOORS, ENEMIES, WAVES } from './data.js';
import { floorRange, floorBoost, towerRangeBonus } from './logic.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const stars = (lvl) => '★'.repeat(lvl);
const ROLE = { ballista: 'Single', cannon: 'Splash', catapult: 'Long', crystal: 'Boost', roof: 'Cap' };
// Saucer icon tints per enemy (the svg is purple; hue-rotate it).
const FOE_TINT = { scout: 'hue-rotate(250deg) saturate(1.3)', runner: 'hue-rotate(170deg) saturate(1.6) brightness(1.2)', tank: 'none', zapper: 'hue-rotate(80deg) saturate(1.6)', mothership: 'saturate(1.5) brightness(.8)' };

let thumb = () => '';
export function setThumbs(fn) { thumb = fn; }

// ---------- stats text ----------
export function floorStat(kind, lvl) {
  const d = FLOORS[kind];
  if (d.dmg) return `<b>${d.dmg[lvl - 1]}</b> dmg · <b>${d.range}</b> range`;
  if (kind === 'crystal') return `<b>+${Math.round(d.boost[lvl - 1] * 100)}%</b> to neighbours`;
  return `<b>+${d.rangeBonus}</b> range · caps`;
}
export function floorTip(kind) {
  const d = FLOORS[kind];
  const lv = d.dmg ? d.dmg.map((x, i) => `<span>L${i + 1} ${x} dmg</span>`).join('')
    : d.boost ? d.boost.map((x, i) => `<span>L${i + 1} +${Math.round(x * 100)}%</span>`).join('') : '';
  const how = kind === 'roof' ? 'Needs a floor under it. Roofs never fuse.' : 'Drop it on the same floor and level to fuse (max L3).';
  return `<h4>${d.name}</h4>${d.blurb}${lv ? `<div class="lv">${lv}</div>` : ''}<div class="tk">${how}</div>`;
}

// ---------- the belt ----------
const cards = new Map(); // item id -> element
export function resetBelt() { for (const el of cards.values()) el.remove(); cards.clear(); }

function makeCard(item) {
  const d = FLOORS[item.kind];
  const el = document.createElement('button');
  el.className = 'card entering';
  el.dataset.id = item.id;
  el.style.setProperty('--accent', d.color);
  el.style.setProperty('--tint', `${d.color}33`);
  el.style.setProperty('--slot', RULES.slots - 0.6); // starts under the hopper
  el.dataset.tip = floorTip(item.kind);
  el.innerHTML = `<kbd></kbd><span class="thumb"><img alt="" draggable="false" src="${thumb(item.kind, 1)}"></span>`
    + `<span class="txt"><span class="role">${ROLE[item.kind]}</span><span class="nm">${d.name}</span><span class="st">${floorStat(item.kind, 1)}</span></span>`
    + '<span class="doom"><i></i></span>';
  $('beltTrack').appendChild(el);
  void el.offsetWidth; // start at the hopper, then slide into its slot
  el.classList.remove('entering');
  return el;
}

export function renderBelt(g, pick, paused) {
  const live = new Set();
  const full = g.conveyor.length >= RULES.slots && !g.over;
  g.conveyor.forEach((item, slot) => {
    live.add(item.id);
    let el = cards.get(item.id);
    if (!el) { el = makeCard(item); cards.set(item.id, el); }
    el.style.setProperty('--slot', slot);
    el.dataset.slot = slot;
    el.querySelector('kbd').textContent = slot + 1;
    el.classList.toggle('picked', pick === slot);
    const doomed = full && slot === 0;
    el.classList.toggle('doomed', doomed);
    if (doomed) el.querySelector('.doom i').style.transform = `scaleX(${Math.max(0, Math.min(1, 1 - g.arriveT / (g.phase === 'wave' ? RULES.arrive : RULES.arriveBreak)))})`;
  });
  for (const [id, el] of cards) {
    if (live.has(id)) continue;
    cards.delete(id);
    if (!el.classList.contains('leaving')) { el.classList.add('leaving', 'placed'); setTimeout(() => el.remove(), 450); }
  }
  $('belt').classList.toggle('full', full);
  $('belt').classList.toggle('has-pick', pick >= 0);
  const total = g.phase === 'wave' ? RULES.arrive : RULES.arriveBreak;
  $('hopperFill').style.transform = `scaleX(${g.over ? 0 : Math.max(0, Math.min(1, 1 - g.arriveT / total))})`;
  $('hopperT').textContent = g.over ? '–' : `${Math.max(0, Math.ceil(g.arriveT))}s`;
  document.body.classList.toggle('paused', !!paused);
}
// How a card leaves the belt: 'fell' (pushed off), 'trashed', 'placed'.
export function cardLeaves(id, how) {
  const el = cards.get(id);
  if (!el) return;
  cards.delete(id);
  el.classList.add('leaving', how);
  setTimeout(() => el.remove(), how === 'fell' ? 750 : 450);
}
export function cardRect(slot) {
  for (const el of cards.values()) if (Number(el.dataset.slot) === slot && !el.classList.contains('leaving')) return el.getBoundingClientRect();
  return null;
}

// ---------- top bar and the wave button ----------
let last = {};
function setText(id, v, bump) {
  if (last[id] === v) return;
  const had = last[id] !== undefined;
  last[id] = v;
  $(id).textContent = v;
  if (had && bump) { const c = $(id).closest('.chip'); c.classList.remove(bump); void c.offsetWidth; c.classList.add(bump); }
}
export function resetHud() { last = {}; }
export function waveTotal(n) { return WAVES[n - 1].reduce((a, [, c]) => a + c, 0); }

export function renderHud(g, st) {
  setText('waveNo', `${g.waveNo}/${RULES.waves}`, 'bump');
  setText('hearts', String(g.hearts), 'hurt');
  setText('score', String(g.score), 'bump');
  setText('best', String(Math.max(st.best, g.score)));
  $('hearts').closest('.chip').classList.toggle('low', g.hearts <= 5 && !g.over);
  const boss = g.monsters.find((m) => ENEMIES[m.kind].boss);
  const waveChip = $('waveNo').closest('.chip');
  waveChip.classList.toggle('boss', g.waveNo === RULES.waves);
  let fill = 1;
  if (g.phase === 'wave') fill = 1 - (g.queue.length + g.monsters.length) / waveTotal(g.waveNo);
  else if (g.phase === 'break') fill = g.wave ? 1 : 0;
  $('waveFill').style.transform = `scaleX(${Math.max(0, Math.min(1, fill))})`;
  $('bossBar').classList.toggle('on', !!boss);
  if (boss) {
    $('bossFill').style.transform = `scaleX(${Math.max(0, boss.hp / boss.maxHp)})`;
    $('bossHp').textContent = `${Math.max(0, Math.ceil(boss.hp))} / ${boss.maxHp}`;
  }
  // The next-wave button.
  const b = $('waveBtn');
  const ft = b.querySelector('.ft'); const sm = b.querySelector('small'); const pr = b.querySelector('.prog i');
  let label; let sub; let prog = 0; let dis = true; let cls = '';
  if (g.over) { label = g.won ? 'You held!' : 'Keep fell'; sub = `Score ${g.score}`; cls = 'done'; }
  else if (g.phase === 'break') {
    dis = false;
    label = g.waveNo === RULES.waves ? 'Boss wave <kbd>N</kbd>' : `Wave ${g.waveNo} <kbd>N</kbd>`;
    sub = `in ${Math.ceil(g.breakT)}s · call now +${Math.floor(g.breakT * RULES.callBonus)}`;
    const total = g.wave ? RULES.breakTime : RULES.firstBreak;
    prog = 1 - g.breakT / total;
  } else {
    label = `Wave ${g.waveNo}`;
    sub = `${g.queue.length + g.monsters.length} saucers left`;
    prog = fill;
    if (g.waveNo === RULES.waves) cls = 'boss';
  }
  const key = `${label}|${sub}|${dis}|${cls}`;
  if (last.btn !== key) {
    last.btn = key;
    ft.innerHTML = label; sm.textContent = sub; b.disabled = dis;
    b.classList.toggle('boss', cls === 'boss'); b.classList.toggle('done', cls === 'done');
  }
  b.classList.toggle('urgent', !dis && g.breakT < 4 && g.wave > 0);
  pr.style.transform = `scaleX(${Math.max(0, Math.min(1, prog))})`;
}

export function renderSound(muted, volume) {
  const btn = $('muteBtn');
  btn.classList.toggle('off', muted);
  btn.innerHTML = muted
    ? '<svg viewBox="0 0 24 24"><path class="sp" d="M4 9h4l5-4v14l-5-4H4z"/><path class="mute" d="M16 9l5 6M21 9l-5 6"/></svg>'
    : '<svg viewBox="0 0 24 24"><path class="sp" d="M4 9h4l5-4v14l-5-4H4z"/><path class="wave" d="M16 8.5a5 5 0 0 1 0 7M18.6 6a8.5 8.5 0 0 1 0 12"/></svg>';
  for (const id of ['vol', 'vol2']) {
    const r = $(id);
    r.value = Math.round(volume * 100);
    r.style.setProperty('--v', `${r.value}%`);
    r.classList.toggle('off', muted);
  }
}

// ---------- the inspector (hovered or selected site, or the preview of a drop) ----------
let lastInspect = '';
export function renderInspect(g, site, preview, kind) {
  let html;
  if (site < 0) {
    html = '<div class="panel-h"><span>How to stack</span></div><div class="idle">'
      + '<p><b>Click a floor</b> on the belt, then a <b>stone site</b> on the board. Drag works too.</p>'
      + '<p><b>Taller</b> towers reach further. Two <b>identical</b> floors on top of each other <b>fuse</b> into one stronger floor.</p>'
      + '<p><b>Crystals</b> boost the floors next to them. A <b>roof</b> adds range but seals the tower.</p>'
      + '<p>Zappers shoot the <b>top floor</b> off the tallest tower near them.</p></div>';
  } else {
    const t = g.towers[site];
    const floors = preview && preview.ok ? preview.floors : t.floors;
    const isPrev = !!(preview && preview.ok);
    if (!floors.length) {
      html = `<div class="panel-h"><span>Empty site</span><span class="sub">site ${site + 1}</span></div>`
        + `<div class="empty-site"><img alt="" src="${thumb('ballista', 1)}"><span>Drop any floor here to start a tower. A roof needs a floor under it.</span></div>`;
      if (preview && !preview.ok) html += `<p class="note bad">${esc(preview.why)}</p>`;
    } else {
      const attack = floors.map((f, i) => (FLOORS[f.kind].dmg ? floorRange(floors, i) : 0));
      const reach = Math.max(0, ...attack);
      const roofed = floors[floors.length - 1].kind === 'roof';
      let dps = 0;
      floors.forEach((f, i) => { const d = FLOORS[f.kind]; if (d.dmg) dps += (d.dmg[f.lvl - 1] * (1 + floorBoost(floors, i))) / d.rate[f.lvl - 1]; });
      html = `<div class="panel-h"><span>${isPrev ? 'After the drop' : 'Tower'}</span><span class="sub">${floors.length}/${RULES.maxHeight} floors</span></div>`
        + `<div class="tw-sum"><span class="pill sky">Range ${reach.toFixed(1)}</span><span class="pill gold">${Math.round(dps)} dmg/s</span>`
        + `<span class="pill grass">+${towerRangeBonus(floors).toFixed(1)} height</span>${roofed ? '<span class="pill berry">Roofed</span>' : ''}</div><div class="floors">`;
      const topNew = isPrev ? floors.length - 1 : -1;
      for (let i = floors.length - 1; i >= 0; i--) {
        const f = floors[i]; const d = FLOORS[f.kind];
        const boost = floorBoost(floors, i);
        const fs = d.dmg ? `<b>${Math.round(d.dmg[f.lvl - 1] * (1 + boost))}</b> dmg<br>${floorRange(floors, i).toFixed(1)} range`
          : f.kind === 'crystal' ? `<b>+${Math.round(d.boost[f.lvl - 1] * 100)}%</b><br>above + below` : `<b>+${d.rangeBonus}</b><br>range`;
        html += `<div class="floor${i === topNew ? ' new' : ''}" style="--accent:${d.color}"><img alt="" src="${thumb(f.kind, f.lvl)}">`
          + `<span><span class="fn">${d.name}</span><br><span class="stars">${f.kind === 'roof' ? '' : stars(f.lvl)}</span></span><span class="fs">${fs}</span></div>`;
      }
      html += '</div>';
      if (preview && !preview.ok) html += `<p class="note bad">${esc(preview.why)}</p>`;
      else if (preview && preview.fused) html += `<p class="note fuse">Fuses into a level ${floors[floors.length - 1].lvl} ${FLOORS[floors[floors.length - 1].kind].name}!</p>`;
      else if (!isPrev && kind === undefined) html += `<p class="note">${roofed ? 'This tower is sealed.' : 'Stack the same floor on top to fuse it.'}</p>`;
    }
  }
  if (html !== lastInspect) { lastInspect = html; $('inspect').innerHTML = html; }
}

// ---------- the wave list ----------
let lastFoes = '';
export function renderFoes(g) {
  const n = g.waveNo;
  const head = g.over ? 'Run over' : g.phase === 'wave' ? `Wave ${n} now` : `Wave ${n} brings`;
  let html = '';
  if (!g.over) {
    if (WAVES[n - 1].some(([k]) => ENEMIES[k].boss)) html += '<div class="boss-warn">The Mothership comes!</div>';
    for (const [k, c] of WAVES[n - 1]) {
      const d = ENEMIES[k];
      const tags = [];
      if (d.armor) tags.push(`<span class="tag">armor ${d.armor}</span>`);
      if (d.zap) tags.push('<span class="tag bad">zaps</span>');
      if (d.speed > 2) tags.push('<span class="tag">fast</span>');
      html += `<div class="foe${d.boss ? ' boss' : ''}" data-tip="<h4>${d.name}</h4>${esc(d.blurb)}"><img alt="" src="assets/ui/saucer.svg" style="filter:${FOE_TINT[k]}"><b>${c}× ${d.name}</b><span class="tags">${tags.join('')}</span></div>`;
    }
  }
  const key = head + html;
  if (key === lastFoes) return;
  lastFoes = key;
  $('incomingH').textContent = head;
  $('foes').innerHTML = html;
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
  setTimeout(() => el.remove(), 2600);
}
export function floater(x, y, text, kind = '') {
  const box = $('floaters');
  if (box.children.length > 24) box.firstChild.remove();
  const el = document.createElement('div');
  el.className = `fl ${kind}`;
  el.style.left = `${x}px`; el.style.top = `${y}px`;
  el.textContent = text;
  box.appendChild(el);
  setTimeout(() => el.remove(), 1300);
}
export function hint(html) {
  const el = $('hint');
  if (el.dataset.h === html) return;
  el.dataset.h = html;
  if (html) el.innerHTML = html;
  el.classList.toggle('on', !!html);
}
export function siteTag(pos, html, kind = '') {
  const el = $('siteTag');
  if (!pos || !html) { el.className = 'sitetag'; el.dataset.h = ''; return; }
  el.style.left = `${pos.x}px`; el.style.top = `${pos.y}px`;
  const key = html + kind;
  if (el.dataset.h === key) return;
  el.dataset.h = key;
  el.innerHTML = html;
  el.className = `sitetag on ${kind}`;
}
export function flash() { const el = $('flash'); el.classList.remove('on'); void el.offsetWidth; el.classList.add('on'); }
export function shake() { const el = $('stage'); el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); }

// ---------- tooltips (any element with data-tip) ----------
export function initTips() {
  const tip = $('tip');
  let on = null;
  document.addEventListener('pointerover', (e) => {
    const el = e.target.closest && e.target.closest('[data-tip]');
    if (!el || e.pointerType === 'touch') { on = null; tip.classList.remove('on'); return; }
    on = el; tip.innerHTML = el.dataset.tip; tip.classList.add('on');
  });
  document.addEventListener('pointermove', (e) => {
    if (!on) return;
    const w = tip.offsetWidth; const h = tip.offsetHeight;
    let x = e.clientX + 16; let y = e.clientY + 18;
    if (x + w > innerWidth - 8) x = e.clientX - w - 12;
    if (y + h > innerHeight - 8) y = e.clientY - h - 12;
    tip.style.transform = `translate(${x}px, ${y}px)`;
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

const LOGO = [['S', '#ff8a3d', 4, -4], ['T', '#ffd23f', -6, 3], ['A', '#6cd04a', 2, -2], ['C', '#5cc8ff', -4, 4], ['K', '#ff5a6e', 6, -3], ['U', '#a66cff', -3, 3], ['P', '#ff8a3d', 5, -5]];
export function titleScreen(best) {
  const word = (from, to) => `<span class="word">${LOGO.slice(from, to).map(([l, c, y, r], i) => `<span class="lt" style="--c:${c};--y:${y}px;--r:${r}deg;--d:${(from + i) * 0.07}s">${l}</span>`).join('')}</span>`;
  const t = (k, l) => `<img alt="" src="${thumb(k, l)}">`;
  modal(`<div class="logo">${word(0, 5)}${word(5, 7)}</div>`
    + '<p class="tagline">Floors roll in on the belt. <em>Stack</em> them into towers, <em>fuse</em> the matching ones, and keep the saucers off your keep for 10 waves.</p>'
    + '<div class="steps">'
    + `<div class="step"><span class="n">1</span><div class="art">${t('cannon', 1)}${t('ballista', 1)}</div><b>Stack</b><span>Click a floor, then a stone site. Taller towers reach further.</span></div>`
    + `<div class="step"><span class="n">2</span><div class="art">${t('ballista', 1)}<span class="plus">+</span>${t('ballista', 1)}<span class="plus">=</span>${t('ballista', 2)}</div><b>Fuse</b><span>Same floor on the same floor fuses: 3x damage, then 8x.</span></div>`
    + `<div class="step"><span class="n">3</span><div class="art">${t('crystal', 1)}${t('roof', 1)}</div><b>Boost and cap</b><span>Crystals power their neighbours. Roofs add range but seal the tower.</span></div>`
    + '</div><div class="btnrow"><button class="btn go big" data-act="start"><span class="ft">Play</span><small>Enter</small></button></div>'
    + `<p class="best-line">${best ? `Best score <b>${best}</b>` : 'Five minutes a run. Zappers hate tall towers.'}</p>`, 'title');
}
export function endScreen(g, newBest, best) {
  const win = g.won;
  modal(`<div class="end-art"><img alt="" src="${thumb(win ? 'roof' : 'cannon', win ? 3 : 1)}"></div>`
    + `<h1>${win ? 'You held the keep!' : 'The keep fell'}</h1>`
    + `<p>${win ? `All ${RULES.waves} waves beaten with ${g.hearts} hearts left.` : `The saucers got through on wave ${g.waveNo}.`}</p>`
    + '<div class="stats-grid">'
    + `<div><span>Waves</span><b>${g.wave}/${RULES.waves}</b></div><div><span>Saucers</span><b>${g.kills}</b></div><div><span>Fusions</span><b>${g.fusions}</b></div>`
    + `<div><span>Hearts</span><b>${g.hearts}</b></div><div><span>Tallest</span><b>${Math.max(0, ...g.towers.map((t) => t.floors.length))}</b></div>`
    + `<div class="score"><span>Score</span><b>${g.score}</b>${newBest ? '<em class="ribbon">New best!</em>' : ''}</div></div>`
    + `<div class="btnrow"><button class="btn go big" data-act="restart"><span class="ft">Play again</span><small>Enter</small></button></div>`
    + `<p class="best-line">Best score <b>${best}</b></p>`, `end ${win ? 'win' : 'lose'}`);
}
