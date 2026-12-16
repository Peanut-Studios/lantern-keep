// The page around the map: top bar, build cards, night button, inspector, tonight list,
// blessing picks, title and end screens, tooltips and toasts.
// Reads the game state; never changes the rules itself (main.js does, through the Game).
import * as DATA from './data.js';
import { paintIcon } from './scene.js';

const { RULES, PIECES, MONSTERS, NIGHTS } = DATA;
const BLESSINGS = DATA.BLESSINGS || {}; // the rules engineer adds these; be ready before and after
const $ = (id) => document.getElementById(id);
const coin = '<span class="ico coin"></span>';
const heart = '<span class="ico heart"></span>';
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
const attr = (s) => esc(s).replace(/'/g, '&#39;');
const num = (v) => (Math.round(v * 10) / 10).toString();

export const buildable = () => Object.entries(PIECES).filter(([, d]) => !d.soon);
const icon = (cv, kind, lvl) => { try { paintIcon(cv, kind, lvl); } catch { /* a piece the painter does not know yet */ } };

// ---------------------------------------------------------------- piece stats
// One row per stat the piece has: [label, value at lvl, value at the next level or null].
// mods: optional multipliers from blessings ({light, range, dmg}); changed values get a sparkle.
export function statRows(kind, lvl, withNext = true, mods = {}) {
  const d = PIECES[kind];
  const i = lvl - 1;
  const n = withNext && lvl < 3 ? lvl : -1;
  const rows = [];
  const add = (key, label, fmt) => {
    const v = d[key];
    if (v == null) return;
    const m = mods[key] || 1;
    const at = (k) => (Array.isArray(v) ? v[Math.min(k, v.length - 1)] : v) * m;
    const cur = fmt(at(i));
    const nx = n >= 0 && Array.isArray(v) ? fmt(at(n)) : null;
    rows.push([label, Math.abs(m - 1) > 0.01 ? `${cur}<span class="blessed" title="blessed">✦</span>` : cur, nx !== cur ? nx : null]);
  };
  add('light', 'Light', (v) => `${num(v)} tiles`);
  if (kind === 'brazier') add('dmg', 'Burn', (v) => `${num(v)}`);
  else add('dmg', 'Damage', (v) => `${num(v)}`);
  add('range', 'Range', (v) => `${num(v)} tiles`);
  if (d.rate) add('rate', kind === 'bell' ? 'Rings/s' : kind === 'brazier' ? 'Burns/s' : 'Shots/s', (v) => num(1 / v));
  add('splash', 'Burst', (v) => `${num(v)} tiles`);
  add('slow', 'Slow', (v) => `${Math.round(v * 100)}%`);
  add('slowTime', 'Slow for', (v) => `${num(v)}s`);
  return rows;
}
const ROLE = { lantern: 'Light', archer: 'Single target', mage: 'Splash', bell: 'Slows', brazier: 'Light + burn' };

function pieceTip(kind) {
  const d = PIECES[kind];
  const rows = statRows(kind, 1, false).map(([l, v]) => `<span>${l} <b>${v}</b></span>`).join('');
  return `<h4>${esc(d.name)} <span class="tip-cost">${coin}${d.cost}</span></h4>${esc(d.blurb)}<div class="tip-stats">${rows}</div><div class="tip-key">Key <kbd>${esc(d.key)}</kbd></div>`;
}

// ---------------------------------------------------------------- blessing art
// Each blessing gets a painted medallion, picked by what its id and name talk about.
const ART = [
  [/oil|bright|light|lamp|glow|beacon/, 'oil', '#ffcf6a'],
  [/fletch|arrow|archer|volley|quiver|bow/, 'arrow', '#9fd38a'],
  [/arcane|mage|focus|orb|magic|spell/, 'orb', '#b99cff'],
  [/wall|mend|heart|stone|keep|fort/, 'wall', '#ff9a9a'],
  [/tithe|gold|coin|purse|bounty|tax|loot/, 'coin', '#ffd54a'],
  [/toll|bell|chime|ring/, 'bell', '#8fd0ff'],
  [/wick|candle|moth|steady/, 'wick', '#ffe3a8'],
  [/ember|brazier|burn|fire|flame|blaze/, 'ember', '#ff9a5a'],
  [/eye|sight|range|scope|eagle|far/, 'eye', '#9ff0e0'],
  [/swift|haste|quick|speed|wind|feather/, 'feather', '#cfe8ff'],
];
const BY_ID = { bright: 'oil', fletching: 'arrow', focus: 'orb', walls: 'wall', tithe: 'coin', toll: 'bell', wicks: 'wick', embers: 'ember', eyes: 'eye', hearth: 'hearth' };
const HUE = { oil: '#ffcf6a', arrow: '#9fd38a', orb: '#b99cff', wall: '#ff9a9a', coin: '#ffd54a', bell: '#8fd0ff', wick: '#ffe3a8', ember: '#ff9a5a', eye: '#9ff0e0', feather: '#cfe8ff', hearth: '#ffb36a', star: '#ffe08a' };
function artFor(id) {
  if (BY_ID[id]) return { kind: BY_ID[id], hue: HUE[BY_ID[id]] };
  const b = BLESSINGS[id] || {};
  const text = `${id} ${b.name || ''}`.toLowerCase();
  for (const [re, kind, hue] of ART) if (re.test(text)) return { kind, hue };
  return { kind: 'star', hue: '#ffe08a' };
}
const INK = '#2a1d1a';
const GLYPH = {
  oil: `<path d="M24 18 Q32 10 40 18" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"/><rect x="22" y="19" width="20" height="6" rx="2.5" fill="#4a4d5a" stroke="${INK}" stroke-width="2.5"/><rect x="23" y="24" width="18" height="22" rx="7" fill="#ffd36a" stroke="${INK}" stroke-width="2.5"/><path d="M29 39 Q32 28 35 39 Q32 42 29 39Z" fill="#fff8d0"/><rect x="21" y="45" width="22" height="6" rx="2.5" fill="#4a4d5a" stroke="${INK}" stroke-width="2.5"/><g stroke="#fff3c0" stroke-width="2.6" stroke-linecap="round"><path d="M12 33h-4M56 33h-4M16 19l-3-3M48 19l3-3M16 47l-3 3M48 47l3 3"/></g>`,
  arrow: `<g stroke="${INK}" stroke-width="3" stroke-linecap="round"><path d="M16 48 L46 18" /><path d="M48 48 L18 18"/></g><g fill="#e8f0ff" stroke="${INK}" stroke-width="2.4" stroke-linejoin="round"><path d="M46 18 L50 12 L52 14 Z M46 18 l6-8 l2 8 z"/><path d="M18 18 l-6-8 l-2 8 z"/></g><g fill="#ff8a5a" stroke="${INK}" stroke-width="2.2" stroke-linejoin="round"><path d="M16 48 l-4 0 l4 -6 l2 2z"/><path d="M48 48 l4 0 l-4 -6 l-2 2z"/></g><path d="M50 10 L54 18 L46 16 Z" fill="#dfe6f0" stroke="${INK}" stroke-width="2.2" stroke-linejoin="round"/><path d="M14 10 L10 18 L18 16 Z" fill="#dfe6f0" stroke="${INK}" stroke-width="2.2" stroke-linejoin="round"/>`,
  orb: `<circle cx="32" cy="32" r="14" fill="#9a6cff" stroke="${INK}" stroke-width="3"/><circle cx="27" cy="27" r="5" fill="#e6dcff"/><path d="M32 8 l2.5 6 l6 2.5 l-6 2.5 l-2.5 6 l-2.5-6 l-6-2.5 l6-2.5z" fill="#fff" stroke="${INK}" stroke-width="1.8" stroke-linejoin="round" transform="translate(14 0) scale(.6)"/><path d="M12 46 q4-2 6 2 M46 50 q4 0 4 -4" stroke="#e6dcff" stroke-width="2.4" fill="none" stroke-linecap="round"/>`,
  wall: `<path d="M32 10 L50 16 V32 C50 43 42 50 32 54 C22 50 14 43 14 32 V16 Z" fill="#cfc3b0" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/><path d="M14 26 H50 M14 38 H48 M24 16 V26 M40 16 V26 M32 26 V38 M22 38 V48 M42 38 V48" stroke="${INK}" stroke-opacity=".35" stroke-width="2"/><path d="M32 45 C24 40 21 36 22.5 32.5 C24 29.5 28 29.5 32 33 C36 29.5 40 29.5 41.5 32.5 C43 36 40 40 32 45Z" fill="#e8384a" stroke="${INK}" stroke-width="2.4" stroke-linejoin="round"/>`,
  coin: `<ellipse cx="32" cy="46" rx="15" ry="5" fill="#c98a14" stroke="${INK}" stroke-width="2.6"/><rect x="17" y="36" width="30" height="10" fill="#e0a820"/><ellipse cx="32" cy="36" rx="15" ry="5" fill="#ffd54a" stroke="${INK}" stroke-width="2.6"/><path d="M17 36 V46 M47 36 V46" stroke="${INK}" stroke-width="2.6"/><circle cx="38" cy="22" r="11" fill="#ffd54a" stroke="${INK}" stroke-width="2.8"/><circle cx="38" cy="22" r="6.5" fill="none" stroke="#b07810" stroke-width="1.8"/><path d="M14 16 l2 4 l4 2 l-4 2 l-2 4 l-2-4 l-4-2 l4-2z" fill="#fff6c0"/>`,
  bell: `<path d="M32 12 C22 12 19 22 19 30 C19 38 15 41 13 44 H51 C49 41 45 38 45 30 C45 22 42 12 32 12Z" fill="#e8b84a" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/><circle cx="32" cy="9" r="3.5" fill="#a87a2a" stroke="${INK}" stroke-width="2.4"/><circle cx="32" cy="48" r="4.5" fill="#a87a2a" stroke="${INK}" stroke-width="2.4"/><path d="M25 22 Q24 30 24 34" stroke="#fff0c0" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M8 26 q-3 6 0 12 M56 26 q3 6 0 12" stroke="#bfe6ff" stroke-width="2.6" fill="none" stroke-linecap="round"/>`,
  wick: `<path d="M24 26 H40 V52 H24 Z" fill="#fff3dc" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/><path d="M24 30 q4 4 8 0 q4 4 8 0" fill="none" stroke="#e8d8b8" stroke-width="2.2"/><path d="M32 26 V21" stroke="${INK}" stroke-width="2.4"/><path d="M32 8 C38 14 38 20 32 22 C26 20 26 14 32 8Z" fill="#ffb547" stroke="${INK}" stroke-width="2.4" stroke-linejoin="round"/><path d="M32 13 C34.5 16 34.5 19 32 20 C29.5 19 29.5 16 32 13Z" fill="#fff6c0"/><rect x="18" y="51" width="28" height="5" rx="2.5" fill="#8a6a4a" stroke="${INK}" stroke-width="2.4"/>`,
  ember: `<path d="M32 8 C42 18 48 26 46 38 C44 48 38 54 32 54 C24 54 18 48 18 39 C18 31 23 27 26 20 C28 26 30 28 32 29 C33 22 32 15 32 8Z" fill="#ff7a3a" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/><path d="M32 30 C38 36 40 42 37 47 C35 50 29 50 27 47 C24 43 27 38 32 30Z" fill="#ffd36a"/><circle cx="15" cy="18" r="2.4" fill="#ffcf6a"/><circle cx="50" cy="14" r="1.8" fill="#ffcf6a"/>`,
  eye: `<path d="M8 32 Q32 8 56 32 Q32 56 8 32Z" fill="#f6f0e0" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/><circle cx="32" cy="32" r="10" fill="#3aa89a" stroke="${INK}" stroke-width="2.6"/><circle cx="32" cy="32" r="4.5" fill="${INK}"/><circle cx="28.5" cy="28.5" r="2.5" fill="#fff"/>`,
  feather: `<path d="M48 10 C30 12 18 26 16 48 C30 46 46 34 48 10Z" fill="#e8f4ff" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/><path d="M46 13 L14 54" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/><path d="M38 22 l-8 -2 M33 29 l-9 -1 M28 36 l-8 0 M36 28 l6 4 M30 36 l7 3" stroke="${INK}" stroke-opacity=".4" stroke-width="2" stroke-linecap="round"/>`,
  hearth: `<path d="M14 52 V26 L32 12 L50 26 V52 Z" fill="#cfc3b0" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/><path d="M10 28 L32 9 L54 28" fill="none" stroke="#b8443a" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><path d="M24 52 V40 Q32 31 40 40 V52 Z" fill="#3a2418" stroke="${INK}" stroke-width="2.6"/><path d="M32 51 C37 47 37 43 34 39 C33 42 31 42 30 40 C27 44 27 48 32 51Z" fill="#ffb547"/><path d="M32 50 C34 48 34 46 32 44 C30 46 30 48 32 50Z" fill="#fff3c0"/>`,
  star: `<path d="M32 8 L38 24 L55 25 L42 36 L46 53 L32 44 L18 53 L22 36 L9 25 L26 24 Z" fill="#ffe08a" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/><circle cx="28" cy="27" r="3" fill="#fff8d8"/>`,
};
export function blessSvg(id, cls = '') {
  const { kind, hue } = artFor(id);
  const g = `bg${kind}`;
  return `<svg class="bless-svg ${cls}" viewBox="0 0 64 64" aria-hidden="true"><defs><radialGradient id="${g}" cx="50%" cy="40%" r="60%"><stop offset="0" stop-color="#fffbe8"/><stop offset=".55" stop-color="${hue}"/><stop offset="1" stop-color="${hue}" stop-opacity=".55"/></radialGradient></defs><circle cx="32" cy="32" r="30" fill="url(#${g})" stroke="${INK}" stroke-width="2.5"/><circle cx="32" cy="32" r="25.5" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="1.6" stroke-dasharray="2 4"/>${GLYPH[kind]}</svg>`;
}
const blessName = (id) => (BLESSINGS[id] && BLESSINGS[id].name) || String(id).replace(/[-_]/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (s) => s.toUpperCase());
const blessBlurb = (id) => (BLESSINGS[id] && BLESSINGS[id].blurb) || '';
export const blessLabel = blessName;

// ---------------------------------------------------------------- build bar
export function buildCards() {
  $('cards').innerHTML = buildable().map(([kind, d]) => `
    <button class="card" data-build="${kind}" data-tip="${attr(pieceTip(kind))}" style="--accent:${ACCENT[kind] || '#ffb547'}">
      <span class="card-art"><canvas data-icon="${kind}"></canvas></span>
      <span class="card-txt"><span class="nm">${esc(d.name)}</span><span class="role">${ROLE[kind] || ''}</span><span class="cost">${coin}<b>${d.cost}</b></span></span>
      <kbd>${esc(d.key)}</kbd>
    </button>`).join('');
  $('cards').style.setProperty('--n', String(buildable().length));
  for (const cv of document.querySelectorAll('#cards canvas')) icon(cv, cv.dataset.icon);
}
const ACCENT = { lantern: '#ffcf5a', archer: '#8fd06a', mage: '#b48cff', bell: '#7cc8ff', brazier: '#ff8a4a' };

// ---------------------------------------------------------------- top bar, night button, boss bar
let lastHud = {};
const night = { total: 1, no: 0 };
export function resetHud() { lastHud = {}; night.total = 1; night.no = 0; lastInspect = ''; lastTonight = ''; lastBless = ''; }

function setText(id, v, fx) {
  if (lastHud[id] === v) return;
  const el = $(id);
  el.textContent = v;
  if (lastHud[id] !== undefined && fx) { const chip = el.closest('.chip'); chip.classList.remove('bump', 'hurt'); void chip.offsetWidth; chip.classList.add(fx); }
  lastHud[id] = v;
}

export function renderHud(g, ui) {
  setText('night', `${g.nightNo}/${RULES.nights}`, 'bump');
  setText('gold', `${g.gold}`, 'bump');
  const hurt = lastHud.hearts !== undefined && g.hearts < Number(lastHud.hearts);
  setText('hearts', `${g.hearts}`, hurt ? 'hurt' : 'bump');
  document.querySelector('.chip.hearts').classList.toggle('low', g.hearts <= 5 && !g.over);
  setText('best', `${ui.best}`);
  for (const card of document.querySelectorAll('.card')) {
    const kind = card.dataset.build;
    card.classList.toggle('on', ui.placing === kind);
    card.classList.toggle('poor', g.gold < PIECES[kind].cost);
  }

  // The night button: dusk countdown, or monsters left, with a progress bar.
  const btn = $('nightBtn');
  const offer = Array.isArray(g.offer) && g.offer.length > 0;
  const running = g.phase === 'night';
  if (running && night.no !== g.nightNo) { night.no = g.nightNo; night.total = 1; }
  const left = g.monsters.length + g.queue.length;
  if (running) night.total = Math.max(night.total, left);
  let title; let sub; let frac;
  if (g.over) { title = g.won ? 'Dawn' : 'Darkness'; sub = g.won ? 'the keep stands' : 'the keep has fallen'; frac = 1; }
  else if (offer) { title = 'A blessing'; sub = 'choose one to go on'; frac = 1; }
  else if (running) { title = `Night ${g.nightNo}`; sub = `${left} monster${left === 1 ? '' : 's'} left`; frac = 1 - left / night.total; }
  else {
    const full = g.night === 0 ? RULES.firstDusk : RULES.duskTime;
    title = 'Begin night'; sub = `dusk ends in ${Math.max(0, Math.ceil(g.duskT))}s`; frac = Math.max(0, g.duskT / full);
  }
  btn.disabled = g.phase !== 'dusk' || ui.phase !== 'play' || offer || ui.paused;
  btn.classList.toggle('running', running);
  btn.classList.toggle('urgent', !running && !offer && g.phase === 'dusk' && g.duskT < 5);
  const key = title + sub;
  if (btn.dataset.t !== key) {
    btn.dataset.t = key;
    btn.querySelector('.ft').textContent = title;
    btn.querySelector('small').innerHTML = running || offer || g.over ? esc(sub) : `${esc(sub)} · <kbd>Space</kbd>`;
  }
  btn.querySelector('.prog i').style.transform = `scaleX(${Math.max(0, Math.min(1, frac)).toFixed(3)})`;

  // Boss bar over the map.
  const boss = g.monsters.find((m) => MONSTERS[m.kind] && MONSTERS[m.kind].boss);
  const bar = $('bossBar');
  bar.classList.toggle('on', !!boss);
  if (boss) {
    if (lastHud.boss !== boss.kind) { lastHud.boss = boss.kind; $('bossName').textContent = MONSTERS[boss.kind].name; }
    const f = Math.max(0, boss.hp / boss.maxHp);
    $('bossFill').style.transform = `scaleX(${f.toFixed(3)})`;
    $('bossHp').textContent = `${Math.max(0, Math.ceil(boss.hp))} / ${boss.maxHp}`;
  }
  renderBlessBar(g);
}

let lastBless = '';
function renderBlessBar(g) {
  const list = Array.isArray(g.blessings) ? g.blessings : [];
  const key = list.join(',');
  if (key === lastBless) return;
  const grew = list.length > (lastBless ? lastBless.split(',').length : 0);
  lastBless = key;
  $('blessBar').innerHTML = list.map((id, i) => `<span class="bless-pip${grew && i === list.length - 1 ? ' fresh' : ''}" data-tip="${attr(`<h4>${esc(blessName(id))}</h4>${esc(blessBlurb(id))}`)}">${blessSvg(id)}</span>`).join('');
}

// ---------------------------------------------------------------- inspector
let lastInspect = '';
export function renderInspect(g, ui) {
  const p = ui.selected ? g.piece(ui.selected) : null;
  let key = `hint:${g.pieces.length}:${g.pieces.some((q) => q.kind === 'lantern')}:${g.pieces.some((q) => q.kind !== 'lantern')}`;
  if (p) key = `${p.id}:${p.lvl}:${g.gold >= (g.upCost(p) ?? 1e9)}:${g.over}:${(p.dimT || 0) > 0}:${(g.blessings || []).length}`;
  else if (ui.placing) key = `place:${ui.placing}:${g.gold >= PIECES[ui.placing].cost}`;
  if (key === lastInspect) return;
  lastInspect = key;
  const el = $('inspect');
  if (!p && !ui.placing) {
    const lamps = g.pieces.some((q) => q.kind === 'lantern');
    const towers = g.pieces.some((q) => q.kind !== 'lantern');
    const tip = !lamps ? 'Hang a <em>lantern</em> beside the road first. Towers cannot see in the dark.'
      : !towers ? 'Now build an <em>archer</em> inside the lantern\'s glow.'
        : 'Click a piece to see it, <em>upgrade</em> it or sell it. Light the road far from the keep, so towers get more time to shoot.';
    el.innerHTML = `<div class="panel-h"><span>Your keep</span></div>
      <div class="keep-hint"><span class="hint-ico"><img src="assets/icon.svg" alt=""></span><p>${tip}</p></div>`;
    return;
  }
  const kind = p ? p.kind : ui.placing;
  const d = PIECES[kind];
  const lvl = p ? p.lvl : 1;
  const rows = statRows(kind, lvl, !!p, p ? blessMods(g, p) : {});
  const stats = rows.map(([l, v, nx]) => `<div><span>${l}</span><b>${v}${nx != null ? ` <span class="up">→ ${nx}</span>` : ''}</b></div>`).join('');
  const up = p ? g.upCost(p) : null;
  const pips = [1, 2, 3].map((n) => `<i class="${n <= lvl ? 'on' : ''}"></i>`).join('');
  const dim = p && (p.dimT || 0) > 0 ? '<div class="warn">Moths are dimming this lantern!</div>' : '';
  el.innerHTML = `<div class="panel-h"><span>${p ? 'Selected' : 'Placing'}</span>${p ? '<button class="x" data-act="deselect" aria-label="Close">×</button>' : ''}</div>
    <div class="inspect-top" style="--accent:${ACCENT[kind] || '#ffb547'}"><span class="card-art big"><canvas id="inspIcon"></canvas></span><div>
      <div class="nm">${esc(d.name)}</div>
      <div class="lv"><span class="pips">${pips}</span>${p ? `Level ${lvl}${lvl >= 3 ? ' · max' : ''}` : `${coin}${d.cost}`}</div>
      <div class="role">${ROLE[kind] || ''}</div></div></div>
    <p class="blurb">${esc(d.blurb)}</p>${dim}
    <div class="stats">${stats}</div>
    ${p ? `<div class="btnrow">
      <button class="btn gold" data-act="upgrade" ${up == null || g.gold < up || g.over ? 'disabled' : ''}>${up == null ? 'Max level' : `Upgrade ${coin}${up}`}<kbd>U</kbd></button>
      <button class="btn" data-act="sell" ${g.over ? 'disabled' : ''}>Sell ${coin}${g.sellValue(p)}</button>
    </div>` : `<p class="empty">${g.gold >= d.cost ? 'Click a free tile on the map. Right click or Esc to cancel.' : `<span class="bad">You need ${d.cost - g.gold} more gold.</span>`}</p>`}`;
  icon($('inspIcon'), kind, lvl);
}

// ---------------------------------------------------------------- tonight
let lastTonight = '';
export function renderTonight(g) {
  const key = `${g.nightNo}:${g.over}:${g.phase === 'night'}`;
  if (key === lastTonight) return;
  lastTonight = key;
  const list = NIGHTS[g.nightNo - 1] || [];
  const boss = list.find(([k]) => MONSTERS[k] && MONSTERS[k].boss);
  $('tonightH').textContent = g.over ? 'The night is over' : g.phase === 'night' ? `Night ${g.nightNo}` : `Night ${g.nightNo} brings`;
  $('tonight').innerHTML = (boss ? `<div class="boss-warn">☠ ${esc(MONSTERS[boss[0]].name)} walks tonight</div>` : '') + list.map(([kind, n]) => {
    const m = MONSTERS[kind];
    if (!m) return '';
    return `<div class="foe ${m.boss ? 'boss' : ''}" data-tip="${attr(monsterTip(kind))}"><canvas data-icon="${kind}"></canvas><b>${n}</b>${esc(m.name)}</div>`;
  }).join('');
  for (const cv of document.querySelectorAll('#tonight canvas')) icon(cv, cv.dataset.icon);
}

export function monsterTip(kind, m) {
  const d = MONSTERS[kind];
  const tags = [];
  if (d.boss) tags.push('<span class="tag bad">Boss</span>');
  if (d.flying) tags.push('<span class="tag">Flies</span>');
  if (d.armor) tags.push(`<span class="tag">Armor ${d.armor}</span>`);
  if (d.dark) tags.push('<span class="tag">Fast in the dark</span>');
  if (m) {
    tags.push(m.lit ? '<span class="tag lit">Lit</span>' : '<span class="tag dark">In the dark: towers cannot see it</span>');
    if ((m.slowT || 0) > 0) tags.push('<span class="tag cold">Slowed</span>');
    if ((m.burnT || 0) > 0) tags.push('<span class="tag hot">Burning</span>');
  }
  const hp = m ? `<div class="tip-hp"><i style="transform:scaleX(${Math.max(0, m.hp / m.maxHp).toFixed(3)})"></i><em>${Math.max(0, Math.ceil(m.hp))} / ${m.maxHp}</em></div>` : '';
  return `<h4>${esc(d.name)}</h4>${hp}${esc(d.blurb)}<div class="tags">${tags.join('')}</div>`;
}

// How much blessings stretch this piece's stats, read from the rules' own helpers.
function blessMods(g, p) {
  const d = PIECES[p.kind];
  const T = DATA.WORLD.tile;
  const mods = {};
  const i = p.lvl - 1;
  try {
    if (d.light && typeof g.lightOf === 'function') mods.light = g.lightOf(p) / (d.light[i] * T); // bright oil, or dimmed by moths
    if (d.range && typeof g.range === 'function') mods.range = g.range(p) / (d.range[i] * T);
    if (d.dmg && typeof g.dmgOf === 'function') mods.dmg = g.dmgOf(p) / d.dmg[i];
  } catch { /* older rules: base stats only */ }
  for (const k of Object.keys(mods)) if (!Number.isFinite(mods[k]) || mods[k] <= 0) delete mods[k];
  return mods;
}

export function pieceMapTip(g, p) {
  const d = PIECES[p.kind];
  const rows = statRows(p.kind, p.lvl, false, blessMods(g, p)).map(([l, v]) => `<span>${l} <b>${v}</b></span>`).join('');
  const dim = (p.dimT || 0) > 0 ? '<div class="tags"><span class="tag bad">Dimmed by moths</span></div>' : '';
  return `<h4>${esc(d.name)} <span class="tip-lv">${'★'.repeat(p.lvl)}</span></h4><div class="tip-stats">${rows}</div>${dim}<div class="tip-key">Click to upgrade or sell</div>`;
}

// ---------------------------------------------------------------- modals
let modalKind = '';
export function modal(html, kind = '') {
  modalKind = kind;
  const card = $('modalCard');
  card.className = `modal-card ${kind}`;
  card.innerHTML = html;
  $('modal').className = `modal on ${kind}`;
}
export function closeModal() { modalKind = ''; $('modal').className = 'modal'; }
export const modalOpen = () => $('modal').classList.contains('on');
export const currentModal = () => (modalOpen() ? modalKind : '');

export function blessingModal(ids, nightNo) {
  modal(`<div class="bless-head"><span class="sparkle">✦</span><h2>A blessing at dawn</h2><span class="sparkle">✦</span></div>
    <p>The keep survived night ${nightNo}. The old lights offer a gift. Choose one.</p>
    <div class="bless-cards">${ids.map((id, i) => `
      <button class="bless-card" data-bless="${attr(id)}" style="--d:${i * 0.09}s;--hue:${artFor(id).hue}">
        <span class="medal">${blessSvg(id)}</span>
        <span class="bn">${esc(blessName(id))}</span>
        <span class="bb">${esc(blessBlurb(id))}</span>
        <span class="pick">Take it <kbd>${i + 1}</kbd></span>
      </button>`).join('')}</div>`, 'blessing');
}

export function banner(text, kind = '', sub = '') {
  const el = $('banner');
  el.className = `banner ${kind}`;
  el.innerHTML = `<span class="bt">${esc(text)}</span>${sub ? `<small>${esc(sub)}</small>` : ''}`;
  void el.offsetWidth;
  el.classList.add('show');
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

export function hint(text) {
  const el = $('hint');
  if (el.dataset.t === text) return;
  el.dataset.t = text;
  el.innerHTML = text;
  el.classList.toggle('on', !!text);
}

export function titleScreen(best) {
  const nights = RULES.nights;
  modal(`<div class="title-glow" aria-hidden="true"></div>
    <img src="assets/icon.svg" class="hero" alt="">
    <h1 class="logo">Lantern <span>Keep</span></h1>
    <p class="tagline">Night falls on your keep, and your towers can only shoot <em>what your lanterns light</em>.</p>
    <div class="steps">
      <div class="step"><span class="card-art big"><canvas data-icon="lantern"></canvas></span><b>Hang lanterns</b><span>Light the road where monsters walk.</span></div>
      <i class="arrow" aria-hidden="true"></i>
      <div class="step"><span class="card-art big"><canvas data-icon="archer"></canvas></span><b>Build in the light</b><span>Towers ignore anything in the dark.</span></div>
      <i class="arrow" aria-hidden="true"></i>
      <div class="step"><span class="card-art big night"><canvas data-icon="king"></canvas></span><b>Survive ${nights} nights</b><span>Pick blessings, then face the Bone King.</span></div>
    </div>
    <button class="btn gold fight big" data-act="start"><span class="ft">Light the lanterns</span><small>press <kbd>Space</kbd></small></button>
    <div class="best-line">${best ? `Best score <b>${best}</b>` : 'Your first night'} · <kbd>1</kbd>–<kbd>${buildable().length}</kbd> build · <kbd>P</kbd> pause · <kbd>M</kbd> mute</div>`, 'title');
  for (const cv of document.querySelectorAll('#modalCard canvas')) icon(cv, cv.dataset.icon);
}

export function endScreen(g, newBest, best) {
  const won = g.won;
  const blessings = Array.isArray(g.blessings) ? g.blessings : [];
  const bl = blessings.length
    ? `<div class="end-bless"><span class="lbl">Blessings taken</span>${blessings.map((id) => `<span class="bless-chip" data-tip="${attr(`<h4>${esc(blessName(id))}</h4>${esc(blessBlurb(id))}`)}">${blessSvg(id)}${esc(blessName(id))}</span>`).join('')}</div>`
    : '<div class="end-bless"><span class="lbl">No blessings taken</span></div>';
  modal(`<div class="end-art ${won ? 'sun' : 'ash'}" aria-hidden="true"><img src="assets/icon.svg" class="hero" alt=""></div>
    <h1>${won ? 'Dawn breaks' : 'The keep falls'}</h1>
    <p>${won ? `The Bone King is dust, and the keep still stands with ${g.hearts} hearts.` : `The last light went out on night ${g.nightNo}.`}</p>
    <div class="stats-grid">
      <div><span>Nights</span><b>${g.night}/${RULES.nights}</b></div>
      <div><span>Slain</span><b data-count="${g.kills}">0</b></div>
      <div><span>Hearts</span><b>${g.hearts}</b></div>
      <div class="score"><span>Score</span><b data-count="${g.score}">0</b>${newBest ? '<em class="ribbon">New best!</em>' : ''}</div>
      <div><span>Best</span><b>${best}</b></div>
    </div>
    ${bl}
    <button class="btn gold fight big" data-act="start"><span class="ft">${won ? 'Play again' : 'Try again'}</span><small>press <kbd>Space</kbd></small></button>`, won ? 'end win' : 'end lose');
  const t0 = performance.now();
  const els = [...document.querySelectorAll('#modalCard [data-count]')];
  const tick = (now) => {
    const k = Math.min(1, (now - t0) / 1100);
    const e = 1 - (1 - k) ** 3;
    for (const el of els) el.textContent = String(Math.round(Number(el.dataset.count) * e));
    if (k < 1 && modalOpen()) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

// ---------------------------------------------------------------- sound controls
const SPEAKER = '<svg viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4z" class="sp"/>';
export function renderSound(muted, volume) {
  const waves = muted ? '<path d="M16 9l5 6M21 9l-5 6" class="mute"/>' : volume > 0.5 ? '<path d="M16 8.5q2.2 3.5 0 7M18.6 6q4 6 0 12" class="wave"/>' : '<path d="M16 8.5q2.2 3.5 0 7" class="wave"/>';
  const btn = $('muteBtn');
  btn.innerHTML = `${SPEAKER}${waves}</svg>`;
  btn.classList.toggle('off', muted);
  btn.setAttribute('aria-label', muted ? 'Unmute' : 'Mute');
  for (const id of ['vol', 'vol2']) {
    const el = $(id);
    el.value = String(Math.round(volume * 100));
    el.style.setProperty('--v', `${Math.round(volume * 100)}%`);
    el.classList.toggle('off', muted);
  }
}
