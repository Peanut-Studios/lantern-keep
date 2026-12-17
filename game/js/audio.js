// Stack Up: sound and music, all synthesized with the Web Audio API (no audio files).
//
// Public API (the page calls these; none of them ever throws, and all of them are silent
// no-ops until init() has run from a user gesture):
//   audio.init()           create or resume the AudioContext. Call from any click or key; safe to
//                          repeat. (This module also calls it by itself on the first pointerdown/keydown.)
//   audio.handle(events)   play one frame's rules events (GAME.md "Code contract"). The events also
//                          move the music: waveStart -> 'wave' (or 'boss' when ev.boss), waveEnd -> 'break',
//                          win -> 'won', lose -> 'lost'.
//   audio.phase(name)      'title' | 'break' | 'wave' | 'boss' | 'won' | 'lost': crossfade music and ambience.
//   audio.ui(name)         'click' | 'pick' (lifting a belt card) | 'deny' | 'hover' | 'open' | 'close' | 'tick' (countdown).
//   audio.setVolume(v)     master volume 0..1. audio.volume reads it back.
//   audio.muted, audio.toggleMute()   (toggleMute returns the new state). Volume and mute are saved
//                          in localStorage 'stack-up.audio'.
// Test hook: audio._renderTest(name, seconds) renders one sound, or a few seconds of a music phase, in an
// OfflineAudioContext and resolves { name, seconds, peak, rms, rawPeak, rawRms, nonFinite } (raw = before
// the limiter). Names: 'music:<phase>', 'amb:<phase>', 'ui:<name>', '<event>[:<arg>[:<lvl>]]' where arg is
// the kind, the hearts (leak), the height (place), the level (fuse) or 'boss' (e.g. 'shoot:cannon:2',
// 'place:7', 'fuse:3', 'kill:mothership', 'waveStart:boss', 'leak:10'), and 'stress' (a busy late wave:
// dozens of shots a second over the wave music).
//
// Signal flow: voices -> sfx bus / music decks / ambience bus -> mix -> compressor -> soft clipper
// -> volume -> speakers, plus a send into a convolver whose impulse response is generated here
// (a small, bright toy room). Music is scheduled one bar ahead on the AudioContext clock by a
// lookahead timer. Keys: C major for title, break and wave (a bouncy toy-box groove: marimba, glockenspiel,
// plucks, soft synth bass, shakers and woodblocks; the wave adds snappy drums, a driving bass and a square
// lead), C minor with a flat second for the Mothership (heavy drums and a wobbly "alien" synth).

const STORE = 'stack-up.audio';
const PHASES = ['title', 'break', 'wave', 'boss', 'won', 'lost'];
const LOOKAHEAD = 0.3; // seconds of music scheduled ahead of the clock
const TICK_MS = 50; // scheduler period
const MAX_SFX = 26; // sound effects alive at once, across all kinds

// ---------------------------------------------------------------- helpers
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function rnd(a, b) { return a + Math.random() * (b - a); }
function pick(a) { return a[Math.floor(Math.random() * a.length)]; }
function mtof(m) { return 440 * Math.pow(2, (m - 69) / 12); }
function vary(c) { return Math.pow(2, ((Math.random() * 2 - 1) * c) / 1200); } // random pitch factor within +-c cents
function panX(x) { return Number.isFinite(x) ? clamp(x / 6 - 1, -1, 1) * 0.6 : 0; } // board x (0..12 tiles) -> stereo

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
function panner(E, v, dest) {
  const p = E.ctx.createStereoPanner ? E.ctx.createStereoPanner() : gain(E, 1);
  if (p.pan) p.pan.value = clamp(v, -1, 1);
  if (dest) p.connect(dest);
  return p;
}

// ---------------------------------------------------------------- instruments
// FM bell: glockenspiel (ratio 4), coins and metal (inharmonic ratios).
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
const glock = (E, d, f, t, v) => bell(E, d, f, t, v, { ratio: 4, index: 1.1, dec: 1.1, idec: 0.12 });

// Marimba: a sine bar with a fast-dying fourth-ish partial (the mallet knock).
function marimba(E, dest, f, t, vol, dec = 0.5) {
  const end = t + dec + 0.05;
  const a = osc(E, 'sine', f, t, end); const ga = gain(E, 0, dest); ad(ga.gain, t, vol, 0.002, dec); a.connect(ga);
  const b = osc(E, 'sine', f * 3.93, t, t + 0.1); const gb = gain(E, 0, dest); ad(gb.gain, t, vol * 0.3, 0.001, 0.05); b.connect(gb);
  E.gc(ga, end); E.gc(gb, t + 0.12);
}
const mar = (E, d, f, t, v) => marimba(E, d, f, t, v, 0.55);

// Plucked string / toy pluck: a waveform through a closing lowpass.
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
const toyPluck = (E, d, f, t, v) => pluck(E, d, f, t, v, 0.4, 7, 1.2, 'square');

// Soft synth bass: a rounded saw plus a sine sub.
function bass(E, dest, f, t, vol, dec = 0.3) {
  pluck(E, dest, f, t, vol, dec, 3.2, 1.2, 'sawtooth');
  const end = t + dec + 0.05;
  const s = osc(E, 'sine', f, t, end); const g = gain(E, 0, dest); ad(g.gain, t, vol * 0.9, 0.004, dec); s.connect(g);
  E.gc(g, end);
}

// Square lead with a delayed vibrato, held for dur.
function lead(E, dest, f, t, vol, dur, o = {}) {
  const hold = Math.max(0.05, dur * 0.85); const end = t + hold + 0.4;
  const s = osc(E, o.type || 'square', f, t, end);
  const lfo = osc(E, 'sine', o.rate || 5.6, t, end); const dep = gain(E, 0);
  dep.gain.setValueAtTime(0, t); dep.gain.linearRampToValueAtTime(f * (o.vib || 0.01), t + Math.min(0.3, hold));
  lfo.connect(dep); dep.connect(s.frequency);
  const lp = filt(E, 'lowpass', Math.min(f * (o.bright || 4), 7000), 0.8);
  const g = gain(E, 0, dest);
  g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + 0.012);
  g.gain.setTargetAtTime(vol * 0.62, t + 0.015, 0.09); g.gain.setTargetAtTime(0, t + hold, 0.05);
  s.connect(lp); lp.connect(g);
  E.gc(g, end);
}
const leadI = (E, d, f, t, v, dur) => lead(E, d, f, t, v, dur || 0.25);

// The alien: a saw with wide vibrato and a wobbling filter, sliding into each note.
function wobble(E, dest, f, t, dur, vol, rate = 6) {
  const hold = Math.max(0.08, dur * 0.9); const end = t + hold + 0.35;
  const s = osc(E, 'sawtooth', f * 0.94, t, end); s.frequency.exponentialRampToValueAtTime(f, t + 0.06);
  const s2 = osc(E, 'square', f * 0.5, t, end);
  const vib = osc(E, 'sine', rate, t, end); const vd = gain(E, f * 0.028); vib.connect(vd); vd.connect(s.frequency);
  const lp = filt(E, 'lowpass', f * 2.6, 5);
  const wl = osc(E, 'sine', rate * 0.5, t, end); const wd = gain(E, f * 1.6); wl.connect(wd); wd.connect(lp.frequency);
  const g = gain(E, 0, dest);
  g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + 0.03); g.gain.setTargetAtTime(0, t + hold, 0.06);
  const g2 = gain(E, 0.35, lp);
  s.connect(lp); s2.connect(g2); lp.connect(g);
  E.gc(g, end);
}
const wobbleI = (E, d, f, t, v, dur) => wobble(E, d, f, t, dur || 0.3, v);

// Sustained chord (brass, pads): detuned waves into one lowpass.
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
const brass = (E, dest, freqs, t, dur, vol) => pad(E, dest, freqs, t, dur, vol, { att: 0.025, rel: 0.22, cut: 650, sweep: 2600, det: 6 });

// Trombone for the sad cadence: a saw with a "wah" filter and vibrato; bend sinks the end of the note.
function trombone(E, dest, f, t, dur, vol, o = {}) {
  const end = t + dur + 0.3;
  const s = osc(E, 'sawtooth', f, t, end);
  if (o.bend) { s.frequency.setValueAtTime(f, t + dur * 0.55); s.frequency.exponentialRampToValueAtTime(f * Math.pow(2, -o.bend / 12), t + dur); }
  const lfo = osc(E, 'sine', o.vibRate || 5, t, end); const dep = gain(E, 0);
  dep.gain.setValueAtTime(0, t); dep.gain.linearRampToValueAtTime(f * (o.vib || 0.008), t + dur * 0.6);
  lfo.connect(dep); dep.connect(s.frequency);
  const lp = filt(E, 'lowpass', 280, 2.2);
  lp.frequency.setValueAtTime(280, t); lp.frequency.exponentialRampToValueAtTime(1300, t + 0.12); lp.frequency.exponentialRampToValueAtTime(520, t + dur);
  const g = gain(E, 0, dest);
  g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + 0.05);
  g.gain.setValueAtTime(vol, t + dur * 0.7); g.gain.linearRampToValueAtTime(0, t + dur + 0.12);
  s.connect(lp); lp.connect(g);
  E.gc(g, end);
}

// Drum: a sine that drops in pitch, plus a short noise slap for the skin.
function drum(E, dest, t, vol, o = {}) {
  const f0 = o.f0 || 110; const f1 = o.f1 || 46; const dec = o.dec || 0.42; const click = o.click == null ? 0.35 : o.click;
  const end = t + dec + 0.05;
  const s = osc(E, 'sine', f0, t, end); s.frequency.exponentialRampToValueAtTime(f1, t + (o.drop || 0.14));
  const g = gain(E, 0, dest); ad(g.gain, t, vol, 0.003, dec); s.connect(g);
  if (click > 0) {
    const n = noise(E, t, t + 0.08); const lp = filt(E, 'lowpass', o.cf || 700, 0.7);
    const ng = gain(E, 0, dest); ad(ng.gain, t, vol * click, 0.001, 0.05); n.connect(lp); lp.connect(ng);
    E.gc(ng, t + 0.1);
  }
  E.gc(g, end);
}
const kick = (E, d, t, v) => drum(E, d, t, v, { f0: 150, f1: 48, dec: 0.3, click: 0.3, cf: 2200, drop: 0.09 });
const tom = (E, d, t, v, f = 200) => drum(E, d, t, v, { f0: f, f1: f * 0.55, dec: 0.25, click: 0.4, cf: 1500 });

// Snare: a band of noise and a short body tone.
function snare(E, dest, t, vol, bright = 1) {
  const n = noise(E, t, t + 0.2); const bp = filt(E, 'bandpass', 1900 * bright, 0.7);
  const g = gain(E, 0, dest); ad(g.gain, t, vol, 0.001, 0.13); n.connect(bp); bp.connect(g);
  const s = osc(E, 'triangle', 230, t, t + 0.1); s.frequency.exponentialRampToValueAtTime(170, t + 0.06);
  const sg = gain(E, 0, dest); ad(sg.gain, t, vol * 0.6, 0.001, 0.07); s.connect(sg);
  E.gc(g, t + 0.22); E.gc(sg, t + 0.12);
}
// Clap: three quick noise slaps and a short tail.
function clap(E, dest, t, vol) {
  const n = noise(E, t, t + 0.2); const bp = filt(E, 'bandpass', 1300, 1.1);
  const g = gain(E, 0, dest);
  for (const dt of [0, 0.011, 0.022]) { g.gain.setValueAtTime(0, t + dt); g.gain.linearRampToValueAtTime(vol, t + dt + 0.001); g.gain.linearRampToValueAtTime(vol * 0.2, t + dt + 0.009); }
  g.gain.setValueAtTime(vol * 0.7, t + 0.031); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
  n.connect(bp); bp.connect(g);
  E.gc(g, t + 0.2);
}
// Closed hat / shaker: very short high noise.
function hat(E, dest, t, vol, dec = 0.035, f = 7500) {
  const n = noise(E, t, t + dec + 0.03); const hp = filt(E, 'highpass', f, 0.7);
  const g = gain(E, 0, dest); ad(g.gain, t, vol, f < 7000 ? 0.008 : 0.001, dec); n.connect(hp); hp.connect(g);
  E.gc(g, t + dec + 0.04);
}
const shaker = (E, d, t, v) => hat(E, d, t, v, 0.045, 5200);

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

// Filtered noise sweep: whooshes, puffs, cymbal swells.
function whoosh(E, dest, t, dur, vol, f0, f1, q = 1, type = 'bandpass', a = 0.02) {
  const n = noise(E, t, t + dur + 0.05);
  const b = filt(E, type, f0, q); b.frequency.setValueAtTime(f0, t); b.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = gain(E, 0, dest); ad(g.gain, t, vol, a, dur - a);
  n.connect(b); b.connect(g);
  E.gc(g, t + dur + 0.05);
}
const crash = (E, d, t, v, dur = 1.1) => whoosh(E, d, t, dur, v, 9000, 5000, 0.5, 'highpass', 0.002);

// Crumble / crumple / creak: one noise source gated into n tiny clicks.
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

// Additive bell: [ratio, amp, decay share].
const BELL_P = [[0.5, 0.4, 1], [1, 1, 0.8], [1.19, 0.4, 0.55], [1.5, 0.28, 0.5], [2, 0.45, 0.4], [2.51, 0.16, 0.28], [3.01, 0.1, 0.2]];
function partials(E, dest, f, t, vol, list, dec, att = 0.002) {
  const g = gain(E, vol, dest);
  for (const [r, a, ds] of list) {
    const d = dec * ds; const s = osc(E, 'sine', f * r * vary(3), t, t + d + 0.05);
    const pg = gain(E, 0, g); ad(pg.gain, t, a, att * (1 + r), d); s.connect(pg);
  }
  E.gc(g, t + dec + 0.1);
}

// Referee whistle: a sine with a fast pea-rattle wobble and a breath of noise.
function whistle(E, dest, t, dur, vol, f = 2900) {
  const end = t + dur + 0.05;
  const s = osc(E, 'sine', f, t, end); const lfo = osc(E, 'sine', 34, t, end); const dep = gain(E, f * 0.035); lfo.connect(dep); dep.connect(s.frequency);
  const g = gain(E, 0, dest);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.012); g.gain.setValueAtTime(vol, t + dur - 0.02); g.gain.linearRampToValueAtTime(0, t + dur);
  s.connect(g);
  whoosh(E, dest, t, dur, vol * 0.25, f, f, 3, 'bandpass', 0.01);
  E.gc(g, end);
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

// Impulse response: a short pre-delay, a few early reflections, then a short, fairly bright tail.
function makeIR(ctx, sec) {
  const sr = ctx.sampleRate; const len = Math.max(2, Math.floor(sr * sec)); const pre = Math.floor(sr * 0.01);
  const buf = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch); let lp = 0;
    for (let i = pre; i < len; i++) {
      const x = (i - pre) / (len - pre);
      const a = 0.08 + 0.55 * x;
      lp += (1 - a) * (Math.random() * 2 - 1 - lp);
      d[i] = lp * Math.pow(1 - x, 1.8) * Math.exp(-x * 3.6);
    }
    for (let k = 0; k < 7; k++) { const i = pre + Math.floor(sr * rnd(0.003, 0.045)); if (i < len) d[i] += rnd(-0.5, 0.5) * (1 - k / 9); }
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
  const E = { ctx, offline: !!opt.offline, lim: {}, ends: [], trash: [], bars: {}, deck: null, phase: null, amb: null, nextBird: 0, waveNo: 1 };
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
  // Reverb: a send bus, high-passed so drums and bass stay dry and punchy.
  E.verbIn = gain(E, 1);
  const hp = filt(E, 'highpass', 300, 0.5); const conv = ctx.createConvolver(); conv.buffer = makeIR(ctx, 1.5);
  const ret = gain(E, 0.55, E.mix);
  E.verbIn.connect(hp); hp.connect(conv); conv.connect(ret);
  E.sfx = gain(E, 0.8, E.mix);
  E.duck = gain(E, 1, E.mix);
  E.music = gain(E, 0.42, E.duck);
  E.ambBus = gain(E, 0.42, E.mix);
  makeBreeze(E); makeHum(E);
  return E;
}

// ---------------------------------------------------------------- ambience: breeze, birds, saucer hum
function makeBreeze(E) {
  const t = E.ctx.currentTime;
  const src = E.ctx.createBufferSource(); src.buffer = E.brown; src.loop = true; src.start(t);
  const bp = filt(E, 'bandpass', 900, 0.6);
  const l1 = osc(E, 'sine', 0.061, t, t + 1e6); l1.connect(gain(E, 380, bp.frequency));
  const gust = gain(E, 0.55);
  const l2 = osc(E, 'sine', 0.13, t, t + 1e6); l2.connect(gain(E, 0.22, gust.gain));
  const l3 = osc(E, 'sine', 0.043, t, t + 1e6); l3.connect(gain(E, 0.18, gust.gain));
  E.wind = gain(E, 0, E.ambBus);
  src.connect(bp); bp.connect(gust); gust.connect(E.wind);
}

// A faint bed of saucer engines: three detuned tones that beat slowly, with a lazy wow.
function makeHum(E) {
  const t = E.ctx.currentTime; const end = t + 1e6;
  E.hum = gain(E, 0, E.ambBus);
  E.humLp = filt(E, 'lowpass', 420, 0.9, E.hum);
  const trem = gain(E, 0.7, E.humLp);
  osc(E, 'sine', 0.37, t, end).connect(gain(E, 0.22, trem.gain));
  const wow = osc(E, 'sine', 0.19, t, end); const wowD = gain(E, 1.6); wow.connect(wowD);
  for (const [f, type, v] of [[61, 'sawtooth', 0.16], [92.3, 'triangle', 0.32], [123.6, 'sine', 0.22], [184.5, 'sine', 0.06]]) {
    const o = osc(E, type, f, t, end); wowD.connect(o.frequency); o.connect(gain(E, v, trem));
  }
}

const AMB = {
  title: { wind: 0.42, bird: [1.6, 5], hum: 0, humCut: 420 },
  break: { wind: 0.34, bird: [1.8, 6], hum: 0, humCut: 420 },
  wave: { wind: 0.16, bird: null, hum: 0.13, humCut: 420 },
  boss: { wind: 0.22, bird: null, hum: 0.24, humCut: 650 }, // the birds hide from the Mothership
  won: { wind: 0.3, bird: [0.8, 2.6], hum: 0, humCut: 420 },
  lost: { wind: 0.6, bird: null, hum: 0.05, humCut: 300 },
};

function setAmb(E, name, t) {
  const a = AMB[name]; if (!a) return;
  E.amb = a;
  E.wind.gain.cancelScheduledValues(t); E.wind.gain.setTargetAtTime(a.wind, t, 1.1);
  E.hum.gain.cancelScheduledValues(t); E.hum.gain.setTargetAtTime(a.hum, t, a.hum ? 1.2 : 0.6);
  E.humLp.frequency.cancelScheduledValues(t); E.humLp.frequency.setTargetAtTime(a.humCut, t, 1);
  if (a.bird) E.nextBird = Math.max(E.nextBird, t + rnd(0.3, 1.5));
}

// Songbirds: quick tweets, a trill, or a two-note call, somewhere left or right.
function bird(E, t) {
  const p = panner(E, rnd(-0.85, 0.85), E.ambBus); p.connect(gain(E, 0.25, E.verbIn));
  const f = rnd(2500, 3800); const vol = rnd(0.018, 0.034); const r = Math.random(); let end = t + 0.5;
  if (r < 0.45) {
    const n = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) glide(E, p, 'sine', f * 0.82, f * 1.22, t + i * rnd(0.1, 0.14), 0.06, vol, 0.004);
    end = t + n * 0.14 + 0.1;
  } else if (r < 0.75) {
    const dur = rnd(0.25, 0.45); end = t + dur + 0.05;
    const o = osc(E, 'sine', f, t, end); o.frequency.exponentialRampToValueAtTime(f * 0.8, t + dur);
    const l = osc(E, 'sine', rnd(18, 26), t, end); const dep = gain(E, f * 0.12); l.connect(dep); dep.connect(o.frequency);
    const g = gain(E, 0, p); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.03); g.gain.linearRampToValueAtTime(0, t + dur);
    o.connect(g);
  } else {
    glide(E, p, 'sine', f * 1.15, f * 0.95, t, 0.16, vol, 0.01);
    glide(E, p, 'sine', f * 0.92, f * 0.78, t + 0.22, 0.22, vol * 0.9, 0.01);
    end = t + 0.5;
  }
  E.gc(p, end + 0.1);
}

function ambTick(E, until) {
  const a = E.amb; if (!a) return;
  const now = E.ctx.currentTime;
  if (!E.offline && E.nextBird < now - 0.5) E.nextBird = now + 0.2;
  if (a.bird) {
    let guard = 0;
    while (E.nextBird < until && guard++ < 200) {
      bird(E, E.nextBird);
      E.nextBird += Math.random() < 0.3 ? rnd(0.5, 0.9) : rnd(a.bird[0], a.bird[1]); // sometimes a quick answer
    }
  }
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
  C: [48, MAJ], Dm: [50, MIN], Em: [40, MIN], F: [41, MAJ], G: [43, MAJ], G7: [43, DOM], Am: [45, MIN],
  Cm: [48, MIN], Db: [49, MAJ], Fm: [41, MIN], Ab: [44, MAJ], Bb: [46, MAJ],
};
const prog = (s) => s.split(/\s+/).map((k) => CH[k]);
const padN = (ch) => ch[1].map((q) => { let m = ch[0] + q; while (m < 55) m += 12; while (m >= 67) m -= 12; return m; });
const C_MAJ = new Set([0, 2, 4, 5, 7, 9, 11]);
const C_HMIN = new Set([0, 2, 3, 5, 7, 8, 11]);
const upper = (m, pcs) => { for (let k = 1; k <= 3; k++) if (pcs.has((m + k) % 12)) return m + k; return m + 2; };
const PENTA = [72, 74, 76, 79, 81, 84, 86, 88, 91]; // C major pentatonic, C5..G6

// Title, break and the won loop: a bouncy groove in C major, 4/4, swung eighth-note steps (8 a bar).
const PA = prog('C Am F G C Am Dm G');
const PB = prog('F G Em Am Dm G C C');
const MEL_A = line('E5:1 G5:1 -:1 E5:1 C5:2 D5:1 E5:1 | A4:2 C5:1 E5:1 -:2 C5:2 | F5:1 E5:1 F5:1 A5:1 -:1 G5:1 F5:2 | D5:3 B4:1 G4:2 -:2 | E5:1 G5:1 -:1 E5:1 C6:2 B5:1 A5:1 | G5:2 E5:1 C5:1 -:2 E5:2 | F5:1 E5:1 D5:1 F5:1 A5:2 G5:1 F5:1 | D5:2 E5:1 D5:1 B4:2 G4:2');
const MEL_B = line('A5:2 G5:1 F5:1 C5:2 F5:2 | G5:1 -:1 G5:1 A5:1 B5:2 D5:2 | E5:2 G5:1 B5:1 -:1 G5:1 E5:2 | C6:3 B5:1 A5:2 E5:2 | F5:1 F5:1 A5:1 F5:1 D5:2 F5:2 | G5:1 F5:1 E5:1 D5:1 B4:2 D5:2 | C5:2 E5:1 G5:1 C6:2 G5:2 | E5:1 D5:1 C5:2 -:4');

// Wave: the same key with more drive, 4-bar phrases, sixteenth-note steps (16 a bar).
const WP1 = prog('C G Am F'); const WP2 = prog('F G Em Am'); const WP3 = prog('Dm G C Am'); const WP4 = prog('F G C C');
const W1 = line('C5:1 C5:1 G5:2 E5:1 D5:1 C5:2 | B4:1 D5:1 G5:2 F5:1 E5:1 D5:2 | C5:1 E5:1 A5:2 G5:1 E5:1 C5:1 E5:1 | F5:2 E5:1 F5:1 A5:2 G5:2');
const W2 = line('A5:2 -:1 A5:1 G5:1 F5:1 E5:1 F5:1 | G5:3 D5:1 B4:2 D5:2 | E5:1 G5:1 B5:1 G5:1 E5:2 D5:2 | C5:2 E5:2 A5:3 G5:1');
const W3 = line('D5:1 F5:1 A5:2 C6:2 A5:2 | B5:1 A5:1 G5:2 D5:2 G5:2 | E5:1 G5:1 C6:2 B5:1 G5:1 E5:2 | A5:2 G5:1 E5:1 C5:4');
const W4 = line('F5:1 A5:1 C6:2 A5:1 F5:1 C5:2 | D5:1 G5:1 B5:2 A5:1 G5:1 D5:2 | E5:2 G5:1 E5:1 C5:2 G4:2 | C5:4 -:4');
// [progression, melody, style]: intro (drums and bass), lead, marimba breather (half-time), full drop.
const WSEC = [[WP1, null, 'intro'], [WP1, W1, 'lead'], [WP2, W2, 'lead'], [WP1, W1, 'mar'], [WP3, W3, 'full'], [WP4, W4, 'full']];

// Boss: C minor (harmonic, with a flat second) at a heavier tempo; the alien sings on a wobble synth.
const BP1 = prog('Cm Cm Ab G'); const BP2 = prog('Cm Db Cm G'); const BP3 = prog('Fm Cm Ab G7'); const BP4 = prog('Cm Bb Ab G');
const BM1 = line('C5:2 -:1 C5:1 Db5:2 C5:2 | Eb5:2 -:1 Eb5:1 Db5:2 C5:2 | Ab4:2 C5:2 Eb5:2 C5:2 | B4:4 G4:4');
const BM2 = line('Ab5:3 G5:1 F5:2 Eb5:2 | G5:3 Eb5:1 C5:4 | Ab5:3 G5:1 Eb5:2 C5:2 | B4:2 D5:2 G5:4');
const BSEC = [[BP2, null], [BP1, BM1], [BP3, BM2], [BP2, BM1], [BP4, BM1]];

function playLine(E, dest, bar, t, unit, inst, vol, o = {}) {
  if (!bar) return;
  let pos = 0; const oct = o.oct || 0;
  for (const [m, len] of bar) {
    if (m != null) {
      const tt = t + pos * unit + (pos % 2 ? (o.swing || 0) : 0) + rnd(0, 0.006);
      inst(E, dest, mtof(m + oct), tt, vol * rnd(0.85, 1), len * unit);
      if (o.orn && len >= 2 && Math.random() < o.orn) inst(E, dest, mtof(upper(m, o.pcs || C_MAJ) + oct), tt + (len - 1) * unit, vol * 0.5, unit);
    }
    pos += len;
  }
}

function sparkleRun(E, dest, t, step, vol, notes = [84, 86, 88, 91, 93, 96]) {
  notes.forEach((m, i) => glock(E, dest, mtof(m), t + i * step, vol * (1 - i * 0.08)));
}

const GROOVE = {
  title: { spb: 60 / 98, drums: 1, mel: 0.13 },
  break: { spb: 60 / 106, drums: 2, mel: 0.13 },
  won: { spb: 60 / 92, drums: 0, mel: 0.1 },
};
function grooveBar(E, d, bar, t, mode) {
  const G = GROOVE[mode]; const s = G.spb / 2; const len = G.spb * 4; const sw = s * 0.16;
  const at = (i) => t + i * s + (i % 2 ? sw : 0);
  const ph = Math.floor(bar / 8) % 4; const bi = bar % 8;
  const A = ph % 2 === 0; const ch = (A ? PA : PB)[bi]; const M = A ? MEL_A : MEL_B; const r = ch[0];
  const soft = mode === 'won' ? 0.6 : 1;
  // Bass: root, a bounce up to the fifth, root, octave pop.
  const bl = [[0, 0, 0.15], [3, 7, 0.07], [4, 0, 0.12], [6, 12, 0.08]];
  if (G.drums === 2 && ph >= 1) bl.push([7, 7, 0.06]);
  for (const [i, st, v] of bl) bass(E, d.dry, mtof(r + st), at(i), v * soft, 0.26);
  // Chord stabs on the marimba (beats 2 and 4, or every off-beat), or rolling toy-pluck arpeggios.
  const tones = padN(ch).map((m) => m + 12);
  if (ph === 2 && mode !== 'won') {
    for (let i = 0; i < 8; i++) toyPluck(E, d.wet, mtof(tones[[0, 1, 2, 1, 0, 2, 1, 2][i]] + (i === 7 ? 12 : 0)), at(i), 0.028);
  } else {
    const hits = ph === 1 && G.drums ? [1, 3, 5, 7] : [2, 6];
    for (const i of hits) tones.forEach((m, j) => marimba(E, d.dry, mtof(m), at(i) + j * 0.005, 0.04 * soft, 0.3));
  }
  // Light percussion: woodblock on 2 and 4, shaker eighths, a soft kick in the break.
  if (G.drums) {
    tick(E, d.dry, at(2), 0.05, 1250); tick(E, d.dry, at(6), 0.05, 1250);
    if (ph >= 1 || G.drums === 2) for (let i = 0; i < 8; i++) shaker(E, d.dry, at(i), i % 2 ? 0.035 : 0.018);
    if (G.drums === 2) { kick(E, d.dry, at(0), 0.2); kick(E, d.dry, at(4), 0.14); if (ph === 3) clap(E, d.wet, at(6), 0.06); }
    if (bi === 7 && ph === 3) for (let i = 4; i < 8; i++) tom(E, d.dry, at(i), 0.08, 260 - i * 18);
  } else if (bi % 2 === 0) shaker(E, d.dry, at(3), 0.012);
  // The tune: marimba, then glockenspiel, then plucks; the fourth pass leaves room for sprinkles.
  const inst = mode === 'won' ? glock : [mar, glock, toyPluck, mar][ph];
  const vol = G.mel * (inst === glock ? 0.75 : inst === toyPluck ? 0.55 : 1);
  if (ph !== 3 || bi < 4) playLine(E, d.wet, M[bi], t, s, inst, vol, { orn: 0.12, pcs: C_MAJ, swing: sw, oct: ph === 2 && mode !== 'won' ? -12 : 0 });
  else if (Math.random() < 0.8) glock(E, d.wet, mtof(pick(PENTA) + 12), at(pick([1, 3, 4, 6])), 0.05);
  if (bi === 7 && ph !== 3) sparkleRun(E, d.wet, at(4), s / 2, 0.04);
  return len;
}
const titleBar = (E, d, bar, t) => grooveBar(E, d, bar, t, 'title');
const breakBar = (E, d, bar, t) => grooveBar(E, d, bar, t, 'break');

const WAVE_SPB = 60 / 124;
const WBASS = [0, 0, 12, 0, 7, 0, 12, 7];
function waveBar(E, d, bar, t, local) {
  const s = WAVE_SPB / 4; const len = WAVE_SPB * 4;
  const at = (i) => t + i * s + (i % 2 ? s * 0.12 : 0);
  const ph = Math.floor(bar / 4); const bi = bar % 4;
  const span = clamp(1 + (E.waveNo | 0), 2, 5); // later waves reach the fuller sections
  const sec = local < 2 ? 0 : 1 + (ph % span);
  const [P, M, style] = WSEC[sec]; const ch = P[bi]; const r = ch[0];
  const half = style === 'mar'; const full = style === 'full';
  // Drums.
  kick(E, d.dry, at(0), 0.32); kick(E, d.dry, at(8), 0.28);
  if (!half && style !== 'intro') kick(E, d.dry, at(10), 0.18);
  if (full) kick(E, d.dry, at(4), 0.22);
  if (half) clap(E, d.wet, at(12), 0.11);
  else { snare(E, d.dry, at(4), 0.16); snare(E, d.dry, at(12), 0.18); if (full) clap(E, d.wet, at(12), 0.07); }
  for (let i = 0; i < 16; i += full ? 1 : 2) hat(E, d.dry, at(i), i % 4 === 2 ? 0.05 : i % 2 ? 0.018 : 0.03);
  if (bi === 3 && style === 'lead') { snare(E, d.dry, at(14), 0.1); snare(E, d.dry, at(15), 0.13); }
  if (bi === 3 && full) [0.12, 0.13, 0.14, 0.16].forEach((v, i) => tom(E, d.dry, at(12 + i), v, 240 - i * 35));
  if (bi === 0 && sec > 0 && local % 4 === 0) crash(E, d.wet, at(0), 0.06);
  if (style === 'intro' && local === 1) whoosh(E, d.wet, t, len, 0.05, 800, 6000, 1, 'bandpass', len * 0.9); // riser into the tune
  // Bass: bouncing eighths (the intro keeps it simple).
  for (let i = 0; i < 8; i++) {
    if (style === 'intro' && i % 2) continue;
    bass(E, d.dry, mtof(r + WBASS[i]), at(2 * i), i % 2 ? 0.08 : 0.12, 0.17);
  }
  // Off-beat marimba stabs (the skank that keeps it toy-like).
  const tones = padN(ch).map((m) => m + 12);
  for (const i of [2, 6, 10, 14]) tones.forEach((m, j) => marimba(E, d.dry, mtof(m), at(i) + j * 0.004, half ? 0.045 : 0.032, 0.22));
  // The tune.
  if (M) {
    if (half) playLine(E, d.wet, M[bi], t, 2 * s, mar, 0.15, { orn: 0.15, pcs: C_MAJ, oct: 12 });
    else playLine(E, d.wet, M[bi], t, 2 * s, leadI, full ? 0.075 : 0.065, { orn: 0.08, pcs: C_MAJ });
  }
  if (full) for (let i = 0; i < 4; i++) glock(E, d.wet, mtof(tones[i % 3] + 12), at(i * 4 + 3), 0.03); // glock counter
  return len;
}

const BOSS_SPB = 60 / 136;
const BKICK = [0, 3, 8, 10];
function bossBar(E, d, bar, t, local) {
  const s = BOSS_SPB / 4; const len = BOSS_SPB * 4;
  const ph = Math.floor(bar / 4); const bi = bar % 4;
  const sec = local < 2 ? 0 : 1 + (ph % 4);
  const [P, M] = BSEC[sec]; const ch = P[bi]; const r = ch[0];
  const at = (i) => t + i * s;
  // Heavy drums.
  for (const i of BKICK) drum(E, d.dry, at(i), i === 0 ? 0.42 : 0.3, { f0: 130, f1: 40, dec: 0.42, click: 0.5, cf: 1600, drop: 0.1 });
  if (sec >= 3) drum(E, d.dry, at(14), 0.24, { f0: 130, f1: 40, dec: 0.35, click: 0.5, cf: 1600 });
  snare(E, d.dry, at(4), 0.2, 0.8); snare(E, d.dry, at(12), 0.22, 0.8); clap(E, d.wet, at(12), 0.06);
  for (let i = 0; i < 16; i++) hat(E, d.dry, at(i), i % 4 === 2 ? 0.04 : 0.016);
  if (bi === 3 && sec >= 1) [0.2, 0.18, 0.2, 0.22].forEach((v, i) => tom(E, d.dry, at(12 + i), v, 180 - i * 28));
  if (bi === 0 && local % 4 === 0) crash(E, d.wet, at(0), 0.07, 1.4);
  // Galloping saw bass; the last bar of a phrase leans on the flat second.
  for (const i of [0, 2, 3, 4, 6, 7, 8, 10, 11, 12, 14, 15]) {
    const st = bi === 3 && i >= 14 ? 1 : i % 8 === 6 ? 12 : 0;
    pluck(E, d.dry, mtof(r - 12 + st), at(i), i % 4 === 0 ? 0.16 : 0.1, 0.15, 4.5, 2);
  }
  brass(E, d.dry, padN(ch).map((m) => mtof(m - 12)), at(0), s * 3, 0.03); // low stab
  if (sec >= 2) brass(E, d.dry, padN(ch).map((m) => mtof(m - 12)), at(10), s * 2, 0.022);
  if (sec === 0) for (let i = 0; i < 4; i++) lead(E, d.wet, mtof(i % 2 ? 79 : 80), at(i * 4), 0.035, s * 1.5, { bright: 3 }); // alarm pulse
  if (M) {
    playLine(E, d.wet, M[bi], t, 2 * s, wobbleI, 0.09, { oct: sec === 3 ? -12 : 0 });
    if (sec === 3) playLine(E, d.wet, M[bi], t, 2 * s, leadI, 0.04, { pcs: C_HMIN });
  }
  return len;
}

// Won: a brassy "ta-ta-ta TAAA" with a glockenspiel shower, then the gentle loop.
function fanfare(E, d, t) {
  const q = 0.13;
  for (let i = 0; i < 3; i++) brass(E, d.dry, [mtof(67), mtof(64)], t + i * q, 0.08, 0.05);
  brass(E, d.dry, [72, 76, 79, 60].map(mtof), t + 3 * q, 0.75, 0.05);
  snare(E, d.dry, t + 2 * q, 0.12); crash(E, d.wet, t + 3 * q, 0.09, 1.6); kick(E, d.dry, t + 3 * q, 0.35);
  sparkleRun(E, d.wet, t + 3 * q, 0.06, 0.06, [72, 76, 79, 84, 88, 91, 96]);
  const b = t + 1.45;
  [[74, 0], [76, 0.15], [77, 0.3]].forEach(([m, dt]) => brass(E, d.dry, [mtof(m)], b + dt, 0.1, 0.05));
  brass(E, d.dry, [79, 84, 76, 72, 48].map(mtof), b + 0.45, 1.3, 0.05);
  kick(E, d.dry, b + 0.45, 0.35); crash(E, d.wet, b + 0.45, 0.1, 2);
  [60, 64, 67, 72, 76, 79, 84].forEach((m, i) => marimba(E, d.wet, mtof(m), b + 0.45 + i * 0.05, 0.08, 0.6));
  partials(E, d.wet, mtof(84), b + 0.5, 0.035, BELL_P, 2.2);
  return 4.2;
}

// Lost: four sinking trombone notes, the last one wobbling, then a quiet, sleepy pad.
function sadTrombone(E, d, t) {
  [[55, 0, 0.38], [54, 0.45, 0.38], [53, 0.9, 0.38], [52, 1.35, 1.5]].forEach(([m, dt, dur], i) => {
    trombone(E, d.dry, mtof(m), t + dt, dur, 0.11, i === 3 ? { vib: 0.035, vibRate: 6.5, bend: 1 } : {});
  });
  drum(E, d.dry, t + 3, 0.18, { f0: 90, f1: 40, dec: 0.5, click: 0.2 });
  return 4.4;
}

function wonBar(E, d, bar, t) { if (bar === 0) return fanfare(E, d, t); return grooveBar(E, d, bar - 1, t, 'won'); }
function lostBar(E, d, bar, t) {
  if (bar === 0) return sadTrombone(E, d, t);
  const ch = bar % 2 ? CH.F : CH.Am;
  pad(E, d.dry, padN(ch).map((m) => mtof(m - 12)), t, 4, 0.016, { att: 1.5, rel: 1.5, cut: 600, type: 'triangle' });
  if (Math.random() < 0.7) marimba(E, d.wet, mtof(pick([69, 72, 76, 64])), t + rnd(0.4, 2.5), 0.05, 0.8);
  return 4;
}

// level: deck gain; wet: extra reverb for the "wet" instruments; phrase: bars a phrase restarts on.
const SONGS = {
  title: { play: titleBar, level: 0.85, wet: 0.32, phrase: 8 },
  break: { play: breakBar, level: 0.9, wet: 0.3, phrase: 8 },
  wave: { play: waveBar, level: 1, wet: 0.25, phrase: 4 },
  boss: { play: bossBar, level: 1, wet: 0.25, phrase: 4 },
  won: { play: wonBar, level: 1, wet: 0.35, phrase: 0 },
  lost: { play: lostBar, level: 1, wet: 0.4, phrase: 0 },
};

function setPhase(E, name, t) {
  const song = SONGS[name]; if (!song || E.phase === name) return;
  E.phase = name;
  const fast = name === 'won' || name === 'lost';
  const old = E.deck;
  if (old) {
    const tc = fast ? 0.12 : 0.45;
    for (const g of [old.dry, old.send]) { g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(g.gain.value, t); g.gain.setTargetAtTime(0, t, tc); }
    E.gc(old.dry, t + tc * 8); E.gc(old.send, t + tc * 8);
  }
  const dry = gain(E, 0, E.music); const send = gain(E, 0, E.verbIn); const wet = gain(E, 1);
  wet.connect(dry); wet.connect(send);
  const tc = fast ? 0.02 : 0.35;
  dry.gain.setValueAtTime(0, t); dry.gain.setTargetAtTime(song.level, t, tc);
  send.gain.setValueAtTime(0, t); send.gain.setTargetAtTime(song.wet, t, tc);
  // Each return picks up at the phrase it left off (a skipped break replays its phrase), so a
  // 5 minute run walks through all the material instead of hearing the same opening every time.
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
  arrive: [0.12, 2], drop: [0.15, 2], place: [0.04, 3, 0.03, 1], fuse: [0.08, 2, 0.06, 1], blocked: [0.15, 1, 0, 1], trash: [0.1, 2, 0, 1],
  waveStart: [1, 1, 0, 1], waveEnd: [1, 1, 0, 1], spawn: [0.28, 1], bossSpawn: [1.5, 1, 0, 1],
  ballista: [0.055, 4], cannon: [0.1, 3, 0.03], catapult: [0.16, 2, 0.04], shot: [0.08, 2],
  hit: [0.05, 3], burst: [0.08, 3, 0.06], armor: [0.08, 2], zap: [0.15, 2, 0.1, 1],
  kill: [0.06, 4, 0.12], bossKill: [1, 1, 0, 1], leak: [0.25, 2, 0.3, 1], win: [1, 1, 0, 1], lose: [1, 1, 0, 1],
  click: [0.03, 2, 0, 1], pick: [0.04, 2, 0, 1], deny: [0.12, 1, 0, 1], hover: [0.06, 1, 0, 1], open: [0.1, 1, 0, 1], close: [0.1, 1, 0, 1], tick: [0.15, 1, 0, 1],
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
  if (pan && E.ctx.createStereoPanner) { out = panner(E, pan); g.connect(out); }
  out.connect(E.sfx);
  if (wet > 0) out.connect(gain(E, wet, E.verbIn));
  E.gc(out, when + dur + 0.3);
  return { t: when, o: g };
}

const SCALE = [0, 2, 4, 5, 7, 9, 12]; // floor height 1..7 -> scale step, so a growing tower climbs a scale
const CHIME = { ballista: 79, cannon: 76, catapult: 72, crystal: 84, roof: 81 };

// A wooden / stone block landing: body thump, a resonant knock and a click.
function blockThunk(E, o, t, f, vol) {
  glide(E, o, 'sine', f * 1.7, f, t, 0.15, vol, 0.002);
  whoosh(E, o, t, 0.08, vol * 0.8, f * 4.6, f * 3.9, 7, 'bandpass', 0.001);
  whoosh(E, o, t, 0.025, vol * 0.35, 5000, 2500, 0.8, 'highpass', 0.001);
}

const SFX = {
  arrive(E, ev, t) { // the belt clunks forward and a new floor chimes in
    const v = voice(E, 'arrive', t, 0.65, -0.15, 0.2, 1); if (!v) return; const o = v.o; t = v.t;
    drum(E, o, t, 0.22, { f0: 150, f1: 75, dec: 0.12, click: 0.6, cf: 2600 });
    tick(E, o, t + 0.045, 0.07, 950); tick(E, o, t + 0.085, 0.04, 1100);
    const m = CHIME[ev.kind] || 79;
    glock(E, o, mtof(m), t + 0.11, 0.05);
    if (ev.kind === 'crystal') glock(E, o, mtof(m + 7), t + 0.16, 0.035);
  },
  drop(E, ev, t) { // the oldest floor tumbles off the end of the belt
    const v = voice(E, 'drop', t, 0.7, -0.3, 0.15, 0.9); if (!v) return; const o = v.o; t = v.t;
    whoosh(E, o, t, 0.3, 0.1, 2400, 450, 1.2, 'bandpass', 0.04);
    glide(E, o, 'triangle', mtof(72), mtof(60), t, 0.28, 0.035, 0.01);
    drum(E, o, t + 0.3, 0.35, { f0: 100, f1: 42, dec: 0.3, click: 0.6, cf: 1200 });
    crackle(E, o, t + 0.31, 0.12, 5, 0.18, 900, 2);
  },
  place(E, ev, t) { // a block thunk that climbs with the tower
    const v = voice(E, 'place', t, 0.8, panX(ev.x), 0.18, 0.7); if (!v) return; const o = v.o; t = v.t;
    const h = clamp(Number(ev.height) || 1, 1, 7); const step = SCALE[h - 1];
    blockThunk(E, o, t, 140 * Math.pow(2, step / 12) * vary(15), 0.38);
    marimba(E, o, mtof(72 + step), t + 0.015, 0.09, 0.45);
    switch (ev.kind) {
      case 'cannon': bell(E, o, rnd(1100, 1300), t + 0.01, 0.035, { ratio: 2.76, index: 1.5, dec: 0.18, idec: 0.03 }); break; // iron
      case 'crystal': glock(E, o, mtof(91 + step), t + 0.04, 0.04); break; // glass
      case 'roof': tick(E, o, t + 0.03, 0.08, 2200); tick(E, o, t + 0.06, 0.05, 2000); break; // tiles settle
      case 'catapult': crackle(E, o, t + 0.02, 0.1, 4, 0.12, 800, 3); break; // timber creak
      default: break;
    }
  },
  fuse(E, ev, t) { // two floors become one: a bright ascending sparkle chord
    const big = (Number(ev.lvl) || 2) >= 3;
    const v = voice(E, 'fuse', t, 0.75, panX(ev.x), 0.45, big ? 2.6 : 1.5); if (!v) return; const o = v.o; t = v.t;
    const notes = big ? [72, 76, 79, 84, 88, 91, 96] : [76, 79, 84, 88];
    notes.forEach((m, i) => glock(E, o, mtof(m), t + 0.03 + i * (big ? 0.045 : 0.055), 0.075));
    pad(E, o, (big ? [72, 76, 79, 84] : [76, 79, 84]).map(mtof), t + 0.02, big ? 0.5 : 0.25, big ? 0.028 : 0.018, { type: 'triangle', att: 0.03, rel: big ? 1.1 : 0.6, cut: 4000 });
    whoosh(E, o, t, big ? 0.9 : 0.5, 0.05, 5000, 10000, 0.7, 'highpass', 0.2);
    glide(E, o, 'sine', 300, big ? 1400 : 900, t, 0.18, 0.08, 0.01); // whoomp up
    if (big) { duck(E, 0.7, t, 1.2); partials(E, o, mtof(84), t + 0.35, 0.045, BELL_P, 2.2); kick(E, o, t, 0.25); }
  },
  blocked(E, ev, t) { // soft deny bonk
    const v = voice(E, 'blocked', t, 0.6, panX(ev.x), 0.05, 0.4); if (!v) return; const o = v.o; t = v.t;
    glide(E, o, 'sine', 340, 190, t, 0.14, 0.3, 0.003);
    pluck(E, o, mtof(52), t + 0.12, 0.14, 0.16, 3, 1, 'triangle');
    tick(E, o, t, 0.06, 900);
  },
  trash(E, ev, t) { // crumple and poof
    const v = voice(E, 'trash', t, 0.75, -0.15, 0.2, 0.7); if (!v) return; const o = v.o; t = v.t;
    crackle(E, o, t, 0.28, 14, 0.24, 3200, 0.7);
    whoosh(E, o, t + 0.16, 0.32, 0.2, 2200, 300, 0.8, 'lowpass', 0.01);
    glide(E, o, 'sine', 520, 180, t + 0.17, 0.2, 0.07, 0.005);
  },
  waveStart(E, ev, t) {
    if (ev.boss) {
      const v = voice(E, 'waveStart', t, 0.7, 0, 0.35, 4); if (!v) return; const o = v.o; t = v.t;
      duck(E, 0.5, t, 2.6);
      const end = t + 2.5; // a wailing alarm
      const s = osc(E, 'sawtooth', 440, t, end); const s2 = osc(E, 'square', 443, t, end);
      for (let i = 0; i < 3; i++) { s.frequency.linearRampToValueAtTime(880, t + i * 0.8 + 0.4); s.frequency.linearRampToValueAtTime(440, t + i * 0.8 + 0.8); s2.frequency.linearRampToValueAtTime(886, t + i * 0.8 + 0.4); s2.frequency.linearRampToValueAtTime(443, t + i * 0.8 + 0.8); }
      const lp = filt(E, 'lowpass', 1800, 1.5); const g = gain(E, 0, o);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.07, t + 0.1); g.gain.setValueAtTime(0.07, end - 0.3); g.gain.linearRampToValueAtTime(0, end);
      s.connect(lp); s2.connect(lp); lp.connect(g); E.gc(g, end);
      for (const dt of [0, 0.8, 1.6]) drum(E, o, t + dt, 0.4, { f0: 70, f1: 30, dec: 0.8, click: 0.3 });
      wobble(E, o, 55, t + 0.2, 2.2, 0.12, 3);
      return;
    }
    const v = voice(E, 'waveStart', t, 0.65, 0, 0.3, 1.6); if (!v) return; const o = v.o; t = v.t;
    whistle(E, o, t, 0.1, 0.07); whistle(E, o, t + 0.16, 0.32, 0.07);
    brass(E, o, [mtof(67), mtof(60)], t + 0.55, 0.1, 0.06); brass(E, o, [mtof(72), mtof(64)], t + 0.7, 0.45, 0.07); // toy horn "ta-daa"
    snare(E, o, t + 0.7, 0.1);
  },
  waveEnd(E, ev, t) { // a cheerful jingle
    const v = voice(E, 'waveEnd', t, 0.7, 0, 0.35, 2); if (!v) return; const o = v.o; t = v.t;
    [60, 64, 67, 72, 76].forEach((m, i) => marimba(E, o, mtof(m), t + i * 0.075, 0.12, 0.5));
    [84, 88, 91].forEach((m, i) => glock(E, o, mtof(m), t + 0.42 + i * 0.012, 0.06));
    crackle(E, o, t + 0.42, 0.07, 10, 0.3, 6000, 0.7); // tambourine shake
    bass(E, o, mtof(48), t + 0.42, 0.14, 0.5);
  },
  spawn(E, ev, t) {
    if (ev.boss || ev.kind === 'mothership') { // a deep warble as the Mothership arrives
      const v = voice(E, 'bossSpawn', t, 0.8, panX(ev.x), 0.4, 3.2); if (!v) return; const o = v.o; t = v.t;
      wobble(E, o, 49, t, 2.6, 0.22, 2.5); wobble(E, o, 73.5, t + 0.1, 2.4, 0.1, 3.1);
      glide(E, o, 'sine', 110, 38, t, 2.6, 0.3, 0.3);
      whoosh(E, o, t, 2.5, 0.06, 200, 1200, 2, 'bandpass', 1);
      return;
    }
    const v = voice(E, 'spawn', t, 0.5, panX(ev.x), 0.3, 0.4); if (!v) return; const o = v.o; t = v.t; // a soft teleport bloop
    const k = vary(150);
    glide(E, o, 'sine', 330 * k, 720 * k, t, 0.14, 0.08, 0.02);
    glide(E, o, 'sine', 495 * k, 1080 * k, t + 0.03, 0.12, 0.03, 0.02);
  },
  shoot(E, ev, t) {
    const lv = Number(ev.lvl) || 1; const hi = lv > 1 ? 1 + (lv - 1) * 0.12 : 1; const k = vary(60) * hi; const pan = panX(ev.x);
    if (ev.kind === 'ballista') { // twang
      const v = voice(E, 'ballista', t, 0.7, pan, 0.06, 0.3); if (!v) return; const o = v.o; t = v.t;
      pluck(E, o, 180 * k, t, 0.12, 0.22, lv > 1 ? 10 : 7, 4, 'sawtooth');
      glide(E, o, 'triangle', 420 * k, 300 * k, t, 0.1, 0.05, 0.002);
      whoosh(E, o, t + 0.01, 0.1, 0.08, 3600 * hi, 1300, 1.5, 'bandpass', 0.004);
    } else if (ev.kind === 'cannon') { // boom
      const v = voice(E, 'cannon', t, 0.75, pan, 0.12, 0.5); if (!v) return; const o = v.o; t = v.t;
      drum(E, o, t, 0.38, { f0: 130 * k, f1: 42, dec: 0.32, click: 0.9, cf: 1400 * hi, drop: 0.08 });
      whoosh(E, o, t, 0.28, 0.14, 1800 * hi, 260, 0.8, 'lowpass', 0.003);
      if (lv > 1) whoosh(E, o, t, 0.05, 0.08, 4500, 3000, 1, 'highpass', 0.001);
    } else if (ev.kind === 'catapult') { // creak, then a whoosh
      const v = voice(E, 'catapult', t, 0.75, pan, 0.15, 0.7); if (!v) return; const o = v.o; t = v.t;
      crackle(E, o, t, 0.18, 9, 0.16, 700 * k, 6);
      drum(E, o, t + 0.15, 0.16, { f0: 160, f1: 80, dec: 0.12, click: 0.5, cf: 900 });
      whoosh(E, o, t + 0.14, 0.42, 0.16, 500 * hi, 1700 * hi, 1.3, 'bandpass', 0.12);
    } else {
      const v = voice(E, 'shot', t, 0.5, pan, 0.1, 0.3); if (!v) return;
      pluck(E, v.o, mtof(pick([72, 76, 79])) * k, v.t, 0.1, 0.2, 5, 1);
    }
  },
  hit(E, ev, t) { // tick
    const v = voice(E, 'hit', t, 0.6, panX(ev.x), 0.03, 0.1); if (!v) return; const o = v.o; t = v.t; const k = vary(150);
    tick(E, o, t, 0.14, 2100 * k);
    whoosh(E, o, t, 0.03, 0.08, 4000 * k, 2500, 1, 'highpass', 0.001);
  },
  burst(E, ev, t) { // thump
    const big = ev.kind === 'catapult';
    const v = voice(E, 'burst', t, 0.65, panX(ev.x), 0.25, 0.7); if (!v) return; const o = v.o; t = v.t; const k = vary(100);
    drum(E, o, t, big ? 0.42 : 0.32, { f0: (big ? 100 : 130) * k, f1: 38, dec: big ? 0.45 : 0.3, click: 0.7, cf: 1100 });
    whoosh(E, o, t, big ? 0.45 : 0.3, 0.14, 2600 * k, 250, 0.8, 'lowpass', 0.004);
    if (big) crackle(E, o, t + 0.03, 0.12, 6, 0.3, 1200, 1.5); // pebbles
  },
  armor(E, ev, t) { // metal clink
    const v = voice(E, 'armor', t, 0.75, panX(ev.x), 0.12, 0.25); if (!v) return; const o = v.o; t = v.t;
    bell(E, o, rnd(1800, 2200), t, 0.08, { ratio: 2.76, index: 2, dec: 0.18, idec: 0.03 });
    bell(E, o, rnd(3100, 3500), t + 0.006, 0.035, { ratio: 1.41, index: 1.5, dec: 0.12, idec: 0.02 });
    whoosh(E, o, t, 0.03, 0.07, 5000, 3500, 1, 'highpass', 0.001);
  },
  zap(E, ev, t) { // a laser zap, then the top floor crumbles off
    const v = voice(E, 'zap', t, 0.7, panX(Number.isFinite(ev.tx) ? ev.tx : ev.x), 0.3, 1.1); if (!v) return; const o = v.o; t = v.t;
    const s = glide(E, o, 'sawtooth', 2600, 170, t, 0.22, 0.09, 0.002);
    const fm = osc(E, 'square', 90, t, t + 0.25); fm.connect(gain(E, 500, s.frequency));
    glide(E, o, 'square', 1700, 120, t, 0.2, 0.035, 0.002);
    crackle(E, o, t + 0.16, 0.2, 14, 0.45, 650, 1.4);
    drum(E, o, t + 0.2, 0.26, { f0: 120, f1: 50, dec: 0.25, click: 0.7, cf: 1200 });
    drum(E, o, t + 0.42, 0.14, { f0: 150, f1: 70, dec: 0.15, click: 0.6, cf: 1500 });
    whoosh(E, o, t + 0.18, 0.35, 0.09, 1500, 300, 0.8, 'lowpass', 0.01);
  },
  kill(E, ev, t) { // pop + a tiny coin blip
    if (ev.boss || ev.kind === 'mothership') return SFX.bossKill(E, ev, t);
    const v = voice(E, 'kill', t, 0.9, panX(ev.x), 0.15, 0.45); if (!v) return; const o = v.o; t = v.t; const k = vary(120);
    const pk = ev.kind === 'runner' ? 1.3 : ev.kind === 'tank' ? 0.7 : 1;
    glide(E, o, 'sine', 320 * k * pk, 980 * k * pk, t, 0.06, 0.22, 0.002);
    whoosh(E, o, t, 0.06, 0.12, 3000 * k, 1200, 1, 'bandpass', 0.002);
    const c = mtof(pick([91, 93])) * vary(8);
    const b1 = osc(E, 'triangle', c, t + 0.07, t + 0.2); b1.frequency.setValueAtTime(c * 1.335, t + 0.11);
    const bg = gain(E, 0, o); ad(bg.gain, t + 0.07, 0.05, 0.002, 0.12); b1.connect(bg); E.gc(bg, t + 0.22);
    if (ev.kind === 'tank') bell(E, o, rnd(900, 1100), t + 0.01, 0.04, { ratio: 2.76, index: 2, dec: 0.3, idec: 0.04 });
    if (ev.kind === 'zapper') crackle(E, o, t, 0.1, 7, 0.18, 4500, 0.8); // a fizz of sparks
  },
  bossKill(E, ev, t) { // the Mothership blows up, then a fanfare stinger
    const v = voice(E, 'bossKill', t, 0.8, panX(ev.x) * 0.5, 0.45, 4.5); if (!v) return; const o = v.o; t = v.t;
    duck(E, 0.3, t, 3.2);
    glide(E, o, 'sine', 95, 26, t, 1.5, 0.5, 0.004);
    whoosh(E, o, t, 1.6, 0.3, 3500, 120, 0.7, 'lowpass', 0.005);
    crackle(E, o, t + 0.1, 0.18, 30, 1.2, 900, 1.2);
    drum(E, o, t + 0.35, 0.3, { f0: 90, f1: 35, dec: 0.6, click: 0.6 });
    const f = t + 1.1;
    brass(E, o, [67, 64].map(mtof), f, 0.1, 0.055); brass(E, o, [67, 64].map(mtof), f + 0.14, 0.1, 0.055);
    brass(E, o, [72, 76, 79, 84].map(mtof), f + 0.28, 1, 0.055);
    sparkleRun(E, o, f + 0.28, 0.05, 0.05, [84, 88, 91, 96, 100]);
    crackle(E, o, f + 0.28, 0.08, 18, 0.8, 6000, 0.7); // confetti
  },
  leak(E, ev, t) { // alarm donk
    const v = voice(E, 'leak', t, 0.7, panX(ev.x), 0.25, 1.6); if (!v) return; const o = v.o; t = v.t;
    const heavy = (Number(ev.hearts) || 1) > 1;
    duck(E, heavy ? 0.45 : 0.7, t, heavy ? 1.6 : 0.7);
    const notes = heavy ? [[60, 0], [57, 0.22], [60, 0.5], [57, 0.72]] : [[67, 0], [64, 0.2]];
    for (const [m, dt] of notes) {
      pluck(E, o, mtof(m), t + dt, heavy ? 0.16 : 0.13, 0.25, 3, 3, 'square');
      glide(E, o, 'sine', mtof(m + 12), mtof(m), t + dt, 0.16, 0.12, 0.002); // the "donk"
    }
    drum(E, o, t, 0.35, { f0: 95, f1: 40, dec: 0.4, click: 0.5 });
    if (heavy) { drum(E, o, t + 0.5, 0.4, { f0: 80, f1: 32, dec: 0.6 }); glide(E, o, 'sawtooth', 700, 260, t + 0.9, 0.5, 0.04, 0.02); }
  },
  win(E, ev, t) { // party popper and confetti (the fanfare is in the music)
    const v = voice(E, 'win', t, 0.75, 0, 0.3, 1.4); if (!v) return; const o = v.o; t = v.t;
    whoosh(E, o, t, 0.06, 0.3, 3000, 1500, 0.8, 'bandpass', 0.001);
    glide(E, o, 'sine', 600, 2400, t + 0.02, 0.25, 0.05, 0.01);
    crackle(E, o, t + 0.05, 0.09, 26, 1.1, 5500, 0.7);
  },
  lose(E, ev, t) { // the keep topples (the sad trombone is in the music)
    const v = voice(E, 'lose', t, 0.75, 0, 0.3, 2); if (!v) return; const o = v.o; t = v.t;
    duck(E, 0.5, t, 0.8);
    whoosh(E, o, t, 0.6, 0.12, 1800, 300, 0.9, 'bandpass', 0.05);
    for (const [dt, f] of [[0.2, 110], [0.42, 90], [0.6, 75]]) drum(E, o, t + dt, 0.35, { f0: f, f1: 35, dec: 0.4, click: 0.7, cf: 1000 });
    crackle(E, o, t + 0.2, 0.16, 20, 0.9, 700, 1.3);
  },
};

const UI = {
  click(E, t) { const v = voice(E, 'click', t, 0.7, 0, 0.02, 0.08); if (!v) return; tick(E, v.o, v.t, 0.2, 1500); whoosh(E, v.o, v.t, 0.02, 0.05, 4000, 3000, 1, 'highpass', 0.001); },
  pick(E, t) { // a card lifts off the belt
    const v = voice(E, 'pick', t, 0.8, 0, 0.15, 0.4); if (!v) return;
    glide(E, v.o, 'sine', 420, 880, v.t, 0.08, 0.16, 0.004);
    whoosh(E, v.o, v.t, 0.1, 0.05, 900, 3000, 1.2, 'bandpass', 0.02);
    glock(E, v.o, mtof(88), v.t + 0.03, 0.03);
  },
  deny(E, t) {
    const v = voice(E, 'deny', t, 0.5, 0, 0.05, 0.35); if (!v) return;
    pluck(E, v.o, mtof(52), v.t, 0.2, 0.12, 3, 1, 'triangle'); pluck(E, v.o, mtof(48), v.t + 0.11, 0.2, 0.16, 3, 1, 'triangle');
  },
  hover(E, t) { const v = voice(E, 'hover', t, 0.5, 0, 0, 0.05); if (!v) return; tick(E, v.o, v.t, 0.09, 2600); },
  open(E, t) {
    const v = voice(E, 'open', t, 0.75, 0, 0.2, 0.6); if (!v) return;
    whoosh(E, v.o, v.t, 0.18, 0.06, 1200, 4000, 1.2, 'bandpass', 0.05);
    marimba(E, v.o, mtof(84), v.t + 0.02, 0.1, 0.4); marimba(E, v.o, mtof(91), v.t + 0.09, 0.1, 0.5);
  },
  close(E, t) {
    const v = voice(E, 'close', t, 0.75, 0, 0.2, 0.6); if (!v) return;
    whoosh(E, v.o, v.t, 0.16, 0.05, 3500, 1200, 1.2, 'bandpass', 0.04);
    marimba(E, v.o, mtof(91), v.t + 0.02, 0.1, 0.4); marimba(E, v.o, mtof(84), v.t + 0.09, 0.1, 0.5);
  },
  tick(E, t) { // the countdown to the next wave
    const v = voice(E, 'tick', t, 0.7, 0, 0.1, 0.3); if (!v) return;
    tick(E, v.o, v.t, 0.18, 1250); marimba(E, v.o, mtof(84), v.t, 0.05, 0.2);
  },
};

// Events that also move the music.
const EVENT_PHASE = { waveEnd: 'break', win: 'won', lose: 'lost' };
function eventPhase(ev) { return ev.type === 'waveStart' ? (ev.boss ? 'boss' : 'wave') : EVENT_PHASE[ev.type]; }

function dispatch(E, ev, t, sounds) {
  if (ev.type === 'waveStart') { waveNo = Number(ev.wave) || waveNo; E.waveNo = waveNo; }
  const p = eventPhase(ev); if (p) goPhase(p);
  if (!sounds) return;
  const f = SFX[ev.type];
  if (f && ev.type !== 'bossKill') f(E, ev, t);
}

// ---------------------------------------------------------------- the live engine and the public API
let E = null; // the live engine, made by init()
let timer = 0;
let want = null; // the phase the page asked for (kept from before init)
let waveNo = 1;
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
      E.waveNo = waveNo;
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
        try {
          if (E) dispatch(E, ev, t, sounds);
          else { if (ev.type === 'waveStart') waveNo = Number(ev.wave) || waveNo; const p = eventPhase(ev); if (p) want = p; }
        } catch { /* skip a bad event */ }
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
  const [kind, arg, arg2] = name.split(':');
  if (kind === 'music') { X.waveNo = 6; setPhase(X, arg, 0); musicTick(X, sec); ambTick(X, sec); return; }
  if (kind === 'amb') { setAmb(X, arg, 0); ambTick(X, sec); return; }
  if (kind === 'ui') { if (UI[arg]) UI[arg](X, 0.02); return; }
  if (kind === 'stress') { // a busy late wave: every frame brings a handful of shots, hits and kills
    X.waveNo = 8; setPhase(X, 'wave', 0); musicTick(X, sec); ambTick(X, sec);
    let f = 0;
    for (let t = 0.02; t < sec - 0.5; t += 1 / 60, f++) {
      const evs = [];
      for (let i = 0; i < 3; i++) evs.push({ type: 'shoot', kind: 'ballista', lvl: 1 + (i % 3), x: rnd(0, 12) });
      if (f % 2 === 0) evs.push({ type: 'shoot', kind: 'cannon', lvl: 2, x: rnd(0, 12) });
      if (f % 3 === 0) evs.push({ type: 'shoot', kind: 'catapult', lvl: 1, x: rnd(0, 12) });
      for (let i = 0; i < 4; i++) evs.push({ type: 'hit', x: rnd(0, 12) });
      for (let i = 0; i < 2; i++) evs.push({ type: 'kill', kind: pick(['scout', 'runner', 'tank', 'zapper']), x: rnd(0, 12) });
      if (f % 3 === 0) evs.push({ type: 'burst', kind: pick(['cannon', 'catapult']), x: rnd(0, 12) });
      if (f % 4 === 0) evs.push({ type: 'armor', x: rnd(0, 12) }, { type: 'spawn', kind: 'runner', x: 0 });
      if (f % 20 === 0) evs.push({ type: 'leak', hearts: 1, x: 12 }, { type: 'zap', x: 5, tx: 6 }, { type: 'place', kind: 'cannon', height: 1 + (f % 7), x: 6 }, { type: 'arrive', kind: 'roof' });
      for (const ev of evs) SFX[ev.type](X, ev, t);
    }
    return;
  }
  const n = Number(arg);
  const boss = arg === 'boss' || arg === 'mothership';
  const ev = { type: kind, kind: arg, x: 6, y: 4, tx: 6, ty: 4, id: 3, wave: 4, lvl: Number(arg2) || n || 1, height: n || 3, hearts: n || 1, boss };
  if (SFX[kind]) SFX[kind](X, ev, 0.02);
}

// Start the context on the first gesture by ourselves too, so sound works even if the page forgets.
try {
  if (typeof window !== 'undefined' && window.addEventListener) {
    const first = () => {
      audio.init();
      if (E && (E.ctx.state === 'running' || prefs.muted)) for (const n of ['pointerdown', 'keydown', 'touchend']) window.removeEventListener(n, first, true);
    };
    for (const n of ['pointerdown', 'keydown', 'touchend']) window.addEventListener(n, first, true);
  }
} catch { /* ignore */ }
