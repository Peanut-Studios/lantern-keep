// Dice Siege: sound and music. Dice and chips are Kenney Casino Audio samples (CC0, game/assets/audio);
// everything else (the music, the ambience, monsters, shots, hands, bosses) is synthesized with the Web Audio API.
//
// Public API (the page calls these; none of them ever throws, and all of them are silent
// no-ops until init() has run from a user gesture):
//   audio.init()           create or resume the AudioContext and start loading the samples. Call from any
//                          click or key; safe to repeat. (This module also calls it by itself on the first
//                          pointerdown/keydown.) Until a sample has loaded (or if it never does: old Safari has
//                          no Ogg), its sound falls back to a synthesized version.
//   audio.handle(events)   play one frame's rules events (GAME.md "Code contract"). The events also
//                          move the music: waveStart -> 'wave' (or 'boss' when ev.boss), waveEnd -> 'break',
//                          win -> 'won', lose -> 'lost'.
//   audio.phase(name)      'title' | 'break' | 'wave' | 'boss' | 'won' | 'lost': crossfade music and ambience.
//   audio.ui(name)         'click' | 'pick' (grabbing a die) | 'deny' | 'hover' | 'open' | 'close' | 'tick' (countdown)
//                          | 'roll' (the roll button).
//   audio.setVolume(v)     master volume 0..1. audio.volume reads it back.
//   audio.muted, audio.toggleMute()   (toggleMute returns the new state). Volume and mute are saved
//                          in localStorage 'dice-siege.audio'.
// Test hook: audio._renderTest(name, seconds) loads the samples into an OfflineAudioContext, renders one
// sound or a few seconds of a music phase, and resolves { name, seconds, peak, rms, rawPeak, rawRms, nonFinite,
// samples } (raw = before the limiter; samples = sample voices used, 0 means the synthesized fallback played).
// Names: 'music:<phase>', 'amb:<phase>', 'ui:<name>', '<event>[:<arg>[:<arg2>]]' where arg is the face (shoot),
// the tier (merge, drain), the hand kind (hand), the monster kind (kill, spawn), the hearts (leak), the chain
// length (bolt), the level (powerUp), the amount (chips), the bonus (waveEnd) or 'boss'
// (e.g. 'shoot:3', 'shoot:2:4', 'merge:5', 'hand:five', 'kill:ghost', 'kill:boss', 'waveStart:boss', 'leak:5'),
// and 'stress' (a busy late wave: dozens of shots, hits, kills and chips a second over the wave music).
//
// Signal flow: voices -> sfx bus / music decks / ambience bus -> mix -> compressor -> soft clipper
// -> volume -> speakers, plus a send into a convolver whose impulse response is generated here
// (a smoky lounge). Music is scheduled one bar ahead on the AudioContext clock by a lookahead timer.
// The band is a spooky swing combo in D minor, swung eighths: walking upright bass, brushed drums and ride,
// vibraphone and organ comping, a theremin and a Harmon-muted trumpet up front, with written heads and
// improvised choruses so a 6 minute run keeps changing. Title and break lounge along; waves are a faster
// minor blues; bosses bring church organ, timpani and a tolling bell; a win hits the jackpot; a loss gets the
// sad trombone. Under it all: casino murmur, chip clatter, a far slot machine, thunder and an owl.

const STORE = 'dice-siege.audio';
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
function panX(x) { return Number.isFinite(x) ? clamp(x / 4.6, -1, 1) * 0.6 : 0; } // table x (-4.3..4.3) -> stereo
function slotX(s) { const n = Number(s); return Number.isFinite(n) ? ((n % 5) - 2) * 1.25 : 0; }
function evX(ev) { return Number.isFinite(ev.x) ? ev.x : slotX(ev.slot != null ? ev.slot : ev.to); }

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

// ---------------------------------------------------------------- samples (Kenney Casino Audio, CC0)
const SAMPLE_SET = { dieThrow: 3, diceThrow: 4, dieShuffle: 3, dieGrab: 2, chipLay: 3, chipsStack: 6, chipsCollide: 4, chipsHandle: 6 };
let rawP = null; // one fetch of the encoded files, shared by every context that decodes them

function fetchRaw() {
  if (rawP) return rawP;
  rawP = (async () => {
    const out = {}; let got = 0;
    if (typeof fetch !== 'function') return out;
    const jobs = [];
    for (const [name, n] of Object.entries(SAMPLE_SET)) {
      out[name] = [];
      for (let i = 1; i <= n; i++) {
        jobs.push((async () => {
          try {
            const r = await fetch(new URL(`../assets/audio/${name}${i}.ogg`, import.meta.url));
            if (!r.ok) return;
            out[name][i - 1] = await r.arrayBuffer(); got++;
          } catch { /* missing file or no network: that sound stays synthesized */ }
        })());
      }
    }
    await Promise.all(jobs);
    if (!got) rawP = null; // nothing came: let a later init try again
    return out;
  })();
  return rawP;
}

function decode(ctx, ab) {
  return new Promise((res) => {
    try {
      const p = ctx.decodeAudioData(ab.slice(0), (b) => res(b || null), () => res(null));
      if (p && p.catch) p.catch(() => res(null));
    } catch { res(null); }
  });
}

// Decode every sample for one context: { name: [AudioBuffer] } (failures are simply left out).
async function loadSamples(ctx) {
  const out = {};
  try {
    const raw = await fetchRaw();
    await Promise.all(Object.entries(raw).map(async ([name, list]) => {
      const bufs = await Promise.all(Array.from(list, (ab) => (ab ? decode(ctx, ab) : null)));
      out[name] = bufs.filter(Boolean);
    }));
  } catch { /* no samples */ }
  return out;
}

// Play a random variant (never the same one twice running) with a little pitch and level variation.
// Returns false when the sample is not loaded, so the caller can play its synthesized stand-in.
function sample(E, dest, name, t, vol, o = {}) {
  const list = E.samples[name]; if (!list || !list.length) return false;
  let i = Math.floor(Math.random() * list.length);
  if (list.length > 1 && i === E.lastVar[name]) i = (i + 1 + Math.floor(Math.random() * (list.length - 1))) % list.length;
  E.lastVar[name] = i;
  const buf = list[i];
  const rate = (o.rate || 1) * vary(o.cents == null ? 70 : o.cents);
  const s = E.ctx.createBufferSource(); s.buffer = buf; s.playbackRate.value = rate;
  let node = s;
  if (o.lp) { const f = filt(E, 'lowpass', o.lp, 0.7); node.connect(f); node = f; }
  if (o.hp) { const f = filt(E, 'highpass', o.hp, 0.7); node.connect(f); node = f; }
  const v = vol * rnd(0.82, 1);
  const g = gain(E, v, dest); node.connect(g);
  const full = (buf.duration - (o.off || 0)) / rate; const dur = o.dur ? Math.min(o.dur, full) : full;
  if (o.dur && o.dur < full) { g.gain.setValueAtTime(v, t + Math.max(0, dur - 0.08)); g.gain.linearRampToValueAtTime(0, t + dur); }
  s.start(t, o.off || 0); s.stop(t + dur + 0.02);
  E.gc(g, t + dur + 0.1);
  E.sampled++;
  return true;
}

// ---------------------------------------------------------------- instruments
// FM bell: vibes overtone, coins and metal (inharmonic ratios).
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
const coin = (E, d, t, v) => bell(E, d, rnd(2300, 2700), t, v, { ratio: 2.41, index: 1.8, dec: 0.22, idec: 0.04 });

// Vibraphone: a sine bar with a mallet knock, through a motor tremolo.
function vibes(E, dest, f, t, vol, dur = 1.2) {
  const dec = clamp(dur * 1.6, 0.5, 2.4); const end = t + dec + 0.05;
  const trem = gain(E, 1, dest);
  const lfo = osc(E, 'sine', 5.2, t, end); const ld = gain(E, 0.3); lfo.connect(ld); ld.connect(trem.gain);
  const c = osc(E, 'sine', f, t, end); const g = gain(E, 0, trem); ad(g.gain, t, vol, 0.003, dec); c.connect(g);
  const h = osc(E, 'sine', f * 3.98, t, t + 0.25); const hg = gain(E, 0, trem); ad(hg.gain, t, vol * 0.22, 0.001, 0.12); h.connect(hg);
  E.gc(trem, end);
}
const vibesI = (E, d, f, t, v, dur) => vibes(E, d, f, t, v, dur || 0.5);
function vibesChord(E, dest, notes, t, vol, dur = 0.8) { notes.forEach((m, j) => vibes(E, dest, mtof(m), t + j * 0.006, vol, dur)); }

// Upright bass: a plucked triangle with a closing filter, a sine body and a finger thump.
function upright(E, dest, f, t, vol, dur = 0.5) {
  const dec = clamp(dur * 1.1, 0.2, 0.9); const end = t + dec + 0.06;
  const s = osc(E, 'triangle', f * 1.012, t, end); s.frequency.exponentialRampToValueAtTime(f, t + 0.035);
  const lp = filt(E, 'lowpass', f * 6, 1.4);
  lp.frequency.setValueAtTime(Math.min(f * 9, 3000), t); lp.frequency.exponentialRampToValueAtTime(f * 2.2, t + 0.16);
  const g = gain(E, 0, dest); ad(g.gain, t, vol, 0.004, dec); s.connect(lp); lp.connect(g);
  const sub = osc(E, 'sine', f, t, end); const sg = gain(E, 0, dest); ad(sg.gain, t, vol * 0.75, 0.008, dec * 0.9); sub.connect(sg);
  const n = noise(E, t, t + 0.05); const bp = filt(E, 'bandpass', 260, 1.3); const ng = gain(E, 0, dest);
  ad(ng.gain, t, vol * 0.45, 0.001, 0.03); n.connect(bp); bp.connect(ng);
  E.gc(g, end); E.gc(sg, end); E.gc(ng, t + 0.07);
}

// Theremin: a sine that slides in from the last note, with a slow, wide vibrato.
function theremin(E, dest, f, t, vol, dur, from) {
  const hold = Math.max(0.1, dur * 0.94); const end = t + hold + 0.4;
  const s = osc(E, 'sine', f, t, end);
  if (from && Math.abs(Math.log2(from / f)) < 1) { s.frequency.setValueAtTime(from, t); s.frequency.exponentialRampToValueAtTime(f, t + 0.09); }
  const s2 = osc(E, 'triangle', f * 2, t, end); // a touch of edge
  const lfo = osc(E, 'sine', rnd(5.2, 6.2), t, end); const dep = gain(E, 0);
  dep.gain.setValueAtTime(f * 0.004, t); dep.gain.linearRampToValueAtTime(f * 0.022, t + Math.min(0.45, hold));
  lfo.connect(dep); dep.connect(s.frequency);
  const g = gain(E, 0, dest); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.06);
  g.gain.setTargetAtTime(0, t + hold, 0.08);
  s.connect(g); const g2 = gain(E, 0.06, g); s2.connect(g2);
  E.gc(g, end);
}
const thereminI = (E, d, f, t, v, dur, from) => theremin(E, d, f, t, v, dur || 0.3, from);

// Harmon-muted trumpet: a saw through a pinched, nasal band, a breathy attack and a late vibrato.
function trumpet(E, dest, f, t, vol, dur) {
  const hold = Math.max(0.07, (dur || 0.3) * 0.86); const end = t + hold + 0.2;
  const s = osc(E, 'sawtooth', f * 0.985, t, end); s.frequency.exponentialRampToValueAtTime(f, t + 0.03);
  const lfo = osc(E, 'sine', 5.4, t, end); const dep = gain(E, 0);
  dep.gain.setValueAtTime(0, t); dep.gain.linearRampToValueAtTime(f * 0.009, t + Math.min(0.4, hold)); lfo.connect(dep); dep.connect(s.frequency);
  const lp = filt(E, 'lowpass', f * 3, 1.2);
  lp.frequency.setValueAtTime(f * 1.6, t); lp.frequency.exponentialRampToValueAtTime(Math.min(f * 7, 9000), t + 0.04); lp.frequency.exponentialRampToValueAtTime(Math.min(f * 4, 6000), t + hold);
  const bp = filt(E, 'bandpass', 1700, 1.4);
  const g = gain(E, 0, dest); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.018);
  g.gain.setTargetAtTime(vol * 0.75, t + 0.03, 0.08); g.gain.setTargetAtTime(0, t + hold, 0.035);
  s.connect(lp); lp.connect(bp); bp.connect(g); lp.connect(gain(E, 0.25, g));
  E.gc(g, end);
}
const trumpetI = (E, d, f, t, v, dur) => trumpet(E, d, f, t, v, dur);

// Organ: sine drawbars (ratio, level) with a Leslie-ish vibrato. Church stops for the bosses.
const DRAWBAR = [[1, 1], [2, 0.55], [3, 0.35], [4, 0.22], [8, 0.08]];
const CHURCH = [[0.5, 0.55], [1, 1], [2, 0.75], [3, 0.4], [4, 0.45], [6, 0.16], [8, 0.14]];
function organ(E, dest, freqs, t, dur, vol, o = {}) {
  const stops = o.stops || DRAWBAR; const att = o.att || 0.012; const rel = o.rel || 0.09;
  const hold = t + Math.max(att, dur); const end = hold + rel + 0.05;
  const g = gain(E, 0, dest);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + att);
  g.gain.setValueAtTime(vol, hold); g.gain.linearRampToValueAtTime(0, hold + rel);
  const lp = filt(E, 'lowpass', o.cut || 3800, 0.5, g);
  const lfo = osc(E, 'sine', o.leslie || 6.3, t, end); const ld = gain(E, o.vib == null ? 8 : o.vib); lfo.connect(ld);
  const norm = 1 / Math.sqrt(freqs.length);
  for (const f of freqs) {
    for (const [r, a] of stops) {
      if (f * r > 9000) continue;
      const s = osc(E, 'sine', f * r, t, end); s.detune.value = rnd(-3, 3); ld.connect(s.detune);
      s.connect(gain(E, a * norm, lp));
    }
  }
  E.gc(g, end);
}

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
const kick = (E, d, t, v) => drum(E, d, t, v, { f0: 120, f1: 46, dec: 0.32, click: 0.25, cf: 1400, drop: 0.08 });
const tom = (E, d, t, v, f = 200) => drum(E, d, t, v, { f0: f, f1: f * 0.6, dec: 0.3, click: 0.35, cf: 1300 });
// Timpani: a pitched drum with a long ring and a fifth above.
function timp(E, d, t, v, f) {
  drum(E, d, t, v, { f0: f * 1.06, f1: f, dec: 1.3, click: 0.3, cf: 500, drop: 0.07 });
  const s = osc(E, 'sine', f * 1.5, t, t + 0.9); const g = gain(E, 0, d); ad(g.gain, t, v * 0.25, 0.004, 0.8); s.connect(g); E.gc(g, t + 0.95);
}

// Snare: a band of noise and a short body tone.
function snare(E, dest, t, vol, bright = 1) {
  const n = noise(E, t, t + 0.2); const bp = filt(E, 'bandpass', 1900 * bright, 0.7);
  const g = gain(E, 0, dest); ad(g.gain, t, vol, 0.001, 0.13); n.connect(bp); bp.connect(g);
  const s = osc(E, 'triangle', 230, t, t + 0.1); s.frequency.exponentialRampToValueAtTime(170, t + 0.06);
  const sg = gain(E, 0, dest); ad(sg.gain, t, vol * 0.6, 0.001, 0.07); s.connect(sg);
  E.gc(g, t + 0.22); E.gc(sg, t + 0.12);
}
// Brushes: a slow swish across the head, and a softer slap.
function brush(E, dest, t, vol, dur = 0.5) {
  const n = noise(E, t, t + dur + 0.05); const bp = filt(E, 'bandpass', 3800, 0.6);
  bp.frequency.setValueAtTime(2600, t); bp.frequency.linearRampToValueAtTime(5200, t + dur);
  const g = gain(E, 0, dest); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + dur * 0.45); g.gain.linearRampToValueAtTime(0, t + dur);
  n.connect(bp); bp.connect(g); E.gc(g, t + dur + 0.06);
}
function brushSlap(E, dest, t, vol) {
  const n = noise(E, t, t + 0.25); const bp = filt(E, 'bandpass', 2600, 0.5);
  const g = gain(E, 0, dest); ad(g.gain, t, vol, 0.006, 0.2); n.connect(bp); bp.connect(g); E.gc(g, t + 0.26);
}
// Closed hat / foot chick: very short high noise.
function hat(E, dest, t, vol, dec = 0.035, f = 7500) {
  const n = noise(E, t, t + dec + 0.03); const hp = filt(E, 'highpass', f, 0.7);
  const g = gain(E, 0, dest); ad(g.gain, t, vol, f < 7000 ? 0.008 : 0.001, dec); n.connect(hp); hp.connect(g);
  E.gc(g, t + dec + 0.04);
}
// Ride cymbal: a metallic ping over a sizzle.
function ride(E, dest, t, vol) {
  bell(E, dest, rnd(3050, 3150), t, vol * 0.35, { ratio: 1.47, index: 2.4, dec: 0.5, idec: 0.05 });
  hat(E, dest, t, vol, 0.3, 6200);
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

// Filtered noise sweep: whooshes, puffs, cymbal swells.
function whoosh(E, dest, t, dur, vol, f0, f1, q = 1, type = 'bandpass', a = 0.02, buf) {
  const n = noise(E, t, t + dur + 0.05, buf);
  const b = filt(E, type, f0, q); b.frequency.setValueAtTime(f0, t); b.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = gain(E, 0, dest); ad(g.gain, t, vol, a, dur - a);
  n.connect(b); b.connect(g);
  E.gc(g, t + dur + 0.05);
}
const crash = (E, d, t, v, dur = 1.1) => whoosh(E, d, t, dur, v, 8000, 4500, 0.5, 'highpass', 0.002);

// Crumble / rattle / crackle: one noise source gated into n tiny clicks.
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

// A die clacking on wood or felt: a knock, a click and a soft thud.
function clack(E, o, t, vol, f = 1500) {
  whoosh(E, o, t, 0.05, vol * 0.7, f * 1.9, f * 1.6, 6, 'bandpass', 0.001);
  tick(E, o, t, vol * 0.6, f);
  drum(E, o, t, vol * 0.5, { f0: 190, f1: 110, dec: 0.08, click: 0.3, cf: 1800 });
}
// Dice tumbling across felt (the synthesized stand-in for the throw samples).
function tumble(E, o, t, vol, n = 5) {
  let dt = 0; let gap = 0.12;
  for (let i = 0; i < n; i++) { clack(E, o, t + dt, vol * (1 - i * 0.13), rnd(1200, 1900)); dt += gap; gap *= 0.72; }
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
// Slot machine jackpot bell: two metal tones hammered fast.
function jackpotBell(E, o, t, dur, vol) {
  for (let k = 0, at = t; at < t + dur; k++, at += 0.055) {
    bell(E, o, k % 2 ? 1480 : 1245, at, vol * (1 - 0.4 * ((at - t) / dur)), { ratio: 2.76, index: 1.6, dec: 0.12, idec: 0.03 });
  }
}

// Croupier whistle: a sine with a fast pea-rattle wobble and a breath of noise.
function whistle(E, dest, t, dur, vol, f = 2900) {
  const end = t + dur + 0.05;
  const s = osc(E, 'sine', f, t, end); const lfo = osc(E, 'sine', 34, t, end); const dep = gain(E, f * 0.035); lfo.connect(dep); dep.connect(s.frequency);
  const g = gain(E, 0, dest);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.012); g.gain.setValueAtTime(vol, t + dur - 0.02); g.gain.linearRampToValueAtTime(0, t + dur);
  s.connect(g);
  whoosh(E, dest, t, dur, vol * 0.25, f, f, 3, 'bandpass', 0.01);
  E.gc(g, end);
}

// Thunder: brown noise that swells, rolls and grumbles away.
function thunder(E, dest, t, vol, dur = 3, crack = false) {
  const end = t + dur + 0.1;
  const src = noise(E, t, end, E.brown); const lp = filt(E, 'lowpass', 600, 0.7);
  lp.frequency.setValueAtTime(crack ? 1600 : 700, t); lp.frequency.exponentialRampToValueAtTime(110, t + dur);
  const g = gain(E, 0, dest); g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + (crack ? 0.03 : rnd(0.15, 0.4)));
  let at = t + 0.4;
  while (at < t + dur * 0.7) { g.gain.setTargetAtTime(vol * rnd(0.35, 0.95), at, 0.12); at += rnd(0.25, 0.6); }
  g.gain.setTargetAtTime(0, at, dur * 0.12);
  src.connect(lp); lp.connect(g);
  if (crack) crackle(E, dest, t, vol * 0.5, 18, 0.35, 900, 0.7);
  E.gc(g, end);
}

// Owl: a soft hoo, hoo-hoo, hooo, somewhere off to one side.
function hoot(E, dest, f, t, dur, vol) {
  const end = t + dur + 0.1;
  const s = osc(E, 'sine', f * 1.05, t, end); s.frequency.exponentialRampToValueAtTime(f * 0.93, t + dur);
  const g = gain(E, 0, dest); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + dur * 0.3); g.gain.linearRampToValueAtTime(0, t + dur);
  s.connect(g);
  whoosh(E, dest, t, dur, vol * 0.12, f * 2, f * 1.8, 4, 'bandpass', dur * 0.3);
  E.gc(g, end);
}
function owl(E, t) {
  const p = panner(E, pick([-1, 1]) * rnd(0.5, 0.9), E.ambBus); p.connect(gain(E, 0.5, E.verbIn));
  const f = rnd(340, 420); const v = rnd(0.05, 0.08);
  hoot(E, p, f, t, 0.4, v); hoot(E, p, f, t + 0.62, 0.15, v * 0.8); hoot(E, p, f * 1.02, t + 0.8, 0.15, v * 0.85); hoot(E, p, f * 0.98, t + 1.02, 0.6, v);
  E.gc(p, t + 1.8);
}

// A faraway slot machine paying out.
function farSlot(E, t) {
  const p = panner(E, rnd(-0.9, 0.9), E.ambBus); const lp = filt(E, 'lowpass', 2400, 0.7, p); p.connect(gain(E, 0.6, E.verbIn));
  const base = pick([74, 76, 79]);
  [0, 4, 7, 12].forEach((s, i) => bell(E, lp, mtof(base + s), t + i * 0.09, 0.03, { ratio: 3.5, index: 0.9, dec: 0.4, idec: 0.05 }));
  if (Math.random() < 0.5) jackpotBell(E, lp, t + 0.4, 0.5, 0.012);
  E.gc(p, t + 1.5);
}

// Chips clattering at another table.
function clatter(E, t) {
  const p = panner(E, rnd(-0.9, 0.9), E.ambBus); p.connect(gain(E, 0.45, E.verbIn));
  const name = pick(['chipsCollide', 'chipsHandle', 'chipLay', 'chipsStack']);
  if (!sample(E, p, name, t, rnd(0.05, 0.09), { lp: 2600, rate: rnd(0.9, 1.05) })) crackle(E, p, t, 0.03, 6, 0.25, 3000, 0.8);
  E.gc(p, t + 1.2);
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

// Impulse response: a short pre-delay, a few early reflections, then a warm, medium tail (a velvet lounge).
function makeIR(ctx, sec) {
  const sr = ctx.sampleRate; const len = Math.max(2, Math.floor(sr * sec)); const pre = Math.floor(sr * 0.018);
  const buf = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch); let lp = 0;
    for (let i = pre; i < len; i++) {
      const x = (i - pre) / (len - pre);
      const a = 0.25 + 0.6 * x; // darker as it decays
      lp += (1 - a) * (Math.random() * 2 - 1 - lp);
      d[i] = lp * Math.pow(1 - x, 1.6) * Math.exp(-x * 3);
    }
    for (let k = 0; k < 7; k++) { const i = pre + Math.floor(sr * rnd(0.004, 0.06)); if (i < len) d[i] += rnd(-0.4, 0.4) * (1 - k / 9); }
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
  const E = { ctx, offline: !!opt.offline, lim: {}, ends: [], trash: [], bars: {}, deck: null, phase: null, amb: null, nx: {}, waveNo: 1, samples: {}, lastVar: {}, sampled: 0 };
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
  // Reverb: a send bus, high-passed so the bass and kick stay dry.
  E.verbIn = gain(E, 1);
  const hp = filt(E, 'highpass', 280, 0.5); const conv = ctx.createConvolver(); conv.buffer = makeIR(ctx, 1.9);
  const ret = gain(E, 0.5, E.mix);
  E.verbIn.connect(hp); hp.connect(conv); conv.connect(ret);
  E.sfx = gain(E, 0.8, E.mix);
  E.duck = gain(E, 1, E.mix);
  E.music = gain(E, 0.42, E.duck);
  E.ambBus = gain(E, 0.42, E.mix);
  makeDraft(E); makeCrowd(E);
  return E;
}

// ---------------------------------------------------------------- ambience: crowd, draft, clatter, thunder, owl
// A cold draft under the door (loud when things go badly).
function makeDraft(E) {
  const t = E.ctx.currentTime;
  const src = E.ctx.createBufferSource(); src.buffer = E.brown; src.loop = true; src.start(t);
  const bp = filt(E, 'bandpass', 700, 0.7);
  const l1 = osc(E, 'sine', 0.061, t, t + 1e6); l1.connect(gain(E, 300, bp.frequency));
  const gust = gain(E, 0.55);
  const l2 = osc(E, 'sine', 0.13, t, t + 1e6); l2.connect(gain(E, 0.22, gust.gain));
  const l3 = osc(E, 'sine', 0.043, t, t + 1e6); l3.connect(gain(E, 0.18, gust.gain));
  E.draft = gain(E, 0, E.ambBus);
  src.connect(bp); bp.connect(gust); gust.connect(E.draft);
}

// The casino murmur: noise in the speech bands, its loudness wandering like a room full of talk.
function makeCrowd(E) {
  const t = E.ctx.currentTime; const end = t + 1e6;
  const src = E.ctx.createBufferSource(); src.buffer = E.brown; src.loop = true; src.start(t, 1.3);
  E.crowd = gain(E, 0, E.ambBus);
  const lp = filt(E, 'lowpass', 1700, 0.5, E.crowd);
  for (const [f, q, v, rates] of [[480, 1.6, 0.9, [0.31, 0.83]], [1050, 2.4, 0.5, [0.47, 1.13]], [760, 3, 0.35, [0.67, 1.7]]]) {
    const b = filt(E, 'bandpass', f, q); const m = gain(E, v);
    for (const r of rates) osc(E, 'sine', r * rnd(0.9, 1.1), t, end).connect(gain(E, v * 0.3, m.gain));
    src.connect(b); b.connect(m); m.connect(lp);
  }
}

// crowd/draft: bed levels; the rest are [min, max] seconds between one-off sounds (null: none).
const AMB = {
  title: { crowd: 0.26, draft: 0.08, clat: [2.5, 7], slot: [10, 24], thun: [14, 30], owl: [9, 22] },
  break: { crowd: 0.22, draft: 0.06, clat: [3, 8], slot: [12, 28], thun: [18, 36], owl: [12, 26] },
  wave: { crowd: 0.1, draft: 0.05, clat: [6, 14], slot: null, thun: [22, 44], owl: null },
  boss: { crowd: 0.05, draft: 0.32, clat: null, slot: null, thun: [5, 12], owl: null }, // the room goes quiet
  won: { crowd: 0.32, draft: 0.03, clat: [0.8, 2.5], slot: [2.5, 6], thun: null, owl: [12, 22] },
  lost: { crowd: 0.03, draft: 0.5, clat: null, slot: null, thun: [8, 16], owl: [5, 11] },
};
const AMB_PLAY = {
  clat: clatter,
  slot: farSlot,
  owl,
  thun(E, t) { const p = panner(E, rnd(-0.6, 0.6), E.ambBus); p.connect(gain(E, 0.3, E.verbIn)); thunder(E, p, t, rnd(0.18, 0.32), rnd(2.5, 4.5)); E.gc(p, t + 5); },
};

function setAmb(E, name, t) {
  const a = AMB[name]; if (!a) return;
  E.amb = a;
  E.crowd.gain.cancelScheduledValues(t); E.crowd.gain.setTargetAtTime(a.crowd, t, 1.1);
  E.draft.gain.cancelScheduledValues(t); E.draft.gain.setTargetAtTime(a.draft, t, 1.2);
  for (const k of Object.keys(AMB_PLAY)) {
    const r = a[k]; if (!r) continue;
    const first = k === 'thun' && name === 'boss' ? t + rnd(1.5, 4) : t + rnd(r[0] * 0.3, r[1] * 0.6);
    E.nx[k] = E.nx[k] && E.nx[k] > t ? Math.min(E.nx[k], first) : first;
  }
}

function ambTick(E, until) {
  const a = E.amb; if (!a) return;
  const now = E.ctx.currentTime;
  for (const k of Object.keys(AMB_PLAY)) {
    const r = a[k]; if (!r) continue;
    if (!E.offline && E.nx[k] < now - 0.5) E.nx[k] = now + rnd(0.2, r[0]);
    let guard = 0;
    while (E.nx[k] < until && guard++ < 50) { AMB_PLAY[k](E, E.nx[k]); E.nx[k] += rnd(r[0], r[1]); }
  }
}

// ---------------------------------------------------------------- music
const NOTE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function nm(s) {
  const m = /^([A-G])(#|b)?(\d)$/.exec(s); if (!m) return null;
  return 12 * (Number(m[3]) + 1) + NOTE[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
}
// "D5:2 A4:1 -:1 | ..." -> bars of [midi or null, length in eighth-note steps] (8 steps a bar).
function line(str) {
  return str.split('|').map((bar) => bar.trim().split(/\s+/).map((tok) => { const [n, l] = tok.split(':'); return [n === '-' ? null : nm(n), Number(l) || 1]; }));
}
// Chords: [bass root (C2..B2), intervals].
const Q = { m: [0, 3, 7], M: [0, 4, 7], m6: [0, 3, 7, 9], m7: [0, 3, 7, 10], d7: [0, 4, 7, 10], M7: [0, 4, 7, 11], M6: [0, 4, 7, 9], h7: [0, 3, 6, 10], b9: [0, 4, 7, 10, 13] };
const CH = {
  Dm: [38, Q.m], Dm6: [38, Q.m6], Dm7: [38, Q.m7], Gm7: [43, Q.m7], Bb7: [46, Q.d7], Bb: [46, Q.M], A7: [45, Q.d7], A7b9: [45, Q.b9],
  C7: [36, Q.d7], F6: [41, Q.M6], Em7b5: [40, Q.h7], EbM7: [39, Q.M7], D6: [38, Q.M6],
};
const prog = (s) => s.split(/\s+/).map((k) => CH[k]);
// Rootless comping voicing, middle register.
const voicing = (ch, lo = 57, hi = 70) => (ch[1].length >= 4 ? ch[1].slice(1) : ch[1]).map((q) => { let m = ch[0] + q; while (m < lo) m += 12; while (m >= hi) m -= 12; return m; }).sort((a, b) => a - b);
const pcsOf = (ch) => new Set(ch[1].map((q) => (ch[0] + q) % 12));
const D_BLUES = new Set([2, 4, 5, 7, 8, 9, 0, 11]); // D dorian plus the blue fifth
const SWING = 0.64; // the off-beat eighth lands at 64% of the beat

// Swung eighth-step timing for a bar of 4 beats.
const swingAt = (t, spb, sw = SWING, push = 0) => (i) => t + Math.floor(i / 2) * spb + (i % 2 ? spb * sw : 0) + (i % 2 ? push : 0);

function playLine(E, dest, bar, at, unit, inst, vol, o = {}) {
  if (!bar) return;
  let pos = 0; const oct = o.oct || 0; const st = o.st || E;
  for (const [m, len] of bar) {
    if (m != null) {
      const f = mtof(m + oct);
      inst(E, dest, f, at(pos) + rnd(0, 0.008), vol * rnd(0.85, 1), len * unit, st.prevF);
      st.prevF = f;
    }
    pos += len;
  }
}

// An improvised bar: a rhythm cell, then stepwise moves that land on chord tones for long notes.
const RHY = [[2, 1, 1, 2, 2], [1, 1, 1, 1, 4], [3, 1, 2, 2], [-2, 1, 1, 1, 1, 2], [1, 1, 2, 1, 1, 2], [4, 2, 2], [-1, 1, 1, 1, -2, 2], [-4, 1, 1, 2], [3, 1, -2, 1, 1], [6, -2]];
function improv(st, ch, lo, hi, busy = 0.5) {
  const chord = pcsOf(ch); let m = clamp(st.imp || Math.round((lo + hi) / 2), lo, hi);
  const rh = Math.random() < busy ? pick(RHY.slice(0, 5)) : pick(RHY);
  const bar = [];
  for (const l of rh) {
    if (l < 0) { bar.push([null, -l]); continue; }
    const c = [];
    for (let k = -5; k <= 5; k++) {
      const n = m + k; if (!k || n < lo || n > hi) continue;
      const pc = n % 12;
      if (l >= 2 ? chord.has(pc) : D_BLUES.has(pc) || chord.has(pc)) for (let w = 0; w < (Math.abs(k) <= 2 ? 3 : 1); w++) c.push(n);
    }
    if (c.length) m = pick(c);
    bar.push([m, l]);
  }
  st.imp = m;
  return bar;
}

// Walking bass: root, chord tones, then a chromatic or scale step into the next chord. two: half notes.
function walk(E, dest, ch, next, at, spb, vol, two = false) {
  const r = ch[0]; const q = ch[1]; const nr = next ? next[0] : r;
  const third = r + q[1]; const fifth = r + q[2];
  const b2 = pick([third, fifth, r + 12, third + 12 > 52 ? third : third + 12]);
  const b3 = pick([fifth, r + 12, third, r + (q[3] || 12)]);
  let app = pick([nr - 1, nr + 1, nr + 2, nr - 2, nr + 7 - 12]);
  while (app < 33) app += 12; while (app > 52) app -= 12;
  if (two) {
    upright(E, dest, mtof(r), at(0), vol, spb * 1.9);
    upright(E, dest, mtof(Math.random() < 0.5 ? fifth : app), at(4), vol * 0.85, spb * 1.9);
    if (Math.random() < 0.3) upright(E, dest, mtof(app), at(7), vol * 0.55, spb * 0.3);
    return;
  }
  [r, b2, b3, app].forEach((m, k) => upright(E, dest, mtof(m), at(2 * k), vol * (k === 0 ? 1 : 0.82), spb * 0.95));
  if (Math.random() < 0.18) upright(E, dest, mtof(b3 + pick([-1, 1])), at(5), vol * 0.45, spb * 0.25); // a ghosted skip
}

// Brushed swing kit: ride "ding, ding-a ding", foot hat on 2 and 4, a brush swish, feathered kick.
function swingKit(E, d, at, spb, vol, o = {}) {
  for (const [i, v] of [[0, 0.8], [2, 1], [3, 0.55], [4, 0.8], [6, 1], [7, 0.55]]) ride(E, d.dry, at(i), 0.03 * vol * v);
  hat(E, d.dry, at(2), 0.04 * vol, 0.03, 8000); hat(E, d.dry, at(6), 0.04 * vol, 0.03, 8000);
  if (o.sticks) { snare(E, d.dry, at(2), 0.09 * vol * o.sticks, 0.9); snare(E, d.dry, at(6), 0.1 * vol * o.sticks, 0.9); }
  else { brush(E, d.dry, at(0), 0.035 * vol, spb * 1.8); brush(E, d.dry, at(4), 0.035 * vol, spb * 1.8); brushSlap(E, d.dry, at(2), 0.05 * vol); brushSlap(E, d.dry, at(6), 0.055 * vol); }
  for (let b = 0; b < 4; b++) kick(E, d.dry, at(2 * b), (o.kick || 0.06) * vol * (b % 2 ? 0.8 : 1));
  if (o.comp) for (const i of [1, 3, 5, 7]) if (Math.random() < o.comp) snare(E, d.dry, at(i), rnd(0.02, 0.05) * vol, 1.1); // ghost notes
  if (o.bomb && Math.random() < o.bomb) kick(E, d.dry, at(pick([3, 5, 7])), 0.2 * vol);
}
function swingFill(E, d, at, vol) {
  for (const [i, f] of [[4, 0], [5, 0], [6, 1], [7, 2]]) {
    if (f) tom(E, d.dry, at(i), 0.12 * vol, [0, 210, 150][f]); else snare(E, d.dry, at(i), 0.08 * vol, 1);
  }
}

// Comping: vibes or organ on Charleston and friends.
const COMP = [[[0, 3], [3, 3]], [[3, 2], [6, 2]], [[0, 2], [5, 3]], [[1, 2], [4, 1], [6, 2]], [[0, 6]]];

// ---- Title, break and the won loop: the lounge. 32 bars: A head, B head, vibes chorus, B with organ.
const LA = prog('Dm6 Dm6 Gm7 Gm7 Bb7 A7 Dm6 A7');
const LB = prog('Gm7 C7 F6 Bb7 Em7b5 A7b9 Dm6 A7');
const MEL_A = line('A4:3 D5:1 F5:2 E5:1 D5:1 | C#5:2 D5:4 -:2 | Bb4:3 D5:1 G5:2 F5:1 D5:1 | E5:6 -:2 | F5:1 G5:1 Ab5:2 G5:1 F5:1 D5:2 | E5:2 C#5:2 A4:2 G4:1 A4:1 | D5:3 F5:1 A5:2 G5:1 F5:1 | E5:3 C#5:1 -:4');
const MEL_B = line('Bb4:1 D5:1 F5:1 A5:3 G5:2 | E5:2 G5:1 Bb5:3 A5:1 G5:1 | A5:4 F5:2 C5:2 | D5:1 F5:1 Ab5:2 G5:1 F5:1 D5:2 | G5:2 E5:1 Bb4:1 D5:2 -:2 | C#5:1 E5:1 G5:1 Bb5:3 A5:2 | D5:4 F5:1 E5:1 D5:2 | A4:2 C#5:2 E5:2 G5:2');
const LOUNGE = { title: { bpm: 92, drive: 0 }, break: { bpm: 104, drive: 1 }, won: { bpm: 96, drive: 0 } };

function loungeBar(E, d, bar, t, mode) {
  const L = LOUNGE[mode]; const spb = 60 / L.bpm; const len = spb * 4; const unit = spb / 2;
  const at = swingAt(t, spb);
  const ph = Math.floor(bar / 8) % 4; const bi = bar % 8; const A = ph % 2 === 0;
  const P = A ? LA : LB; const ch = P[bi]; const next = bi < 7 ? P[bi + 1] : (A ? LB : LA)[0];
  const won = mode === 'won';
  // Bass: a two-feel on the first chorus of the title, walking everywhere else.
  walk(E, d.dry, ch, next, at, spb, 0.13, (mode === 'title' && ph === 0) || (won && ph % 2 === 0));
  // Drums.
  swingKit(E, d, at, spb, won ? 0.7 : 1, { comp: L.drive ? 0.25 : 0.1, kick: L.drive ? 0.07 : 0.05 });
  if (bi === 7 && L.drive) swingFill(E, d, at, 0.7);
  // Comping.
  const vo = voicing(ch);
  if (ph === 3 && !won) organ(E, d.wet, vo.map(mtof), at(0), len * 0.92, 0.018, { stops: [[1, 1], [2, 0.4], [4, 0.15]], att: 0.08, rel: 0.3, cut: 2200 });
  else for (const [i, l] of COMP[(bar * 7 + ph) % COMP.length]) vibesChord(E, d.wet, vo, at(i), 0.022, l * unit);
  // The tune: theremin on A, muted trumpet on B (the title keeps the theremin), then a vibes chorus.
  const st = d;
  if (ph === 0) playLine(E, d.wet, MEL_A[bi], at, unit, won ? vibesI : thereminI, won ? 0.07 : 0.06, { st });
  else if (ph === 1) playLine(E, d.wet, MEL_B[bi], at, unit, mode === 'break' ? trumpetI : won ? vibesI : thereminI, mode === 'break' ? 0.05 : won ? 0.07 : 0.055, { st });
  else if (ph === 2) { if (bi % 4 !== 3 || Math.random() < 0.5) playLine(E, d.wet, improv(st, ch, 62, 81, L.drive ? 0.6 : 0.3), at, unit, vibesI, 0.075, { st }); }
  else if (bi < 6 || Math.random() < 0.5) playLine(E, d.wet, MEL_B[bi], at, unit, thereminI, 0.045, { st, oct: -12 });
  if (bi === 7 && ph === 3) vibesChord(E, d.wet, [74, 77, 81, 86], at(6), 0.02, unit * 2); // a little turnaround sparkle
  return len;
}
const titleBar = (E, d, bar, t) => loungeBar(E, d, bar, t, 'title');
const breakBar = (E, d, bar, t) => loungeBar(E, d, bar, t, 'break');

// ---- Wave: a faster 12-bar minor blues. Choruses: head (trumpet), organ solo, theremin solo, shout head.
const BLUES = prog('Dm7 Dm7 Dm7 Dm7 Gm7 Gm7 Dm7 Dm7 Bb7 A7 Dm6 A7');
const HEAD = line('D5:1 F5:1 G5:1 Ab5:1 A5:2 -:1 F5:1 | D5:2 C5:1 D5:1 -:4 | D5:1 F5:1 G5:1 Ab5:1 A5:2 C6:1 A5:1 | G5:1 F5:1 D5:2 -:4 | G5:1 Bb5:1 C6:1 Db6:1 D6:2 -:1 Bb5:1 | G5:2 F5:1 G5:1 -:4 | D5:1 F5:1 G5:1 Ab5:1 A5:2 -:1 F5:1 | D5:2 C5:1 D5:1 -:2 A4:2 | Bb4:1 D5:1 F5:1 Ab5:1 -:1 F5:1 D5:2 | C#5:1 E5:1 G5:1 Bb5:1 -:1 G5:1 E5:2 | D5:3 F5:1 B4:2 D5:2 | E5:1 F5:1 E5:1 C#5:1 A4:4');
const RIFF = [[4, 1, 12], [5, 1, 10], [6, 1, 7], [7, 1, 3]]; // the organ answers in the head's rests: [step, length, semitones over the root]

function waveBar(E, d, bar, t, local) {
  const drive = clamp(((E.waveNo | 0) - 1) / 13, 0, 1); // later waves swing harder
  const bpm = 140 + 16 * drive; const spb = 60 / bpm; const len = spb * 4; const unit = spb / 2;
  const at = swingAt(t, spb, 0.62);
  const chorus = Math.floor(bar / 12); const bi = bar % 12;
  const sec = local < 2 ? -1 : chorus % 4; // two bars of vamp to start
  const ch = sec < 0 ? CH.Dm7 : BLUES[bi]; const next = sec < 0 ? CH.Dm7 : BLUES[(bi + 1) % 12];
  const shout = sec === 3;
  walk(E, d.dry, ch, next, at, spb, 0.15);
  swingKit(E, d, at, spb, 1, { sticks: shout ? 1 : sec === 0 ? 0.55 : 0, comp: 0.3 + 0.3 * drive, kick: 0.08, bomb: 0.25 + 0.3 * drive });
  if (bi === 11 || (sec < 0 && local === 1)) swingFill(E, d, at, 1);
  if (bi === 0 && sec >= 0 && (shout || chorus % 2 === 0)) crash(E, d.wet, at(0), 0.05, 1.2);
  const vo = voicing(ch);
  // Comping: organ stabs (Charleston) under the head, vibes under the organ solo, both on the shout.
  if (sec !== 1) organ(E, d.dry, vo.map(mtof), at(0), unit * 1.4, 0.022, { att: 0.006, rel: 0.06 });
  if (sec !== 1) organ(E, d.dry, vo.map(mtof), at(3), unit * 1.2, 0.02, { att: 0.006, rel: 0.06 });
  if (sec === 1 || shout) for (const [i, l] of COMP[(bar * 5) % COMP.length]) vibesChord(E, d.wet, vo, at(i), 0.02, l * unit);
  const st = d;
  if (sec === 0) playLine(E, d.wet, HEAD[bi], at, unit, trumpetI, 0.055, { st });
  else if (sec === 1) playLine(E, d.wet, improv(st, ch, 62, 84, 0.7), at, unit, (E2, dd, f, tt, v, dur) => organ(E2, dd, [f], tt, dur * 0.8, v, { att: 0.005, rel: 0.05, cut: 5000 }), 0.05, { st });
  else if (sec === 2) playLine(E, d.wet, improv(st, ch, 64, 86, 0.4), at, unit, thereminI, 0.06, { st });
  else if (shout) {
    playLine(E, d.wet, HEAD[bi], at, unit, trumpetI, 0.055, { st });
    playLine(E, d.wet, HEAD[bi], at, unit, thereminI, 0.035, { st: d.harm || (d.harm = {}), oct: -12 });
  }
  if (sec === 0 && HEAD[bi] && HEAD[bi].some(([m, l]) => m == null && l >= 4)) { // the organ answers in the gaps
    for (const [i, l, s] of RIFF) organ(E, d.dry, [mtof(ch[0] + 24 + s)], at(i), l * unit * 0.8, 0.03, { att: 0.004, rel: 0.04 });
  }
  return len;
}

// ---- Boss: darker and faster, church organ, timpani and a tolling bell. 8-bar phrases.
const BP1 = prog('Dm Dm Bb A7b9');
const BP2 = prog('Dm Gm7 EbM7 A7b9');
const BM1 = line('D5:4 F5:2 E5:2 | D5:2 C#5:2 D5:4 | F5:4 G5:2 F5:2 | E5:6 -:2');
const BM2 = line('A5:4 Bb5:2 A5:2 | G5:4 D5:4 | Eb5:3 D5:1 Bb4:2 G4:2 | C#5:4 E5:2 -:2');
// [progression, melody, style]
const BSEC = [[BP1, null, 'intro'], [BP1, BM1, 'lead'], [BP2, BM2, 'lead'], [BP1, null, 'solo'], [BP2, BM2, 'shout'], [BP1, BM1, 'shout']];

function bossBar(E, d, bar, t, local) {
  const spb = 60 / 168; const len = spb * 4; const unit = spb / 2;
  const at = swingAt(t, spb, 0.6);
  const ph = Math.floor(bar / 4); const bi = bar % 4;
  const sec = local < 4 ? 0 : 1 + (ph % 5);
  const [P, M, style] = BSEC[sec]; const ch = P[bi]; const next = P[(bi + 1) % 4];
  const shout = style === 'shout';
  // Church organ: the whole chord, low and full; the shout adds stabs on the off-beats.
  const vo = voicing(ch, 50, 64);
  organ(E, d.wet, [ch[0] + 12, ...vo].map(mtof), at(0), len * 0.96, shout ? 0.016 : 0.02, { stops: CHURCH, att: 0.05, rel: 0.25, vib: 2, cut: 4200 });
  if (shout) for (const i of [3, 7]) organ(E, d.dry, voicing(ch, 62, 76).map(mtof), at(i), unit * 0.9, 0.022, { att: 0.004, rel: 0.05 });
  // Timpani on 1 and 3 (root and fifth), a roll into each phrase.
  const tr = mtof(ch[0]); const tf = mtof(ch[0] + 7 > 47 ? ch[0] - 5 : ch[0] + 7);
  timp(E, d.dry, at(0), 0.3, tr); timp(E, d.dry, at(4), 0.22, tf);
  if (bi === 3) for (let i = 0; i < 6; i++) timp(E, d.dry, at(4) + i * unit * 0.66, 0.08 + i * 0.03, mtof(45));
  if (bi === 0 && ph % 2 === 0) partials(E, d.wet, mtof(50), at(0), 0.05, BELL_P, 3.5); // the toll
  // Bass and drums drive on: walking quarters, sticks, bombs.
  walk(E, d.dry, ch, next, at, spb, 0.16);
  swingKit(E, d, at, spb, 1.1, { sticks: style === 'intro' ? 0.5 : 1, comp: 0.5, kick: 0.1, bomb: 0.5 });
  if (bi === 0 && sec > 0) crash(E, d.wet, at(0), 0.05, 1.3);
  // Lead: the theremin wails; the shout doubles it on a muted trumpet; the solo improvises.
  const st = d;
  if (style === 'intro') { if (bi % 2 === 0) theremin(E, d.wet, mtof(pick([74, 77, 81])), at(2), 0.04, len * 0.6, st.prevF); }
  else if (style === 'solo') playLine(E, d.wet, improv(st, ch, 64, 86, 0.3), at, unit, thereminI, 0.06, { st });
  else {
    playLine(E, d.wet, M[bi], at, unit, thereminI, 0.065, { st });
    if (shout) playLine(E, d.wet, M[bi], at, unit, trumpetI, 0.04, { st: d.harm || (d.harm = {}), oct: -12 });
  }
  return len;
}

// Won: the slot machine hits: bells, chips raining, a big "ta-ta-ta TAAA" in D major, then the gentle loop.
function fanfare(E, d, t) {
  const q = 0.13;
  jackpotBell(E, d.wet, t, 1.3, 0.03);
  for (let i = 0; i < 3; i++) brass(E, d.dry, [mtof(69), mtof(66)], t + i * q, 0.08, 0.05);
  brass(E, d.dry, [74, 78, 81, 62].map(mtof), t + 3 * q, 0.75, 0.05);
  organ(E, d.wet, [62, 66, 69, 74].map(mtof), t + 3 * q, 0.75, 0.02, { stops: DRAWBAR, att: 0.01, rel: 0.4 });
  snare(E, d.dry, t + 2 * q, 0.12); crash(E, d.wet, t + 3 * q, 0.08, 1.6); kick(E, d.dry, t + 3 * q, 0.3);
  crackle(E, d.wet, t + 0.2, 0.05, 30, 1.6, 5000, 0.7); // chips raining down
  const b = t + 1.45;
  [[76, 0], [78, 0.15], [79, 0.3]].forEach(([m, dt]) => brass(E, d.dry, [mtof(m)], b + dt, 0.1, 0.05));
  brass(E, d.dry, [81, 86, 78, 74, 50].map(mtof), b + 0.45, 1.3, 0.05);
  kick(E, d.dry, b + 0.45, 0.3); crash(E, d.wet, b + 0.45, 0.09, 2);
  [62, 66, 69, 74, 78, 81, 86].forEach((m, i) => vibes(E, d.wet, mtof(m), b + 0.45 + i * 0.05, 0.06, 0.8));
  partials(E, d.wet, mtof(86), b + 0.5, 0.035, BELL_P, 2.2);
  return 4.2;
}

// Lost: four sinking trombone notes, the last one wobbling, then a quiet, dark lounge for one.
function sadTrombone(E, d, t) {
  [[55, 0, 0.38], [54, 0.45, 0.38], [53, 0.9, 0.38], [52, 1.35, 1.5]].forEach(([m, dt, dur], i) => {
    trombone(E, d.dry, mtof(m), t + dt, dur, 0.11, i === 3 ? { vib: 0.035, vibRate: 6.5, bend: 1 } : {});
  });
  drum(E, d.dry, t + 3, 0.18, { f0: 90, f1: 40, dec: 0.5, click: 0.2 });
  return 4.4;
}

function wonBar(E, d, bar, t) { if (bar === 0) return fanfare(E, d, t); return loungeBar(E, d, bar - 1, t, 'won'); }
function lostBar(E, d, bar, t) {
  if (bar === 0) return sadTrombone(E, d, t);
  const ch = bar % 2 ? CH.Gm7 : CH.Dm6;
  organ(E, d.dry, voicing(ch, 50, 64).map(mtof), t, 4, 0.012, { stops: [[1, 1], [2, 0.3]], att: 1.4, rel: 1.4, cut: 900, vib: 4 });
  upright(E, d.dry, mtof(ch[0]), t, 0.08, 1.5);
  if (Math.random() < 0.7) vibes(E, d.wet, mtof(pick([69, 74, 77, 65])), t + rnd(0.6, 2.5), 0.04, 1.5);
  return 4;
}

// level: deck gain; wet: extra reverb for the "wet" instruments; phrase: bars a phrase restarts on.
const SONGS = {
  title: { play: titleBar, level: 0.85, wet: 0.32, phrase: 8 },
  break: { play: breakBar, level: 0.9, wet: 0.3, phrase: 8 },
  wave: { play: waveBar, level: 1, wet: 0.25, phrase: 12 },
  boss: { play: bossBar, level: 1, wet: 0.3, phrase: 4 },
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
  roll: [0.05, 3, 0.03, 1], move: [0.04, 2, 0, 1], swap: [0.04, 2, 0, 1], merge: [0.08, 2, 0.06, 1], hand: [0.12, 2, 0.1, 1],
  powerUp: [0.1, 2, 0, 1], blocked: [0.15, 1, 0, 1], waveStart: [1, 1, 0, 1], waveEnd: [1, 1, 0, 1],
  spawn: [0.3, 1], bossSpawn: [1.5, 1, 0, 1],
  f1: [0.06, 3], f2: [0.1, 3, 0.03], f3: [0.09, 2, 0.03], f5: [0.1, 2, 0.03], bolt: [0.14, 2, 0.05],
  hit: [0.05, 3], burst: [0.08, 3, 0.06], chips: [0.1, 2, 0.05], kill: [0.06, 4, 0.12], killChip: [0.16, 2],
  bossKill: [1, 1, 0, 1], leak: [0.25, 2, 0.3, 1], scramble: [0.3, 1, 0.2, 1], drain: [0.3, 1, 0.2, 1], summon: [0.5, 1, 0.2, 1],
  win: [1, 1, 0, 1], lose: [1, 1, 0, 1],
  click: [0.03, 2, 0, 1], pick: [0.04, 2, 0, 1], deny: [0.12, 1, 0, 1], hover: [0.06, 1, 0, 1], open: [0.1, 1, 0, 1], close: [0.1, 1, 0, 1], tick: [0.15, 1, 0, 1], uiRoll: [0.06, 1, 0, 1],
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

const HAND_RANK = { pair: 1, twopair: 2, three: 3, straight: 4, full: 4, four: 5, five: 6 };
const D_MAJ_ARP = [62, 66, 69, 74, 78, 81, 86, 90, 93];
const BOSS_KINDS = new Set(['gravelord', 'count', 'lich']);

// A shower of chips: the handle samples cascading, or synthesized clinks.
function chipCascade(E, o, t, n, vol) {
  for (let i = 0; i < n; i++) {
    const at = t + i * rnd(0.07, 0.12);
    if (!sample(E, o, i % 3 === 2 ? 'chipsStack' : 'chipsHandle', at, vol * (1 - i * 0.08), { rate: rnd(0.95, 1.12) })) {
      crackle(E, o, at, vol * 0.25, 6, 0.15, 4200, 0.8); coin(E, o, at, vol * 0.1);
    }
  }
}

// Ghostly "ha-ha-ha-haaa": a buzzy voice through two vowel formants, falling.
function cackle(E, o, t, vol, f = 190, n = 4) {
  const total = n * 0.15 + 0.4; const end = t + total + 0.1;
  const s = osc(E, 'sawtooth', f * 1.3, t, end); s.frequency.exponentialRampToValueAtTime(f * 0.8, t + total);
  const vib = osc(E, 'sine', 7, t, end); vib.connect(gain(E, f * 0.04, s.frequency));
  const g = gain(E, 0, o);
  for (let i = 0; i < n; i++) {
    const at = t + i * 0.15; const last = i === n - 1;
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(vol, at + 0.02); g.gain.linearRampToValueAtTime(vol * 0.5, at + 0.08);
    g.gain.linearRampToValueAtTime(0, at + (last ? 0.5 : 0.12));
  }
  for (const [ff, q, v] of [[750, 5, 1], [1150, 6, 0.6], [2600, 8, 0.25]]) { const b = filt(E, 'bandpass', ff, q); s.connect(b); b.connect(gain(E, v, g)); }
  E.gc(g, end);
}

const SFX = {
  roll(E, ev, t) { // dice thrown across the felt
    const v = voice(E, 'roll', t, 0.8, panX(evX(ev)), 0.12, 0.9); if (!v) return; const o = v.o; t = v.t;
    if (!sample(E, o, Math.random() < 0.65 ? 'diceThrow' : 'dieThrow', t, 0.42)) tumble(E, o, t, 0.12, 6);
  },
  move(E, ev, t) { // a soft die clack
    const v = voice(E, 'move', t, 0.7, panX(slotX(ev.to)), 0.08, 0.3); if (!v) return;
    clack(E, v.o, v.t, 0.1, rnd(1300, 1500));
  },
  swap(E, ev, t) { // two dice trade places: clack-clack
    const v = voice(E, 'swap', t, 0.7, panX(slotX(ev.to)), 0.08, 0.4); if (!v) return;
    clack(E, v.o, v.t, 0.1, rnd(1350, 1500)); clack(E, v.o, v.t + 0.075, 0.08, rnd(1150, 1300));
  },
  merge(E, ev, t) { // the dice clatter together, then a bright rising chime that grows with the tier
    const tier = clamp(Number(ev.tier) || 2, 2, 6); const big = tier >= 4;
    const v = voice(E, 'merge', t, 0.8, panX(slotX(ev.to)), 0.4, big ? 3 : 1.8); if (!v) return; const o = v.o; t = v.t;
    if (!sample(E, o, 'dieShuffle', t, 0.38, { dur: 0.55, rate: 1.05 })) { tumble(E, o, t, 0.08, 4); crackle(E, o, t, 0.08, 8, 0.3, 1600, 2); }
    const c = t + 0.1; const base = 72 + (tier - 2) * 2;
    const notes = [0, 4, 7, 12, 16, 19, 24, 28].slice(0, 2 + tier);
    notes.forEach((s, i) => { vibes(E, o, mtof(base + s), c + i * 0.045, 0.06, 0.5); glock(E, o, mtof(base + s + 12), c + i * 0.045, 0.025); });
    glide(E, o, 'sine', 300, 500 + tier * 180, t + 0.05, 0.2, 0.07, 0.01); // whoomp up
    whoosh(E, o, c, 0.3 + tier * 0.12, 0.035 + tier * 0.006, 4000, 10000, 0.7, 'highpass', 0.1);
    if (big) { duck(E, 0.7, c, 1.2); partials(E, o, mtof(base + 12), c + notes.length * 0.045, 0.03 + 0.008 * (tier - 4), BELL_P, 2.2); kick(E, o, c, 0.22); }
    if (tier >= 6) jackpotBell(E, o, c + 0.3, 0.7, 0.025);
  },
  hand(E, ev, t) { // a slot machine paying out: reel ticks, an ascending jingle, bells for the big ones
    const rank = HAND_RANK[ev.kind] || 1; const jack = ev.kind === 'five';
    const v = voice(E, 'hand', t, 0.75, 0, 0.3, jack ? 3.5 : 1.8); if (!v) return; const o = v.o; t = v.t;
    const reels = 3 + rank; // the reels stopping
    for (let i = 0; i < reels; i++) tick(E, o, t + i * 0.035, 0.05, 2400 - i * 60);
    const c = t + reels * 0.035 + 0.03;
    const notes = D_MAJ_ARP.slice(Math.max(0, rank - 2), Math.max(0, rank - 2) + 2 + Math.min(rank, 5));
    notes.forEach((m, i) => { bell(E, o, mtof(m + 12), c + i * 0.06, 0.04, { ratio: 3.5, index: 0.9, dec: 0.35, idec: 0.05 }); vibes(E, o, mtof(m), c + i * 0.06, 0.05, 0.35); });
    const top = c + notes.length * 0.06;
    if (rank >= 3) { vibesChord(E, o, [74, 78, 81, 86], top, 0.04, 0.8); partials(E, o, mtof(86), top, 0.025, BELL_P, 1.6); }
    if (rank >= 4) { organ(E, o, [62, 66, 69, 74].map(mtof), top, 0.35, 0.03, { att: 0.01, rel: 0.3 }); duck(E, 0.65, t, 1.2); chipCascade(E, o, top, 2, 0.3); }
    if (rank >= 5) jackpotBell(E, o, top, 0.6, 0.03);
    if (jack) {
      duck(E, 0.35, t, 3);
      jackpotBell(E, o, top, 1.6, 0.04);
      brass(E, o, [74, 78, 81, 86, 62].map(mtof), top + 0.1, 1, 0.05);
      kick(E, o, top + 0.1, 0.3); crash(E, o, top + 0.1, 0.08, 1.8);
      chipCascade(E, o, top + 0.15, 6, 0.32);
      [86, 90, 93, 98].forEach((m, i) => glock(E, o, mtof(m), top + 0.4 + i * 0.07, 0.04));
    }
  },
  powerUp(E, ev, t) { // chips stacked on the face, a sparkle climbing with the level
    const lv = clamp(Number(ev.lvl) || 1, 1, 5);
    const v = voice(E, 'powerUp', t, 0.8, 0, 0.35, 1.6); if (!v) return; const o = v.o; t = v.t;
    if (!sample(E, o, 'chipsStack', t, 0.4)) { crackle(E, o, t, 0.12, 6, 0.15, 3500, 0.8); coin(E, o, t, 0.05); }
    sample(E, o, 'chipsStack', t + 0.09, 0.3, { rate: 1.08 });
    glide(E, o, 'triangle', 330, 660 + lv * 120, t + 0.05, 0.25, 0.06, 0.02);
    [0, 4, 7, 12, 16].slice(0, 2 + Math.ceil(lv / 2) + 1).forEach((s, i) => glock(E, o, mtof(74 + lv * 2 + s), t + 0.12 + i * 0.05, 0.04));
    whoosh(E, o, t + 0.1, 0.5, 0.03, 5000, 11000, 0.7, 'highpass', 0.15);
  },
  blocked(E, ev, t) { // soft deny bonk
    const v = voice(E, 'blocked', t, 0.6, 0, 0.05, 0.4); if (!v) return; const o = v.o; t = v.t;
    glide(E, o, 'sine', 340, 190, t, 0.14, 0.3, 0.003);
    pluck2(E, o, mtof(50), t + 0.12, 0.14, 0.16);
    tick(E, o, t, 0.06, 900);
  },
  waveStart(E, ev, t) {
    if (ev.boss) { // a church organ stab and thunder
      const v = voice(E, 'waveStart', t, 0.75, 0, 0.45, 4.5); if (!v) return; const o = v.o; t = v.t;
      duck(E, 0.4, t, 3);
      organ(E, o, [26, 38, 50, 53, 57, 62].map(mtof), t, 1.3, 0.06, { stops: CHURCH, att: 0.02, rel: 1.2, vib: 2, cut: 5000 });
      organ(E, o, [25, 37, 49, 52, 56, 61].map(mtof), t + 1.45, 0.25, 0.04, { stops: CHURCH, att: 0.02, rel: 0.6, vib: 2, cut: 4000 });
      thunder(E, o, t + 0.05, 0.45, 3.8, true);
      timp(E, o, t, 0.4, mtof(38)); timp(E, o, t + 1.45, 0.35, mtof(37));
      return;
    }
    const v = voice(E, 'waveStart', t, 0.7, 0, 0.35, 2); if (!v) return; const o = v.o; t = v.t;
    partials(E, o, mtof(88), t, 0.06, BELL_P, 1.4); partials(E, o, mtof(88), t + 0.22, 0.06, BELL_P, 1.6); // ding, ding
    whistle(E, o, t + 0.55, 0.28, 0.05);
    snare(E, o, t + 0.55, 0.05);
  },
  waveEnd(E, ev, t) { // a cheerful vibes jingle and the bonus raked in
    const v = voice(E, 'waveEnd', t, 0.75, 0, 0.35, 2.2); if (!v) return; const o = v.o; t = v.t;
    [62, 66, 69, 74, 78].forEach((m, i) => vibes(E, o, mtof(m), t + i * 0.07, 0.07, 0.4));
    vibesChord(E, o, [74, 78, 81, 86], t + 0.38, 0.04, 0.9);
    upright(E, o, mtof(38), t + 0.38, 0.14, 0.6);
    chipCascade(E, o, t + 0.2, clamp(2 + Math.floor((Number(ev.bonus) || 30) / 30), 2, 5), 0.3);
  },
  spawn(E, ev, t) {
    if (ev.boss || BOSS_KINDS.has(ev.kind)) {
      const v = voice(E, 'bossSpawn', t, 0.8, panX(ev.x), 0.5, 3.5); if (!v) return; const o = v.o; t = v.t;
      organ(E, o, [26, 38, 45, 50].map(mtof), t, 1.4, 0.04, { stops: CHURCH, att: 0.3, rel: 1, vib: 3, cut: 1800 });
      if (ev.kind === 'count') { for (let i = 0; i < 8; i++) glide(E, o, 'sine', rnd(4000, 5200), rnd(2600, 3200), t + 0.3 + i * rnd(0.05, 0.09), 0.04, 0.025, 0.003); cackle(E, o, t + 0.9, 0.05, 120, 3); }
      else if (ev.kind === 'lich') { cackle(E, o, t + 0.2, 0.07, 160, 5); thunder(E, o, t, 0.3, 3, true); }
      else { crackle(E, o, t + 0.1, 0.12, 22, 0.8, 1400, 3); drum(E, o, t, 0.4, { f0: 70, f1: 30, dec: 0.9, click: 0.3 }); } // bones
      return;
    }
    const v = voice(E, 'spawn', t, 0.4, panX(ev.x), 0.35, 0.5); if (!v) return; const o = v.o; t = v.t; const k = vary(150);
    if (ev.kind === 'ghost') glide(E, o, 'sine', 600 * k, 420 * k, t, 0.4, 0.035, 0.12); // a faint whoo
    else { crackle(E, o, t, 0.2, 5, 0.14, 1300 * k, 2); tick(E, o, t, 0.06, 800 * k); tick(E, o, t + 0.09, 0.04, 700 * k); } // a shuffle and a knock in the dark
  },
  shoot(E, ev, t) {
    const face = Number(ev.face) || 1; const tier = clamp(Number(ev.tier) || 1, 1, 6);
    const hi = 1 + (tier - 1) * 0.07; const k = vary(60) * hi; const pan = panX(evX(ev));
    if (face === 1) { // arrow: a twang
      const v = voice(E, 'f1', t, 0.75, pan, 0.06, 0.3); if (!v) return; const o = v.o; t = v.t;
      pluck2(E, o, 220 * k, t, 0.1, 0.2, 9, 4);
      whoosh(E, o, t + 0.01, 0.09, 0.06, 4200 * hi, 1500, 1.5, 'bandpass', 0.004);
    } else if (face === 2) { // fire: a whoomp
      const v = voice(E, 'f2', t, 0.65, pan, 0.12, 0.5); if (!v) return; const o = v.o; t = v.t;
      whoosh(E, o, t, 0.32, 0.2, 260 * k, 1600 * hi, 1.2, 'lowpass', 0.05, E.brown);
      glide(E, o, 'sine', 70 * k, 150 * k, t, 0.22, 0.12, 0.04);
      crackle(E, o, t + 0.08, 0.04, 4, 0.2, 3000, 0.8);
    } else if (face === 3) { // frost: an icy chime
      const v = voice(E, 'f3', t, 0.85, pan, 0.25, 0.7); if (!v) return; const o = v.o; t = v.t;
      const f = mtof(pick([93, 96, 98, 100])) * vary(10) * hi;
      bell(E, o, f, t, 0.035, { ratio: 3.53, index: 0.8, dec: 0.5, idec: 0.05 });
      bell(E, o, f * 1.5, t + 0.03, 0.02, { ratio: 2.1, index: 0.6, dec: 0.35, idec: 0.04 });
      whoosh(E, o, t, 0.15, 0.02, 9000, 7000, 1, 'highpass', 0.002);
    } else if (face === 5) { // venom: a bubbly blip
      const v = voice(E, 'f5', t, 0.6, pan, 0.1, 0.4); if (!v) return; const o = v.o; t = v.t;
      for (let i = 0; i < 2 + (tier > 3 ? 1 : 0); i++) {
        const b = rnd(260, 420) * k; glide(E, o, 'sine', b, b * 2.3, t + i * 0.055, 0.06, 0.08, 0.004);
      }
    } else if (face === 4) SFX.bolt(E, { ...ev, chain: [{}] }, t); // bolts normally come as their own event
  },
  bolt(E, ev, t) { // lightning: a zap and a crackle per jump
    const n = Array.isArray(ev.chain) ? clamp(ev.chain.length, 1, 6) : Number(ev.chain) || 1;
    const tier = clamp(Number(ev.tier) || 1, 1, 6);
    const v = voice(E, 'bolt', t, 0.6, panX(evX(ev)), 0.15, 0.6); if (!v) return; const o = v.o; t = v.t;
    const s = glide(E, o, 'sawtooth', 2600 * (1 + tier * 0.05), 300, t, 0.16, 0.05, 0.002);
    const fm = osc(E, 'square', 61, t, t + 0.2); fm.connect(gain(E, 700, s.frequency));
    crackle(E, o, t, 0.12, 5 + n * 4, 0.08 + n * 0.05, 5000, 0.7);
    const bz = osc(E, 'sawtooth', 120, t, t + 0.12 + n * 0.04); const bg = gain(E, 0, o); const bp = filt(E, 'bandpass', 1800, 2);
    ad(bg.gain, t, 0.04, 0.003, 0.08 + n * 0.04); bz.connect(bp); bp.connect(bg); E.gc(bg, t + 0.3 + n * 0.04);
  },
  hit(E, ev, t) { // a soft tick, glassy for frost, wet for venom
    const v = voice(E, 'hit', t, 0.65, panX(ev.x), 0.03, 0.1); if (!v) return; const o = v.o; t = v.t; const k = vary(150);
    const face = Number(ev.face) || 1;
    if (face === 3) bell(E, o, 3200 * k, t, 0.025, { ratio: 2.76, index: 1, dec: 0.08, idec: 0.02 });
    else if (face === 5) glide(E, o, 'sine', 500 * k, 900 * k, t, 0.04, 0.06, 0.003);
    else tick(E, o, t, 0.1, 1900 * k);
    whoosh(E, o, t, 0.025, 0.05, 4000 * k, 2500, 1, 'highpass', 0.001);
  },
  burst(E, ev, t) { // a fire thump and embers
    const tier = clamp(Number(ev.tier) || 1, 1, 6); const big = tier >= 3;
    const v = voice(E, 'burst', t, 0.6, panX(ev.x), 0.25, 0.7); if (!v) return; const o = v.o; t = v.t; const k = vary(100);
    drum(E, o, t, big ? 0.36 : 0.28, { f0: (big ? 100 : 130) * k, f1: 38, dec: big ? 0.4 : 0.28, click: 0.6, cf: 1000 });
    whoosh(E, o, t, big ? 0.4 : 0.28, 0.12, 2200 * k, 200, 0.8, 'lowpass', 0.004, E.brown);
    crackle(E, o, t + 0.03, 0.06, big ? 8 : 4, 0.3, 2600, 0.8);
  },
  chips(E, ev, t) { // a Lucky die lays chips down
    const amt = Number(ev.amount) || 3;
    const v = voice(E, 'chips', t, 0.7, panX(evX(ev)), 0.12, 0.5); if (!v) return; const o = v.o; t = v.t;
    if (!sample(E, o, amt >= 20 ? 'chipsStack' : 'chipLay', t, 0.32)) { coin(E, o, t, 0.05); crackle(E, o, t, 0.06, 3, 0.08, 4000, 0.8); }
    glock(E, o, mtof(pick([86, 90, 93])), t + 0.02, 0.02);
  },
  kill(E, ev, t) { // a pop with a flavor per monster, and the chips it pays clinking in (throttled)
    if (ev.boss || BOSS_KINDS.has(ev.kind)) return SFX.bossKill(E, ev, t);
    const pan = panX(ev.x);
    const v = voice(E, 'kill', t, 0.85, pan, 0.15, 0.45); if (v) {
      const o = v.o; const tt = v.t; const k = vary(120);
      const pk = { ghost: 1.25, pumpkinling: 1.5, zombie: 0.7, pumpkin: 0.85 }[ev.kind] || 1;
      glide(E, o, 'sine', 300 * k * pk, 900 * k * pk, tt, 0.06, 0.18, 0.002);
      whoosh(E, o, tt, 0.06, 0.1, 3000 * k, 1200, 1, 'bandpass', 0.002);
      switch (ev.kind) {
        case 'skeleton': crackle(E, o, tt + 0.02, 0.1, 9, 0.18, 1500 * k, 3); break; // bones clatter
        case 'ghost': glide(E, o, 'sine', 900 * k, 300 * k, tt + 0.02, 0.32, 0.04, 0.03); break; // a fading wail
        case 'zombie': glide(E, o, 'triangle', 160 * k, 55, tt, 0.22, 0.08, 0.01); drum(E, o, tt, 0.2, { f0: 90, f1: 45, dec: 0.2, click: 0.6, cf: 700 }); break; // a squelch
        case 'pumpkin': drum(E, o, tt, 0.25, { f0: 230 * k, f1: 120, dec: 0.18, click: 0.7, cf: 1400 }); crackle(E, o, tt + 0.03, 0.08, 6, 0.15, 1100, 2); break; // squash
        case 'vampire': for (const dt of [0, 0.07]) glide(E, o, 'sine', 4200 * k, 2700 * k, tt + dt, 0.045, 0.03, 0.003); break; // bat squeaks
        default: break;
      }
    }
    const c = voice(E, 'killChip', t + 0.05, 0.6, pan, 0.1, 0.35); if (!c) return;
    if (!sample(E, c.o, 'chipsCollide', c.t, 0.2, { rate: rnd(1, 1.15) })) coin(E, c.o, c.t, 0.04);
  },
  bossKill(E, ev, t) { // a big blast, then the jackpot
    const v = voice(E, 'bossKill', t, 0.8, panX(ev.x) * 0.5, 0.45, 4.5); if (!v) return; const o = v.o; t = v.t;
    duck(E, 0.3, t, 3.2);
    glide(E, o, 'sine', 95, 26, t, 1.5, 0.45, 0.004);
    whoosh(E, o, t, 1.6, 0.28, 3500, 120, 0.7, 'lowpass', 0.005, E.brown);
    crackle(E, o, t + 0.1, 0.16, 30, 1.2, 900, 1.2);
    drum(E, o, t + 0.35, 0.3, { f0: 90, f1: 35, dec: 0.6, click: 0.6 });
    const f = t + 1.0;
    jackpotBell(E, o, f, 1.6, 0.04);
    brass(E, o, [69, 66].map(mtof), f, 0.1, 0.05); brass(E, o, [69, 66].map(mtof), f + 0.14, 0.1, 0.05);
    brass(E, o, [74, 78, 81, 86].map(mtof), f + 0.28, 1, 0.05);
    chipCascade(E, o, f + 0.2, 7, 0.32);
  },
  leak(E, ev, t) { // alarm donk; more hearts, more alarm
    const hearts = Number(ev.hearts) || 1; const heavy = hearts > 1 || ev.boss;
    const v = voice(E, 'leak', t, 0.7, panX(ev.x), 0.25, heavy ? 2.4 : 1); if (!v) return; const o = v.o; t = v.t;
    duck(E, heavy ? 0.45 : 0.7, t, heavy ? 1.6 : 0.7);
    const reps = clamp(1 + Math.floor(hearts / 2), 1, 4);
    for (let r = 0; r < reps; r++) {
      for (const [m, dt] of [[62, 0], [58, 0.18]]) {
        const at = t + r * 0.42 + dt;
        pluck2(E, o, mtof(m - (r > 1 ? 2 : 0)), at, 0.13, 0.25, 3, 3);
        glide(E, o, 'sine', mtof(m + 12), mtof(m), at, 0.16, 0.12, 0.002); // the "donk"
      }
    }
    drum(E, o, t, 0.35, { f0: 95, f1: 40, dec: 0.4, click: 0.5 });
    if (heavy) { jackpotBell(E, o, t + 0.05, 0.25 * reps, 0.02); drum(E, o, t + 0.42, 0.4, { f0: 80, f1: 32, dec: 0.6 }); }
    if (hearts >= 4) { thunder(E, o, t + 0.3, 0.3, 2.2); glide(E, o, 'sawtooth', 700, 200, t + reps * 0.42, 0.6, 0.04, 0.02); }
  },
  scramble(E, ev, t) { // a magic whoosh and a die rerolling in its cup
    const v = voice(E, 'scramble', t, 0.75, panX(slotX(ev.slot)), 0.45, 1.6); if (!v) return; const o = v.o; t = v.t;
    whoosh(E, o, t, 0.6, 0.1, 400, 7000, 2.5, 'bandpass', 0.3);
    [96, 93, 91, 88, 86, 84, 81].forEach((m, i) => glock(E, o, mtof(m), t + i * 0.04, 0.03)); // a shimmering gliss down
    glide(E, o, 'triangle', 1200, 300, t + 0.05, 0.5, 0.04, 0.05);
    if (!sample(E, o, 'dieShuffle', t + 0.25, 0.42, { dur: 0.8, rate: 1.15 })) tumble(E, o, t + 0.3, 0.1, 6);
  },
  drain(E, ev, t) { // a descending "wah" and a crack (a shatter when the die is gone)
    const gone = Number(ev.tier) === 0;
    const v = voice(E, 'drain', t, 0.75, panX(slotX(ev.slot)), 0.35, 1.6); if (!v) return; const o = v.o; t = v.t;
    const s = osc(E, 'sawtooth', 420, t, t + 0.8); s.frequency.exponentialRampToValueAtTime(130, t + 0.7);
    const bp = filt(E, 'bandpass', 1400, 4); bp.frequency.setValueAtTime(1600, t); bp.frequency.exponentialRampToValueAtTime(350, t + 0.7);
    const g = gain(E, 0, o); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.12, t + 0.06); g.gain.linearRampToValueAtTime(0, t + 0.75);
    s.connect(bp); bp.connect(g); E.gc(g, t + 0.85);
    const c = t + 0.6;
    crackle(E, o, c, gone ? 0.2 : 0.14, gone ? 22 : 9, gone ? 0.45 : 0.18, 2600, 0.8);
    whoosh(E, o, c, 0.05, 0.12, 5000, 3000, 1, 'highpass', 0.001);
    drum(E, o, c, gone ? 0.3 : 0.18, { f0: 160, f1: 60, dec: 0.2, click: 0.8, cf: 2000 });
    if (gone) sample(E, o, 'dieThrow', c + 0.05, 0.3, { rate: 0.75 });
  },
  summon(E, ev, t) { // a ghostly cackle and pumpkinlings rolling in
    const v = voice(E, 'summon', t, 0.75, panX(ev.x), 0.55, 1.8); if (!v) return; const o = v.o; t = v.t;
    cackle(E, o, t, 0.08, rnd(170, 210), 4);
    theremin(E, o, mtof(86), t + 0.05, 0.025, 0.9, mtof(74));
    whoosh(E, o, t, 1, 0.04, 300, 2000, 2, 'bandpass', 0.4);
  },
  win(E, ev, t) { // a popper and chips everywhere (the fanfare is in the music)
    const v = voice(E, 'win', t, 0.75, 0, 0.3, 2); if (!v) return; const o = v.o; t = v.t;
    whoosh(E, o, t, 0.06, 0.25, 3000, 1500, 0.8, 'bandpass', 0.001);
    glide(E, o, 'sine', 600, 2400, t + 0.02, 0.25, 0.05, 0.01);
    chipCascade(E, o, t + 0.1, 6, 0.3);
  },
  lose(E, ev, t) { // the table tips: a heavy collapse and dice scattering (the sad trombone is in the music)
    const v = voice(E, 'lose', t, 0.75, 0, 0.3, 2); if (!v) return; const o = v.o; t = v.t;
    duck(E, 0.5, t, 0.8);
    whoosh(E, o, t, 0.6, 0.12, 1800, 300, 0.9, 'bandpass', 0.05);
    for (const [dt, f] of [[0.2, 110], [0.42, 90], [0.6, 75]]) drum(E, o, t + dt, 0.32, { f0: f, f1: 35, dec: 0.4, click: 0.7, cf: 1000 });
    if (!sample(E, o, 'diceThrow', t + 0.25, 0.4, { rate: 0.8 })) tumble(E, o, t + 0.25, 0.1, 7);
  },
};

// Plucked string: a waveform through a closing lowpass.
function pluck2(E, dest, f, t, vol, dec, bright = 3, q = 1) {
  const end = t + dec + 0.05;
  const o = osc(E, 'sawtooth', f, t, end);
  const lp = filt(E, 'lowpass', 1000, q);
  lp.frequency.setValueAtTime(Math.min(f * bright, 9000), t);
  lp.frequency.exponentialRampToValueAtTime(Math.max(f * 1.2, 120), t + Math.min(0.35, dec * 0.4));
  const g = gain(E, 0, dest); ad(g.gain, t, vol, 0.002, dec);
  o.connect(lp); lp.connect(g);
  E.gc(g, end);
}

const UI = {
  click(E, t) {
    const v = voice(E, 'click', t, 0.7, 0, 0.02, 0.2); if (!v) return;
    tick(E, v.o, v.t, 0.16, 1500); whoosh(E, v.o, v.t, 0.02, 0.04, 4000, 3000, 1, 'highpass', 0.001);
    sample(E, v.o, 'chipLay', v.t, 0.1, { rate: 1.3, dur: 0.12 });
  },
  pick(E, t) { // a die picked up off the felt
    const v = voice(E, 'pick', t, 0.8, 0, 0.12, 0.6); if (!v) return;
    if (!sample(E, v.o, 'dieGrab', v.t, 0.4)) { clack(E, v.o, v.t, 0.08, 1700); glide(E, v.o, 'sine', 420, 700, v.t, 0.08, 0.08, 0.004); }
  },
  deny(E, t) {
    const v = voice(E, 'deny', t, 0.5, 0, 0.05, 0.35); if (!v) return;
    pluck2(E, v.o, mtof(52), v.t, 0.2, 0.12, 3, 1); pluck2(E, v.o, mtof(48), v.t + 0.11, 0.2, 0.16, 3, 1);
  },
  hover(E, t) { const v = voice(E, 'hover', t, 0.5, 0, 0, 0.05); if (!v) return; tick(E, v.o, v.t, 0.08, 2600); },
  open(E, t) {
    const v = voice(E, 'open', t, 0.75, 0, 0.25, 0.8); if (!v) return;
    whoosh(E, v.o, v.t, 0.18, 0.05, 1200, 4000, 1.2, 'bandpass', 0.05);
    vibes(E, v.o, mtof(74), v.t + 0.02, 0.09, 0.4); vibes(E, v.o, mtof(81), v.t + 0.09, 0.09, 0.5);
  },
  close(E, t) {
    const v = voice(E, 'close', t, 0.75, 0, 0.25, 0.8); if (!v) return;
    whoosh(E, v.o, v.t, 0.16, 0.045, 3500, 1200, 1.2, 'bandpass', 0.04);
    vibes(E, v.o, mtof(81), v.t + 0.02, 0.09, 0.4); vibes(E, v.o, mtof(74), v.t + 0.09, 0.09, 0.5);
  },
  tick(E, t) { // the countdown to the next wave
    const v = voice(E, 'tick', t, 0.7, 0, 0.12, 0.6); if (!v) return;
    tick(E, v.o, v.t, 0.16, 1250); vibes(E, v.o, mtof(81), v.t, 0.05, 0.3);
  },
  roll(E, t) { // the roll button: a chunky press and the dice rattling in the cup
    const v = voice(E, 'uiRoll', t, 0.75, 0, 0.08, 0.4); if (!v) return;
    tick(E, v.o, v.t, 0.14, 1100); drum(E, v.o, v.t, 0.12, { f0: 220, f1: 120, dec: 0.06, click: 0.5, cf: 2500 });
    crackle(E, v.o, v.t + 0.02, 0.1, 7, 0.16, 1700, 2.5);
  },
};

// Events that also move the music.
const EVENT_PHASE = { waveEnd: 'break', win: 'won', lose: 'lost' };
function eventPhase(ev) { return ev.type === 'waveStart' ? (ev.boss ? 'boss' : 'wave') : EVENT_PHASE[ev.type]; }

function dispatch(E, ev, t, sounds) {
  if (ev.type === 'waveStart') { waveNo = Number(ev.wave) || waveNo; E.waveNo = waveNo; }
  const p = eventPhase(ev); if (p) goPhase(p);
  if (!sounds) return;
  const f = Object.prototype.hasOwnProperty.call(SFX, ev.type) ? SFX[ev.type] : null;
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

function fetchSamples(eng) {
  try {
    loadSamples(eng.ctx).then((s) => {
      if (E !== eng) return;
      for (const [k, list] of Object.entries(s)) if (list.length) eng.samples[k] = list;
      if (Object.keys(SAMPLE_SET).some((k) => !eng.samples[k] || !eng.samples[k].length)) eng.retry = true; // try the rest on a later init
    }).catch(() => {});
  } catch { /* ignore */ }
}

export const audio = {
  init() {
    try {
      if (E) { if (E.retry) { E.retry = false; fetchSamples(E); } wake(); return; }
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext; if (!AC) return;
      let ctx = null;
      try { ctx = new AC({ latencyHint: 'interactive' }); } catch { ctx = new AC(); }
      try { E = makeEngine(ctx); } catch (e) { try { ctx.close(); } catch { /* ignore */ } E = null; return; }
      E.waveNo = waveNo;
      fetchSamples(E);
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
      X.samples = await loadSamples(oc); // decode into this context before scheduling anything
      scenario(X, String(name), sec);
      const buf = await oc.startRendering();
      let peak = 0; let sum = 0; let bad = 0;
      for (let ch = 0; ch < buf.numberOfChannels; ch++) {
        const d = buf.getChannelData(ch);
        for (let i = 0; i < d.length; i++) { const x = d[i]; if (!Number.isFinite(x)) { bad++; continue; } const a = Math.abs(x); if (a > peak) peak = a; sum += x * x; }
      }
      return { peak, rms: Math.sqrt(sum / (buf.length * buf.numberOfChannels)), bad, sampled: X.sampled };
    };
    const a = await run(false); const b = await run(true);
    const r4 = (x) => Math.round(x * 1e4) / 1e4;
    return { name: String(name), seconds: sec, peak: r4(a.peak), rms: r4(a.rms), rawPeak: r4(b.peak), rawRms: r4(b.rms), nonFinite: a.bad + b.bad, samples: a.sampled };
  },
  _state() { return E ? { state: E.ctx.state, phase: E.phase, trash: E.trash.length, sfxAlive: E.ends.length, samples: Object.values(E.samples).reduce((n, l) => n + l.length, 0) } : null; },
};

function scenario(X, name, sec) {
  const [kind, arg, arg2] = name.split(':');
  if (kind === 'music') { X.waveNo = 8; setPhase(X, arg, 0); musicTick(X, sec); ambTick(X, sec); return; }
  if (kind === 'amb') { setAmb(X, arg, 0); ambTick(X, sec); return; }
  if (kind === 'ui') { if (Object.prototype.hasOwnProperty.call(UI, arg)) UI[arg](X, 0.02); return; }
  if (kind === 'stress') { // a busy late wave: every frame brings shots from every face, hits, kills and chips
    X.waveNo = 12; setPhase(X, 'wave', 0); musicTick(X, sec); ambTick(X, sec);
    const rx = () => rnd(-4.3, 4.3);
    let f = 0;
    for (let t = 0.02; t < sec - 0.5; t += 1 / 60, f++) {
      const evs = [];
      for (let i = 0; i < 4; i++) evs.push({ type: 'shoot', face: 1 + ((f + i) % 5), tier: 1 + (i % 4), slot: (f + i) % 15 });
      if (f % 3 === 0) evs.push({ type: 'bolt', slot: f % 15, tier: 3, chain: [{}, {}, {}] });
      for (let i = 0; i < 4; i++) evs.push({ type: 'hit', face: 1 + (i % 5), x: rx(), y: -2.75 });
      for (let i = 0; i < 2; i++) evs.push({ type: 'kill', kind: pick(['skeleton', 'ghost', 'zombie', 'pumpkin', 'pumpkinling', 'vampire']), x: rx(), chips: 4 });
      if (f % 3 === 0) evs.push({ type: 'burst', face: 2, tier: 1 + (f % 4), x: rx() });
      if (f % 4 === 0) evs.push({ type: 'chips', slot: f % 15, amount: 6 }, { type: 'spawn', kind: pick(['skeleton', 'ghost']), x: -4.3 });
      if (f % 30 === 0) evs.push({ type: 'leak', hearts: 1, x: 4.3 }, { type: 'roll', slot: 3, face: 2 }, { type: 'merge', to: 4, tier: 3, face: 5 }, { type: 'hand', row: 1, kind: 'pair' }, { type: 'swap', from: 1, to: 2 });
      if (f % 90 === 45) evs.push({ type: 'scramble', slot: 6, x: 0 }, { type: 'drain', slot: 7, tier: 1 }, { type: 'summon', x: 2 });
      for (const ev of evs) SFX[ev.type](X, ev, t);
    }
    return;
  }
  const n = Number(arg);
  const boss = arg === 'boss' || BOSS_KINDS.has(arg);
  const ev = { type: kind, x: 0, y: -2.75, slot: 7, from: 6, to: 7, row: 1, id: 3, wave: 5 };
  switch (kind) {
    case 'shoot': ev.face = n || 1; ev.tier = Number(arg2) || 1; break;
    case 'bolt': ev.chain = Array.from({ length: n || 3 }, () => ({ x: 0, y: 0 })); ev.tier = Number(arg2) || 1; break;
    case 'merge': ev.tier = n || 2; ev.face = Number(arg2) || 1; break;
    case 'drain': ev.tier = Number.isFinite(n) && arg !== undefined && arg !== '' ? n : 2; break;
    case 'hand': ev.kind = arg || 'pair'; break;
    case 'kill': case 'spawn': ev.kind = arg === 'boss' ? 'gravelord' : arg || 'skeleton'; ev.boss = boss; ev.chips = 5; break;
    case 'leak': ev.hearts = n || 1; ev.boss = (n || 1) >= 4; break;
    case 'waveStart': ev.boss = boss ? (BOSS_KINDS.has(arg) ? arg : 'gravelord') : null; break;
    case 'waveEnd': ev.bonus = n || 40; break;
    case 'powerUp': ev.lvl = n || 1; ev.face = Number(arg2) || 1; break;
    case 'chips': ev.amount = n || 3; break;
    case 'roll': ev.face = n || 1; ev.tier = 1; break;
    default: break;
  }
  if (Object.prototype.hasOwnProperty.call(SFX, kind)) SFX[kind](X, ev, 0.02);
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
