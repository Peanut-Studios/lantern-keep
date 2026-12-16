// Lantern Keep: sound and music, all synthesized with the Web Audio API (no audio files).
//
// Public API (the page calls these; none of them ever throws, and all of them are silent
// no-ops until init() has run from a user gesture):
//   audio.init()           create or resume the AudioContext. Call from any click or key; safe to
//                          repeat. (This module also calls it by itself on the first pointerdown/keydown.)
//   audio.handle(events)   play one frame's rules events (GAME.md "Code contract"). The events also
//                          move the music: nightStart -> 'night', dawn -> 'dusk', win -> 'won', lose -> 'lost'.
//   audio.phase(name)      'title' | 'dusk' | 'night' | 'boss' | 'won' | 'lost': crossfade music and ambience.
//   audio.ui(name)         'click' | 'pick' | 'deny' | 'hover' | 'open' | 'close'.
//   audio.setVolume(v)     master volume 0..1. audio.volume reads it back.
//   audio.muted, audio.toggleMute()   (toggleMute returns the new state). Volume and mute are saved
//                          in localStorage 'lantern-keep.audio'.
// Test hook: audio._renderTest(name, seconds) renders one sound, or a few seconds of a music phase, in an
// OfflineAudioContext and resolves { name, seconds, peak, rms, rawPeak, rawRms } (raw = before the limiter).
// Names: 'music:<phase>', 'amb:<phase>', 'ui:<name>', '<event>[:<kind or hearts>]' (e.g. 'shoot:archer',
// 'kill:king', 'leak:5'), and 'stress' (an 8x-speed battle: dozens of shots a second).
//
// Signal flow: voices -> sfx bus / music decks / ambience bus -> mix -> compressor -> soft clipper
// -> volume -> speakers, plus a send into a convolver whose impulse response is generated here
// (a warm, dark storybook room). Music is scheduled one bar ahead on the AudioContext clock by a
// lookahead timer. Keys: F major for title and dusk (a music-box lullaby in 3/4), D minor for the
// night (heartbeat drums, pizzicato, a low string drone, celesta), D minor with a flat second for the boss.

const STORE = 'lantern-keep.audio';
const PHASES = ['title', 'dusk', 'night', 'boss', 'won', 'lost'];
const LOOKAHEAD = 0.3; // seconds of music scheduled ahead of the clock
const TICK_MS = 50; // scheduler period
const MAX_SFX = 26; // sound effects alive at once, across all kinds

// ---------------------------------------------------------------- helpers
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function rnd(a, b) { return a + Math.random() * (b - a); }
function pick(a) { return a[Math.floor(Math.random() * a.length)]; }
function mtof(m) { return 440 * Math.pow(2, (m - 69) / 12); }
function vary(c) { return Math.pow(2, ((Math.random() * 2 - 1) * c) / 1200); } // random pitch factor within +-c cents
function panX(x) { return Number.isFinite(x) ? clamp(x / 480 - 1, -1, 1) * 0.6 : 0; } // world x (0..960) -> stereo

function gain(E, v, dest) { const g = E.ctx.createGain(); g.gain.value = v; if (dest) g.connect(dest); return g; }
function filt(E, type, f, q, dest) {
  const b = E.ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q;
  if (dest) b.connect(dest);
  return b;
}
function osc(E, type, f, t, end) {
  const o = E.ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t);
  o.start(t); o.stop(end);
  return o;
}
function noise(E, t, end, buf) {
  const s = E.ctx.createBufferSource(); s.buffer = buf || E.noise; s.loop = true;
  s.start(t, Math.random() * (s.buffer.duration - 0.2)); s.stop(end);
  return s;
}
// Attack / exponential decay on a gain param.
function ad(p, t, peak, a, d) {
  const A = Math.max(a, 0.001);
  p.setValueAtTime(0.0001, t);
  p.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + A);
  p.exponentialRampToValueAtTime(0.0001, t + A + Math.max(d, 0.005));
}

// ---------------------------------------------------------------- instruments
// FM bell: music box (ratio 4), celesta (ratio 1), coins and armor (inharmonic ratios).
function bell(E, dest, f, t, vol, o = {}) {
  const ratio = o.ratio || 4; const index = o.index == null ? 1.3 : o.index; const dec = o.dec || 1.6; const idec = o.idec || 0.2;
  const end = t + dec + 0.05;
  const c = osc(E, 'sine', f, t, end);
  const m = osc(E, 'sine', f * ratio, t, end);
  const mg = gain(E, 0, c.frequency);
  mg.gain.setValueAtTime(f * index, t); mg.gain.exponentialRampToValueAtTime(f * 0.01 + 0.01, t + idec);
  m.connect(mg);
  const g = gain(E, 0, dest); ad(g.gain, t, vol, o.att || 0.003, dec); c.connect(g);
  E.gc(g, end);
}
const box = (E, d, f, t, v) => bell(E, d, f, t, v, { ratio: 4, index: 1.2, dec: 1.9 });
const celesta = (E, d, f, t, v) => bell(E, d, f, t, v, { ratio: 1, index: 0.9, dec: 1.3, idec: 0.12 });
// A soft "glass harmonica": sine with a slower attack and a little FM shimmer.
const glass = (E, d, f, t, v) => bell(E, d, f, t, v * 0.9, { ratio: 2, index: 0.35, dec: 1.6, idec: 0.5, att: 0.05 });

// Plucked string (harp, pizzicato): sawtooth through a closing lowpass.
function pluck(E, dest, f, t, vol, dec, bright = 6, q = 0.5, type = 'sawtooth') {
  const end = t + dec + 0.05;
  const o = osc(E, type, f, t, end);
  const lp = filt(E, 'lowpass', 1000, q);
  lp.frequency.setValueAtTime(Math.min(f * bright, 9000), t);
  lp.frequency.exponentialRampToValueAtTime(Math.max(f * 1.2, 120), t + Math.min(0.35, dec * 0.4));
  const g = gain(E, 0, dest); ad(g.gain, t, vol, 0.002, dec);
  o.connect(lp); lp.connect(g);
  E.gc(g, end);
}
const harp = (E, d, f, t, v, dec = 1.5) => pluck(E, d, f, t, v, dec, 7, 0.4);
const harpLine = (E, d, f, t, v) => pluck(E, d, f, t, v, 1.4, 7, 0.4);
const pizz = (E, d, f, t, v) => pluck(E, d, f, t, v, 0.3, 5, 1.6);

// Sustained chord (strings, brass): detuned saws into one lowpass.
function pad(E, dest, freqs, t, dur, vol, o = {}) {
  const att = o.att || 0.5; const rel = o.rel || 0.8; const det = o.det || 7;
  const hold = t + Math.max(att, dur); const end = hold + rel + 0.05;
  const g = gain(E, 0, dest);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + att);
  g.gain.setValueAtTime(vol, hold); g.gain.linearRampToValueAtTime(0, hold + rel);
  const lp = filt(E, 'lowpass', o.cut || 1000, 0.6, g);
  if (o.sweep) lp.frequency.linearRampToValueAtTime(o.sweep, hold);
  for (const f of freqs) for (const d of [-det, det]) { const s = osc(E, o.type || 'sawtooth', f, t, end); s.detune.value = d + rnd(-2, 2); s.connect(lp); }
  E.gc(g, end);
}

// Wordless choir: saws with vibrato through two vowel formants.
function choir(E, dest, freqs, t, dur, vol, o = {}) {
  const att = o.att || 0.6; const rel = o.rel || 1; const hold = t + Math.max(att, dur); const end = hold + rel + 0.05;
  const g = gain(E, 0, dest);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + att);
  g.gain.setValueAtTime(vol, hold); g.gain.linearRampToValueAtTime(0, hold + rel);
  const sum = gain(E, 1);
  const f1 = filt(E, 'bandpass', 520, 2.5, g); const f2 = filt(E, 'bandpass', 900, 4, g);
  sum.connect(f1); sum.connect(f2);
  const lfo = osc(E, 'sine', 5.1, t, end); const depth = gain(E, 10); lfo.connect(depth);
  for (const f of freqs) { const s = osc(E, 'sawtooth', f, t, end); s.detune.value = rnd(-6, 6); depth.connect(s.detune); s.connect(sum); }
  E.gc(g, end);
}

// Drum: a sine that drops in pitch, plus a short dark noise slap for the skin.
function drum(E, dest, t, vol, o = {}) {
  const f0 = o.f0 || 110; const f1 = o.f1 || 46; const dec = o.dec || 0.42; const click = o.click == null ? 0.35 : o.click;
  const end = t + dec + 0.05;
  const s = osc(E, 'sine', f0, t, end); s.frequency.exponentialRampToValueAtTime(f1, t + 0.14);
  const g = gain(E, 0, dest); ad(g.gain, t, vol, 0.003, dec); s.connect(g);
  if (click > 0) {
    const n = noise(E, t, t + 0.08); const lp = filt(E, 'lowpass', o.cf || 700, 0.7);
    const ng = gain(E, 0, dest); ad(ng.gain, t, vol * click, 0.001, 0.05); n.connect(lp); lp.connect(ng);
    E.gc(ng, t + 0.1);
  }
  E.gc(g, end);
}

// Woodblock / clock tick.
function tick(E, dest, t, vol, f = 1700) {
  const s = osc(E, 'sine', f, t, t + 0.06); s.frequency.exponentialRampToValueAtTime(f * 0.78, t + 0.03);
  const g = gain(E, 0, dest); ad(g.gain, t, vol, 0.001, 0.035); s.connect(g);
  E.gc(g, t + 0.07);
}

// Pitch glide on one oscillator.
function glide(E, dest, type, f0, f1, t, dur, vol, a = 0.005) {
  const s = osc(E, type, f0, t, t + dur + 0.05); s.frequency.exponentialRampToValueAtTime(Math.max(f1, 1), t + dur);
  const g = gain(E, 0, dest); ad(g.gain, t, vol, a, dur - a); s.connect(g);
  E.gc(g, t + dur + 0.05);
  return s;
}

// Filtered noise sweep: whooshes, puffs, flames, paper.
function whoosh(E, dest, t, dur, vol, f0, f1, q = 1, type = 'bandpass', a = 0.02) {
  const n = noise(E, t, t + dur + 0.05);
  const b = filt(E, type, f0, q); b.frequency.setValueAtTime(f0, t); b.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = gain(E, 0, dest); ad(g.gain, t, vol, a, dur - a);
  n.connect(b); b.connect(g);
  E.gc(g, t + dur + 0.05);
}

// Fire crackle / bone rattle: one noise source gated into n tiny clicks.
function crackle(E, dest, t, vol, n, span, f = 2200, q = 0.8) {
  const end = t + span + 0.05;
  const src = noise(E, t, end); const b = filt(E, f > 2000 ? 'highpass' : 'bandpass', f, q);
  const g = gain(E, 0, dest);
  const times = []; for (let i = 0; i < n; i++) times.push(t + Math.random() * span);
  times.sort((x, y) => x - y);
  let last = t;
  for (const c of times) {
    const at = Math.max(c, last + 0.004);
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(vol * rnd(0.4, 1), at + 0.0015); g.gain.linearRampToValueAtTime(0, at + 0.012);
    last = at + 0.012;
  }
  src.connect(b); b.connect(g);
  E.gc(g, end);
}

// Additive bell / gong: [ratio, amp, decay share].
const BELL_P = [[0.5, 0.4, 1], [1, 1, 0.8], [1.19, 0.4, 0.55], [1.5, 0.28, 0.5], [2, 0.45, 0.4], [2.51, 0.16, 0.28], [3.01, 0.1, 0.2]];
const GONG_P = [[1, 1, 1], [1.48, 0.55, 0.8], [2.03, 0.45, 0.62], [2.71, 0.32, 0.45], [3.52, 0.2, 0.35], [4.28, 0.14, 0.25]];
function partials(E, dest, f, t, vol, list, dec, att = 0.002) {
  const g = gain(E, vol, dest);
  for (const [r, a, ds] of list) {
    const d = dec * ds; const s = osc(E, 'sine', f * r * vary(3), t, t + d + 0.05);
    const pg = gain(E, 0, g); ad(pg.gain, t, a, att * (1 + r), d); s.connect(pg);
  }
  E.gc(g, t + dec + 0.1);
}

// Wolf howl (two wolves, a fifth apart) for the fall of night.
function howl(E, dest, t, vol, f = 330) {
  for (const [k, dt, v] of [[1, 0, 1], [1.5, 0.55, 0.55]]) {
    const s = t + dt; const end = s + 2.3;
    const o = osc(E, 'triangle', f * k, s, end);
    o.frequency.exponentialRampToValueAtTime(f * k * 1.7, s + 0.5);
    o.frequency.linearRampToValueAtTime(f * k * 1.62, s + 1.4);
    o.frequency.exponentialRampToValueAtTime(f * k * 1.05, s + 2.1);
    const lfo = osc(E, 'sine', 5.3, s, end); const dep = gain(E, f * k * 0.018); lfo.connect(dep); dep.connect(o.frequency);
    const lp = filt(E, 'lowpass', 1500, 0.7);
    const g = gain(E, 0, dest);
    g.gain.setValueAtTime(0, s); g.gain.linearRampToValueAtTime(vol * v, s + 0.4);
    g.gain.setValueAtTime(vol * v, s + 1.5); g.gain.linearRampToValueAtTime(0, s + 2.15);
    o.connect(lp); lp.connect(g);
    E.gc(g, end);
  }
}

function duck(E, amt, t, len) {
  const g = E.duck.gain;
  g.cancelScheduledValues(t); g.setTargetAtTime(amt, t, 0.03); g.setTargetAtTime(1, t + len * 0.4, len * 0.3);
}

// ---------------------------------------------------------------- the engine (one per AudioContext)
function noiseBuffer(ctx, sec, brown) {
  const sr = ctx.sampleRate; const len = Math.floor(sr * sec); const b = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch); let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
    }
    if (brown) { const drift = d[len - 1] - d[0]; for (let i = 0; i < len; i++) d[i] -= (drift * i) / (len - 1); } // seamless loop
  }
  return b;
}

// Impulse response: a short pre-delay, a few early reflections, then a tail that darkens as it decays.
function makeIR(ctx, sec) {
  const sr = ctx.sampleRate; const len = Math.max(2, Math.floor(sr * sec)); const pre = Math.floor(sr * 0.016);
  const buf = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch); let lp = 0;
    for (let i = pre; i < len; i++) {
      const x = (i - pre) / (len - pre);
      const a = 0.2 + 0.72 * x;
      lp += (1 - a) * (Math.random() * 2 - 1 - lp);
      d[i] = lp * Math.pow(1 - x, 1.6) * Math.exp(-x * 3.2);
    }
    for (let k = 0; k < 7; k++) { const i = pre + Math.floor(sr * rnd(0.004, 0.07)); if (i < len) d[i] += rnd(-0.5, 0.5) * (1 - k / 9); }
  }
  return buf;
}

function softClipCurve() {
  // The shaper sees the signal halved, so the curve covers -2..2: linear to 0.7, then eases to 0.98.
  const n = 4096; const c = new Float32Array(n); const k = 0.7; const lim = 0.98;
  for (let i = 0; i < n; i++) {
    const u = ((i / (n - 1)) * 2 - 1) * 2; const a = Math.abs(u);
    c[i] = Math.sign(u) * (a <= k ? a : k + (lim - k) * Math.tanh((a - k) / (lim - k)));
  }
  return c;
}

function makeEngine(ctx, opt = {}) {
  const E = { ctx, offline: !!opt.offline, lim: {}, ends: [], trash: [], bars: {}, deck: null, phase: null, amb: null, nextCrick: 0, nextOwl: 0 };
  E.gc = (node, at) => { if (!E.offline) E.trash.push([at, node]); };
  E.noise = noiseBuffer(ctx, 2, false);
  E.brown = noiseBuffer(ctx, 4, true);
  E.mix = gain(E, 1);
  if (opt.raw) { E.mix.connect(ctx.destination); E.vol = null; } else {
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -9; comp.knee.value = 6; comp.ratio.value = 5; comp.attack.value = 0.003; comp.release.value = 0.22;
    const half = gain(E, 0.5); const clip = ctx.createWaveShaper(); clip.curve = softClipCurve();
    E.vol = gain(E, opt.offline ? 1 : volGain());
    E.mix.connect(comp); comp.connect(half); half.connect(clip); clip.connect(E.vol); E.vol.connect(ctx.destination);
  }
  // Reverb: a send bus, high-passed so drums and bass stay dry and clear.
  E.verbIn = gain(E, 1);
  const hp = filt(E, 'highpass', 240, 0.5); const conv = ctx.createConvolver(); conv.buffer = makeIR(ctx, 2.6);
  const ret = gain(E, 0.6, E.mix);
  E.verbIn.connect(hp); hp.connect(conv); conv.connect(ret);
  E.sfx = gain(E, 0.8, E.mix);
  E.duck = gain(E, 1, E.mix);
  E.music = gain(E, 0.42, E.duck);
  E.ambBus = gain(E, 0.42, E.mix);
  makeWind(E);
  return E;
}

// ---------------------------------------------------------------- ambience: wind, crickets, owl
function makeWind(E) {
  const t = E.ctx.currentTime;
  const src = E.ctx.createBufferSource(); src.buffer = E.brown; src.loop = true; src.start(t);
  const bp = filt(E, 'bandpass', 420, 0.8);
  const l1 = osc(E, 'sine', 0.053, t, t + 1e6); l1.connect(gain(E, 200, bp.frequency));
  const gust = gain(E, 0.62);
  const l2 = osc(E, 'sine', 0.11, t, t + 1e6); l2.connect(gain(E, 0.22, gust.gain));
  const l3 = osc(E, 'sine', 0.037, t, t + 1e6); l3.connect(gain(E, 0.16, gust.gain));
  E.wind = gain(E, 0, E.ambBus);
  src.connect(bp); bp.connect(gust); gust.connect(E.wind);
}

const AMB = {
  title: { wind: 0.5, crick: [0.5, 1.8], owl: [9, 24] },
  dusk: { wind: 0.32, crick: [1.0, 3.0], owl: null },
  night: { wind: 0.55, crick: [0.35, 1.2], owl: [14, 32] },
  boss: { wind: 0.9, crick: null, owl: null }, // the insects fall silent
  won: { wind: 0.3, crick: [0.45, 1.5], owl: [6, 16] },
  lost: { wind: 0.85, crick: null, owl: [5, 12] },
};

function setAmb(E, name, t) {
  const a = AMB[name]; if (!a) return;
  E.amb = a;
  E.wind.gain.cancelScheduledValues(t); E.wind.gain.setTargetAtTime(a.wind, t, 1.1);
  if (a.crick) E.nextCrick = Math.max(E.nextCrick, t + rnd(0.3, 1.2));
  if (a.owl) E.nextOwl = t + rnd(a.owl[0] * 0.4, a.owl[1] * 0.6);
}

function cricket(E, t) {
  const f = rnd(4000, 4700); const vol = rnd(0.012, 0.03); const n = 3 + Math.floor(Math.random() * 3);
  const groups = Math.random() < 0.45 ? 2 : 1;
  const end = t + groups * 0.5;
  const o = osc(E, 'sine', f, t, end); const g = gain(E, 0);
  let tt = t;
  for (let k = 0; k < groups; k++) {
    for (let i = 0; i < n; i++) { g.gain.setValueAtTime(0, tt); g.gain.linearRampToValueAtTime(vol, tt + 0.006); g.gain.linearRampToValueAtTime(0, tt + 0.024); tt += 0.042; }
    tt += rnd(0.12, 0.22);
  }
  o.connect(g);
  const p = E.ctx.createStereoPanner ? E.ctx.createStereoPanner() : gain(E, 1);
  if (p.pan) p.pan.value = rnd(-0.85, 0.85);
  g.connect(p); p.connect(E.ambBus); p.connect(gain(E, 0.2, E.verbIn));
  E.gc(p, end + 0.05);
}

function owl(E, t) {
  const base = rnd(330, 390); const notes = [[0, 0.34, 1], [0.64, 0.15, 0.8], [0.86, 0.15, 0.8], [1.2, 0.62, 1]];
  const end = t + 1.9;
  const o = osc(E, 'sine', base, t, end); const h = osc(E, 'sine', base * 2, t, end);
  const hg = gain(E, 0.08); h.connect(hg);
  const g = gain(E, 0);
  for (const [dt, len, a] of notes) {
    const s = t + dt;
    o.frequency.setValueAtTime(base * 1.05, s); o.frequency.exponentialRampToValueAtTime(base * 0.93, s + len);
    h.frequency.setValueAtTime(base * 2.1, s); h.frequency.exponentialRampToValueAtTime(base * 1.86, s + len);
    g.gain.setValueAtTime(0, s); g.gain.linearRampToValueAtTime(a * 0.09, s + 0.05);
    g.gain.setValueAtTime(a * 0.09, s + len - 0.07); g.gain.linearRampToValueAtTime(0, s + len);
  }
  o.connect(g); hg.connect(g);
  const p = E.ctx.createStereoPanner ? E.ctx.createStereoPanner() : gain(E, 1);
  if (p.pan) p.pan.value = pick([-1, 1]) * rnd(0.4, 0.8);
  g.connect(p); p.connect(E.ambBus); p.connect(gain(E, 0.9, E.verbIn));
  E.gc(p, end + 0.1);
}

function ambTick(E, until) {
  const a = E.amb; if (!a) return;
  const now = E.ctx.currentTime;
  if (!E.offline && E.nextCrick < now - 0.5) E.nextCrick = now + 0.1;
  if (a.crick) { let guard = 0; while (E.nextCrick < until && guard++ < 400) { cricket(E, E.nextCrick); E.nextCrick += rnd(a.crick[0], a.crick[1]); } }
  if (a.owl && E.nextOwl < until) { owl(E, Math.max(E.nextOwl, now)); E.nextOwl = Math.max(E.nextOwl, now) + rnd(a.owl[0], a.owl[1]) + 2; }
}

// ---------------------------------------------------------------- music
const NOTE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function nm(s) {
  const m = /^([A-G])(#|b)?(\d)$/.exec(s); if (!m) return null;
  return 12 * (Number(m[3]) + 1) + NOTE[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
}
// "C5:2 A4:1 -:1 | ..." -> bars of [midi or null, length in steps].
function line(str) {
  return str.split('|').map((bar) => bar.trim().split(/\s+/).map((tok) => { const [n, l] = tok.split(':'); return [n === '-' ? null : nm(n), Number(l) || 1]; }));
}
const MAJ = [0, 4, 7]; const MIN = [0, 3, 7]; const DOM = [0, 4, 7, 10];
const CH = {
  F: [41, MAJ], Dm: [50, MIN], Bb: [46, MAJ], C: [48, MAJ], C7: [48, DOM], Am: [45, MIN], Gm: [43, MIN],
  A: [45, MAJ], A7: [45, DOM], Eb: [51, MAJ],
};
const prog = (s) => s.split(/\s+/).map((k) => CH[k]);
const arpN = (ch, i) => { const r = ch[0]; return [r, r + 7, r + 12, r + 12 + ch[1][1], r + 12, r + 7][i]; };
const padN = (ch) => ch[1].map((q) => { let m = ch[0] + q; while (m < 55) m += 12; while (m >= 67) m -= 12; return m; });
const F_MAJ = new Set([5, 7, 9, 10, 0, 2, 4]);
const D_HMIN = new Set([2, 4, 5, 7, 9, 10, 1]);
const upper = (m, pcs) => { for (let k = 1; k <= 3; k++) if (pcs.has((m + k) % 12)) return m + k; return m + 2; };
const PENTA_HI = [84, 86, 89, 91, 93, 96]; // F major pentatonic, C6..C7 (also D minor pentatonic)

// Dusk and title: a lullaby in F major, 3/4, eighth-note steps (6 a bar).
const P1 = prog('F Dm Bb C Dm Am Bb C7');
const P2 = prog('F Bb Gm C Am Dm Gm C7');
const MEL_A = line('C5:2 A4:1 C5:1 F5:2 | E5:1 F5:1 D5:2 A4:2 | Bb4:2 D5:1 F5:1 D5:2 | E5:3 D5:1 C5:2 | A4:2 D5:1 E5:1 F5:2 | A5:2 G5:1 E5:1 C5:2 | D5:2 F5:1 D5:1 Bb4:2 | C5:3 Bb4:1 A4:1 G4:1');
const MEL_B = line('A5:2 G5:1 F5:1 C5:2 | F5:3 D5:1 Bb4:2 | D5:3 Bb4:1 G4:2 | G4:1 C5:1 E5:2 G5:2 | A5:3 E5:1 C5:2 | F5:2 E5:1 D5:1 A4:2 | Bb4:2 D5:1 G5:1 F5:2 | E5:3 D5:1 C5:1 Bb4:1');
// Night: D minor (harmonic, for the C# pull back home), 4/4, eighth-note steps (8 a bar).
const N1 = prog('Dm Dm Bb A'); const N2 = prog('Dm C Bb A'); const N3 = prog('Gm Dm Eb A'); const N4 = prog('Dm F Gm A');
const M1 = line('A4:3 -:1 D5:2 E5:2 | F5:4 E5:2 D5:2 | D5:3 C5:1 Bb4:4 | C#5:4 E5:2 A4:2');
const M2 = line('F5:2 E5:2 D5:2 A4:2 | E5:2 G5:2 E5:2 C5:2 | D5:2 F5:2 D5:2 Bb4:2 | C#5:2 E5:2 A5:4');
const M3 = line('D5:6 A4:2 | C5:4 F5:4 | G5:2 F5:2 D5:4 | E5:2 C#5:2 A4:4');
const M4 = line('G4:2 Bb4:2 D5:4 | F5:3 E5:1 D5:4 | Eb5:2 G5:2 Bb4:4 | A4:2 C#5:2 E5:2 G5:2');
const NSEC = [[N1, null], [N1, null], [N2, M2], [N3, M4], [N4, M3], [N1, M1]];
// Boss: the night theme with a menacing flat second (Eb) and a faster pulse.
const B1 = prog('Dm Eb Dm A'); const B2 = prog('Dm Bb Gm A'); const B3 = prog('Gm Eb Dm A7');
const BM1 = line('D5:2 -:1 D5:1 Eb5:2 D5:2 | G5:2 -:1 G5:1 F5:2 Eb5:2 | D5:2 A4:2 F5:2 D5:2 | C#5:4 A4:4');
const BM2 = line('A5:3 G5:1 F5:2 E5:2 | F5:3 D5:1 Bb4:4 | G5:3 F5:1 D5:2 Bb4:2 | C#5:2 E5:2 A5:4');
const BSEC = [[B1, null], [B1, BM1], [B2, BM2], [B3, BM1], [B2, BM2]];

function playLine(E, dest, bar, t, unit, inst, vol, o = {}) {
  if (!bar) return;
  let pos = 0; const oct = o.oct || 0;
  for (const [m, len] of bar) {
    if (m != null) {
      const tt = t + pos * unit + rnd(0, 0.01);
      inst(E, dest, mtof(m + oct), tt, vol * rnd(0.85, 1));
      if (o.orn && len >= 2 && Math.random() < o.orn) inst(E, dest, mtof(upper(m, o.pcs || F_MAJ) + oct), tt + (len - 1) * unit, vol * 0.5);
    }
    pos += len;
  }
}

function twinkle(E, dest, t, step, vol = 0.045) {
  [84, 86, 89, 91, 93].forEach((m, i) => box(E, dest, mtof(m), t + i * step, vol * (1 - i * 0.1)));
}

const TITLE_SPB = 60 / 72;
function titleBar(E, d, bar, t) {
  const b = TITLE_SPB; const len = b * 3; const e8 = b / 2;
  const ph = Math.floor(bar / 8) % 3; const bi = bar % 8;
  const P = ph === 1 ? P2 : P1; const M = ph === 1 ? MEL_B : MEL_A; const ch = P[bi]; const r = ch[0];
  [r, r + 7, r + 12 + ch[1][1], r + 19].forEach((m, i) => harp(E, d.wet, mtof(m), t + i * 0.055, 0.085 - i * 0.008, 2.2));
  harp(E, d.wet, mtof(r + 12), t + b, 0.05, 1.4);
  harp(E, d.wet, mtof(r + 19), t + 2 * b, 0.045, 1.4);
  if (ph !== 0) pad(E, d.dry, padN(ch).map(mtof), t, len, 0.016, { att: 0.8, rel: 1, cut: 900 });
  if (ph !== 2) playLine(E, d.wet, M[bi], t, e8, box, 0.12, { orn: 0.1, pcs: F_MAJ });
  else if (Math.random() < 0.75) box(E, d.wet, mtof(pick(PENTA_HI)), t + b * pick([0, 1, 1.5, 2]), 0.06);
  if (bi === 7 && ph !== 2) twinkle(E, d.wet, t + b * 2, 0.07);
  return len;
}

const DUSK_SPB = 60 / 84;
function duskBar(E, d, bar, t) {
  const e8 = DUSK_SPB / 2; const len = DUSK_SPB * 3;
  const ph = Math.floor(bar / 8) % 4; const bi = bar % 8;
  const P = ph % 2 ? P2 : P1; const M = ph % 2 ? MEL_B : MEL_A; const ch = P[bi];
  for (let i = 0; i < 6; i++) harp(E, d.wet, mtof(arpN(ch, i)), t + i * e8 + rnd(0, 0.008), i === 0 ? 0.1 : 0.068, 1.6);
  if (ph > 0) pad(E, d.dry, padN(ch).map(mtof), t, len, 0.02, { att: 0.5, rel: 0.7, cut: 1100 });
  if (ph < 3) playLine(E, d.wet, M[bi], t, e8, ph === 2 ? celesta : box, 0.12, { orn: ph === 2 ? 0.3 : 0.12, pcs: F_MAJ });
  else playLine(E, d.wet, M[bi], t, e8, harpLine, 0.1, { oct: -12 }); // the tune moves down to the harp
  if (bi === 7 && ph !== 3) twinkle(E, d.wet, t + e8 * 3, e8 / 3);
  return len;
}

const NIGHT_SPB = 0.6; // 100 bpm
const PIZ_A = [0, 7, 12, 7, 'T', 7, 12, 7];
const PIZ_B = [0, 12, 7, 12, 'T', 12, 7, 12];
function nightBar(E, d, bar, t, local) {
  const s = NIGHT_SPB / 4; const len = NIGHT_SPB * 4;
  const ph = Math.floor(bar / 4); const bi = bar % 4;
  const span = clamp(1 + (E.nightNo | 0), 2, 5); // later nights reach the fuller sections
  const sec = local < 2 ? 0 : 1 + (ph % span);
  const [P, M] = NSEC[sec]; const ch = P[bi]; const r = ch[0];
  pad(E, d.dry, [mtof(r - 12), mtof(r - 5)], t, len, 0.032, { att: 0.35, rel: 0.5, cut: 520 }); // low string drone
  drum(E, d.dry, t, 0.36); drum(E, d.dry, t + 3 * s, 0.22); // heartbeat
  if (sec >= 1) { drum(E, d.dry, t + 8 * s, 0.3); drum(E, d.dry, t + 11 * s, 0.18); }
  if (sec === 5 && bi === 3) { drum(E, d.dry, t + 13 * s, 0.16, { f0: 170, f1: 90, dec: 0.2 }); drum(E, d.dry, t + 14 * s, 0.18, { f0: 170, f1: 90, dec: 0.2 }); drum(E, d.dry, t + 15 * s, 0.22, { f0: 150, f1: 70, dec: 0.25 }); }
  if (sec === 0) { pizz(E, d.dry, mtof(r), t, 0.15); pizz(E, d.dry, mtof(r + 7), t + 8 * s, 0.11); } else {
    const pat = bar % 8 < 4 ? PIZ_A : PIZ_B;
    for (let i = 0; i < 8; i++) { const st = pat[i] === 'T' ? 12 + ch[1][1] : pat[i]; pizz(E, d.dry, mtof(r + st), t + i * 2 * s + rnd(0, 0.006), i % 2 ? 0.075 : 0.105); }
    if (sec >= 4) for (let i = 1; i < 8; i += 2) pizz(E, d.wet, mtof(r + 24 + (i === 5 ? ch[1][1] : 7)), t + i * 2 * s, 0.045);
  }
  if (sec >= 3) for (let i = 0; i < 16; i++) tick(E, d.dry, t + i * s, i % 4 === 0 ? 0.03 : 0.014, i % 4 === 0 ? 1500 : 1900);
  if (sec >= 4) pad(E, d.wet, padN(ch).map((m) => mtof(m + 12)), t, len, 0.009, { att: 0.8, rel: 0.6, cut: 1800 });
  if (M) playLine(E, d.wet, M[bi], t, 2 * s, sec === 3 ? glass : celesta, 0.11, { orn: 0.15, pcs: D_HMIN });
  return len;
}

const BOSS_SPB = 60 / 112;
const TAIKO = [[0, 0.46, 1], [3, 0.2, 0], [6, 0.28, 0], [8, 0.4, 1], [10, 0.2, 0], [11, 0.18, 0], [14, 0.26, 0]];
function bossBar(E, d, bar, t, local) {
  const s = BOSS_SPB / 4; const len = BOSS_SPB * 4;
  const ph = Math.floor(bar / 4); const bi = bar % 4;
  const sec = local < 2 ? 0 : 1 + (ph % 4);
  const [P, M] = BSEC[sec]; const ch = P[bi]; const r = ch[0];
  for (const [st, v, big] of TAIKO) {
    if (sec === 0 && !big) continue;
    if (big) drum(E, d.dry, t + st * s, v, { f0: 125, f1: 40, dec: 0.75, click: 0.6 });
    else drum(E, d.dry, t + st * s, v, { f0: 190, f1: 95, dec: 0.22, click: 0.5, cf: 1200 });
  }
  const bass = [0, 0, 12, 0, 7, 0, 12, bi === 3 ? 1 : 7];
  for (let i = 0; i < 8; i++) pluck(E, d.dry, mtof(r - 12 + bass[i]), t + i * 2 * s, i % 2 ? 0.1 : 0.14, 0.24, 4, 2);
  pad(E, d.dry, padN(ch).map((m) => mtof(m - 12)), t, len, 0.022, { att: 0.15, rel: 0.4, cut: 500, sweep: 1300 }); // low brass
  if (sec >= 2) choir(E, d.wet, padN(ch).map(mtof), t, len, 0.07, { att: 0.5, rel: 0.6 });
  if (sec >= 1) for (let i = 0; i < 8; i++) tick(E, d.dry, t + i * 2 * s + s, 0.02, 2100);
  if (sec >= 1 && bi === 3) whoosh(E, d.wet, t + len * 0.5, len * 0.5, 0.05, 5000, 9000, 0.6, 'highpass', len * 0.45); // cymbal swell into the next phrase
  if (M) playLine(E, d.wet, M[bi], t, 2 * s, sec === 3 ? box : celesta, 0.1, { orn: 0.1, pcs: D_HMIN });
  return len;
}

function jingleWin(E, d, t) {
  [53, 55, 57, 60, 62, 65, 67, 69, 72, 74, 77, 81].forEach((m, i) => harp(E, d.wet, mtof(m), t + i * 0.05, 0.07, 1.4));
  const c = t + 0.75; const q = 0.26;
  box(E, d.wet, mtof(72), c, 0.15); box(E, d.wet, mtof(77), c + q, 0.15); box(E, d.wet, mtof(81), c + 2 * q, 0.15);
  const h = c + 3 * q;
  box(E, d.wet, mtof(84), h, 0.17); celesta(E, d.wet, mtof(77), h, 0.08); celesta(E, d.wet, mtof(81), h + 0.02, 0.07);
  harp(E, d.wet, mtof(41), h, 0.12, 2.5); harp(E, d.wet, mtof(53), h + 0.03, 0.08, 2.5);
  pad(E, d.dry, [53, 60, 65, 69].map(mtof), h, 2.4, 0.03, { att: 0.25, rel: 1.6, cut: 1500 });
  partials(E, d.wet, mtof(77), h, 0.04, BELL_P, 2.5);
  [96, 93, 91, 89, 86, 84].forEach((m, i) => box(E, d.wet, mtof(m), h + 0.6 + i * 0.11, 0.05));
}

function jingleLose(E, d, t) {
  partials(E, d.dry, mtof(38), t, 0.16, GONG_P, 4);
  pad(E, d.dry, [50, 53, 57].map(mtof), t, 3, 0.03, { att: 1, rel: 1.6, cut: 700 });
  [[69, 0.2], [65, 0.75], [62, 1.3], [61, 1.95], [62, 2.8]].forEach(([m, dt], i) => celesta(E, d.wet, mtof(m), t + dt, i === 4 ? 0.13 : 0.11));
  pizz(E, d.dry, mtof(38), t + 2.8, 0.16);
}

function wonBar(E, d, bar, t) { if (bar === 0) { jingleWin(E, d, t); return 5.2; } return titleBar(E, d, bar - 1, t); }
function lostBar(E, d, bar, t) {
  if (bar === 0) { jingleLose(E, d, t); return 5; }
  const ch = bar % 2 ? CH.Bb : CH.Dm;
  pad(E, d.dry, padN(ch).map((m) => mtof(m - 12)), t, 4, 0.02, { att: 1.5, rel: 1.5, cut: 600 });
  if (bar % 2 === 0) box(E, d.wet, mtof(pick([69, 65, 74, 64])), t + rnd(0.5, 2.5), 0.06);
  return 4;
}

// level: deck gain; wet: extra reverb for the "wet" instruments; phrase: bars a phrase restarts on.
const SONGS = {
  title: { play: titleBar, level: 0.9, wet: 0.55, phrase: 8 },
  dusk: { play: duskBar, level: 0.95, wet: 0.5, phrase: 8 },
  night: { play: nightBar, level: 1, wet: 0.4, phrase: 4 },
  boss: { play: bossBar, level: 1, wet: 0.4, phrase: 4 },
  won: { play: wonBar, level: 1, wet: 0.55, phrase: 0 },
  lost: { play: lostBar, level: 1, wet: 0.55, phrase: 0 },
};

function setPhase(E, name, t) {
  const song = SONGS[name]; if (!song || E.phase === name) return;
  E.phase = name;
  const fast = name === 'won' || name === 'lost';
  const old = E.deck;
  if (old) {
    const tc = fast ? 0.12 : 0.55;
    for (const g of [old.dry, old.send]) { g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(g.gain.value, t); g.gain.setTargetAtTime(0, t, tc); }
    E.gc(old.dry, t + tc * 8); E.gc(old.send, t + tc * 8);
  }
  const dry = gain(E, 0, E.music); const send = gain(E, 0, E.verbIn); const wet = gain(E, 1);
  wet.connect(dry); wet.connect(send);
  const tc = fast ? 0.02 : 0.45;
  dry.gain.setValueAtTime(0, t); dry.gain.setTargetAtTime(song.level, t, tc);
  send.gain.setValueAtTime(0, t); send.gain.setTargetAtTime(song.wet, t, tc);
  // Each return picks up at the phrase it left off (a skipped dusk replays its phrase), so a
  // 6 minute run walks through all the material instead of hearing the same opening every time.
  let bar = 0;
  const last = E.bars[name];
  if (song.phrase && last != null) bar = (last + 1) % song.phrase === 0 ? last + 1 : Math.floor(last / song.phrase) * song.phrase;
  E.deck = { name, song, dry, wet, send, next: t + (fast ? 0.05 : 0.2), bar, local: 0 };
  setAmb(E, name, t);
}

function musicTick(E, until) {
  const d = E.deck; if (!d) return;
  const now = E.ctx.currentTime;
  if (!E.offline && d.next < now - 0.15) d.next = now + 0.05; // the timer fell behind: skip, never burst
  let guard = 0;
  while (d.next < until && guard++ < (E.offline ? 1e4 : 4)) {
    const len = d.song.play(E, d, d.bar, d.next, d.local) || 2;
    E.bars[d.name] = d.bar;
    d.next += len; d.bar++; d.local++;
  }
}

function gcTick(E) {
  if (!E.trash.length) return;
  const now = E.ctx.currentTime; const keep = [];
  for (const it of E.trash) { if (it[0] < now - 0.1) { try { it[1].disconnect(); } catch { /* already gone */ } } else keep.push(it); }
  E.trash = keep;
}

// ---------------------------------------------------------------- sound effects
// [min gap between starts (s), max alive at once, how late a crowded start may slip (s), vip: ignores the global cap]
const LIMITS = {
  build: [0.05, 3], upgrade: [0.08, 2], sell: [0.08, 2],
  arrow: [0.045, 4], orb: [0.09, 3], shot: [0.08, 3], hit: [0.06, 3], burst: [0.09, 3, 0.08],
  kill: [0.07, 4, 0.15], bossKill: [1, 1, 0, 1], leak: [0.25, 2, 0.3, 1], night: [1, 1, 0, 1], dawn: [1, 1, 0, 1],
  ring: [0.14, 3], burn: [0.16, 2], snuff: [0.3, 2], summon: [1.2, 1, 0, 1], armor: [0.08, 2],
  offer: [0.5, 1, 0, 1], bless: [0.5, 1, 0, 1],
  click: [0.03, 2, 0, 1], pick: [0.04, 2, 0, 1], deny: [0.12, 1, 0, 1], hover: [0.06, 1, 0, 1], open: [0.1, 1, 0, 1], close: [0.1, 1, 0, 1],
};

// Claim a voice: returns { t, o } (start time and output node) or null when this sound is too crowded.
function voice(E, key, t, vol, pan, wet, dur) {
  const [gap, max, spread = 0, vip = 0] = LIMITS[key] || [0.05, 2];
  const st = E.lim[key] || (E.lim[key] = { last: -1e9, ends: [] });
  let when = t;
  if (when - st.last < gap) { when = st.last + gap; if (when - t > spread) return null; }
  st.ends = st.ends.filter((e) => e > when);
  if (st.ends.length >= max) return null;
  if (!vip) { E.ends = E.ends.filter((e) => e > when); if (E.ends.length >= MAX_SFX) return null; E.ends.push(when + dur); }
  st.last = when; st.ends.push(when + dur);
  const g = gain(E, vol * (1 - 0.14 * (st.ends.length - 1)));
  let out = g;
  if (pan && E.ctx.createStereoPanner) { const p = E.ctx.createStereoPanner(); p.pan.value = clamp(pan, -1, 1); g.connect(p); out = p; }
  out.connect(E.sfx);
  if (wet > 0) out.connect(gain(E, wet, E.verbIn));
  E.gc(out, when + dur + 0.3);
  return { t: when, o: g };
}

function thunk(E, o, t, vol) {
  glide(E, o, 'sine', 210, 68, t, 0.17, vol);
  whoosh(E, o, t, 0.05, vol * 0.45, 1300, 500, 0.8, 'lowpass', 0.002);
}

const SFX = {
  build(E, ev, t) {
    const v = voice(E, 'build', t, 0.75, panX(ev.x), 0.25, 1.4); if (!v) return; const o = v.o; t = v.t;
    thunk(E, o, t, 0.4);
    switch (ev.kind) {
      case 'lantern': // a match catches, the glass chimes
        whoosh(E, o, t + 0.02, 0.4, 0.2, 350, 1700, 1.1, 'bandpass', 0.08);
        bell(E, o, mtof(84), t + 0.12, 0.13, { ratio: 3, dec: 1.1 }); bell(E, o, mtof(91), t + 0.2, 0.1, { ratio: 3, dec: 1.2 });
        break;
      case 'archer': harp(E, o, mtof(55), t + 0.04, 0.16, 0.6); tick(E, o, t + 0.1, 0.12, 1300); break;
      case 'mage': [77, 81, 84, 89].forEach((m, i) => bell(E, o, mtof(m), t + 0.05 + i * 0.05, 0.09, { ratio: 4, dec: 0.8 })); break;
      case 'bell': partials(E, o, mtof(81), t + 0.04, 0.09, BELL_P, 1.3); break;
      case 'brazier': whoosh(E, o, t + 0.02, 0.55, 0.26, 220, 950, 0.8, 'bandpass', 0.1); crackle(E, o, t + 0.12, 0.3, 7, 0.45); break;
      default: bell(E, o, mtof(84), t + 0.08, 0.12);
    }
  },
  upgrade(E, ev, t) {
    const v = voice(E, 'upgrade', t, 0.75, panX(ev.x), 0.4, 1.3); if (!v) return; const o = v.o; t = v.t;
    const notes = (ev.lvl | 0) >= 3 ? [77, 81, 84, 89] : [72, 77, 81];
    notes.forEach((m, i) => bell(E, o, mtof(m), t + i * 0.07, 0.11, { ratio: 4, dec: 1.0 }));
    whoosh(E, o, t, 0.6, 0.05, 5000, 9000, 0.7, 'highpass', 0.25);
    thunk(E, o, t, 0.22);
  },
  sell(E, ev, t) {
    const v = voice(E, 'sell', t, 0.75, panX(ev.x), 0.25, 0.7); if (!v) return; const o = v.o; t = v.t;
    whoosh(E, o, t, 0.22, 0.12, 1500, 350, 0.8, 'bandpass', 0.01);
    bell(E, o, 2093 * vary(20), t + 0.03, 0.09, { ratio: 2.76, index: 1, dec: 0.35, idec: 0.05 });
    bell(E, o, 2637 * vary(20), t + 0.11, 0.08, { ratio: 2.76, index: 1, dec: 0.4, idec: 0.05 });
    harp(E, o, mtof(69), t + 0.02, 0.07, 0.5); harp(E, o, mtof(65), t + 0.1, 0.07, 0.6);
  },
  shoot(E, ev, t) {
    const k = vary(80); const pan = panX(ev.x);
    if (ev.kind === 'archer') { // "thwip" + bowstring
      const v = voice(E, 'arrow', t, 0.8, pan, 0.06, 0.2); if (!v) return; const o = v.o; t = v.t;
      whoosh(E, o, t, 0.13, 0.2, 3400 * k, 1100 * k, 1.6, 'bandpass', 0.006);
      glide(E, o, 'triangle', 190 * k, 150 * k, t, 0.09, 0.09, 0.002);
    } else if (ev.kind === 'mage') { // a rising orb
      const v = voice(E, 'orb', t, 0.85, pan, 0.35, 0.45); if (!v) return; const o = v.o; t = v.t;
      glide(E, o, 'sine', 480 * k, 1150 * k, t, 0.22, 0.13, 0.012);
      bell(E, o, 1568 * k, t + 0.03, 0.05, { ratio: 2, index: 0.8, dec: 0.4 });
      whoosh(E, o, t, 0.24, 0.05, 2600, 6000, 1, 'bandpass', 0.06);
    } else if (ev.kind === 'bell' || ev.kind === 'brazier' || ev.kind === 'lantern') {
      // these speak through ring / burn
    } else {
      const v = voice(E, 'shot', t, 0.5, pan, 0.15, 0.3); if (!v) return;
      pluck(E, v.o, mtof(pick([67, 69, 72])) * k, v.t, 0.12, 0.25, 5, 1);
    }
  },
  hit(E, ev, t) {
    const v = voice(E, 'hit', t, 0.65, panX(ev.x), 0.04, 0.12); if (!v) return; const o = v.o; t = v.t; const k = vary(150);
    whoosh(E, o, t, 0.05, 0.2, 1700 * k, 700, 1.2, 'bandpass', 0.002);
    glide(E, o, 'sine', 175 * k, 80, t, 0.08, 0.2, 0.002);
  },
  burst(E, ev, t) {
    const v = voice(E, 'burst', t, 0.6, panX(ev.x), 0.45, 0.8); if (!v) return; const o = v.o; t = v.t; const k = vary(100);
    glide(E, o, 'sine', 330 * k, 85, t, 0.32, 0.3, 0.004);
    whoosh(E, o, t, 0.4, 0.2, 3200 * k, 380, 0.9, 'bandpass', 0.006);
    for (let i = 0; i < 3; i++) bell(E, o, mtof(pick(PENTA_HI)), t + 0.02 + i * 0.045, 0.055, { ratio: 4, dec: 0.5 });
  },
  kill(E, ev, t) {
    if (ev.boss || ev.kind === 'king' || ev.kind === 'queen') return SFX.bossKill(E, ev, t);
    const v = voice(E, 'kill', t, 1, panX(ev.x), 0.2, 0.6); if (!v) return; const o = v.o; t = v.t; const k = vary(120);
    whoosh(E, o, t, 0.24, 0.22, 1900 * k, 330, 0.8, 'lowpass', 0.01); // poof
    bell(E, o, mtof(pick([93, 96])) * vary(10), t + 0.06, 0.06, { ratio: 4, index: 0.8, dec: 0.35 }); // a coin
    switch (ev.kind) {
      case 'skeleton': crackle(E, o, t, 0.35, 6, 0.22, 1800, 3); break; // bones rattle
      case 'wolf': glide(E, o, 'triangle', 900 * k, 520 * k, t, 0.14, 0.05); break; // yelp
      case 'goblin': glide(E, o, 'triangle', 1050 * k, 640 * k, t, 0.09, 0.045); break; // squeak
      case 'shade': glide(E, o, 'sine', 620 * k, 170, t, 0.45, 0.07, 0.02); break; // a ghostly sigh
      case 'moth': whoosh(E, o, t, 0.25, 0.07, 4500, 8000, 0.8, 'highpass', 0.02); break; // wing dust
      case 'brute': glide(E, o, 'sine', 115, 40, t, 0.35, 0.28); bell(E, o, 880 * k, t + 0.01, 0.05, { ratio: 1.41, index: 2, dec: 0.4, idec: 0.05 }); break;
      default: break;
    }
  },
  bossKill(E, ev, t) {
    const v = voice(E, 'bossKill', t, 0.8, panX(ev.x) * 0.5, 0.5, 4.5); if (!v) return; const o = v.o; t = v.t;
    duck(E, 0.4, t, 3);
    glide(E, o, 'sine', 90, 30, t, 1.4, 0.45, 0.005);
    whoosh(E, o, t, 1.2, 0.26, 1300, 140, 0.7, 'lowpass', 0.01);
    partials(E, o, mtof(41), t + 0.05, 0.14, GONG_P, 3.6);
    choir(E, o, [53, 60, 65, 69].map(mtof), t + 0.3, 1.7, 0.09, { att: 0.4, rel: 1.4 });
    [96, 93, 91, 89, 86, 84, 81, 79, 77, 74, 72].forEach((m, i) => box(E, o, mtof(m), t + 0.35 + i * 0.065, 0.06));
  },
  leak(E, ev, t) {
    const v = voice(E, 'leak', t, 0.7, panX(ev.x), 0.35, 1.5); if (!v) return; const o = v.o; t = v.t;
    const heavy = (Number(ev.hearts) || 1) > 1;
    duck(E, 0.65, t, 0.7);
    drum(E, o, t, 0.5, { f0: 95, f1: 38, dec: 0.6, click: 0.5 });
    whoosh(E, o, t, 0.08, 0.2, 2600, 1200, 0.8, 'highpass', 0.002); // wood cracks
    bell(E, o, mtof(62), t + 0.02, 0.09, { ratio: 1.41, index: 1.5, dec: 1.1 }); // two bells a semitone apart
    bell(E, o, mtof(63), t + 0.03, 0.07, { ratio: 1.41, index: 1.5, dec: 1.1 });
    if (heavy) { drum(E, o, t + 0.18, 0.45, { f0: 80, f1: 32, dec: 0.8 }); partials(E, o, mtof(38), t, 0.1, GONG_P, 2); }
  },
  nightStart(E, ev, t) {
    const v = voice(E, 'night', t, 0.8, 0, 0.5, 4.5); if (!v) return; const o = v.o; t = v.t;
    partials(E, o, mtof(38), t, 0.13, GONG_P, 3.6); // the keep's bell tolls
    whoosh(E, o, t, 2.2, 0.08, 160, 650, 0.6, 'lowpass', 0.9); // dark falls
    if ((Number(ev.night) || 1) % 2 === 0 || Math.random() < 0.35) howl(E, o, t + 0.9, 0.05, rnd(300, 350));
  },
  dawn(E, ev, t) {
    const v = voice(E, 'dawn', t, 0.75, 0, 0.45, 2.6); if (!v) return; const o = v.o; t = v.t;
    [65, 67, 69, 72, 74, 77, 79, 81, 84].forEach((m, i) => harp(E, o, mtof(m), t + i * 0.055, 0.075, 1.2));
    [77, 81, 84].forEach((m, i) => bell(E, o, mtof(m), t + 0.55 + i * 0.02, 0.06, { ratio: 4, dec: 1.4 }));
    for (const [dt, a, b] of [[0.8, 2600, 4200], [0.95, 2700, 4300], [1.3, 4000, 2800]]) glide(E, o, 'sine', a, b, t + dt, 0.07, 0.035, 0.005); // birds
  },
  ring(E, ev, t) {
    const v = voice(E, 'ring', t, 0.75, panX(ev.x), 0.55, 2); if (!v) return; const o = v.o; t = v.t;
    const notes = [69, 72, 74, 77, 79]; // fits both F major and D minor
    partials(E, o, mtof(notes[Math.abs(ev.id | 0) % notes.length]), t, 0.1, BELL_P, 2);
    tick(E, o, t, 0.05, 3000);
  },
  burn(E, ev, t) {
    const v = voice(E, 'burn', t, 0.5, panX(ev.x), 0.1, 0.35); if (!v) return; const o = v.o; t = v.t;
    crackle(E, o, t, 0.25, 4, 0.18);
    whoosh(E, o, t, 0.25, 0.07, 500, 900, 0.7, 'bandpass', 0.05);
  },
  snuff(E, ev, t) {
    const v = voice(E, 'snuff', t, 1, panX(ev.x), 0.4, 0.8); if (!v) return; const o = v.o; t = v.t;
    whoosh(E, o, t, 0.22, 0.15, 1800, 300, 0.8, 'bandpass', 0.01); // fffp
    glide(E, o, 'sine', mtof(79), mtof(74), t + 0.03, 0.5, 0.06, 0.01); // the light sinks
  },
  summon(E, ev, t) {
    const v = voice(E, 'summon', t, 0.6, panX(ev.x), 0.6, 1.7); if (!v) return; const o = v.o; t = v.t;
    const end = t + 1.6;
    const trem = gain(E, 0.6, o); const lfo = osc(E, 'sine', 18, t, end); lfo.connect(gain(E, 0.4, trem.gain)); // wing flutter
    const g = gain(E, 0, trem); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.06, t + 0.25); g.gain.linearRampToValueAtTime(0, end);
    for (const m of [74, 80, 86]) { const s = osc(E, 'sine', mtof(m), t, end); s.frequency.exponentialRampToValueAtTime(mtof(m + 5), t + 0.9); s.connect(g); }
    whoosh(E, trem, t, 1.3, 0.1, 700, 1300, 2, 'bandpass', 0.3);
    E.gc(trem, end + 0.05);
  },
  armor(E, ev, t) {
    const v = voice(E, 'armor', t, 0.8, panX(ev.x), 0.12, 0.2); if (!v) return; const o = v.o; t = v.t;
    bell(E, o, rnd(1700, 2100), t, 0.08, { ratio: 2.76, index: 2, dec: 0.16, idec: 0.03 });
    whoosh(E, o, t, 0.03, 0.08, 4000, 3000, 1, 'highpass', 0.001);
  },
  offer(E, ev, t) {
    const v = voice(E, 'offer', t, 0.7, 0, 0.6, 2.3); if (!v) return; const o = v.o; t = v.t;
    [77, 81, 84, 88, 89, 93].forEach((m, i) => bell(E, o, mtof(m), t + i * 0.06, 0.07, { ratio: 4, dec: 1.2 }));
    pad(E, o, [65, 69, 72, 79].map(mtof), t, 0.6, 0.025, { att: 0.3, rel: 1, cut: 1800 });
    whoosh(E, o, t, 0.9, 0.04, 6000, 9000, 0.7, 'highpass', 0.4);
  },
  bless(E, ev, t) {
    const v = voice(E, 'bless', t, 0.7, 0, 0.55, 2.5); if (!v) return; const o = v.o; t = v.t;
    pad(E, o, [53, 60, 69, 77].map(mtof), t, 0.8, 0.035, { att: 0.12, rel: 1.3, cut: 2000 });
    [81, 84, 89].forEach((m, i) => bell(E, o, mtof(m), t + 0.02 + i * 0.04, 0.08, { ratio: 4, dec: 1.5 }));
    thunk(E, o, t, 0.2);
  },
};

const UI = {
  click(E, t) { const v = voice(E, 'click', t, 0.7, 0, 0.02, 0.08); if (!v) return; tick(E, v.o, v.t, 0.2, 1500); whoosh(E, v.o, v.t, 0.02, 0.05, 4000, 3000, 1, 'highpass', 0.001); },
  pick(E, t) { const v = voice(E, 'pick', t, 0.8, 0, 0.2, 0.6); if (!v) return; harp(E, v.o, mtof(81), v.t, 0.16, 0.6); bell(E, v.o, mtof(93), v.t + 0.01, 0.035, { ratio: 4, dec: 0.4 }); },
  deny(E, t) {
    const v = voice(E, 'deny', t, 0.5, 0, 0.05, 0.35); if (!v) return;
    pluck(E, v.o, mtof(52), v.t, 0.2, 0.12, 3, 1, 'triangle'); pluck(E, v.o, mtof(48), v.t + 0.11, 0.2, 0.16, 3, 1, 'triangle');
  },
  hover(E, t) { const v = voice(E, 'hover', t, 0.5, 0, 0, 0.05); if (!v) return; tick(E, v.o, v.t, 0.09, 2600); },
  open(E, t) {
    const v = voice(E, 'open', t, 0.75, 0, 0.2, 0.6); if (!v) return;
    whoosh(E, v.o, v.t, 0.22, 0.07, 1800, 3500, 1.2, 'bandpass', 0.06); // parchment
    bell(E, v.o, mtof(72), v.t + 0.02, 0.06, { ratio: 4, dec: 0.5 }); bell(E, v.o, mtof(77), v.t + 0.09, 0.06, { ratio: 4, dec: 0.6 });
  },
  close(E, t) {
    const v = voice(E, 'close', t, 0.75, 0, 0.2, 0.6); if (!v) return;
    whoosh(E, v.o, v.t, 0.2, 0.06, 3200, 1500, 1.2, 'bandpass', 0.05);
    bell(E, v.o, mtof(77), v.t + 0.02, 0.055, { ratio: 4, dec: 0.5 }); bell(E, v.o, mtof(72), v.t + 0.09, 0.055, { ratio: 4, dec: 0.6 });
  },
};

// Events that also move the music.
const EVENT_PHASE = { dawn: 'dusk', win: 'won', lose: 'lost' };

function dispatch(E, ev, t, sounds) {
  if (ev.type === 'nightStart') { nightNo = Number(ev.night) || nightNo; E.nightNo = nightNo; if (want !== 'night' && want !== 'boss') goPhase('night'); }
  else if (EVENT_PHASE[ev.type]) goPhase(EVENT_PHASE[ev.type]);
  if (!sounds) return;
  const f = SFX[ev.type];
  if (f && ev.type !== 'bossKill') f(E, ev, t);
}

// ---------------------------------------------------------------- the live engine and the public API
let E = null; // the live engine, made by init()
let timer = 0;
let want = null; // the phase the page asked for (kept from before init)
let nightNo = 1;
const prefs = { volume: 0.8, muted: false };
try {
  const raw = globalThis.localStorage && globalThis.localStorage.getItem(STORE);
  const p = raw ? JSON.parse(raw) : null;
  if (p && Number.isFinite(p.volume)) prefs.volume = clamp(p.volume, 0, 1);
  if (p && typeof p.muted === 'boolean') prefs.muted = p.muted;
} catch { /* no storage */ }

function save() { try { if (globalThis.localStorage) globalThis.localStorage.setItem(STORE, JSON.stringify(prefs)); } catch { /* no storage */ } }
function volGain() { return prefs.muted ? 0 : prefs.volume * prefs.volume; }
function hidden() { return typeof document !== 'undefined' && document.hidden; }
function running() { return !!E && E.ctx.state === 'running' && !prefs.muted; }

function goPhase(name) {
  want = name;
  if (E) setPhase(E, name, E.ctx.currentTime);
}

function pump() {
  try {
    if (!E || E.ctx.state !== 'running') return;
    const until = E.ctx.currentTime + LOOKAHEAD;
    musicTick(E, until); ambTick(E, until); gcTick(E);
  } catch { /* never let the timer die loudly */ }
}

function applyVolume() {
  if (!E || !E.vol) return;
  const t = E.ctx.currentTime;
  E.vol.gain.cancelScheduledValues(t); E.vol.gain.setValueAtTime(E.vol.gain.value, t); E.vol.gain.setTargetAtTime(volGain(), t, 0.04);
}

function wake() { try { if (E && E.ctx.state === 'suspended' && !prefs.muted && !hidden()) E.ctx.resume().catch(() => {}); } catch { /* ignore */ } }
function sleep() { try { if (E && E.ctx.state === 'running') E.ctx.suspend().catch(() => {}); } catch { /* ignore */ } }

export const audio = {
  init() {
    try {
      if (E) { wake(); return; }
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext; if (!AC) return;
      let ctx = null;
      try { ctx = new AC({ latencyHint: 'interactive' }); } catch { ctx = new AC(); }
      try { E = makeEngine(ctx); } catch (e) { try { ctx.close(); } catch { /* ignore */ } E = null; return; }
      E.nightNo = nightNo;
      if (prefs.muted) sleep(); else wake();
      timer = setInterval(pump, TICK_MS);
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (hidden()) sleep(); else wake(); });
      if (want) setPhase(E, want, ctx.currentTime);
    } catch { /* no sound is better than a broken page */ }
  },

  handle(events) {
    try {
      const list = Array.isArray(events) ? events : events && typeof events === 'object' ? [events] : null;
      if (!list) return;
      const sounds = running();
      const t = E ? E.ctx.currentTime + 0.01 : 0;
      const n = Math.min(list.length, 500);
      for (let i = 0; i < n; i++) {
        const ev = list[i];
        if (!ev || typeof ev.type !== 'string') continue;
        try { if (E) dispatch(E, ev, t, sounds); else if (EVENT_PHASE[ev.type]) want = EVENT_PHASE[ev.type]; else if (ev.type === 'nightStart') { want = 'night'; nightNo = Number(ev.night) || nightNo; } } catch { /* skip a bad event */ }
      }
    } catch { /* ignore */ }
  },

  phase(name) { try { if (PHASES.includes(name)) goPhase(name); } catch { /* ignore */ } },

  ui(name) {
    try { if (running() && typeof name === 'string' && Object.prototype.hasOwnProperty.call(UI, name)) UI[name](E, E.ctx.currentTime + 0.005); } catch { /* ignore */ }
  },

  setVolume(v) {
    try { const n = Number(v); if (!Number.isFinite(n)) return; prefs.volume = clamp(n, 0, 1); save(); applyVolume(); } catch { /* ignore */ }
  },
  get volume() { return prefs.volume; },
  get muted() { return prefs.muted; },
  toggleMute() {
    try {
      prefs.muted = !prefs.muted; save(); applyVolume();
      if (prefs.muted) setTimeout(() => { if (prefs.muted) sleep(); }, 150); else wake();
    } catch { /* ignore */ }
    return prefs.muted;
  },

  // Test hook (see the top of the file). Renders offline; never touches the live context.
  async _renderTest(name, seconds = 2) {
    const OAC = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext; if (!OAC) return null;
    const sec = clamp(Number(seconds) || 2, 0.1, 120); const sr = 44100;
    const run = async (raw) => {
      const oc = new OAC(2, Math.ceil(sr * sec), sr);
      const X = makeEngine(oc, { offline: true, raw });
      scenario(X, String(name), sec);
      const buf = await oc.startRendering();
      let peak = 0; let sum = 0; let bad = 0;
      for (let ch = 0; ch < buf.numberOfChannels; ch++) {
        const d = buf.getChannelData(ch);
        for (let i = 0; i < d.length; i++) { const x = d[i]; if (!Number.isFinite(x)) { bad++; continue; } const a = Math.abs(x); if (a > peak) peak = a; sum += x * x; }
      }
      return { peak, rms: Math.sqrt(sum / (buf.length * buf.numberOfChannels)), bad };
    };
    const a = await run(false); const b = await run(true);
    const r4 = (x) => Math.round(x * 1e4) / 1e4;
    return { name: String(name), seconds: sec, peak: r4(a.peak), rms: r4(a.rms), rawPeak: r4(b.peak), rawRms: r4(b.rms), nonFinite: a.bad + b.bad };
  },
  _state() { return E ? { state: E.ctx.state, phase: E.phase, trash: E.trash.length, sfxAlive: E.ends.length } : null; },
};

function scenario(X, name, sec) {
  const [kind, arg] = name.split(':');
  if (kind === 'music') { X.nightNo = 4; setPhase(X, arg, 0); musicTick(X, sec); ambTick(X, sec); return; }
  if (kind === 'amb') { setAmb(X, arg, 0); X.nightNo = 4; ambTick(X, sec); return; }
  if (kind === 'ui') { if (UI[arg]) UI[arg](X, 0.02); return; }
  if (kind === 'stress') { // an 8x battle: every frame brings a handful of shots, hits and kills
    X.nightNo = 6; setPhase(X, 'night', 0); musicTick(X, sec); ambTick(X, sec);
    let f = 0;
    for (let t = 0.02; t < sec - 0.5; t += 1 / 60, f++) {
      const evs = [];
      for (let i = 0; i < 4; i++) evs.push({ type: 'shoot', kind: 'archer', x: rnd(0, 960) });
      if (f % 2 === 0) evs.push({ type: 'shoot', kind: 'mage', x: rnd(0, 960) });
      for (let i = 0; i < 4; i++) evs.push({ type: 'hit', x: rnd(0, 960) });
      for (let i = 0; i < 2; i++) evs.push({ type: 'kill', kind: pick(['goblin', 'wolf', 'skeleton', 'shade', 'moth', 'brute']), x: rnd(0, 960) });
      if (f % 3 === 0) evs.push({ type: 'burst', x: rnd(0, 960) });
      if (f % 4 === 0) evs.push({ type: 'ring', id: f, x: rnd(0, 960) }, { type: 'burn', x: rnd(0, 960) }, { type: 'armor', x: rnd(0, 960) });
      if (f % 20 === 0) evs.push({ type: 'leak', hearts: 1, x: 860 }, { type: 'snuff', x: 300 });
      for (const ev of evs) SFX[ev.type](X, ev, t);
    }
    return;
  }
  const ev = { type: kind, kind: arg, x: 480, y: 270, id: 3, lvl: 3, night: 4, hearts: Number(arg) || 1, boss: arg === 'king' || arg === 'queen' };
  if (SFX[kind]) SFX[kind](X, ev, 0.02);
}

// Start the context on the first gesture by ourselves too, so sound works even if the page forgets.
try {
  if (typeof window !== 'undefined' && window.addEventListener) {
    const kick = () => {
      audio.init();
      if (E && (E.ctx.state === 'running' || prefs.muted)) for (const n of ['pointerdown', 'keydown', 'touchend']) window.removeEventListener(n, kick, true);
    };
    for (const n of ['pointerdown', 'keydown', 'touchend']) window.addEventListener(n, kick, true);
  }
} catch { /* ignore */ }
