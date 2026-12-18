// All tuning numbers and content for Dice Siege. Pure data, no logic.
// World: the dice table is centred on (0, 0); x right, y down (3D: (x, 0, y)), 1 unit = one die slot.

export const BOARD = { cols: 5, rows: 3, gap: 1.25 };
// The monsters' track around the table: in at the bottom left, round the top, out at the bottom right.
export const TRACK = [[-4.3, 3.6], [-4.3, -2.75], [4.3, -2.75], [4.3, 3.6]];

export const RULES = {
  hearts: 10,
  waves: 15,
  startChips: 100,
  rollCost: (n) => 8 + 4 * n, // the n-th roll (0-based) of the run
  firstBreak: 6, // seconds before wave 1
  breakTime: 4, // seconds between waves
  spawnGap: (w) => Math.max(0.38, 0.85 - 0.03 * w),
  count: (w) => 7 + 2 * w,
  hpScale: (w) => 1.29 ** (w - 1),
  waveBonus: (w) => 15 + 5 * w,
  chipMul: 1.6, // chips per kill multiplier
  maxTier: 6,
  tierPower: [1, 2.6, 6.5, 16, 38, 90], // damage multiplier by tier
  powerUp: { max: 5, cost: [150, 300, 500, 800, 1200], per: 0.2 }, // per face: +20% damage per level
};

// Faces: a die's face is its defender. Pips 1-6.
export const FACES = {
  1: { key: 'arrow', name: 'Arrow', color: '#f2f2f2', pip: '#e8433c', dmg: 9, rate: 0.85, blurb: 'Fast single shots at the monster in front.' },
  2: { key: 'fire', name: 'Fire', color: '#ff8a3d', pip: '#c2410c', dmg: 11, rate: 1.45, splash: 0.95, blurb: 'Fireballs that burst on a group.' },
  3: { key: 'frost', name: 'Frost', color: '#8fd8ff', pip: '#1b7fc4', dmg: 4, rate: 1.1, slow: 0.4, slowTime: 1.8, blurb: 'Chills the monster in front: 40% slower.' },
  4: { key: 'bolt', name: 'Bolt', color: '#ffd23f', pip: '#b45309', dmg: 7, rate: 1.25, chain: 3, blurb: 'Lightning that jumps to 3 monsters.' },
  5: { key: 'venom', name: 'Venom', color: '#7ee05a', pip: '#2f7f28', dmg: 3, rate: 1.5, poison: 0.025, poisonTime: 4, blurb: 'Poison: 2.5% of max health a second. Melts bosses.' },
  6: { key: 'lucky', name: 'Lucky', color: '#e85bd3', pip: '#7a1f6e', chips: 3, every: 4, blurb: 'Makes chips instead of shooting: 3 per tier every 4 s.' },
};
export const FACE_IDS = [1, 2, 3, 4, 5, 6];

// Row hands: the five dice in a row (by face) power each other up. Best hand per row only.
export const HANDS = {
  pair: { name: 'Pair', dmg: 0.2, rate: 0, blurb: 'Two of a face: those dice +20% damage.' },
  twopair: { name: 'Two pair', dmg: 0.3, rate: 0, blurb: 'Two pairs: those dice +30% damage.' },
  three: { name: 'Three of a kind', dmg: 0.45, rate: 0, blurb: 'Three of a face: those dice +45% damage.' },
  full: { name: 'Full house', dmg: 0.55, rate: 0.15, blurb: 'Three and two: the whole row +55% damage, +15% fire rate.' },
  straight: { name: 'Straight', dmg: 0.4, rate: 0.4, blurb: '1-2-3-4-5 or 2-3-4-5-6: the whole row +40% damage and fire rate.' },
  four: { name: 'Four of a kind', dmg: 0.9, rate: 0.2, blurb: 'Four of a face: those dice +90% damage, +20% fire rate.' },
  five: { name: 'Jackpot', dmg: 2.5, rate: 0.5, blurb: 'Five of a face: the whole row +250% damage, +50% fire rate.' },
};

export const ENEMIES = {
  skeleton: { name: 'Skeleton', hp: 30, speed: 1.05, chips: 3, model: 'skeleton', blurb: 'Rattles round the table.' },
  ghost: { name: 'Ghost', hp: 18, speed: 1.9, chips: 3, model: 'ghost', blurb: 'Fast and flimsy.', from: 2 },
  zombie: { name: 'Zombie', hp: 95, speed: 0.6, chips: 6, model: 'zombie', blurb: 'Slow and tough.', from: 3 },
  pumpkin: { name: 'Pumpkin', hp: 55, speed: 0.95, chips: 5, model: 'pumpkinCarved', split: 3, blurb: 'Bursts into 3 pumpkinlings.', from: 6 },
  pumpkinling: { name: 'Pumpkinling', hp: 12, speed: 1.6, chips: 1, model: 'pumpkin', small: true, blurb: 'Tiny and quick.' },
  vampire: { name: 'Vampire', hp: 70, speed: 1.25, chips: 7, model: 'vampire', heal: 0.04, blurb: 'Heals 4% a second while untouched.', from: 8 },
  // Bosses: every 5 waves. Each one messes with your dice.
  gravelord: { name: 'Grave Lord', hp: 1500, speed: 0.38, chips: 120, model: 'skeleton', boss: true, hearts: 4, power: { kind: 'scramble', every: 5 }, blurb: 'Every 5 s it rerolls one of your dice.' },
  count: { name: 'The Count', hp: 5200, speed: 0.36, chips: 250, model: 'vampire', boss: true, hearts: 5, power: { kind: 'drain', every: 6 }, blurb: 'Every 6 s it drains a die down one tier.' },
  lich: { name: 'Pumpkin King', hp: 16000, speed: 0.33, chips: 0, model: 'pumpkinTallCarved', boss: true, hearts: 10, power: { kind: 'summon', every: 4 }, blurb: 'Summons pumpkinlings and rerolls dice. The last boss.' },
};
export const BOSS_AT = { 5: 'gravelord', 10: 'count', 15: 'lich' };

// What each wave brings (the boss arrives a quarter of the way in).
export function waveMix(w) {
  const mix = { skeleton: 10 };
  if (w >= ENEMIES.ghost.from) mix.ghost = 3 + w * 0.3;
  if (w >= ENEMIES.zombie.from) mix.zombie = 2 + w * 0.2;
  if (w >= ENEMIES.pumpkin.from) mix.pumpkin = 2 + w * 0.15;
  if (w >= ENEMIES.vampire.from) mix.vampire = 2 + w * 0.15;
  return mix;
}
