// All tuning numbers and content for Stack Up. Pure data, no logic.

// The board: 13 x 9 tiles, 1 unit per tile, x right, y down (3D: (x, 0, y)).
export const BOARD = { cols: 13, rows: 9 };

// The enemy road, as tile centers from the spawn portal to the keep.
export const ROAD = [[-0.6, 1], [3, 1], [3, 6], [7, 6], [7, 2], [10, 2], [10, 7], [12, 7]];
// Tower foundations: the only tiles you can build on (picked by road coverage, spread apart).
export const SITES = [[8, 4], [5, 5], [2, 3], [11, 5], [9, 6], [4, 3], [5, 7], [9, 1], [11, 3], [2, 5]];

export const RULES = {
  hearts: 20,
  waves: 10,
  slots: 4, // conveyor slots
  firstBreak: 10, // seconds before wave 1
  breakTime: 7, // seconds between waves
  arrive: 3.6, // seconds between new floors arriving on the conveyor during a wave
  arriveBreak: 1.8, // faster between waves
  startFloors: ['ballista', 'ballista', 'cannon'],
  maxHeight: 7,
  rangePerFloor: 0.38, // every floor above the first adds this much range to the whole tower
  hpScale: (w) => 1 + 0.9 * (w - 1) + 0.05 * (w - 1) ** 2,
  spawnGap: 0.45,
  callBonus: 5, // score per second skipped with "next wave now"
};

// Floors. Per level: [L1, L2, L3]. Two identical floors stacked fuse into the next level.
export const FLOORS = {
  ballista: { name: 'Ballista', weight: 32, range: 2.0, dmg: [7, 20, 56], rate: [0.5, 0.44, 0.38], speed: 14, color: '#e8a33c', blurb: 'Fast bolts at the enemy closest to the keep.' },
  cannon: { name: 'Cannon', weight: 26, range: 1.8, dmg: [11, 32, 90], rate: [1.25, 1.15, 1.05], speed: 9, splash: 0.85, color: '#5b6f8a', blurb: 'Shells that burst on a group.' },
  catapult: { name: 'Catapult', weight: 17, range: 2.7, dmg: [18, 52, 140], rate: [2.2, 2.0, 1.8], speed: 6, splash: 1.1, lob: true, color: '#9a6a3c', blurb: 'Slow, long range boulders that crush crowds.' },
  crystal: { name: 'Crystal', weight: 16, boost: [0.35, 0.8, 1.5], color: '#c46cf0', blurb: 'Boosts the damage of the floors right above and below it.' },
  roof: { name: 'Roof', weight: 9, rangeBonus: 1.2, fromWave: 3, color: '#d9534f', blurb: 'Caps a tower: every floor gets much more range, but the tower can never grow again.' },
};

export const ENEMIES = {
  scout: { name: 'Scout', hp: 26, speed: 1.6, armor: 0, model: 'ufoGreen', blurb: 'The basic saucer.' },
  runner: { name: 'Runner', hp: 17, speed: 2.7, armor: 0, model: 'ufoYellow', blurb: 'Fast and fragile.' },
  tank: { name: 'Tank', hp: 95, speed: 1.0, armor: 4, model: 'ufoPurple', blurb: 'Armored: every hit does 4 less. Heavy floors help.' },
  zapper: { name: 'Zapper', hp: 48, speed: 1.25, armor: 0, model: 'ufoRedWeapon', zap: { every: 5, range: 2.4 }, blurb: 'Shoots the top floor off the tallest tower nearby.' },
  mothership: { name: 'Mothership', hp: 3500, speed: 0.6, armor: 3, model: 'ufoPurpleWeapon', boss: true, hearts: 10, zap: { every: 2.6, range: 3.4 }, blurb: 'The boss. Zaps floors fast and costs 10 hearts.' },
};

// What comes in each wave: [enemy, count].
export const WAVES = [
  [['scout', 8]],
  [['scout', 10], ['runner', 4]],
  [['scout', 8], ['runner', 6], ['tank', 2]],
  [['zapper', 2], ['scout', 10], ['runner', 6]],
  [['tank', 5], ['scout', 10], ['runner', 8]],
  [['zapper', 4], ['runner', 12], ['tank', 5]],
  [['scout', 16], ['tank', 7], ['zapper', 4]],
  [['runner', 18], ['tank', 8], ['zapper', 5]],
  [['zapper', 6], ['tank', 12], ['runner', 16]],
  [['mothership', 1], ['tank', 10], ['zapper', 4], ['runner', 16]],
];
