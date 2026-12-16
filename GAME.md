# Game design

z asked for this game to be really GOOD with no size limit (2026-12-16), and for a hand-painted storybook look instead of pixel art. So the jam scope in `CLAUDE.md` is stretched here on purpose: one screen and one core mechanic still hold, the run is longer and richer.

- **Title:** Lantern Keep
- **One-line pitch:** Night falls on your keep, and your towers can only shoot what your lanterns light.
- **Core mechanic (the one verb):** place. Place lanterns to light the road, and towers to shoot inside that light. A tower ignores any monster standing in the dark.
- **Loop:** 10 nights on one winding road (about 5 to 7 minutes at x1, half that at x2). Between nights (dusk, 20 s, or press Begin night) you build with gold. Each night a wave walks the road to the keep. Kills pay gold, each dawn pays a bonus. After nights 2, 4, 6 and 8 you pick one of three Blessings. Night 5 brings the Moth Queen, night 10 the Bone King.
- **Win / lose / score:** the keep has 20 hearts; a monster at the gate takes 1 (bosses take more). Survive night 10 to win. Score = monsters slain + 25 per night survived + 10 per heart left on a win. Best score is saved.
- **Controls:** pick a build card (keys 1-5), click a free tile. Click a built piece to upgrade (U) or sell. Begin night (Space), x1/x2 speed (F), Esc cancels, M mutes.

## Pieces
| Piece | Does | Notes |
| --- | --- | --- |
| Lantern | Lights a circle | Does not attack. Moths dim it. |
| Archer | Quick arrows at the lit monster closest to the keep | Weak against armor |
| Mage | Slow orbs that burst on a group | Great against brutes |
| Bell Tower | Rings and slows every lit monster in range | No damage |
| Brazier | A small light of its own that burns every monster in it | Expensive, short range |
Every piece and the keep's brazier give off a small glow of their own.

## Monsters
goblin (basic), wolf (fast), skeleton (tough), shade (runs much faster in the dark), moth (flies the road; while lit by a lantern it dims that lantern), brute (armor), Moth Queen (boss, night 5, calls moths), Bone King (boss, night 10).

## Blessings (pick 1 of 3 after nights 2, 4, 6, 8)
Examples: Bright Oil (lanterns +20% light), Fletching (archers +25% damage), Arcane Focus (mage bursts +30% wider), Mended Walls (+5 hearts), Tithe (+80 gold now), Deep Toll (bells slow longer), Long Wicks (moths cannot dim lanterns), Embers (braziers +40% burn).

## Look and feel
- Hand-painted storybook at full resolution: soft gradients, rounded vector shapes with dark ink outlines, warm lantern light cutting a deep blue night. No pixel art anywhere.
- Interface: parchment panels, brass/amber buttons, Fredoka headings, Nunito text, toasts, tooltips, modals, small animations.
- Sprites face what they shoot or where they walk.
- Juice: flickering light pools, glowing eyes for monsters in the dark, arrows and orbs with trails, white hit flash, sparks, floating gold, screen shake at the gate, night and dawn banners, fireflies, sound and music.

## Out of scope
More maps, saving mid-run, online leaderboards.

## Playtest bot
Greedy builder: lanterns where they light the most unlit road, towers where they cover the most lit road, upgrades with spare gold, takes blessings, starts each night once it has spent. Checks: rules (light gating, costs, upgrades, sell, leaks, bosses, moths, armor, slow, burn, blessings), the bot wins most seeds but not all, a builder who never places lanterns does clearly worse, the idle player loses, a run ends in reasonable time.

## Code contract (the parts other files rely on)
- `game.pieces[]`: `{id, kind, c, r, x, y, lvl, aim, target, fired, dimT}` (`dimT > 0`: a lantern dimmed by moths).
- `game.monsters[]`: `{id, kind, hp, maxHp, x, y, ang, lit, hitT, wob, slowT, burnT}` (`slowT`/`burnT > 0`: slowed / burning).
- `game.lightList[]`: `{x, y, r, src, id}`; `game.isLit(x, y)`.
- `game.offer`: `null` or an array of 3 blessing ids waiting for a pick (dusk is paused while it waits); `game.choose(id)`; `game.blessings`: ids taken. `BLESSINGS` in `data.js`: `{id: {name, blurb}}`.
- Events from `step`/actions: `build, upgrade, sell, shoot{kind,id,x,y}, hit, burst, kill, leak, nightStart, dawn, win, lose`, plus `ring{id,x,y,r}`, `burn{x,y}`, `snuff{id,x,y}` (a moth dims a lantern), `summon{x,y}` (the queen calls moths), `armor{x,y}` (a hit was blunted), `offer{ids}`, `bless{id}`.
- `audio.js` exports `audio` with `init, handle(events), phase(name), ui(name), setVolume, muted, toggleMute`.
