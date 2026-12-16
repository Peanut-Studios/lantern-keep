// All tuning numbers and content for Lantern Keep. Pure data, no logic.

// The world is 960x540 units: a 20x11 grid of 48-unit tiles, 6 units from the top.
export const WORLD = { w: 960, h: 540, tile: 48, cols: 20, rows: 11, top: 6 };

export const RULES = {
  hearts: 20,
  startGold: 150,
  duskTime: 20, // seconds of dusk before the night starts by itself (the first dusk is longer)
  firstDusk: 30,
  nights: 10,
  dawnGold: (n) => 28 + 4 * n, // paid when night n ends
  hpScale: (n) => 1 + 0.22 * (n - 1) + 0.016 * (n - 1) ** 2, // monster health multiplier on night n (bosses too)
  spawnGap: 0.62, // seconds between monsters (plus a little jitter)
  sellBack: 0.6, // share of the gold spent that selling returns
  keepLight: 2.3, // radius of the keep's brazier, in tiles
  glow: 0.8, // every piece lights a small circle of this radius, in tiles
  darkSpeed: 1.8, // shades move this much faster in the dark
  dimTime: 2.5, // seconds a lantern stays dimmed after the last moth in its light
  dimLight: 0.55, // a dimmed lantern's light radius is multiplied by this
  burnShow: 0.6, // seconds a burned monster shows its flames (burnT)
  bossSlow: 0.5, // bosses feel only this share of a bell's slow
  queenCall: 5, // seconds between the Moth Queen's calls
  queenBrood: 2, // moths per call
  maxMoths: 24, // the queen stops calling while this many moths fly
  blessAfter: [2, 4, 6, 8], // dawns that offer a pick of blessings
  blessChoices: 3,
};

// The road, as tile corners from the left edge to the keep's gate.
export const ROAD = [[-1, 2], [4, 2], [4, 8], [9, 8], [9, 3], [14, 3], [14, 7], [17.6, 7]];
// The keep sits on these tiles (gate at the left of row 7).
export const KEEP = { c0: 18, c1: 19, r0: 5, r1: 9 };
// Old trees and rocks: tiles you cannot build on.
export const BLOCKED = [[1, 5], [2, 9], [6, 0], [7, 5], [11, 10], [12, 6], [16, 1], [17, 10], [0, 0], [19, 0], [6, 10], [11, 0]];

// Pieces you can build. Per level: [L1, L2, L3].
export const PIECES = {
  lantern: {
    name: 'Lantern', key: '1', cost: 30, up: [24, 36],
    light: [2.4, 3.0, 3.6], // light radius in tiles
    blurb: 'Lights the road. Towers only shoot monsters standing in light.',
  },
  archer: {
    name: 'Archer', key: '2', cost: 50, up: [40, 60],
    range: [2.7, 3.0, 3.3], dmg: [10, 16, 24], rate: [0.55, 0.45, 0.38], speed: 520,
    blurb: 'Quick arrows at the lit monster closest to the keep. Armor blunts them.',
  },
  mage: {
    name: 'Mage', key: '3', cost: 85, up: [65, 95],
    range: [2.3, 2.6, 2.9], dmg: [16, 26, 40], rate: [1.4, 1.2, 1.0], speed: 300, splash: 0.95,
    pierce: true, // magic ignores armor
    blurb: 'Slow orbs that burst on a group. Magic passes through armor.',
  },
  bell: {
    name: 'Bell Tower', key: '4', cost: 70, up: [55, 80],
    range: [2.4, 2.7, 3.0], slow: [0.35, 0.45, 0.55], slowTime: 1.6, rate: [2.2, 2.0, 1.8],
    blurb: 'Rings out and slows every lit monster in range. No damage.',
  },
  brazier: {
    name: 'Brazier', key: '5', cost: 110, up: [80, 110],
    light: [1.5, 1.8, 2.1], dmg: [6, 10, 15], rate: [0.5, 0.5, 0.5], // fire ignores armor
    blurb: 'A small light of its own that burns every monster inside it.',
  },
};

export const MONSTERS = {
  goblin: { name: 'Goblin', hp: 30, speed: 92, gold: 5, size: 15, blurb: 'Quick to anger, quick to fall.' },
  wolf: { name: 'Wolf', hp: 22, speed: 150, gold: 5, size: 15, blurb: 'Fast. Light the road well ahead of it.' },
  skeleton: { name: 'Skeleton', hp: 80, speed: 64, gold: 9, size: 15, blurb: 'Slow and tough.' },
  shade: { name: 'Shade', hp: 34, speed: 78, gold: 7, size: 15, dark: true, blurb: 'Runs nearly twice as fast in the dark.' },
  moth: { name: 'Moth', hp: 26, speed: 88, gold: 4, size: 14, flying: true, blurb: 'Flies to the lanterns and dims them while it lives.' },
  brute: { name: 'Brute', hp: 150, speed: 48, gold: 12, size: 18, armor: 6, blurb: 'Armored: arrows do 6 less damage. Magic and fire pass through.' },
  queen: { name: 'Moth Queen', hp: 260, speed: 42, gold: 50, size: 22, hearts: 3, boss: true, flying: true, blurb: 'Boss of night 5. Calls moths as she flies. Costs 3 hearts.' },
  king: { name: 'Bone King', hp: 800, speed: 40, gold: 80, size: 26, hearts: 5, boss: true, armor: 3, blurb: 'The boss of the last night. Lightly armored. Costs 5 hearts.' },
};

// What walks on each night: [monster, count]. One new thing a night until night 7.
export const NIGHTS = [
  [['goblin', 8]], // 1 goblins
  [['goblin', 10], ['wolf', 4]], // 2 wolves
  [['goblin', 8], ['skeleton', 5], ['wolf', 4]], // 3 skeletons
  [['goblin', 10], ['moth', 6], ['wolf', 5]], // 4 moths
  [['queen', 1], ['moth', 4], ['goblin', 12], ['wolf', 4]], // 5 the Moth Queen
  [['shade', 14], ['skeleton', 6], ['goblin', 12], ['wolf', 8], ['moth', 4]], // 6 shades
  [['brute', 5], ['skeleton', 8], ['goblin', 14], ['wolf', 6]], // 7 brutes
  [['brute', 7], ['shade', 12], ['skeleton', 6], ['moth', 10], ['wolf', 10], ['goblin', 10]], // 8 everything
  [['brute', 10], ['skeleton', 12], ['shade', 14], ['moth', 12], ['wolf', 12]], // 9 the big push
  [['king', 1], ['brute', 6], ['skeleton', 8], ['shade', 10], ['moth', 8], ['wolf', 10]], // 10 the Bone King
];

// Picked one of three after nights 2, 4, 6 and 8 (RULES.blessAfter). Effects live in logic.js.
export const BLESSINGS = {
  bright: { name: 'Bright Oil', blurb: 'Lanterns shine 20% wider.' },
  fletching: { name: 'Fletching', blurb: 'Archers deal 25% more damage.' },
  focus: { name: 'Arcane Focus', blurb: 'Mage bursts are 30% wider.' },
  walls: { name: 'Mended Walls', blurb: 'The keep gains 5 hearts.' },
  tithe: { name: 'Tithe', blurb: 'Gain 80 gold now.' },
  toll: { name: 'Deep Toll', blurb: 'Bells slow 60% longer, and a little harder.' },
  wicks: { name: 'Long Wicks', blurb: 'Moths can no longer dim your lanterns.' },
  embers: { name: 'Embers', blurb: 'Braziers burn 40% hotter.' },
  eyes: { name: 'Keen Eyes', blurb: 'Archers, mages and bells reach 12% farther.' },
  hearth: { name: 'Hearthglow', blurb: 'The keep and every piece glow 35% wider.' },
};

// The painted look of the map. UI colors live in style.css :root.
export const THEME = {
  grass: ['#3f6b3a', '#4f7d42', '#5f8f4a', '#6f9e52', '#86ad5c'],
  flowers: ['#f6d77a', '#f2a7b8', '#d8e8f4', '#f6b36a'],
  road: '#c9a46a', roadEdge: '#7a5634', roadLight: '#e2c48c',
  ink: '#2a1d1a',
  night: [16, 18, 52], // the dark, as rgb
  dusk: 0.42, // how dark it is between nights
  dark: 0.86, // how dark it is at night
  warm: '255, 196, 110',
};
