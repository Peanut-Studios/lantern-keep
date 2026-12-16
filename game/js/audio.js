// Sound and music. STUB: the audio pass replaces this with WebAudio-synthesized sound.
// The page calls these; they must never throw, and must stay silent until init() runs
// from a user gesture.
export const audio = {
  init() {}, // call on the first click (browsers block sound before a gesture)
  handle(events) {}, // rules events from game.step / build / upgrade / sell
  phase(name) {}, // 'title' | 'dusk' | 'night' | 'boss' | 'won' | 'lost'
  ui(name) {}, // 'click' | 'pick' | 'deny' | 'hover' | 'open' | 'close'
  setVolume(v) {}, // 0..1
  get muted() { return false; },
  toggleMute() {},
};
