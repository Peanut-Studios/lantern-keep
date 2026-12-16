// The page around the map: top bar, build cards, inspector, tonight list, modals, toasts.
// Reads the game state; never changes the rules itself.
import { RULES, PIECES, MONSTERS, NIGHTS } from './data.js';
import { paintIcon } from './scene.js';

const $ = (id) => document.getElementById(id);
const coin = '<span class="ico coin"></span>';

export function buildCards() {
  $('cards').innerHTML = Object.entries(PIECES).filter(([, d]) => !d.soon).map(([kind, d]) => `
    <button class="card" data-build="${kind}" data-tip="<h4>${d.name}</h4>${d.blurb}">
      <canvas data-icon="${kind}"></canvas>
      <span class="nm">${d.name}</span>
      <span class="cost">${coin}${d.cost}</span>
      <kbd>${d.key}</kbd>
    </button>`).join('');
  for (const cv of document.querySelectorAll('#cards canvas')) paintIcon(cv, cv.dataset.icon);
}

let lastHud = {};
export function renderHud(g, ui) {
  const set = (id, v, cls) => {
    if (lastHud[id] === v) return;
    const el = $(id);
    el.textContent = v;
    if (lastHud[id] !== undefined && cls) { const chip = el.closest('.chip'); chip.classList.remove(cls); void chip.offsetWidth; chip.classList.add(cls); }
    lastHud[id] = v;
  };
  set('night', `${g.nightNo}/${RULES.nights}`, 'bump');
  set('gold', `${g.gold}`, 'bump');
  if (lastHud.hearts !== undefined && g.hearts < lastHud.hearts) { lastHud.heartsFx = true; }
  set('hearts', `${g.hearts}`, g.hearts < (lastHud.hearts ?? 99) ? 'hurt' : 'bump');
  set('best', `${ui.best}`);
  for (const card of document.querySelectorAll('.card')) {
    const kind = card.dataset.build;
    card.classList.toggle('on', ui.placing === kind);
    card.classList.toggle('poor', g.gold < PIECES[kind].cost);
  }
  const btn = $('nightBtn');
  const running = g.phase === 'night';
  btn.disabled = g.phase !== 'dusk' || ui.phase !== 'play';
  btn.classList.toggle('running', running);
  const title = running ? `Night ${g.nightNo}` : 'Begin night';
  const sub = running ? `${g.monsters.length + g.queue.length} monsters left` : g.phase === 'dusk' ? `dusk ends in ${Math.ceil(g.duskT)}s` : '';
  if (btn.dataset.t !== title + sub) { btn.dataset.t = title + sub; btn.innerHTML = `${title}<small>${sub}</small>`; }
}

export function resetHud() { lastHud = {}; }

let lastInspect = '';
export function renderInspect(g, ui) {
  const p = ui.selected ? g.piece(ui.selected) : null;
  let key = 'none';
  if (p) key = `${p.id}:${p.lvl}:${g.gold >= (g.upCost(p) ?? 1e9)}:${g.over}`;
  else if (ui.placing) key = `place:${ui.placing}`;
  if (key === lastInspect) return;
  lastInspect = key;
  const el = $('inspect');
  if (!p && !ui.placing) {
    el.innerHTML = `<div class="panel-h"><span>Your keep</span></div><p class="empty">Pick a build card, then click a free spot on the map. Click a piece to upgrade or sell it.</p>`;
    return;
  }
  const kind = p ? p.kind : ui.placing;
  const d = PIECES[kind];
  const lvl = p ? p.lvl : 1;
  const i = lvl - 1;
  const nx = p && lvl < 3 ? lvl : null; // index of the next level
  const stat = (label, val, next) => `<div>${label}<b>${val}${next != null && next !== val ? ` <span class="up">→ ${next}</span>` : ''}</b></div>`;
  let stats = '';
  if (kind === 'lantern') stats = stat('Light', `${d.light[i]} tiles`, nx != null ? `${d.light[nx]}` : null);
  else {
    stats = stat('Damage', d.dmg[i], nx != null ? d.dmg[nx] : null)
      + stat('Range', `${d.range[i]}`, nx != null ? d.range[nx] : null)
      + stat('Shots/s', (1 / d.rate[i]).toFixed(1), nx != null ? (1 / d.rate[nx]).toFixed(1) : null)
      + (d.splash ? stat('Burst', `${d.splash}`, null) : '');
  }
  const up = p ? g.upCost(p) : null;
  el.innerHTML = `<div class="panel-h"><span>${p ? 'Selected' : 'Placing'}</span></div>
    <div class="inspect-top"><canvas id="inspIcon"></canvas><div><div class="nm">${d.name} <span class="lv">${'★'.repeat(lvl)}</span></div><div class="empty">${d.blurb}</div></div></div>
    <div class="stats">${stats}</div>
    ${p ? `<div class="btnrow">
      <button class="btn gold" data-act="upgrade" ${up == null || g.gold < up || g.over ? 'disabled' : ''}>${up == null ? 'Max level' : `Upgrade ${coin}${up}`}</button>
      <button class="btn" data-act="sell" ${g.over ? 'disabled' : ''}>Sell ${coin}${g.sellValue(p)}</button>
    </div>` : '<p class="empty">Click a glowing tile on the map. Right click or Esc to cancel.</p>'}`;
  paintIcon($('inspIcon'), kind, lvl);
}

let lastTonight = '';
export function renderTonight(g) {
  const key = `${g.nightNo}:${g.over}`;
  if (key === lastTonight) return;
  lastTonight = key;
  $('tonightH').textContent = g.over ? 'The night is over' : `Night ${g.nightNo} brings`;
  const list = NIGHTS[g.nightNo - 1];
  $('tonight').innerHTML = list.map(([kind, n]) => {
    const m = MONSTERS[kind];
    return `<div class="foe ${m.boss ? 'boss' : ''}" data-tip="<h4>${m.name}</h4>${m.blurb}"><canvas data-icon="${kind}"></canvas><b>${n}</b>${m.name}</div>`;
  }).join('');
  for (const cv of document.querySelectorAll('#tonight canvas')) paintIcon(cv, cv.dataset.icon);
}

export function modal(html) { $('modalCard').innerHTML = html; $('modal').classList.add('on'); }
export function closeModal() { $('modal').classList.remove('on'); }

export function banner(text, kind = '', sub = '') {
  const el = $('banner');
  el.className = `banner ${kind}`;
  el.innerHTML = `${text}${sub ? `<small>${sub}</small>` : ''}`;
  void el.offsetWidth;
  el.classList.add('show');
}

export function toast(text, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.innerHTML = text;
  $('toasts').appendChild(el);
  setTimeout(() => el.remove(), 2600);
}

export function titleScreen(best) {
  modal(`<img src="assets/icon.svg" class="hero" alt="">
    <h1>Lantern Keep</h1>
    <p>Night is falling on the keep, and the monsters fear only the light.</p>
    <ul class="howto">
      <li>Monsters walk the road to your gate each night. <em>Seven nights</em>, then the Bone King.</li>
      <li>Your towers <em>only shoot what is lit</em>. Hang lanterns along the road.</li>
      <li>Place <em>archers</em> and <em>mages</em> inside the light. Upgrade with the gold they earn.</li>
    </ul>
    <button class="btn gold fight" data-act="start">Light the lanterns<small>Space</small></button>
    ${best ? `<div class="best-line">Best score: ${best}</div>` : ''}`);
}

export function endScreen(g, newBest, best) {
  const won = g.won;
  modal(`<img src="assets/icon.svg" class="hero" alt="" style="${won ? '' : 'filter: grayscale(.7) brightness(.8)'}">
    <h1>${won ? 'Dawn breaks' : 'The keep falls'}</h1>
    <p>${won ? `The Bone King is dust and the keep stands with ${g.hearts} hearts.` : `The lights went out on night ${g.nightNo}.`}</p>
    <div class="stats-grid">
      <div>Nights<b>${g.night}/${RULES.nights}</b></div>
      <div>Monsters slain<b>${g.kills}</b></div>
      <div>Score<b>${g.score}</b></div>
    </div>
    <button class="btn gold fight" data-act="start">${won ? 'Play again' : 'Try again'}<small>Space</small></button>
    <div class="best-line">${newBest ? 'New best score!' : `Best score: ${best}`}</div>`);
}
