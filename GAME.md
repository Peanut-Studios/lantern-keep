# Game design (v4 "Dice Siege", 2026-12-18)

History: v1/v2 were "Lantern Keep" (light-gated tower defense), v3 was "Stack Up" (stack tower floors). z found both not fun and asked to scrap stacking for "a totally different concept" based on what is popular on itch.io. Dice and merge defense games sit high in itch's top-rated tower defense list (dice-as-units lane defense, "tower defense meets Yahtzee"), so v4 is a dice + merge defense with poker-style row hands. The repo keeps the name `lantern-keep`; the itch page is being renamed.

- **Title:** Dice Siege
- **One-line pitch:** Roll dice onto a casino table. Every face is a defender, matching dice merge into stronger ones, and rows that make poker hands power up.
- **Core verbs:** roll, merge (drag a die onto a matching die), arrange (drag dice into rows that make hands).
- **Loop:** 15 waves of monsters march round the table's rim, about 6 minutes. Kills pay chips. Chips buy rolls (each roll costs more) and face power-ups. Bosses on waves 5, 10 and 15 mess with your dice.
- **Win / lose / score:** 10 hearts; a monster that gets round costs 1 (a boss 4 to 10). Survive wave 15. Score = kills + 50 a wave + 5 a merge + 25 a heart on a win.

## Rules
- The table has 3 rows of 5 slots. **Roll** puts a tier 1 die with a random face (1 to 6) in a random empty slot.
- Drag a die onto an empty slot to **move** it, onto a different die to **swap**, onto a die with the same face AND tier to **merge**: one die, one tier up (max 6), with a NEW random face (the gamble). Tier power: 1, 2.6, 6.5, 16, 38, 90.
- **Row hands** (best per row, by face, empty slots ignored): Pair, Two pair, Three of a kind, Full house, Straight (1-5 or 2-6), Four of a kind, Jackpot (five). They add damage (and some fire rate) to the dice in the hand. Merging can break a hand: that is the tension.
- **Faces:** 1 Arrow (fast single shots), 2 Fire (splash), 3 Frost (slows), 4 Bolt (chains to 3), 5 Venom (poison, % of max health: boss killer), 6 Lucky (makes chips instead of shooting).
- **Waves start when the player is ready** (Start wave button or N): between waves there is no timer, so the player can roll, merge and arrange calmly. z (2026-12-19) found the old 4 s auto-start too fast. Monsters inside a wave come about one a second at first, a bit faster later.
- **Power-ups:** per face, 5 levels, +20% damage each.
- Dice shoot the monster furthest along the track (no range limit; the table is small).

## Monsters (Kenney Graveyard Kit models)
Skeleton (basic), Ghost (fast), Zombie (tough), Pumpkin (bursts into 3 pumpkinlings), Vampire (heals while untouched). Bosses: Grave Lord (w5, rerolls your best dice), The Count (w10, drains a die a tier), Pumpkin King (w15, summons pumpkinlings and rerolls dice).

## Look and feel
- A midnight monster casino in low-poly 3D (three.js): a green felt dice table with gold trim and chip stacks, warm lamp light from above against a dark purple room with neon accents. Big chunky ivory-and-colored dice built in code (rounded cubes with real pips: the face up is the defender), tier shown by the die's material (ivory, jade, sapphire, ruby, amethyst, gold) and stars. Monsters from Kenney's CC0 Graveyard Kit waddle round the rim.
- Juice: dice tumble in when rolled (a real 3D roll that lands on its face), merges slam together with a flash and a reroll spin, hands light up their row with a neon label ("STRAIGHT!"), shots fly from the die's top, kills pop chips into the air, bosses glow and their powers hit a die visibly.
- Interface: crisp HTML/CSS casino style: deep purple and felt green, gold and neon pink, chip-shaped buttons. Fonts Fredoka + Nunito (already in the repo).
- Sound: Kenney Casino Audio (CC0) for dice and chips, plus the synthesized music and effects.

## Out of scope
Meta progression, more tables, online leaderboards.

## Playtest bot
Smart bot: free moves first (merges and swaps that raise the board's damage the most), then spends chips on a roll or a power-up, whichever adds more damage per chip. Checks: hands, rolls, moves, swaps, merges, tiers, power-ups, every face, every monster and boss, waves, leaks; the bot wins 40-85%; a bot that never arranges hands and a careless roller do clearly worse; runs last 4-8 minutes; something to do every few seconds.

## Code contract
- `SLOTS` (15: {i, r, c, x, y}), `PATH`, `pathAt`, `rowHand`, `handBonuses`, `boardPower` in `logic.js`; `BOARD`, `TRACK`, `RULES`, `FACES`, `HANDS`, `ENEMIES`, `BOSS_AT` in `data.js`. Board (x, y) maps to 3D (x, 0, y). Slot spacing 1.25.
- Actions: `game.roll()`, `game.move(from, to)` (move, swap or merge), `game.preview(from, to)` → `{ok, kind: 'move'|'swap'|'merge', tier}`, `game.powerUp(face)`, `game.callWave()` (starts the next wave; the break never ends by itself), `game.step(dt)`.
- State: `game.phase` ('break'|'wave'|'won'|'lost'), `wave`, `waveNo`, `breakT` (seconds spent in this break), `hearts`, `chips`, `rollCost`, `powerCost(face)`, `power{face: lvl}`, `slots[15]` (null or `{id, face, tier, aim, fired}`), `bonus[15]` `{dmg, rate}`, `hands[3]` (null or `{row, kind, slots}`), `monsters[]` `{id, kind, hp, maxHp, x, y, ang, hitT, slow, poisonT}`, `shots[]` `{id, face, tier, x, y, h, ang}`, `queue`.
- Events: `roll {slot, face, tier, id}`, `move {from, to}`, `swap {from, to}`, `merge {from, to, face, tier, id, gone}`, `hand {row, kind, slots}`, `powerUp {face, lvl}`, `blocked {why}`, `waveStart {wave, boss}`, `waveEnd {wave, bonus}`, `spawn`, `shoot {face, slot, tier}`, `bolt {slot, chain: [{x, y}]}`, `hit`, `burst`, `chips {slot, amount}`, `kill {kind, x, y, boss, chips}`, `leak {hearts}`, `scramble {slot, face, was, x, y}`, `drain {slot, tier, x, y}`, `summon`, `win`, `lose`.
