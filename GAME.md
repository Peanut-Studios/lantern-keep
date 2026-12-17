# Game design (v3 "Stack Up", 2026-12-17)

z playtested v2 (Lantern Keep, light-gated tower defense) and ranked it last of six: "so not fun, and the graphics/characters suck", then asked: "completely revamp, tower defense but completely different concept". v3 is a new game in the same repo (the repo and itch slug stay `lantern-keep`; the title on the page is new).

- **Title:** Stack Up
- **One-line pitch:** Floors roll in on a conveyor; stack them into towers. Height is range, every floor is a weapon, and matching floors fuse.
- **Core verb:** stack (drop the floor from the belt onto a tower site).
- **Loop:** 10 waves of saucers fly a winding road to your keep, about 5 minutes. Floors keep arriving on a 4-slot belt, during waves too, so you decide under pressure: fuse for power, mix for height and range, or cap with a roof. Wave 10 brings the Mothership.
- **Win / lose / score:** 20 hearts; a saucer at the keep takes 1 (the Mothership 10). Survive wave 10 to win. Score = kills + 40 per wave + 3 per fusion + early-call bonus + 10 per heart left on a win.
- **Controls:** click a floor on the belt (or keys 1-4), then click a tower site (drag and drop works too). Right click or X on a belt floor trashes it. N calls the next wave early for a bonus. F = x2 speed, P = pause, M = mute.

## Stacking rules
- A tower's range grows with every floor (+0.38 tiles per floor above the first). A roof caps the tower for +1.2 range, but it can never grow again.
- Every attack floor fires on its own from its own height.
- Drop a floor onto an identical floor (same kind and level) and they fuse into the next level; fusions chain (L2 + L1 + L1 = L3). Level 3 is the max. Fusing trades height (range) for power (L2 = ~3x, L3 = ~8x damage).
- Max 7 floors. The belt holds 4: a new arrival pushes the oldest off.

| Floor | Does |
| --- | --- |
| Ballista | Fast homing bolts at the saucer closest to the keep |
| Cannon | Shells that burst on a group |
| Catapult | Slow, long range boulders, big burst |
| Crystal | Boosts the damage of the floors right above and below it |
| Roof | Caps the tower: much more range, no more floors (from wave 3) |

## Enemies (Kenney Tower Defense Kit saucers)
Scout (basic), Runner (fast), Tank (armor 4), Zapper (shoots the top floor off the tallest tower nearby every 5 s), Mothership (boss, wave 10: zaps fast, costs 10 hearts).

## Look and feel
- A bright, toy-like low-poly 3D diorama (three.js) built from Kenney's CC0 Tower Defense Kit: green tiles, a sandy road, trees and rocks, stacked modular towers with real weapon models that turn to face their target, hovering saucers. Soft shadows, a tilted isometric camera.
- Juice: floors drop in with a bounce, fusions flash and squash, zaps blast floors off with debris, saucers wobble and pop into confetti, floating numbers, screen shake on leaks.
- Interface: crisp HTML/CSS (Fredoka + Nunito), bright and chunky: the belt of floor cards along the bottom, wave and hearts at the top.

## Out of scope
More maps, a shop or currency, saving mid-run.

## Playtest bot
For each floor on the belt it tries every site and keeps the drop that raises the stack's expected damage on the road the most (fusions, crystals and roofs fall out of that); it trashes useless floors when the belt is full. Checks: board, stacking and fusion rules, range from height, roofs, crystals, belt, waves, leaks, armor, zappers, the boss, the bot wins 45-85%, a blind stacker (random sites) does clearly worse, the idle player loses early, a run is 2.5 to 7 minutes.

## Code contract
- Board 13 x 9 tiles, 1 unit per tile, x right, y down; the 3D scene maps (x, y) to (x, 0, y). `ROAD`, `SITES`, `BOARD` in `data.js`; `PATH`, `ROAD_TILES`, `KEEP`, `stackResult`, `floorRange`, `coverage` in `logic.js`.
- Actions: `game.place(slot, site)`, `game.trash(slot)`, `game.callWave()`, `game.preview(slot, site)` → `{ok, why, floors, fused}`, `game.step(dt)`.
- State: `game.phase` ('break' | 'wave' | 'won' | 'lost'), `game.wave`, `game.waveNo`, `game.breakT`, `game.hearts`, `game.conveyor[]` `{id, kind}`, `game.arriveT`, `game.towers[]` `{site, x, y, floors: [{id, kind, lvl, aim, target, fired}]}`, `game.monsters[]` `{id, kind, hp, maxHp, x, y, ang, hitT, aim, zapT}`, `game.shots[]` `{id, kind, lvl, x, y, h, ang, lob}`.
- Events: `arrive, drop, place, fuse, blocked, trash, waveStart, waveEnd, spawn, shoot, hit, burst, armor, zap, kill, leak, win, lose`.
- Scene (`scene3d.js`): `new Scene3D(canvas)`, `await scene.load()`, `resize(w, h)`, `handle(events)`, `update(dt, game)`, `render(game)`, `pick(clientX, clientY)` → site or -1, `siteScreen(site)` → `{x, y}` in CSS px of the canvas, `hover` (site or -1), `ghost` (`{site, floors}` or null: a translucent preview stack), `thumbnail(kind, lvl)` → data URL of a floor for the belt cards.
